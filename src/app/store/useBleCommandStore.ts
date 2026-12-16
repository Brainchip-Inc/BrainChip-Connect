import { create } from 'zustand';
import { Subscription } from 'react-native-ble-plx';
import BleService from '../../services/ble/bleManager';
import { BleCommand } from '../../services/ble/bleCommands';
import { BleData } from '../../types/bleData';
import { BLEDevice, useBleStore } from './useBleStore';
import { useEventsStore } from './useEventStore';
import { useAnomalyResultStore } from './useAnomalyResultStore';
import BleConnectionHelper from '../utils/BleConnectionHelper';
import {
  AnomalyResult,
  AppsList,
  WavePayload,
} from '../../services/ble/bleParser';
import { EdgeLabelReply } from '../../services/ble/kwsState';
import { PreviewAssembler } from '../../services/ble/cameraPreview';
import { grayscalePngDataUri } from '../../services/image/grayscalePng';
import { CameraPreviewFrame } from '../../types/cameraPreview';
import { EDGE_LEARNING_OFF, EdgeLearningState } from '../../types/edgeLearning';
import { AppType } from './useLiveSensorStore';
import { BatteryState, getBatteryLabel } from '../../types/batteryStateEnum';
import {
  KWS_PARAMS,
  KwsConfig,
  KwsParamId,
  formatKwsValue,
  parseKwsValue,
} from '../../types/appConfig';

// Mic-stream buffer: rolling window of int16 PCM samples (envelope or decimation
// mode, interleaved as the firmware delivers them). 2048 samples ≈ 1.9 s of
// history at 16.67 fps × 64 samples/frame.
const MIC_BUFFER_SIZE = 2048;

const appTypeMapping: Record<string, AppType | undefined> = {
  keyword: 'keyword',
  anomaly: 'anomaly',
  imu: 'imu',
  vision: 'vision',
  fall: 'fall',
};

