/**
 * Follows whether the model on the board can learn on the chip, from the
 * board's application details reply to the controls and the card that depend
 * on it.
 *
 * The Edge Learning switch used to be live for every model, so on a plain
 * keyword spotting model it switched on, the board refused every command and
 * the dashboard went on showing learning mode as on. The board now says in the
 * last field of its details reply whether its model learns; the switch is only
 * live when it does, the application card says so, and the app asks again
 * after a model update, which is when the answer changes. The answer is the
 * reply's last frame, so an install over one connection is replayed both with
 * a reply the board cut short and with the whole reply.
 *
 * @format
 */

import React from 'react';
import { Provider as PaperProvider, Switch } from 'react-native-paper';
import ReactTestRenderer from 'react-test-renderer';
import { BleData } from '../src/types/bleData';

let notify: (data: BleData) => void = () => {};
let mockRouteParams = { appType: 'keyword', title: 'Keyword Spotting' };

const mockSendCommand = jest.fn(
  async (_deviceId: string, _command: string) => {},
);
const mockSendModelZip = jest.fn(async () => 'installed');

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
  useRoute: () => ({ params: mockRouteParams }),
  useNavigationState: (
    select: (state: { routes: { name: string }[]; index: number }) => string,
  ) => select({ routes: [{ name: 'LiveSensorData' }], index: 0 }),
}));

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

jest.mock('@react-native-documents/picker', () => ({
  pick: jest.fn(async () => [
    { name: 'kws_edge_learning.zip', uri: 'file:///picked/kws.zip' },
  ]),
}));

jest.mock('react-native-fs', () => ({
  CachesDirectoryPath: '/caches',
  DocumentDirectoryPath: '/documents',
  exists: jest.fn(async () => false),
  readFile: jest.fn(async () => '[]'),
  writeFile: jest.fn(async () => {}),
  unlink: jest.fn(async () => {}),
  copyFile: jest.fn(async () => {}),
  stat: jest.fn(async () => ({ size: 58600 })),
}));

