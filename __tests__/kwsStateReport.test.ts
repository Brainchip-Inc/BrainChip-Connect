/**
 * Pins the board's keyword spotting state report (command 15) and the label
 * replies that share its command, byte for byte as the AkidaTag firmware
 * sends them, and what the session makes of them.
 *
 * The dashboard used to decide on its own whether inference ran, from the
 * commands it had sent, so edge learning, which the board pauses inference
 * for, left it showing "Stop Inference" over a board that had stopped. The
 * board now reports its state whenever it changes, and once it has, those
 * reports alone say what runs. Firmware that predates the report never
 * sends one, and the app then keeps following its own acknowledged commands.
 *
 * @format
 */

import { BleData } from '../src/types/bleData';

let notify: (data: BleData) => void = () => {};

const mockSendCommand = jest.fn(
  async (_deviceId: string, _command: string) => {},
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
    sendCommand: (deviceId: string, command: string) =>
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

const { parseBleMessage } = require('../src/services/ble/bleParser');
const { BleCommand } = require('../src/services/ble/bleCommands');
const { useBleCommandStore } = require('../src/app/store/useBleCommandStore');
const { isValidEdgeLabel } = require('../src/types/edgeLearning');

const BOARD = {
  id: 'AA:BB:CC:DD:EE:01',
  name: 'AkidaTag',
  rssi: null,
  deviceInfo: null,
  serviceUUIDs: null,
};

/**
 * One frame as the board notifies it, its length counting the CR.
 *
 * @param frameType - 0 alone, 1 first, 2 between, 3 last.
 * @param index - The frame's place in its reply.
 * @param data - Everything from the command number on, before the CR.
 */
const frame = (frameType: number, index: number, data: string): string =>
  `${frameType},${index},${data.length + 1},${data}\r`;

/** The board's three classes for the shipped edge learning model. */
const CLASSES = ['0,1,Hey Akida', '1,0,cls_13', '2,0,cls_14'];

/**
 * A state report, in the frames the board sends it in.
 *
 * @param head - `<inference>,<edge>,<selected>,<count>`.
 * @param classes - `<index>,<learned>,<label>` for each class.
 */
const stateReport = (head: string, classes: string[] = []): string[] => {
  if (classes.length === 0) {
    return [frame(0, 0, `15:${head},`)];
  }
  return [
    frame(1, 0, `15:${head},`),
    ...classes.map((edgeClass, i) =>
      frame(i === classes.length - 1 ? 3 : 2, i + 1, `15:${edgeClass},`),
    ),
  ];
};

/**
 * Run frames through the real parser, as the notification monitor does.
 *
 * @param frames - The frames in the order the board sends them.
 * @returns What the parser made of the last one.
 */
const parse = (frames: string[]) =>
  frames.map(raw => parseBleMessage(raw)).pop();

/**
 * Hand frames to the session through the real parser.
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

describe('the state report', () => {
  it('reads a board with no edge learning classes from one frame', () => {
    expect(frame(0, 0, '15:1,0,0,0,')).toBe('0,0,12,15:1,0,0,0,\r');

    expect(parse(stateReport('1,0,0,0'))).toEqual({
      type: 'KWS_STATE',
      data: {
        inferenceRunning: true,
        edgeLearning: { phase: 'off', selectedIndex: 0, classes: [] },
      },
    });
  });

  it('reads each class from its own frame', () => {
    expect(stateReport('0,1,1,3', CLASSES)).toEqual([
      '1,0,12,15:0,1,1,3,\r',
      '2,1,18,15:0,1,Hey Akida,\r',
      '2,2,15,15:1,0,cls_13,\r',
      '3,3,15,15:2,0,cls_14,\r',
    ]);

    expect(parse(stateReport('0,1,1,3', CLASSES))).toEqual({
      type: 'KWS_STATE',
      data: {
        inferenceRunning: false,
        edgeLearning: {
          phase: 'selecting',
          selectedIndex: 1,
          classes: [
            { index: 0, learned: true, label: 'Hey Akida' },
            { index: 1, learned: false, label: 'cls_13' },
            { index: 2, learned: false, label: 'cls_14' },
          ],
        },
      },
    });
  });

  it('reads a learning session', () => {
    expect(parse(stateReport('0,2,2,3', CLASSES)).data.edgeLearning.phase).toBe(
      'learning',
    );
  });

  it.each([
    ['an edge learning state it does not define', '1,3,0,0'],
    ['an inference state it does not define', '2,0,0,0'],
    ['a field that is not a number', '1,0,x,0'],
    ['more classes than it reports', '0,1,0,4'],
  ])('refuses a report with %s', (_case, head) => {
    expect(parse(stateReport(head, CLASSES)).type).toBe('RAW');
  });
});

describe('the label reply', () => {
  it('reads a stored label', () => {
    expect(parse([frame(0, 0, '15:LABEL:1:OK')])).toEqual({
      type: 'EDGE_LABEL_REPLY',
      data: { index: 1, ok: true },
    });
  });

  it('reads a refused label with its reason', () => {
    expect(parse([frame(0, 0, '15:LABEL:2:ERR:CHARS')])).toEqual({
      type: 'EDGE_LABEL_REPLY',
      data: { index: 2, ok: false, reason: 'CHARS' },
    });
  });
});

describe('labels the app sends', () => {
  it.each(['', 'Hey Akida', 'lights_on-2', 'A', 'x'.repeat(16)])(
    'accepts "%s"',
    label => {
      expect(isValidEdgeLabel(label)).toBe(true);
    },
  );

  it.each([
    ' lead',
    'trail ',
    'comma,',
    'colon:',
    'semi;',
    'é',
    'x'.repeat(17),
  ])('refuses "%s"', label => {
    expect(isValidEdgeLabel(label)).toBe(false);
  });
});

describe('the session', () => {
  beforeEach(async () => {
    mockSendCommand.mockClear();
    useBleCommandStore.getState().endDeviceSession();
    await useBleCommandStore.getState().startDeviceSession(BOARD);
  });

  afterEach(() => {
    useBleCommandStore.getState().endDeviceSession();
  });

  it('asks for a state report once connected', () => {
    expect(mockSendCommand).toHaveBeenLastCalledWith(
      BOARD.id,
      `${BleCommand.KWS_STATE}:GET`,
    );
  });

  it('follows its acknowledged commands until the board reports', () => {
    deliver([frame(0, 0, '10:170')]);
    expect(useBleCommandStore.getState().isInferenceRunning).toBe(false);
    expect(useBleCommandStore.getState().boardReportsKwsState).toBe(false);

    deliver([frame(0, 0, '8:170')]);
    expect(useBleCommandStore.getState().isInferenceRunning).toBe(true);
  });

  it('mirrors the report, and not its own acknowledged commands', () => {
    deliver(stateReport('0,1,1,3', CLASSES));

    const session = useBleCommandStore.getState();
    expect(session.boardReportsKwsState).toBe(true);
    expect(session.isInferenceRunning).toBe(false);
    expect(session.edgeLearning.phase).toBe('selecting');
    expect(session.edgeLearning.classes).toHaveLength(3);

    deliver([frame(0, 0, '8:170')]);
    expect(useBleCommandStore.getState().isInferenceRunning).toBe(false);
  });

  it('forgets the report when the board goes', () => {
    deliver(stateReport('0,1,1,3', CLASSES));

    useBleCommandStore.getState().endDeviceSession();

    const session = useBleCommandStore.getState();
    expect(session.boardReportsKwsState).toBe(false);
    expect(session.edgeLearning).toEqual({
      phase: 'off',
      selectedIndex: 0,
      classes: [],
    });
  });

  it('sends a label and hands back the answer for that class', async () => {
    const saved = useBleCommandStore
      .getState()
      .setEdgeClassLabel(1, 'Lights on');
    await Promise.resolve();

    expect(mockSendCommand).toHaveBeenLastCalledWith(
      BOARD.id,
      `${BleCommand.KWS_STATE}:LABEL:1:Lights on`,
    );
    deliver([frame(0, 0, '15:LABEL:2:OK')]);
    deliver([frame(0, 0, '15:LABEL:1:ERR:FS')]);

    await expect(saved).resolves.toEqual({
      index: 1,
      ok: false,
      reason: 'FS',
    });
  });

  it('gives up on a label the board never answers', async () => {
    jest.useFakeTimers();
    try {
      const failure = useBleCommandStore
        .getState()
        .setEdgeClassLabel(0, '')
        .catch((error: Error) => error.message);
      await jest.advanceTimersByTimeAsync(5000);
      expect(await failure).toBe('No answer to the label.');
      expect(useBleCommandStore.getState().edgeLabelResolver).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});
