/**
 * Follows the board's application cards and their details into the session
 * when it reports more than one application.
 *
 * Each card makes the app ask for its details, so two cards put two requests
 * in flight. A reply used to be taken to answer the latest request, so the
 * keyword spotting details landed on whichever card came last and keyword
 * spotting lost its model information, edge learning support included. The
 * board now names the application in each card and each details reply, and
 * firmware that does not is read exactly as before.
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
const { BleCommand } = require('../src/services/ble/bleCommands');

const BOARD = {
  id: 'AA:BB:CC:DD:EE:03',
  name: 'AkidaTag',
  rssi: null,
  deviceInfo: null,
  serviceUUIDs: null,
};

const KEYWORDS = 'yes;no;up;down;left;right;on;off;stop;go';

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
 * A multi-frame reply, each value ending in ',' as the board sends it.
 *
 * @param command - The reply's opcode.
 * @param values - One value per frame.
 */
const burst = (command: number, values: string[]): string[] =>
  values.map((value, index) =>
    frame(
      index === 0 ? 1 : index === values.length - 1 ? 3 : 2,
      index,
      `${command}:${value},`,
    ),
  );

const KEYWORD_CARD = ['Keyword Spotting', 'Listens for ten keywords', '128'];
const FALL_CARD = ['Fall Detection', 'Detects a fall from motion', '27'];
const KEYWORD_DETAILS = ['DS_CNN', '49 x 10 x 1', '12', KEYWORDS, '1'];
const FALL_DETAILS = ['DS_CNN', '200 x 8 x 1', '2', 'no_fall;fall', '0'];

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

/**
 * Let the session's queued work run, such as the details request each card
 * makes.
 */
const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
};

/** The session's cards, by id. */
const cards = (): Record<string, any> =>
  Object.fromEntries(
    useBleCommandStore
      .getState()
      .appsList.map((app: { id: string }) => [app.id, app]),
  );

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
});

describe('the application cards', () => {
  it('lists Fall Detection below Keyword Spotting, by the ids the board sends', async () => {
    deliver(burst(2, [...KEYWORD_CARD, 'keyword']));
    deliver(burst(2, [...FALL_CARD, 'fall']));
    await settle();

    const apps = useBleCommandStore.getState().appsList;
    expect(apps.map((app: { id: string }) => app.id)).toEqual([
      'keyword',
      'fall',
    ]);
    expect(apps[1].name).toBe('Fall Detection');
    expect(apps[1].size).toBe('27 KB');
    expect(sentCommands()).toEqual(
      expect.arrayContaining([
        `${BleCommand.APPS_INFO}:keyword`,
        `${BleCommand.APPS_INFO}:fall`,
      ]),
    );
  });

  it("gives each card its own details when both cards' requests are in flight", async () => {
    deliver(burst(2, [...KEYWORD_CARD, 'keyword']));
    deliver(burst(2, [...FALL_CARD, 'fall']));
    await settle();
    // The board answers in request order, after both requests went out.
    deliver(burst(5, [...KEYWORD_DETAILS, 'keyword']));
    deliver(burst(5, [...FALL_DETAILS, 'fall']));

    const { keyword, fall } = cards();
    expect(keyword.supportsEdgeLearning).toBe(true);
    expect(keyword.keywords).toHaveLength(10);
    expect(keyword.inputShape).toBe('49 x 10 x 1');
    expect(fall.supportsEdgeLearning).toBe(false);
    expect(fall.keywords).toEqual(['no_fall', 'fall']);
    expect(fall.noOfClasses).toBe('2');
    expect(fall.inputShape).toBe('200 x 8 x 1');
  });

  it('reads a board without card ids exactly as before', async () => {
    deliver(burst(2, KEYWORD_CARD));
    await settle();
    deliver(burst(5, KEYWORD_DETAILS));

    const apps = useBleCommandStore.getState().appsList;
    expect(apps).toHaveLength(1);
    expect(apps[0].id).toBe('keyword');
    expect(apps[0].supportsEdgeLearning).toBe(true);
    expect(apps[0].keywords).toHaveLength(10);
  });

  it('leaves out a card whose id the app does not know', async () => {
    deliver(burst(2, [...KEYWORD_CARD, 'keyword']));
    deliver(burst(2, ['Gesture', 'Something new', '30', 'gesture']));
    await settle();

    expect(Object.keys(cards())).toEqual(['keyword']);
  });
});