export const formatFromKB = (value: string): string => {
  const kb = parseInt(value);
  if (!kb || isNaN(kb)) return '0 KB';

  if (kb < 1024) {
    return `${kb} KB`;
  }

  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb.toFixed(2)} MB`;
  }

  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
};

/**
 * Read one card of the board's applications reply: its name, description and
 * model size in KB, then the application's id from firmware that sends it.
 *
 * Older firmware sends no id, and the card's id is then the first word of its
 * name, keyword spotting when that word means nothing to the app.
 *
 * @param data - The card's data, its frames joined.
 * @returns The card, or null when the board names an application this app
 *   does not know.
 */
const readApplicationCard = (data: string): AppsList | null => {
  const [name, description, size, reportedId] = data.split(',');
  const id = reportedId
    ? appTypeMapping[reportedId]
    : appTypeMapping[name.split(' ')[0].toLowerCase()] ?? 'keyword';
  if (!id) {
    return null;
  }
  return {
    id,
    name,
    description,
    size: formatFromKB(size),
    processor: '-',
    modelName: '-',
    modelVersion: '-',
    modelSize: '-',
    inputShape: '-',
    noOfClasses: '-',
    nodes: '-',
    powerConsumption: '-',
    keywords: [],
    supportsEdgeLearning: false,
  };
};

/**
 * Put the board's reason for refusing a start into words.
 *
 * @param reason - The board's reason.
 * @param appName - The application the start was for.
 */
const describeStartRefusal = (reason: string, appName: string): string => {
  if (reason === 'no_model') {
    return `The board has no ${appName} model. Install it from Model Update first.`;
  }
  if (reason === 'failed') {
    return `The board could not start ${appName}: its stored model failed its checks or would not load. Nothing is running.`;
  }
  return `The board could not start ${appName} (${reason}).`;
};

/**
 * Error for a start the board refused, worded for the person who asked.
 */
export class StartRefusedError extends Error {
  /**
   * @param reason - The board's reason, such as `no_model` or `failed`.
   * @param appName - The application the start was for, as its card names it.
   */
  constructor(readonly reason: string, appName: string) {
    super(describeStartRefusal(reason, appName));
    this.name = 'StartRefusedError';
  }
}

/** What the app knows about the board's IMU calibration this connection. */
export type ImuCalibration = 'unknown' | 'calibrated' | 'uncalibrated';

/**
 * How long to wait for the board's calibration result. The board averages
 * about 2.5 s of samples before it answers.
 */
const IMU_CALIBRATION_TIMEOUT_MS = 10000;

const CALIBRATION_FAILED =
  'Calibration failed. The board moved, was not lying flat top side up, or ' +
  'its motion sensor did not respond. Lay it flat on a table, top side up, ' +
  'then try again.';

const CALIBRATION_UNANSWERED =
  'The board did not answer. Check that it is connected, then try again.';

type KwsAckResolver =
  | {
      kind: 'set';
      paramId: KwsParamId;
      resolve: (ok: boolean) => void;
      reject: (err: Error) => void;
    }
  | { kind: 'reset'; resolve: () => void; reject: (err: Error) => void };

type DeployAckResolver = {
  kind: 'start' | 'stop';
  resolve: () => void;
  reject: (err: Error) => void;
};

/**
 * What the board has been asked to do with an application and has not yet
 * confirmed. Starting one is a model swap on a board that fits one model, so
 * this covers the seconds the board spends loading it.
 */
export interface AppTransition {
  appId: string;
  kind: 'starting' | 'stopping';
}

/**
 * How long to wait for the board to confirm a start. The first start of a
 * model a BrainBoard1500 runs from its SRAM copies the model there from flash
 * over a 2 MHz bridge, 3.24 s for human detection, and only then confirms.
 * This covers that copy, even one filling the whole SRAM, plus the Bluetooth
 * round trip and the board's own start work on a slow phone or busy link.
 */
const DEPLOY_START_ACK_TIMEOUT_MS = 10000;

/** How long to wait for the board to confirm a stop, which loads nothing. */
const DEPLOY_STOP_ACK_TIMEOUT_MS = 3000;

/** How long to wait for the board to answer a label it was asked to store. */
const EDGE_LABEL_REPLY_TIMEOUT_MS = 5000;

/** Hands the board's answer to the label request waiting for it. */
type EdgeLabelResolver = {
  index: number;
  resolve: (reply: EdgeLabelReply) => void;
};

// Preview chunks are put together here, outside the store's state, because a
// half-built image is nothing the UI should ever see.
const previewAssembler = new PreviewAssembler();

// The map is asked for on a result frame while it is missing, at most this
// often, so a reply that lost a frame is asked for again.
const ANOMALY_MAP_REQUEST_INTERVAL_MS = 3000;
let anomalyMapRequestedAtMs = 0;

// The firmware reports its serial as 16 lowercase hex characters. Anything
// else on that frame is a firmware the app does not understand, so it is
// dropped rather than shown.
const DEVICE_SERIAL_PATTERN = /^[0-9a-f]{16}$/;

interface BleCommandState {
  connectedDevice: BLEDevice | null;

  // Permanent hardware serial, from the last frame of the device-info burst.
  // Null until that burst arrives, which is a moment after connecting.
  deviceSerial: string | null;

  batteryLevel: string | null;
  batteryLoading: boolean;
  batteryError: string | null;
  batteryStateLabel: string | null;

  activeApp: string | null;
  latestDetection: string | undefined;
  confidence: number | undefined;
  receivedAt: Date | null;

  micWave: Int16Array;

  subscription: Subscription | null;

  appsList: AppsList[];

  // KWS runtime params (CMD_CONFIG / opcode 4).
  kwsConfig: KwsConfig; // live values from the device
  kwsConfigDraft: KwsConfig; // per-field edits staged in the UI
  kwsConfigPending: ReadonlySet<KwsParamId>; // ids with an in-flight SET
  kwsConfigError: Partial<Record<KwsParamId, string>>; // last ERR reason per id
  kwsConfigAckResolver: KwsAckResolver | null;

  // Inference pipeline state (DEPLOYSTART / DEPLOYSTOP).
  // Firmware auto-starts at boot, so we initialise true on connect.
  isInferenceRunning: boolean;
  deployAckResolver: DeployAckResolver | null;
  appTransition: AppTransition | null;

  // The newest whole camera preview frame, or null when none has arrived
  // since streaming last started.
  cameraPreview: CameraPreviewFrame | null;

  // Whether the board has sent a state report this session. Once it has, its
  // reports alone say whether inference runs and where edge learning is;
  // until then, as on firmware without them, the app follows its own
  // acknowledged commands.
  boardReportsKwsState: boolean;
  edgeLearning: EdgeLearningState;
  edgeLabelResolver: EdgeLabelResolver | null;

  // Fall detection needs a calibrated IMU. The board says whether it is after
  // every fall start and every calibration request, and the dialog asking for
  // one opens when a start finds it is not.
  imuCalibration: ImuCalibration;
  calibrationDialogVisible: boolean;
  calibrating: boolean;
  calibrationError: string | null;
  calibrationResolver: ((calibrated: boolean) => void) | null;

  // The newest window anomaly detection reported since it was last started,
  // or null before its first, which comes about 2 s after the start.
  anomalyResult: AnomalyResult | null;

  // 🔹 Session lifecycle
  startDeviceSession: (device: BLEDevice) => Promise<void>;
  endDeviceSession: () => void;

  // 🔹 Internal
  startNotifications: (deviceId: string) => void;
  stopNotifications: () => void;

  // 🔹 Commands
  requestBattery: () => Promise<void>;
  requestApps: () => Promise<void>;
  requestDeviceInfo: () => Promise<void>;
  deployApp: (appId: string) => Promise<void>;
  stopApp: (appId: string) => Promise<void>;
  // Device Reset
  requestDeviceReset: () => Promise<boolean>;
  resetLoading: boolean;
  resetError: string | null;
  setResetLoading: (enabled: boolean) => void;
  setResetError: (error: string) => void;

  // 🔹 Streaming
  startStreaming: (appId: string) => Promise<void>;
  stopStreaming: (appId: string) => Promise<void>;

  // 🔹 App Info
  requestAppInfo: (appId: string) => Promise<void>;
  selectedAppId: string | null;

  // 🔹 KWS App Controls
  requestKwsConfig: () => Promise<void>;
  setKwsConfigDraft: (id: KwsParamId, value: number | undefined) => void;
  sendKwsConfigParam: (id: KwsParamId, value: number) => Promise<boolean>;
  applyKwsConfigDraft: () => Promise<{
    ok: KwsParamId[];
    failed: Array<{ id: KwsParamId; reason: string }>;
  }>;
  resetKwsConfig: () => Promise<void>;

  // 🔹 Keyword spotting state and edge learning labels
  requestKwsState: () => Promise<void>;
  setEdgeClassLabel: (index: number, label: string) => Promise<EdgeLabelReply>;

  // 🔹 IMU calibration for fall detection
  openCalibrationDialog: () => void;
  closeCalibrationDialog: () => void;
  calibrateImu: () => Promise<boolean>;
}

export const useBleCommandStore = create<BleCommandState>((set, get) => ({
  connectedDevice: null,

  deviceSerial: null,

  batteryLevel: null,
  batteryLoading: false,
  batteryError: null,
  batteryStateLabel: null,

  activeApp: null,
  latestDetection: 'Waiting',
  confidence: 0,
  receivedAt: null,

  micWave: new Int16Array(),

  subscription: null,

  resetLoading: false,
  resetError: null,

  appsList: [],
  selectedAppId: null,

  kwsConfig: {},
  kwsConfigDraft: {},
  kwsConfigPending: new Set<KwsParamId>(),
  kwsConfigError: {},
  kwsConfigAckResolver: null,

  isInferenceRunning: false,
  deployAckResolver: null,
  appTransition: null,

  cameraPreview: null,

  boardReportsKwsState: false,
  edgeLearning: EDGE_LEARNING_OFF,
  edgeLabelResolver: null,

  imuCalibration: 'unknown',
  calibrationDialogVisible: false,
  calibrating: false,
  calibrationError: null,
  calibrationResolver: null,

  anomalyResult: null,

  // ✅ DEVICE SESSION START
  startDeviceSession: async (device: BLEDevice) => {
    // Firmware auto-starts the audio pipeline at boot — default to running
    // until the user explicitly stops it. If they want a different state,
    // the dashboard's Start/Stop Inference control will drive it.
    set({ connectedDevice: device, isInferenceRunning: true });

    get().startNotifications(device.id);

    // The serial is only available over the connection, so ask for it as soon
    // as there is one. Writes are serialised by the command queue, so this
    // does not race the battery request that follows.
    await get().requestDeviceInfo();

    // Automatically request battery on connect
    await get().requestBattery();

    await get().requestKwsState();
  },

  // ✅ DEVICE SESSION END
  endDeviceSession: () => {
    get().stopNotifications();

    set({
      connectedDevice: null,
      deviceSerial: null,
      batteryLevel: null,
      batteryLoading: false,
      batteryError: null,
      batteryStateLabel: null,
      activeApp: null,
      latestDetection: undefined,
      confidence: undefined,
      receivedAt: null,
      // The applications are the ones this board reported. The next board
      // reports its own, and those may be fewer.
      appsList: [],
      selectedAppId: null,
      kwsConfig: {},
      kwsConfigDraft: {},
      kwsConfigPending: new Set<KwsParamId>(),
      kwsConfigError: {},
      kwsConfigAckResolver: null,
      isInferenceRunning: false,
      deployAckResolver: null,
      appTransition: null,
      cameraPreview: null,
      boardReportsKwsState: false,
      edgeLearning: EDGE_LEARNING_OFF,
      edgeLabelResolver: null,
      imuCalibration: 'unknown',
      calibrationDialogVisible: false,
      calibrating: false,
      calibrationError: null,
      calibrationResolver: null,
      anomalyResult: null,
    });
    useAnomalyResultStore.getState().reset();
    previewAssembler.reset();
  },

  // Opens the one notification monitor a session has. Checking for an
  // existing one and recording the new one happen in the same synchronous
  // step, so two starts in the same tick still end with one monitor.
  startNotifications: (deviceId: string) => {
    if (get().subscription) return;

    try {
      const sub = BleService.subscribeToNotifications(
        deviceId,
        (data: BleData) => {
          if (!data) return;
          const device = get().connectedDevice;
          if (!device) return;

          switch (data.type) {
            case 'BATTERY':
              const rcvdBatData = String(data.data);
              const [batteryPercentage, batteryState] = rcvdBatData.split(',');
              const parsed = batteryState ? Number(batteryState) : NaN;
              const stateNum: BatteryState | null = Number.isNaN(parsed)
                ? null
                : (parsed as BatteryState);
              set({
                batteryLevel: batteryPercentage,
                batteryLoading: false,
                batteryError: null,
                batteryStateLabel: getBatteryLabel(stateNum),
              });
              break;

            case 'DEVICE_INFO': {
              // Last frame of the burst carries the permanent hardware serial.
              // A firmware that predates the change ends the burst one frame
              // early, so the field is absent there — leave the serial null
              // rather than show a blank row.
              const serial = String(data.data.serial ?? '')
                .trim()
                .toLowerCase();
              if (DEVICE_SERIAL_PATTERN.test(serial)) {
                set({ deviceSerial: serial });
              }
              break;
            }

            case 'DEPLOYSTART': {
              const detectionData = String(data.data).split(',');
              const detection = detectionData[0];
              const conf = detectionData[1]
                ? Number(detectionData[1])
                : Number((Math.random() * 100).toFixed(2));
              const appId = get().activeApp ?? 'unknown';

              set({
                latestDetection: detection,
                confidence: conf,
                receivedAt: new Date(),
              });

              useEventsStore.getState().addEvent({
                appId,
                title: detection,
                timestamp: Date.now(),
                confidence: conf,
                status: conf < 80 ? 'warn' : 'ok',
              });
              break;
            }

            case 'DEPLOYSTART_ACK': {
              const resolver = get().deployAckResolver;
              if (resolver && resolver.kind === 'start') {
                resolver.resolve();
                if (get().deployAckResolver === resolver) {
                  set({ deployAckResolver: null });
                }
              }
              if (!get().boardReportsKwsState) {
                set({ isInferenceRunning: true });
              }
              break;
            }

            case 'DEPLOYSTART_REFUSED': {
              const resolver = get().deployAckResolver;
              if (resolver && resolver.kind === 'start') {
                const appId = get().appTransition?.appId;
                const appName =
                  get().appsList.find(app => app.id === appId)?.name ??
                  'this application';
                set({ deployAckResolver: null });
                resolver.reject(new StartRefusedError(data.reason, appName));
              }
              // A start that failed past its model check leaves nothing running.
              if (data.reason === 'failed') {
                set({ activeApp: null });
                if (!get().boardReportsKwsState) {
                  set({ isInferenceRunning: false });
                }
              }
              break;
            }

            case 'DEPLOYSTOP_ACK': {
              const resolver = get().deployAckResolver;
              if (resolver && resolver.kind === 'stop') {
                resolver.resolve();
                if (get().deployAckResolver === resolver) {
                  set({ deployAckResolver: null });
                }
              }
              if (!get().boardReportsKwsState) {
                set({ isInferenceRunning: false });
              }
              break;
            }

            case 'STREAMSTART':
              // Firmware no longer sends RMS scalars here — mic samples now
              // arrive as binary WAVE frames. Keep the case inert so any
              // legacy-firmware echoes are ignored rather than mis-parsed.
              break;

            case 'WAVE': {
              const wave = data.data as WavePayload;
              const prev = get().micWave;
              const incoming = wave.samples;
              const total = prev.length + incoming.length;
              const startCopy =
                total > MIC_BUFFER_SIZE ? total - MIC_BUFFER_SIZE : 0;
              const kept = total - startCopy;
              const next = new Int16Array(kept);
              // Copy the tail of prev that fits, then all of incoming.
              const prevKeep = Math.max(0, prev.length - startCopy);
              if (prevKeep > 0) {
                next.set(prev.subarray(prev.length - prevKeep), 0);
              }
              next.set(incoming, prevKeep);
              set({ micWave: next });
              break;
            }

            case 'PREVIEW_CHUNK': {
              const image = previewAssembler.accept(data.data);
              if (image) {
                set({
                  cameraPreview: {
                    uri: grayscalePngDataUri(
                      image.pixels,
                      image.width,
                      image.height,
                    ),
                    width: image.width,
                    height: image.height,
                    sequence: image.sequence,
                  },
                });
              }
              break;
            }

            case 'DEPLOYSTOP':
              if (__DEV__) console.log('stop ack', data.data);
              break;
            case 'STREAMSTOP':
              if (__DEV__) console.log('stop ack', data.data);
              break;
            case 'APPS': {
              if (__DEV__) console.log('apps', data.data);
              const appsData = readApplicationCard(String(data.data));
              if (!appsData) break;

              // Check if the app with the same id or name already exists in the appsList
              const existingAppIndex = get().appsList.findIndex(
                app => app.id === appsData.id || app.name === appsData.name,
              );

              if (existingAppIndex !== -1) {
                // If the app exists, check if any other key has changed
                const existingApp = get().appsList[existingAppIndex];

                // Compare properties and update if changed
                const isChanged = Object.keys(appsData).some(
                  key =>
                    existingApp[key as keyof AppsList] !==
                    appsData[key as keyof AppsList],
                );

                if (isChanged) {
                  // Update the app at the same index
                  set(state => {
                    const updatedAppsList = [...state.appsList];
                    updatedAppsList[existingAppIndex] = appsData;
                    return { appsList: updatedAppsList };
                  });
                }
              } else {
                // If the app doesn't exist, add it to the list
                set(state => ({
                  appsList: [...state.appsList, appsData],
                }));
              }

              (async () => {
                try {
                  await get().requestAppInfo(appsData.id);
                } catch (e) {
                  if (__DEV__) console.warn('requestAppInfo failed', e);
                }
              })();

              break;
            }

            case 'CONFIG_VALUE': {
              const meta = KWS_PARAMS.find(p => p.id === data.paramId);
              if (!meta) break;
              const parsed = parseKwsValue(meta, data.rawValue);
              if (parsed === null) break;
              const id = data.paramId as KwsParamId;
              set(state => ({
                kwsConfig: { ...state.kwsConfig, [id]: parsed },
                kwsConfigDraft: { ...state.kwsConfigDraft, [id]: undefined },
                kwsConfigError: { ...state.kwsConfigError, [id]: undefined },
              }));
              break;
            }

            case 'CONFIG_SET_ACK': {
              const id = data.paramId as KwsParamId;
              const resolver = get().kwsConfigAckResolver;
              if (
                resolver &&
                resolver.kind === 'set' &&
                resolver.paramId === id
              ) {
                resolver.resolve(data.ok);
                set({ kwsConfigAckResolver: null });
              }
              if (data.ok) {
                set(state => {
                  const next = { ...state.kwsConfig };
                  const draftVal = state.kwsConfigDraft[id];
                  if (draftVal !== undefined) next[id] = draftVal;
                  return {
                    kwsConfig: next,
                    kwsConfigDraft: {
                      ...state.kwsConfigDraft,
                      [id]: undefined,
                    },
                    kwsConfigError: {
                      ...state.kwsConfigError,
                      [id]: undefined,
                    },
                  };
                });
              } else {
                set(state => ({
                  kwsConfigError: {
                    ...state.kwsConfigError,
                    [id]: data.reason || 'ERR',
                  },
                }));
              }
              break;
            }

            case 'CONFIG_RESET_ACK': {
              const resolver = get().kwsConfigAckResolver;
              if (resolver && resolver.kind === 'reset') {
                resolver.resolve();
                set({ kwsConfigAckResolver: null });
              }
              // The 6-frame burst that follows will overwrite kwsConfig via
              // subsequent CONFIG_VALUE cases — nothing else to do here.
              break;
            }

            case 'APPS_INFO':
              if (__DEV__) console.log('APPS_INFO', data.data);
              const rcvdInfoData = String(data.data);
              const parsedInfoData = rcvdInfoData.split(',');

              // The last field names the application from firmware that
              // sends it. Without it the reply is taken to answer the latest
              // request, which is wrong when two requests are in flight.
              const detailsAppId = parsedInfoData[5] || get().selectedAppId;
              const existAppIndex = get().appsList.findIndex(
                app => app.id === detailsAppId,
              );

              if (existAppIndex !== -1) {
                // If the app exists, check if any other key has changed
                const existingApp = get().appsList[existAppIndex];

                // Firmware APPS_INFO burst (6 frames, positional):
                //   0: modelName, 1: inputShape, 2: numClasses, 3: keywords (';' delimited),
                //   4: 1 for an edge learning model, 5: app id; older firmware
                //   ends the burst early
                const keywords = (parsedInfoData[3] ?? '')
                  .split(';')
                  .map(k => k.trim())
                  .filter(Boolean);

                const appsInfoData: AppsList = {
                  ...existingApp,
                  modelName: parsedInfoData[0],
                  inputShape: parsedInfoData[1],
                  noOfClasses: parsedInfoData[2],
                  keywords,
                  supportsEdgeLearning: parsedInfoData[4] === '1',
                };

                set(state => {
                  const updatedAppsList = [...state.appsList];
                  updatedAppsList[existAppIndex] = appsInfoData;
                  return { appsList: updatedAppsList };
                });
              }

              break;

            case 'KWS_STATE':
              set({
                boardReportsKwsState: true,
                isInferenceRunning: data.data.inferenceRunning,
                edgeLearning: data.data.edgeLearning,
              });
              break;

            case 'IMU_CALIBRATION': {
              const resolver = get().calibrationResolver;
              set({
                imuCalibration: data.calibrated ? 'calibrated' : 'uncalibrated',
              });
              if (resolver) {
                set({ calibrationResolver: null });
                resolver(data.calibrated);
              } else if (!data.calibrated) {
                // Unasked, this is the board's word after a fall start.
                set({ calibrationDialogVisible: true, calibrationError: null });
              }
              break;
            }

            case 'ANOMALY_RESULT': {
              set({ anomalyResult: data.data });
              useAnomalyResultStore.getState().acceptFrame(data.data);
              const now = Date.now();
              if (
                useAnomalyResultStore.getState().map === null &&
                now - anomalyMapRequestedAtMs >= ANOMALY_MAP_REQUEST_INTERVAL_MS
              ) {
                anomalyMapRequestedAtMs = now;
                BleService.sendCommand(deviceId, BleCommand.ANOMALY_MAP).catch(
                  () => {},
                );
              }
              break;
            }

            case 'ANOMALY_MAP':
              useAnomalyResultStore.getState().acceptMap(data.data);
              break;

            case 'EDGE_LABEL_REPLY': {
              const resolver = get().edgeLabelResolver;
              if (resolver && resolver.index === data.data.index) {
                set({ edgeLabelResolver: null });
                resolver.resolve(data.data);
              }
              break;
            }

            default:
              break;
          }
        },
      );

      set({ subscription: sub });
    } catch (error) {
      if (__DEV__) console.error('Subscription error:', error);
    }
  },

  // ✅ Stop subscription
  stopNotifications: () => {
    const sub = get().subscription;

    if (sub) {
      BleService.removeSubscription(sub);
    }
    set({ subscription: null });
  },

  // ✅ Request battery
  requestBattery: async () => {
    const deviceId = get().connectedDevice?.id;
    if (!deviceId) return;

    set({ batteryLoading: true });

    try {
      await BleService.sendCommand(deviceId, BleCommand.BATTERY);
    } catch {
      set({
        batteryError: 'Battery request failed',
        batteryLoading: false,
        batteryStateLabel: null,
      });
    }
    await new Promise(r => setTimeout(r, 300));
    await get().requestApps();
  },

  // ✅ Request the applications. Each one the board reports is then asked for
  // its details, so this also refreshes what its model can do.
  requestApps: async () => {
    const deviceId = get().connectedDevice?.id;
    if (!deviceId) return;

    try {
      await BleService.sendCommand(deviceId, BleCommand.APPS);
    } catch {
      set({
        appsList: [],
      });
    }
  },

  // ✅ Request device info — the five-frame burst whose last frame carries the
  // permanent hardware serial. The reply lands in the DEVICE_INFO case above.
  requestDeviceInfo: async () => {
    const deviceId = get().connectedDevice?.id;
    if (!deviceId) return;

    try {
      await BleService.sendCommand(deviceId, BleCommand.DEVICE_INFO);
    } catch {
      // Nothing to show for a failed request: the Device ID row keeps its
      // pending state until a later request succeeds.
      if (__DEV__) console.warn('Device info request failed');
    }
  },

  // ✅ Deploy app — sends DEPLOY_START, waits for the ACK_DONE (8:170) before
  // updating local state so the UI only flips to "running" once the firmware
  // has actually started the pipeline.
  deployApp: async (appId: string) => {
    const deviceId = get().connectedDevice?.id;
    if (!deviceId) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let thisResolver: DeployAckResolver | null = null;
    try {
      const ack = new Promise<void>((resolve, reject) => {
        thisResolver = { kind: 'start', resolve, reject };
        set({
          deployAckResolver: thisResolver,
          appTransition: { appId, kind: 'starting' },
        });
      });

      await BleService.sendCommand(
        deviceId,
        `${BleCommand.DEPLOYSTART}:${appId},1`,
      );

      const timeout = new Promise<void>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('DEPLOYSTART ACK timeout')),
          DEPLOY_START_ACK_TIMEOUT_MS,
        );
      });

      await Promise.race([ack, timeout]);

      set({
        activeApp: appId,
        latestDetection: 'Waiting...',
        confidence: 0,
        receivedAt: null,
        anomalyResult: null,
      });
      useAnomalyResultStore.getState().reset(); // a model uploaded since may have another map
      anomalyMapRequestedAtMs = 0;
      if (!get().boardReportsKwsState) {
        set({ isInferenceRunning: true });
      }
    } finally {
      if (timer) clearTimeout(timer);
      if (thisResolver && get().deployAckResolver === thisResolver) {
        set({ deployAckResolver: null });
      }
      set({ appTransition: null });
    }
  },

  // ✅ Stop app — sends DEPLOY_STOP, waits for the ACK_DONE (10:170).
  stopApp: async (appId: string) => {
    const deviceId = get().connectedDevice?.id;
    if (!deviceId) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let thisResolver: DeployAckResolver | null = null;
    try {
      const ack = new Promise<void>((resolve, reject) => {
        thisResolver = { kind: 'stop', resolve, reject };
        set({
          deployAckResolver: thisResolver,
          appTransition: { appId, kind: 'stopping' },
        });
      });

      await BleService.sendCommand(
        deviceId,
        `${BleCommand.DEPLOYSTOP}:${appId},0`,
      );

      const timeout = new Promise<void>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('DEPLOYSTOP ACK timeout')),
          DEPLOY_STOP_ACK_TIMEOUT_MS,
        );
      });

      await Promise.race([ack, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
      if (thisResolver && get().deployAckResolver === thisResolver) {
        set({ deployAckResolver: null });
      }
      set({ appTransition: null });
    }

    set({
      activeApp: null,
      latestDetection: undefined,
      confidence: undefined,
      receivedAt: null,
      anomalyResult: null,
    });
  },

  // ✅ Start Streaming
  startStreaming: async (appId: string) => {
    const deviceId = get().connectedDevice?.id;
    if (!deviceId) return;

    previewAssembler.reset();
    set({
      micWave: new Int16Array(),
      cameraPreview: null,
    });

    await BleService.requestStreamingPriority(deviceId, true);
    await BleService.sendCommand(
      deviceId,
      `${BleCommand.STREAMSTART}:${appId},1`,
    );
  },

  // ✅ Stop streaming
  stopStreaming: async (appId: string) => {
    const deviceId = get().connectedDevice?.id;
    if (!deviceId) return;

    await BleService.requestStreamingPriority(deviceId, false);
    await BleService.sendCommand(
      deviceId,
      `${BleCommand.STREAMSTOP}:${appId},0`,
    );

    previewAssembler.reset();
    set({
      micWave: new Int16Array(),
      cameraPreview: null,
    });
  },
  requestDeviceReset: async () => {
    const deviceId = get().connectedDevice?.id;
    if (!deviceId) {
      return false;
    }

    set({ resetLoading: true, resetError: null });

    try {
      await BleService.sendCommand(deviceId, BleCommand.RESET);
      set({ resetLoading: false, resetError: null });
      BleConnectionHelper.setExpectedReboot(true);
      return true;
    } catch {
      set({
        resetError: 'Device reset request failed',
        resetLoading: false,
      });
      return false;
    }
  },
  setResetLoading: loading => set({ resetLoading: loading }),
  setResetError: error => set({ resetError: error }),

  requestAppInfo: async (appId: string) => {
    const deviceId = get().connectedDevice?.id;
    if (!deviceId) return;

    await BleService.sendCommand(deviceId, `${BleCommand.APPS_INFO}:${appId}`);

    set({
      selectedAppId: appId,
    });
  },

  // ── KWS App Controls (CMD_CONFIG / opcode 4) ───────────────────────────────
  requestKwsConfig: async () => {
    const deviceId = get().connectedDevice?.id;
    if (!deviceId) return;
    await BleService.sendCommand(deviceId, `${BleCommand.CONFIG}:GET`);
  },

  setKwsConfigDraft: (id, value) => {
    set(state => ({
      kwsConfigDraft: { ...state.kwsConfigDraft, [id]: value },
      kwsConfigError: { ...state.kwsConfigError, [id]: undefined },
    }));
  },

  sendKwsConfigParam: async (id, value) => {
    const deviceId = get().connectedDevice?.id;
    if (!deviceId) throw new Error('Device not connected');
    const meta = KWS_PARAMS.find(p => p.id === id);
    if (!meta) throw new Error(`Unknown KWS param id: ${id}`);

    set(state => {
      const pending = new Set(state.kwsConfigPending);
      pending.add(id);
      return {
        kwsConfigPending: pending,
        kwsConfigDraft: { ...state.kwsConfigDraft, [id]: value },
      };
    });

    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const ack = new Promise<boolean>((resolve, reject) => {
        set({
          kwsConfigAckResolver: { kind: 'set', paramId: id, resolve, reject },
        });
      });

      const wire = formatKwsValue(meta, value);
      await BleService.sendCommand(
        deviceId,
        `${BleCommand.CONFIG}:${id}:${wire}`,
      );

      const timeout = new Promise<boolean>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`CONFIG ACK timeout for ${meta.name}`)),
          2000,
        );
      });

      const ok = await Promise.race([ack, timeout]);
      return ok;
    } finally {
      if (timer) clearTimeout(timer);
      const resolver = get().kwsConfigAckResolver;
      if (resolver && resolver.kind === 'set' && resolver.paramId === id) {
        set({ kwsConfigAckResolver: null });
      }
      set(state => {
        const pending = new Set(state.kwsConfigPending);
        pending.delete(id);
        return { kwsConfigPending: pending };
      });
    }
  },

  applyKwsConfigDraft: async () => {
    const draft = get().kwsConfigDraft;
    const ok: KwsParamId[] = [];
    const failed: Array<{ id: KwsParamId; reason: string }> = [];

    for (const meta of KWS_PARAMS) {
      const value = draft[meta.id];
      if (value === undefined) continue;
      try {
        const success = await get().sendKwsConfigParam(meta.id, value);
        if (success) {
          ok.push(meta.id);
        } else {
          failed.push({
            id: meta.id,
            reason: get().kwsConfigError[meta.id] || 'ERR',
          });
        }
      } catch (err) {
        failed.push({
          id: meta.id,
          reason: err instanceof Error ? err.message : 'unknown',
        });
      }
    }

    return { ok, failed };
  },

  resetKwsConfig: async () => {
    const deviceId = get().connectedDevice?.id;
    if (!deviceId) throw new Error('Device not connected');

    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const ack = new Promise<void>((resolve, reject) => {
        set({ kwsConfigAckResolver: { kind: 'reset', resolve, reject } });
      });
      await BleService.sendCommand(deviceId, `${BleCommand.CONFIG}:RESET`);
      const timeout = new Promise<void>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('CONFIG RESET ACK timeout')),
          2000,
        );
      });
      await Promise.race([ack, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
      const resolver = get().kwsConfigAckResolver;
      if (resolver && resolver.kind === 'reset') {
        set({ kwsConfigAckResolver: null });
      }
    }
  },

  /**
   * Ask the board for a state report. Firmware without them stays silent,
   * which leaves the app following its own acknowledged commands.
   */
  requestKwsState: async () => {
    const deviceId = get().connectedDevice?.id;
    if (!deviceId) return;

    try {
      await BleService.sendCommand(deviceId, `${BleCommand.KWS_STATE}:GET`);
    } catch {
      if (__DEV__) console.warn('State report request failed');
    }
  },

  /**
   * Ask the board to store a label for one edge learning class. A stored
   * label reaches the class list through the state report that follows.
   *
   * @param index - The class's place in the board's list.
   * @param label - A label `isValidEdgeLabel` accepts; empty restores the
   *   default.
   * @returns The board's answer.
   * @throws Error if the board is not connected or does not answer in time.
   */
  setEdgeClassLabel: async (index: number, label: string) => {
    const deviceId = get().connectedDevice?.id;
    if (!deviceId) throw new Error('Device not connected');

    let timer: ReturnType<typeof setTimeout> | null = null;
    let thisResolver: EdgeLabelResolver | null = null;
    try {
      const reply = new Promise<EdgeLabelReply>(resolve => {
        thisResolver = { index, resolve };
        set({ edgeLabelResolver: thisResolver });
      });
      await BleService.sendCommand(
        deviceId,
        `${BleCommand.KWS_STATE}:LABEL:${index}:${label}`,
      );
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('No answer to the label.')),
          EDGE_LABEL_REPLY_TIMEOUT_MS,
        );
      });
      return await Promise.race([reply, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
      if (thisResolver && get().edgeLabelResolver === thisResolver) {
        set({ edgeLabelResolver: null });
      }
    }
  },

  /** Open the dialog that asks for an IMU calibration. */
  openCalibrationDialog: () =>
    set({ calibrationDialogVisible: true, calibrationError: null }),

  /** Close the calibration dialog, unless a calibration is under way. */
  closeCalibrationDialog: () => {
    if (get().calibrating) return;
    set({ calibrationDialogVisible: false, calibrationError: null });
  },

  /**
   * Ask the board to calibrate its IMU, which assumes it lies still, flat on a
   * table, top side up. A failed calibration clears the one before it. The dialog closes on success and says why on failure.
   *
   * @returns Whether the board is now calibrated.
   */
  calibrateImu: async () => {
    const deviceId = get().connectedDevice?.id;
    if (!deviceId || get().calibrating) return false;

    set({ calibrating: true, calibrationError: null });
    let timer: ReturnType<typeof setTimeout> | null = null;
    let thisResolver: ((calibrated: boolean) => void) | null = null;
    try {
      const reply = new Promise<boolean>(resolve => {
        thisResolver = resolve;
        set({ calibrationResolver: resolve });
      });
      await BleService.sendCommand(deviceId, BleCommand.IMU_CALIBRATE);
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('No answer to the calibration.')),
          IMU_CALIBRATION_TIMEOUT_MS,
        );
      });
      const calibrated = await Promise.race([reply, timeout]);
      set(
        calibrated
          ? { calibrationDialogVisible: false }
          : { calibrationError: CALIBRATION_FAILED },
      );
      return calibrated;
    } catch {
      set({ calibrationError: CALIBRATION_UNANSWERED });
      return false;
    } finally {
      if (timer) clearTimeout(timer);
      if (thisResolver && get().calibrationResolver === thisResolver) {
        set({ calibrationResolver: null });
      }
      set({ calibrating: false });
    }
  },
}));

/**
 * The application the board is running for the user, as the application cards
 * show it.
 *
 * Only an application started on this connection counts, because the board
 * reports detections only after a start. The start's acknowledgement only says
 * the board took the command, so a board that reports its keyword spotting
 * state decides whether keyword spotting runs: it does while the board infers
 * or learns. Any other application, and keyword spotting on a board without
 * reports, is taken at its acknowledgement.
 *
 * @param state - The device session.
 * @returns The application's id, or null when none is running.
 */
export const selectRunningApp = (state: BleCommandState): string | null => {
  const { activeApp } = state;
  if (activeApp !== 'keyword' || !state.boardReportsKwsState) {
    return activeApp;
  }
  const running =
    state.isInferenceRunning || state.edgeLearning.phase !== 'off';
  return running ? activeApp : null;
};

/**
 * Keep the device session in step with the connection.
 *
 * One session exists per connected board: it starts when a board connects,
 * ends when the board goes, and moves when the board comes back under another
 * address. Screens read the session and never start one, so however many of
 * them are mounted, the board is listened to exactly once.
 *
 * @returns A function that stops following the connection.
 */
export const followConnection = (): (() => void) =>
  useBleStore.subscribe((state, previous) => {
    if (state.connectedDevice === previous.connectedDevice) {
      return;
    }
    const session = useBleCommandStore.getState();
    session.endDeviceSession();
    if (state.connectedDevice) {
      session.startDeviceSession(state.connectedDevice);
    }
  });
