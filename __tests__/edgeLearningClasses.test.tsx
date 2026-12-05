/**
 * Drives the edge learning classes on the keyword dashboard against a fake
 * board that reports its state the way the AkidaTag firmware does.
 *
 * With edge learning on, the dashboard used to show three buttons and
 * nothing else: not which class the board was on, not which classes it had
 * already learned, and only the board's own names for them. It now lists
 * the classes from the board's state report, lets each be labelled, checks a
 * label before sending it, and says in plain words why the board refused
 * one. The board resets every class together, so the dashboard offers only
 * that, and asks first.
 *
 * @format
 */

import React from 'react';
import { Alert, TextInput } from 'react-native';
import { Button, Modal, Provider as PaperProvider } from 'react-native-paper';
import ReactTestRenderer from 'react-test-renderer';
import { BleData } from '../src/types/bleData';

let notify: (data: BleData) => void = () => {};

const mockSendCommand = jest.fn(
  async (_deviceId: string, _command: string) => {},
);
const mockSendEdgeCommand = jest.fn(
  async (_deviceId: string, _command: number) => {},
);

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
  useRoute: () => ({
    params: { appType: 'keyword', title: 'Keyword Spotting' },
  }),
  useNavigationState: (
    select: (state: { routes: { name: string }[]; index: number }) => string,
  ) => select({ routes: [{ name: 'DeviceApplications' }], index: 0 }),
}));

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

