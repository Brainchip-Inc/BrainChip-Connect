/**
 * Drives the session through the board's side of fall detection: starting
 * and stopping, the board's refusals, and the IMU calibration that detection
 * waits for.
 *
 * Every frame goes through the real parser, as the board sends it, so these
 * cases pin the wire format as well as what the session makes of it.
 *
 * @format
 */

import { BleData } from '../src/types/bleData';

let notify: (data: BleData) => void = () => {};
const mockSendCommand = jest.fn(
  async (_deviceId: string, _command: unknown) => {},
);

jest.mock('../src/services/ble/bleManager', () => ({
  __esModule: true,
  default: {
    sendCommand: (deviceId: string, command: unknown) =>
      mockSendCommand(deviceId, command),
    subscribeToNotifications: (
      _deviceId: string,
      onData: (data: BleData) => void,
    ) => {
      notify = onData;
      return { remove: jest.fn() };
    },
    removeSubscription: jest.fn(),
  },
}));

// Keep the parser's per-frame debug logging out of the transcript.
(global as unknown as { __DEV__: boolean }).__DEV__ = false;

const {
  StartRefusedError,
  useBleCommandStore,
} = require('../src/app/store/useBleCommandStore');
const { parseBleMessage } = require('../src/services/ble/bleParser');
const { BleCommand } = require('../src/services/ble/bleCommands');

const BOARD = {
  id: 'AA:BB:CC:DD:EE:03',
  name: 'AkidaTag',
  rssi: null,
  deviceInfo: null,
  serviceUUIDs: null,
};

/**
 * One notification frame, as the board sends it.
 *
 * @param frameType - 0 for a single frame, 1, 2 and 3 for the start, middle
 *   and last of a multi-frame reply.
 * @param index - The frame's place in its reply.
 * @param payload - `<cmd>:<data>`, before the CR.
 */
const frame = (frameType: number, index: number, payload: string): string =>
  `${frameType},${index},${payload.length + 1},${payload}\r`;

/**
 * Hand each frame to the session through the real parser.
 *
 * @param frames - The frames in the order the board sends them.
 */
const deliver = (frames: string[]) => {
  for (const raw of frames) {
    const parsed = parseBleMessage(raw);
    if (parsed) {
      notify(parsed);
    }
  }
};

/** Let the session's queued work run, such as a command being sent. */
const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
};

/** Every command the app sent the board, in order. */
const sentCommands = (): unknown[] =>
  mockSendCommand.mock.calls.map(([, command]) => command);

beforeEach(async () => {
  mockSendCommand.mockClear();
  useBleCommandStore.setState({ connectedDevice: BOARD });
  await useBleCommandStore.getState().startNotifications(BOARD.id);
});

afterEach(() => {
  useBleCommandStore.getState().endDeviceSession();
  jest.useRealTimers();
});

describe('the parser', () => {
  it('reads a refused start as a refusal, not a detection', () => {
    expect(parseBleMessage(frame(0, 0, '8:ERR:no_model'))).toEqual({
      type: 'DEPLOYSTART_REFUSED',
      reason: 'no_model',
    });
  });

  it('reads a fall as a detection', () => {
    expect(parseBleMessage(frame(0, 0, '8:fall,93.41'))).toEqual({
      type: 'DEPLOYSTART',
      data: 'fall,93.41',
    });
  });

  it.each([
    ['16:1', true],
    ['16:0', false],
  ])('reads %s as the calibration state', (payload, calibrated) => {
    expect(parseBleMessage(frame(0, 0, payload))).toEqual({
      type: 'IMU_CALIBRATION',
      calibrated,
    });
  });

  it('leaves a calibration reply it does not understand raw', () => {
    expect(parseBleMessage(frame(0, 0, '16:2'))).toMatchObject({
      type: 'RAW',
    });
  });
});

