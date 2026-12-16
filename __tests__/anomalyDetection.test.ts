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
const {
  useAnomalyResultStore,
} = require('../src/app/store/useAnomalyResultStore');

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
        nearestRows: [3, 17, 4, 40, 2, 9, 11, 8],
      },
    ],
    [
      '17:A,999,101,0',
      {
        state: 'anomaly',
        medianScorePercentOfThreshold: 999,
        windowScorePercentOfThreshold: 101,
        nearestRows: [0],
      },
    ],
    [
      '17:P,-,-,-',
      {
        state: 'pump off',
        medianScorePercentOfThreshold: null,
        windowScorePercentOfThreshold: null,
        nearestRows: [],
      },
    ],
    [
      '17:E,-,-,-',
      {
        state: 'not scoring',
        medianScorePercentOfThreshold: null,
        windowScorePercentOfThreshold: null,
        nearestRows: [],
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
    '17:N,1,1,-',
    '17:N,1,1,3;',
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
      nearestRows: [5],
    });

    const stopped = useBleCommandStore.getState().stopApp('anomaly');
    await settle();
    deliver([frame('10:170')]);
    await stopped;

    expect(mockSendCommand.mock.calls.map(([, command]) => command)).toEqual([
      '8:anomaly,1',
      18, // the map, asked for once on the first result
      '10:anomaly,0',
    ]);
    expect(useBleCommandStore.getState().anomalyResult).toBeNull();
  });
});

/** One frame of a multi-frame reply: 1 first, 2 middle, 3 last. */
const part = (type: number, index: number, payload: string): string =>
  `${type},${index},${payload.length + 1},${payload}\r`;

describe('the command 18 map', () => {
  it('joins a multi-frame reply into points in limits', () => {
    // (1024, -512) is (1, -0.5) limits; (-2048, 0) is (-2, 0).
    expect(
      [
        part(1, 0, '18:2,10;'),
        part(2, 1, '18:0004'),
        part(3, 2, '18:00fe00f80000'),
      ]
        .map(raw => parseBleMessage(raw))
        .pop(),
    ).toEqual({
      type: 'ANOMALY_MAP',
      data: {
        points: [
          { xLimits: 1, yLimits: -0.5 },
          { xLimits: -2, yLimits: 0 },
        ],
        medianWindowCount: 10,
      },
    });
  });

  it('reads a board without a map', () => {
    expect(parseBleMessage(frame('18:0,0;'))).toEqual({
      type: 'ANOMALY_MAP',
      data: { points: [], medianWindowCount: 0 },
    });
  });

  it.each(['18:2,10;00040000', '18:1,10;0004000', '18:1,10;0004000g'])(
    'leaves %s raw',
    payload => {
      expect(parseBleMessage(frame(payload))).toMatchObject({ type: 'RAW' });
    },
  );

  it('asks for the map until it comes, then keeps it', async () => {
    const started = useBleCommandStore.getState().deployApp('anomaly');
    await settle();
    deliver([frame('8:170')]);
    await started;

    deliver([frame('17:P,-,-,-'), frame('17:P,-,-,-')]);
    await settle();
    deliver([frame('18:1,10;00040000'), frame('17:N,50,60,0')]);
    await settle();

    expect(
      mockSendCommand.mock.calls.filter(([, command]) => command === 18),
    ).toHaveLength(1);
    expect(useAnomalyResultStore.getState().map).toEqual({
      points: [{ xLimits: 1, yLimits: 0 }],
      medianWindowCount: 10,
    });
  });

  it("forgets the map on a new start and asks for the new model's", async () => {
    const firstStart = useBleCommandStore.getState().deployApp('anomaly');
    await settle();
    deliver([frame('8:170')]);
    await firstStart;
    deliver([frame('17:N,50,60,0'), frame('18:1,10;00040000')]);
    await settle();

    const secondStart = useBleCommandStore.getState().deployApp('anomaly');
    await settle();
    deliver([frame('8:170')]);
    await secondStart;
    expect(useAnomalyResultStore.getState().map).toBeNull();

    deliver([frame('17:N,50,60,0')]);
    await settle();
    expect(
      mockSendCommand.mock.calls.filter(([, command]) => command === 18),
    ).toHaveLength(2);
  });
});
