/**
 * Streams microphone frames to the keyword dashboard with the application
 * list still mounted under it, as the stack navigator leaves it, and counts
 * what each frame redraws.
 *
 * A streaming board sends about seventeen microphone frames a second on the
 * same notification monitor that carries its detections, and the JavaScript
 * thread handles them one at a time. Each frame used to redraw both whole
 * screens, so on a phone the thread fell behind the stream and a detection
 * waited behind every frame queued ahead of it: the keyword showed late and
 * the waveform lagged further the longer it ran. A frame has to redraw the
 * waveform and nothing else, while a detection still reaches both screens.
 *
 * @format
 */

import React from 'react';
import { Provider as PaperProvider } from 'react-native-paper';
import { Polyline } from 'react-native-svg';
import ReactTestRenderer from 'react-test-renderer';
import { BleData } from '../src/types/bleData';

let notify: (data: BleData) => void = () => {};

const mockBannerRenders = jest.fn();

jest.mock('../src/components/common/DetectionBanner', () => {
  const actualReact = jest.requireActual('react');
  const actual = jest.requireActual('../src/components/common/DetectionBanner');
  return {
    ...actual,
    __esModule: true,
    default: (props: { appId: string }) => {
      mockBannerRenders(props.appId);
      return actualReact.createElement(actual.default, props);
    },
  };
});

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
  useRoute: () => ({
    params: { appType: 'keyword', title: 'Keyword Spotting' },
  }),
  useNavigationState: (
    select: (state: { routes: { name: string }[]; index: number }) => string,
  ) => select({ routes: [{ name: 'LiveSensorData' }], index: 0 }),
}));

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

jest.mock('react-native-fs', () => ({
  DocumentDirectoryPath: '/documents',
  exists: jest.fn(async () => false),
  readFile: jest.fn(async () => '[]'),
  writeFile: jest.fn(async () => {}),
  unlink: jest.fn(async () => {}),
}));

jest.mock('../src/services/ble/bleManager', () => ({
  __esModule: true,
  default: {
    sendCommand: jest.fn(async () => {}),
    subscribeToNotifications: (
      _deviceId: string,
      onData: (data: BleData) => void,
    ) => {
      notify = onData;
      return { remove: jest.fn() };
    },
    removeSubscription: jest.fn(),
    subscribeToEdgeLearningAck: jest.fn(() => ({ remove: jest.fn() })),
    getAckEdgeMode: jest.fn(() => 0xa7),
    getAckEdgeStartMode: jest.fn(() => 0xa6),
  },
}));

// Keep the parser's per-frame debug logging out of the transcript.
(global as unknown as { __DEV__: boolean }).__DEV__ = false;

// Required rather than imported so the mocks above are in place before the
// screens and stores are loaded.
const DeviceApplicationsScreen =
  require('../src/app/screens/Device/DeviceApplicationScreen').default;
const LiveSensorDataScreen =
  require('../src/app/screens/LiveSensorDataScreen').default;
const { useBleCommandStore } = require('../src/app/store/useBleCommandStore');
const { useBleStore } = require('../src/app/store/useBleStore');
const { useLiveSensorStore } = require('../src/app/store/useLiveSensorStore');
const {
  parseBinaryFrame,
  parseBleMessage,
} = require('../src/services/ble/bleParser');

const BOARD = {
  id: 'AA:BB:CC:DD:EE:01',
  name: 'AkidaTag',
  rssi: null,
  deviceInfo: null,
  serviceUUIDs: null,
};

const KEYWORD_APP = {
  id: 'keyword',
  name: 'Keyword Spotting',
  description: 'Voice-activated wake word detection using microphone input',
  size: '128 KB',
  processor: '-',
  modelName: 'DS_CNN',
  modelVersion: '-',
  modelSize: '-',
  inputShape: '49 x 10 x 1',
  noOfClasses: '12',
  nodes: '-',
  powerConsumption: '-',
  keywords: ['yes', 'no'],
};

/**
 * One envelope frame of the board's microphone stream, as notified.
 *
 * @param sequence - The frame's sequence number.
 * @param level - The value every one of its 64 samples carries.
 */
const micFrame = (sequence: number, level: number): Buffer => {
  const frame = Buffer.alloc(6 + 64 * 2);
  frame[0] = 0x42;
  frame[1] = 0x0c;
  frame.writeUInt16LE(sequence, 2);
  frame.writeUInt16LE(64, 4);
  for (let i = 0; i < 64; i++) {
    frame.writeInt16LE(level, 6 + i * 2);
  }
  return frame;
};

/**
 * Hand one notification to the session, as its own event on the JavaScript
 * thread, the way the BLE module delivers each one.
 *
 * @param data - The parsed notification.
 */
const deliver = async (data: BleData) => {
  await ReactTestRenderer.act(async () => notify(data));
};

/** The waveform the dashboard draws, as its polyline's points. */
const waveform = (renderer: ReactTestRenderer.ReactTestRenderer): string =>
  renderer.root.findByType(Polyline).props.points;

let renderer: ReactTestRenderer.ReactTestRenderer;

beforeEach(async () => {
  useBleStore.getState().setConnectedDevice(BOARD);
  await useBleCommandStore.getState().startDeviceSession(BOARD);
  useBleCommandStore.setState({
    activeApp: 'keyword',
    appsList: [KEYWORD_APP],
  });
  useLiveSensorStore.setState({ isStreaming: true, appType: 'keyword' });

  await ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(
      <PaperProvider>
        <DeviceApplicationsScreen />
        <LiveSensorDataScreen />
      </PaperProvider>,
    );
  });
  mockBannerRenders.mockClear();
});

afterEach(async () => {
  await ReactTestRenderer.act(() => renderer.unmount());
  useBleCommandStore.getState().endDeviceSession();
  useBleStore.getState().setConnectedDevice(null);
});

describe('a microphone frame', () => {
  it('redraws the waveform without redrawing either screen', async () => {
    const before = waveform(renderer);

    for (let sequence = 0; sequence < 17; sequence++) {
      await deliver(parseBinaryFrame(micFrame(sequence, 1000 * sequence)));
    }

    expect(waveform(renderer)).not.toBe(before);
    expect(mockBannerRenders).not.toHaveBeenCalled();
  });
});

describe('a detection during streaming', () => {
  it('reaches the dashboard and the application card', async () => {
    await deliver(parseBinaryFrame(micFrame(0, 500)));
    mockBannerRenders.mockClear();

    await deliver(parseBleMessage('0,0,13,8:yes,92.50\r'));

    expect(mockBannerRenders).toHaveBeenCalledTimes(2);
    expect(useBleCommandStore.getState().latestDetection).toBe('yes');
  });
});