describe('starting and stopping fall detection', () => {
  beforeEach(() => {
    useBleCommandStore.setState({
      appsList: [{ id: 'fall', name: 'Fall Detection' }],
    });
  });

  it('starts and stops it by its id', async () => {
    const started = useBleCommandStore.getState().deployApp('fall');
    await settle();
    deliver([frame(0, 0, '8:170')]);
    await started;
    expect(useBleCommandStore.getState().activeApp).toBe('fall');

    const stopped = useBleCommandStore.getState().stopApp('fall');
    await settle();
    deliver([frame(0, 0, '10:170')]);
    await stopped;

    expect(sentCommands()).toEqual(['8:fall,1', '10:fall,0']);
    expect(useBleCommandStore.getState().activeApp).toBeNull();
  });

  it('shows a fall the board reports', async () => {
    const started = useBleCommandStore.getState().deployApp('fall');
    await settle();
    deliver([frame(0, 0, '8:170'), frame(0, 0, '16:1')]);
    await started;

    deliver([frame(0, 0, '8:fall,93.41')]);

    const state = useBleCommandStore.getState();
    expect(state.latestDetection).toBe('fall');
    expect(state.confidence).toBe(93.41);
    expect(state.receivedAt).not.toBeNull();
  });

  it('says plainly that the board has no fall model', async () => {
    const started = useBleCommandStore.getState().deployApp('fall');
    await settle();
    deliver([frame(0, 0, '8:ERR:no_model')]);

    await expect(started).rejects.toThrow(StartRefusedError);
    await expect(started).rejects.toThrow(
      'The board has no Fall Detection model. Install it from Model Update first.',
    );
    const state = useBleCommandStore.getState();
    expect(state.appTransition).toBeNull();
    expect(state.latestDetection).not.toBe('ERR');
  });

  it('marks nothing running when the board could not start the model', async () => {
    useBleCommandStore.setState({ activeApp: 'keyword' });
    const started = useBleCommandStore.getState().deployApp('fall');
    await settle();
    deliver([frame(0, 0, '8:ERR:failed')]);

    await expect(started).rejects.toThrow(
      'The board could not start Fall Detection: its stored model failed its checks or would not load. Nothing is running.',
    );
    expect(useBleCommandStore.getState().activeApp).toBeNull();
  });
});

describe('IMU calibration', () => {
  /** Start fall detection, the board answering with its calibration state. */
  const startFall = async (calibrated: '0' | '1') => {
    const started = useBleCommandStore.getState().deployApp('fall');
    await settle();
    deliver([frame(0, 0, '8:170'), frame(0, 0, `16:${calibrated}`)]);
    await started;
  };

  it('asks for a calibration when a start finds the board uncalibrated', async () => {
    await startFall('0');

    const state = useBleCommandStore.getState();
    expect(state.imuCalibration).toBe('uncalibrated');
    expect(state.calibrationDialogVisible).toBe(true);
  });

  it('asks for nothing when the board is already calibrated', async () => {
    await startFall('1');

    const state = useBleCommandStore.getState();
    expect(state.imuCalibration).toBe('calibrated');
    expect(state.calibrationDialogVisible).toBe(false);
  });

  it('calibrates with command 16 and closes the dialog on success', async () => {
    await startFall('0');
    mockSendCommand.mockClear();

    const calibration = useBleCommandStore.getState().calibrateImu();
    await settle();
    expect(useBleCommandStore.getState().calibrating).toBe(true);
    expect(sentCommands()).toEqual([BleCommand.IMU_CALIBRATE]);
    deliver([frame(0, 0, '16:1')]);

    await expect(calibration).resolves.toBe(true);
    const state = useBleCommandStore.getState();
    expect(state.calibrating).toBe(false);
    expect(state.imuCalibration).toBe('calibrated');
    expect(state.calibrationDialogVisible).toBe(false);
  });

  it('keeps the dialog open and says why when calibration fails', async () => {
    await startFall('0');

    const calibration = useBleCommandStore.getState().calibrateImu();
    await settle();
    deliver([frame(0, 0, '16:0')]);

    await expect(calibration).resolves.toBe(false);
    const state = useBleCommandStore.getState();
    expect(state.calibrationDialogVisible).toBe(true);
    expect(state.calibrationError).toContain('Calibration failed');
  });

  it('needs a calibration again once a recalibration fails', async () => {
    await startFall('1');

    useBleCommandStore.getState().openCalibrationDialog();
    const calibration = useBleCommandStore.getState().calibrateImu();
    await settle();
    deliver([frame(0, 0, '16:0')]);
    await calibration;

    expect(useBleCommandStore.getState().imuCalibration).toBe('uncalibrated');
  });

  it('waits ten seconds for the board before saying it did not answer', async () => {
    jest.useFakeTimers();
    useBleCommandStore.setState({ calibrationDialogVisible: true });

    const calibration = useBleCommandStore.getState().calibrateImu();
    await jest.advanceTimersByTimeAsync(9999);
    expect(useBleCommandStore.getState().calibrating).toBe(true);
    await jest.advanceTimersByTimeAsync(1);

    await expect(calibration).resolves.toBe(false);
    expect(useBleCommandStore.getState().calibrationError).toContain(
      'did not answer',
    );
  });

  it('cannot be closed while the board calibrates', async () => {
    useBleCommandStore.setState({ calibrationDialogVisible: true });
    const calibration = useBleCommandStore.getState().calibrateImu();
    await settle();

    useBleCommandStore.getState().closeCalibrationDialog();
    expect(useBleCommandStore.getState().calibrationDialogVisible).toBe(true);

    deliver([frame(0, 0, '16:1')]);
    await calibration;
  });

  it('is forgotten with the connection', async () => {
    await startFall('0');

    useBleCommandStore.getState().endDeviceSession();

    const state = useBleCommandStore.getState();
    expect(state.imuCalibration).toBe('unknown');
    expect(state.calibrationDialogVisible).toBe(false);
  });
});
