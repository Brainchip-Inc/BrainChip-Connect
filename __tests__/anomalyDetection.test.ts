/**
 * Drives the session through the board's side of anomaly detection: the
 * command 17 result frame, and starting and stopping it.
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

const { useBleCommandStore } = require('../src/app/store/useBleCommandStore');
const { parseBleMessage } = require('../src/services/ble/bleParser');

const BOARD = {
  id: 'AA:BB:CC:DD:EE:04',
  name: 'AkidaTag',
  rssi: null,
  deviceInfo: null,
  serviceUUIDs: null,
};

/** One single-frame notification, as the board sends it. */
const frame = (payload: string): string =>
  `0,0,${payload.length + 1},${payload}\r`;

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

beforeEach(async () => {
  mockSendCommand.mockClear();
  useBleCommandStore.setState({ connectedDevice: BOARD });
  await useBleCommandStore.getState().startNotifications(BOARD.id);
});

afterEach(() => {
  useBleCommandStore.getState().endDeviceSession();
});

describe('the command 17 parser', () => {
  it.each([
    [
      '17:N,85,92,3;17;4;40;2;9;11;8',
      {
        state: 'normal',
        medianScorePercentOfThreshold: 85,
        windowScorePercentOfThreshold: 92,
      },
    ],
    [
      '17:A,999,101,0',
      {
        state: 'anomaly',
        medianScorePercentOfThreshold: 999,
        windowScorePercentOfThreshold: 101,
      },
    ],
    [
      '17:P,-,-,-',
      {
        state: 'pump off',
        medianScorePercentOfThreshold: null,
        windowScorePercentOfThreshold: null,
      },
    ],
    [
      '17:E,-,-,-',
      {
        state: 'not scoring',
        medianScorePercentOfThreshold: null,
        windowScorePercentOfThreshold: null,
      },
    ],
  ])('reads %s', (payload, data) => {
    expect(parseBleMessage(frame(payload))).toEqual({
      type: 'ANOMALY_RESULT',
      data,
    });
  });

  it.each([
    '17:X,1,1,0',
    '17:N,-,-,-',
    '17:P,1,1,0',
    '17:E,1,1,0',
    '17:N,1000,1,0',
    '17:N,1,1',
  ])('leaves %s raw', payload => {
    expect(parseBleMessage(frame(payload))).toMatchObject({ type: 'RAW' });
  });
});

describe('starting and stopping anomaly detection', () => {
  it('shows the latest result until it is stopped', async () => {
    const started = useBleCommandStore.getState().deployApp('anomaly');
    await settle();
    deliver([frame('8:170')]);
    await started;
    expect(useBleCommandStore.getState().anomalyResult).toBeNull();

    deliver([frame('17:P,-,-,-'), frame('17:A,130,140,5')]);
    expect(useBleCommandStore.getState().anomalyResult).toEqual({
      state: 'anomaly',
      medianScorePercentOfThreshold: 130,
      windowScorePercentOfThreshold: 140,
    });

    const stopped = useBleCommandStore.getState().stopApp('anomaly');
    await settle();
    deliver([frame('10:170')]);
    await stopped;

    expect(mockSendCommand.mock.calls.map(([, command]) => command)).toEqual([
      '8:anomaly,1',
      '10:anomaly,0',
    ]);
    expect(useBleCommandStore.getState().anomalyResult).toBeNull();
  });
});