jest.mock('../src/services/ble/bleManager', () => ({
  __esModule: true,
  default: {
    sendCommand: (deviceId: string, command: string) =>
      mockSendCommand(deviceId, command),
    sendEdgeCommand: (deviceId: string, command: number) =>
      mockSendEdgeCommand(deviceId, command),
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
// screen and stores are loaded.
const LiveSensorDataScreen =
  require('../src/app/screens/LiveSensorDataScreen').default;
const { useBleCommandStore } = require('../src/app/store/useBleCommandStore');
const { useBleStore } = require('../src/app/store/useBleStore');
const { parseBleMessage } = require('../src/services/ble/bleParser');
const { BleCommand } = require('../src/services/ble/bleCommands');
const { EDGE_LEARNING_OFF, EdgeCommand } = require('../src/types/edgeLearning');

const BOARD = {
  id: 'AA:BB:CC:DD:EE:01',
  name: 'AkidaTag',
  rssi: null,
  deviceInfo: null,
  serviceUUIDs: null,
};

const LABEL_RULE =
  'Use up to 16 letters, digits, spaces, - or _, with no space at the start or end.';

/**
 * One frame as the board notifies it, its length counting the CR.
 *
 * @param frameType - 0 alone, 1 first, 2 between, 3 last.
 * @param index - The frame's place in its reply.
 * @param data - Everything from the command number on, before the CR.
 */
const frame = (frameType: number, index: number, data: string): string =>
  `${frameType},${index},${data.length + 1},${data}\r`;

/**
 * Let the board report its state with its three classes.
 *
 * @param edge - 0 off, 1 choosing a class, 2 learning it.
 * @param selected - The index of the class the board is on.
 * @param labels - The three classes' labels.
 */
const boardReports = async (
  edge: 0 | 1 | 2,
  selected: number,
  labels = ['Hey Akida', 'cls_13', 'cls_14'],
) => {
  const frames = [
    frame(1, 0, `15:${edge === 0 ? 1 : 0},${edge},${selected},3,`),
    ...labels.map((label, i) =>
      frame(i === 2 ? 3 : 2, i + 1, `15:${i},${i === 0 ? 1 : 0},${label},`),
    ),
  ];
  await deliver(frames);
};

/**
 * Hand frames to the session through the real parser.
 *
 * @param frames - The frames in the order the board sends them.
 */
const deliver = async (frames: string[]) => {
  await ReactTestRenderer.act(async () => {
    for (const raw of frames) {
      const parsed = parseBleMessage(raw);
      if (parsed) {
        notify(parsed);
      }
    }
  });
};

/**
 * Every string a rendered tree puts on screen, run together.
 *
 * @param root - Where to start.
 */
const textOf = (root: ReactTestRenderer.ReactTestInstance): string =>
  root
    .findAll(node => typeof node.type === 'string')
    .flatMap(node =>
      (Array.isArray(node.props.children)
        ? node.props.children
        : [node.props.children]
      ).filter((child: unknown) => typeof child === 'string'),
    )
    .join(' ')
    .replace(/\s+/g, ' ');

/** Render the dashboard inside the app's theme provider. */
const mountDashboard = async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(
      <PaperProvider>
        <LiveSensorDataScreen />
      </PaperProvider>,
    );
  });
  return renderer;
};

/**
 * The button carrying a label, or none if it is not on screen.
 *
 * @param renderer - The mounted tree.
 * @param label - The button's text.
 */
const buttonLabelled = (
  renderer: ReactTestRenderer.ReactTestRenderer,
  label: string,
) =>
  renderer.root.findAllByType(Button).find(button => textOf(button) === label);

/**
 * Press a button the way a user does.
 *
 * @param renderer - The mounted tree.
 * @param label - The button's text.
 */
const press = async (
  renderer: ReactTestRenderer.ReactTestRenderer,
  label: string,
) => {
  await ReactTestRenderer.act(async () => {
    buttonLabelled(renderer, label)!.props.onPress();
  });
};

/** The label dialog's text field, the only one capped at 16 characters. */
const labelField = (renderer: ReactTestRenderer.ReactTestRenderer) =>
  renderer.root
    .findAllByType(TextInput)
    .find(field => field.props.maxLength === 16);

/** Whether the label dialog is open, as it stays drawn while it closes. */
const dialogOpen = (renderer: ReactTestRenderer.ReactTestRenderer) =>
  renderer.root.findAllByType(Modal).some(modal => modal.props.visible);

/**
 * Open the label dialog for a class and type a label into it.
 *
 * @param renderer - The mounted tree.
 * @param label - The class's current label.
 * @param text - What the user types.
 */
const typeLabel = async (
  renderer: ReactTestRenderer.ReactTestRenderer,
  label: string,
  text: string,
) => {
  await ReactTestRenderer.act(async () => {
    renderer.root
      .findAll(node => node.props.accessibilityLabel === `Label ${label}`)[0]
      .props.onPress();
  });
  await ReactTestRenderer.act(async () => {
    labelField(renderer)!.props.onChangeText(text);
  });
};

const unmount = async (renderer: ReactTestRenderer.ReactTestRenderer) => {
  await ReactTestRenderer.act(() => renderer.unmount());
};

let alerts: jest.SpyInstance;

beforeEach(() => {
  alerts = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockSendCommand.mockClear();
  mockSendEdgeCommand.mockClear();
  useBleStore.getState().setConnectedDevice(BOARD);
  useBleCommandStore.setState({
    connectedDevice: BOARD,
    activeApp: 'keyword',
    appsList: [{ id: 'keyword', supportsEdgeLearning: true }],
    boardReportsKwsState: false,
    edgeLearning: EDGE_LEARNING_OFF,
  });
  useBleCommandStore.getState().startNotifications(BOARD.id);
});

afterEach(() => {
  alerts.mockRestore();
  useBleCommandStore.getState().stopNotifications();
  useBleCommandStore.setState({ connectedDevice: null });
  useBleStore.getState().setConnectedDevice(null);
});

describe('the class list', () => {
  it('asks the board for its state when the dashboard opens', async () => {
    const renderer = await mountDashboard();

    expect(mockSendCommand).toHaveBeenCalledWith(
      BOARD.id,
      `${BleCommand.KWS_STATE}:GET`,
    );
    await unmount(renderer);
  });

  it('shows each class, its label and whether it is learned', async () => {
    const renderer = await mountDashboard();

    await boardReports(0, 1);

    const text = textOf(renderer.root);
    expect(text).toContain('1 of 3 learned');
    expect(text).toContain('Hey Akida Class 1 Learned');
    expect(text).toContain('cls_13 Class 2 Empty');
    expect(text).toContain('cls_14 Class 3 Empty');
    expect(text).not.toContain('Selected');
    await unmount(renderer);
  });

  it('marks the class the board is on, and the one it is learning', async () => {
    const renderer = await mountDashboard();

    await boardReports(1, 1);
    expect(textOf(renderer.root)).toContain('cls_13 Class 2 · Selected');

    await boardReports(2, 1);
    expect(textOf(renderer.root)).toContain('cls_13 Class 2 · Learning now');
    expect(buttonLabelled(renderer, 'Start Learning')).toBeUndefined();
    expect(buttonLabelled(renderer, 'Stop Learning')!.props.disabled).toBe(
      false,
    );
    expect(buttonLabelled(renderer, 'Next Class')!.props.disabled).toBe(true);
    expect(buttonLabelled(renderer, 'Reset All Classes')!.props.disabled).toBe(
      true,
    );
    await unmount(renderer);
  });

  it('asks for a new keyword while the class has its default name', async () => {
    const renderer = await mountDashboard();

    await boardReports(1, 1);
    expect(textOf(renderer.root)).toContain(
      'Tap Start Learning to teach Class 2 a new keyword, or Next Class to pick another.',
    );

    await boardReports(2, 1);
    expect(textOf(renderer.root)).toContain(
      'Say your new keyword each time AkidaTag asks for it.',
    );
    expect(textOf(renderer.root)).not.toContain('"cls_13"');
    await unmount(renderer);
  });

  it('asks for the label once the user has given the class one', async () => {
    const renderer = await mountDashboard();
    const labels = ['Hey Akida', 'Lights on', 'cls_14'];

    await boardReports(1, 1, labels);
    expect(textOf(renderer.root)).toContain(
      'Tap Start Learning to teach AkidaTag "Lights on", or Next Class to pick another.',
    );

    await boardReports(2, 1, labels);
    expect(textOf(renderer.root)).toContain(
      'Say "Lights on" each time AkidaTag asks for it.',
    );
    await unmount(renderer);
  });

  it('is not shown for a board that does not report its classes', async () => {
    const renderer = await mountDashboard();

    expect(textOf(renderer.root)).not.toContain('Classes');
    expect(textOf(renderer.root)).toContain('Teach AkidaTag keywords');
    await unmount(renderer);
  });
});

describe('labelling a class', () => {
  it('explains a label the board would refuse and does not send it', async () => {
    const renderer = await mountDashboard();
    await boardReports(0, 0);
    mockSendCommand.mockClear();

    await typeLabel(renderer, 'cls_13', 'Lights, on');

    expect(textOf(renderer.root)).toContain(LABEL_RULE);
    expect(buttonLabelled(renderer, 'Save')!.props.disabled).toBe(true);
    expect(mockSendCommand).not.toHaveBeenCalled();
    await unmount(renderer);
  });

  it('saves a label on the board and shows it once the board reports it', async () => {
    const renderer = await mountDashboard();
    await boardReports(0, 0);
    await typeLabel(renderer, 'cls_13', '  Lights on ');

    await press(renderer, 'Save');
    expect(mockSendCommand).toHaveBeenLastCalledWith(
      BOARD.id,
      `${BleCommand.KWS_STATE}:LABEL:1:Lights on`,
    );
    await deliver([frame(0, 0, '15:LABEL:1:OK')]);
    await boardReports(0, 0, ['Hey Akida', 'Lights on', 'cls_14']);

    expect(dialogOpen(renderer)).toBe(false);
    expect(textOf(renderer.root)).toContain('Lights on Class 2 Empty');
    await unmount(renderer);
  });

  it('keeps the dialog open with the reason the board refused it', async () => {
    const renderer = await mountDashboard();
    await boardReports(0, 0);
    await typeLabel(renderer, 'cls_13', 'Lights on');

    await press(renderer, 'Save');
    await deliver([frame(0, 0, '15:LABEL:1:ERR:FS')]);

    expect(dialogOpen(renderer)).toBe(true);
    expect(textOf(renderer.root)).toContain(
      'Your AkidaTag did not save the label. It could not save the label. Try again.',
    );
    await unmount(renderer);
  });
});

describe('resetting the classes', () => {
  it('asks first, then resets them all', async () => {
    const renderer = await mountDashboard();
    await boardReports(1, 0);

    await press(renderer, 'Reset All Classes');

    expect(mockSendEdgeCommand).not.toHaveBeenCalled();
    const [title, , buttons] = alerts.mock.calls[0];
    expect(title).toBe('Reset all classes?');
    await ReactTestRenderer.act(async () => {
      buttons
        .find((b: { style?: string }) => b.style === 'destructive')
        .onPress();
    });

    expect(mockSendEdgeCommand).toHaveBeenCalledWith(
      BOARD.id,
      EdgeCommand.ResetAllClasses,
    );
    expect(alerts).toHaveBeenCalledTimes(1);
    await unmount(renderer);
  });
});