jest.mock('../src/services/ble/bleManager', () => ({
  __esModule: true,
  default: {
    sendCommand: (deviceId: string, command: string) =>
      mockSendCommand(deviceId, command),
    sendModelZip: () => mockSendModelZip(),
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
// screens, hook and stores are loaded.
const DeviceApplicationsScreen =
  require('../src/app/screens/Device/DeviceApplicationScreen').default;
const LiveSensorDataScreen =
  require('../src/app/screens/LiveSensorDataScreen').default;
const { useModelUpdate } = require('../src/app/hooks/useModelUpdate');
const { useBleCommandStore } = require('../src/app/store/useBleCommandStore');
const { useBleStore } = require('../src/app/store/useBleStore');
const { parseBleMessage } = require('../src/services/ble/bleParser');
const { BleCommand } = require('../src/services/ble/bleCommands');

const BOARD = {
  id: 'AA:BB:CC:DD:EE:01',
  name: 'AkidaTag',
  rssi: null,
  deviceInfo: null,
  serviceUUIDs: null,
};

const KEYWORDS = 'yes;no;up;down;left;right;on;off;stop;go';

const UNSUPPORTED_HINT =
  'Keyword Spotting supports edge learning. To use it, upload the edge ' +
  'learning model from Model Update.';

/**
 * The keyword application as the board's applications reply leaves it.
 *
 * @param supportsEdgeLearning - What its details reply said about its model.
 */
const keywordApp = (supportsEdgeLearning: boolean) => ({
  id: 'keyword',
  name: 'Keyword Spotting',
  description: 'Voice-activated wake word detection using microphone input',
  size: '128 KB',
  processor: '-',
  modelName: '-',
  modelVersion: '-',
  modelSize: '-',
  inputShape: '-',
  noOfClasses: '-',
  nodes: '-',
  powerConsumption: '-',
  keywords: [],
  supportsEdgeLearning,
});

/**
 * One frame of a multi-frame reply, as the board notifies it.
 *
 * @param frameType - 1 for the first frame, 2 for one between, 3 for the last.
 * @param index - The frame's place in the reply.
 * @param data - The frame's data part, before its trailing ',' and CR.
 */
const frame = (frameType: number, index: number, data: string): string => {
  const dataPart = `${data},\r`;
  return `${frameType},${index},${dataPart.length},${dataPart}`;
};

/**
 * The board's reply to an application details request.
 *
 * @param edgeLearning - The last field, or null for firmware that predates it.
 */
const detailsReply = (edgeLearning: '1' | '0' | null): string[] => {
  const fields = ['DS_CNN', '49 x 10 x 1', '12', KEYWORDS];
  if (edgeLearning !== null) {
    fields.push(edgeLearning);
  }
  return fields.map((field, index) =>
    frame(
      index === 0 ? 1 : index === fields.length - 1 ? 3 : 2,
      index,
      `5:${field}`,
    ),
  );
};

/**
 * Hand each notified frame to the session through the real parser.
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

/** What the session records about the keyword application's model. */
const recordedSupport = (): boolean =>
  useBleCommandStore
    .getState()
    .appsList.find((app: { id: string }) => app.id === 'keyword')
    .supportsEdgeLearning;

/**
 * Every string a rendered tree puts on screen, run together.
 *
 * @param renderer - The mounted tree.
 */
const textOf = (renderer: ReactTestRenderer.ReactTestRenderer): string =>
  renderer.root
    .findAll(node => typeof node.type === 'string')
    .flatMap(node =>
      (Array.isArray(node.props.children)
        ? node.props.children
        : [node.props.children]
      ).filter((child: unknown) => typeof child === 'string'),
    )
    .join(' ')
    .replace(/\s+/g, ' ');

/**
 * Render one screen inside the app's theme provider.
 *
 * @param Screen - The screen to mount.
 */
const mount = async (
  Screen: React.ComponentType,
): Promise<ReactTestRenderer.ReactTestRenderer> => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(
      <PaperProvider>
        <Screen />
      </PaperProvider>,
    );
  });
  return renderer;
};

const unmount = async (renderer: ReactTestRenderer.ReactTestRenderer) => {
  await ReactTestRenderer.act(() => renderer.unmount());
};

let api: ReturnType<typeof useModelUpdate>;

/** Renders nothing; it exists to hand the model update hook to the test. */
const Harness = () => {
  api = useModelUpdate();
  return null;
};

beforeEach(async () => {
  mockRouteParams = { appType: 'keyword', title: 'Keyword Spotting' };
  mockSendCommand.mockClear();
  useBleStore.getState().setConnectedDevice(BOARD);
  await useBleCommandStore.getState().startDeviceSession(BOARD);
  useBleCommandStore.setState({
    activeApp: 'keyword',
    appsList: [keywordApp(false)],
    selectedAppId: 'keyword',
  });
});

afterEach(() => {
  useBleCommandStore.getState().endDeviceSession();
  useBleStore.getState().setConnectedDevice(null);
});

describe("the board's application details reply", () => {
  it('records an edge learning model', async () => {
    await deliver(detailsReply('1'));

    expect(recordedSupport()).toBe(true);
  });

  it('records a model that cannot learn', async () => {
    useBleCommandStore.setState({ appsList: [keywordApp(true)] });

    await deliver(detailsReply('0'));

    expect(recordedSupport()).toBe(false);
  });

  it('records no support from firmware that does not report it', async () => {
    await deliver(detailsReply(null));

    expect(recordedSupport()).toBe(false);
    expect(useBleCommandStore.getState().appsList[0].keywords).toHaveLength(10);
  });
});

describe('the Edge Learning section on the keyword dashboard', () => {
  it('is disabled with a pointer to the edge learning model', async () => {
    const renderer = await mount(LiveSensorDataScreen);

    expect(renderer.root.findByType(Switch).props.disabled).toBe(true);
    expect(textOf(renderer)).toContain(UNSUPPORTED_HINT);
    await unmount(renderer);
  });

  it('is live for an edge learning model', async () => {
    useBleCommandStore.setState({ appsList: [keywordApp(true)] });

    const renderer = await mount(LiveSensorDataScreen);

    expect(renderer.root.findByType(Switch).props.disabled).toBe(false);
    expect(textOf(renderer)).not.toContain('supports edge learning');
    await unmount(renderer);
  });

  it('sits below the Microphone, inference and streaming controls', async () => {
    const renderer = await mount(LiveSensorDataScreen);

    const shown = textOf(renderer);
    const positions = [
      'Microphone',
      'Stop Inference',
      'Start Streaming',
      'Edge Learning',
      'App Controls',
    ].map(text => shown.indexOf(text));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    await unmount(renderer);
  });

  it('is not offered on a dashboard whose pipeline cannot learn', async () => {
    mockRouteParams = { appType: 'vision', title: 'Human Detection' };
    useBleCommandStore.setState({ activeApp: 'vision' });

    const renderer = await mount(LiveSensorDataScreen);

    expect(renderer.root.findAllByType(Switch)).toHaveLength(0);
    expect(textOf(renderer)).not.toContain('Edge Learning');
    await unmount(renderer);
  });
});

describe('the application card', () => {
  it('says when its model supports on-chip learning', async () => {
    useBleCommandStore.setState({ appsList: [keywordApp(true)] });

    const renderer = await mount(DeviceApplicationsScreen);

    expect(textOf(renderer)).toContain('On-Chip learning supported');
    await unmount(renderer);
  });

  it('says nothing about learning for a model that cannot', async () => {
    const renderer = await mount(DeviceApplicationsScreen);

    expect(textOf(renderer)).not.toContain('On-Chip learning');
    await unmount(renderer);
  });
});

describe('a model update', () => {
  it("asks the board again what its applications' models can do", async () => {
    const renderer = await mount(Harness);
    await ReactTestRenderer.act(() => api.browseForModel());
    mockSendCommand.mockClear();

    await ReactTestRenderer.act(() => api.startUpdate());

    expect(mockSendModelZip).toHaveBeenCalledTimes(1);
    expect(mockSendCommand).toHaveBeenCalledWith(BOARD.id, BleCommand.APPS);
    await unmount(renderer);
  });

  // The edge learning state the dashboard shows belongs to the model the board
  // ran before, so it is asked for again however the update ended, including
  // one that failed after the board had started replacing its model.
  it.each([
    ['installed', async () => 'installed'],
    ['not running', async () => 'not-running'],
    ['disconnected during the install', async () => 'disconnected'],
    [
      'failed',
      async () => {
        throw new Error('The board could not write the model to its storage.');
      },
    ],
  ])(
    'asks the board for its state when the update ends %s',
    async (_ending, sendModelZip) => {
      mockSendModelZip.mockImplementationOnce(sendModelZip);
      const renderer = await mount(Harness);
      await ReactTestRenderer.act(() => api.browseForModel());
      mockSendCommand.mockClear();

      await ReactTestRenderer.act(() => api.startUpdate());

      expect(mockSendCommand).toHaveBeenCalledWith(
        BOARD.id,
        `${BleCommand.KWS_STATE}:GET`,
      );
      await unmount(renderer);
    },
  );
});

describe('an edge learning model installed on the same connection', () => {
  /** The board's reply to the applications request. */
  const appsReply = [
    frame(1, 0, '2:Keyword Spotting'),
    frame(2, 1, '2:Voice-activated wake word detection using microphone input'),
    frame(3, 2, '2:128'),
  ];

  /**
   * Connect to a board running the plain model, then install the edge
   * learning model over the same connection.
   *
   * @param edgeLearningReply - The frames of the details reply that reach the
   *   phone after the install.
   */
  const installOverSameConnection = async (edgeLearningReply: string[]) => {
    useBleCommandStore.setState({ appsList: [], selectedAppId: null });
    await deliver(appsReply);
    await deliver(detailsReply('0'));

    const harness = await mount(Harness);
    await ReactTestRenderer.act(() => api.browseForModel());
    await ReactTestRenderer.act(() => api.startUpdate());
    await unmount(harness);

    await deliver(appsReply);
    await deliver(edgeLearningReply);
  };

  it('stays disabled when the details reply ends after three frames', async () => {
    await installOverSameConnection(detailsReply('1').slice(0, 3));

    const renderer = await mount(LiveSensorDataScreen);

    expect(renderer.root.findByType(Switch).props.disabled).toBe(true);
    await unmount(renderer);
  });

  it('is live and the card says so once the whole reply arrives', async () => {
    await installOverSameConnection(detailsReply('1'));

    const dashboard = await mount(LiveSensorDataScreen);
    expect(dashboard.root.findByType(Switch).props.disabled).toBe(false);
    await unmount(dashboard);
    const card = await mount(DeviceApplicationsScreen);
    expect(textOf(card)).toContain('On-Chip learning supported');
    await unmount(card);
  });
});
