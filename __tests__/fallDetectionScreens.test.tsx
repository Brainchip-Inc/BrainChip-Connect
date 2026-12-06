/**
 * Renders fall detection where a person sees it: the card under Keyword
 * Spotting, the dashboard, and the calibration dialog.
 *
 * The board reports a fall once and then says nothing, so the alert has to
 * stay up by itself for a while and then go back to detecting. Both screens
 * show the same banner, so the hold is pinned once, on each of them.
 *
 * @format
 */

import React from 'react';
import { Button, Provider as PaperProvider } from 'react-native-paper';
import ReactTestRenderer from 'react-test-renderer';

/** Route params the screens under test are opened with, set per case. */
let mockRouteParams: object = {};

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
  useRoute: () => ({ params: mockRouteParams }),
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
    sendCommand: jest.fn(async () => {}),
    subscribeToNotifications: jest.fn(() => ({ remove: jest.fn() })),
    removeSubscription: jest.fn(),
    subscribeToEdgeLearningAck: jest.fn(() => ({ remove: jest.fn() })),
    getAckEdgeMode: jest.fn(() => 'edge'),
    getAckEdgeStartMode: jest.fn(() => 'edge-start'),
  },
}));

// Required rather than imported so the mocks above are in place before the
// screens and stores are loaded.
const DeviceApplicationsScreen =
  require('../src/app/screens/Device/DeviceApplicationScreen').default;
const LiveSensorDataScreen =
  require('../src/app/screens/LiveSensorDataScreen').default;
const CalibrationModal =
  require('../src/components/common/CalibrationModal').default;
const {
  default: FallDetectionBanner,
  FALL_ALERT_HOLD_MS,
} = require('../src/components/common/FallDetectionBanner');
const { useBleCommandStore } = require('../src/app/store/useBleCommandStore');

/**
 * An application card as the board's replies leave it.
 *
 * @param id - The application's id.
 * @param name - Its card name.
 * @param keywords - The class labels its details reply listed.
 */
const card = (id: string, name: string, keywords: string[]) => ({
  id,
  name,
  description: `${name} on the board`,
  size: '27 KB',
  processor: '-',
  modelName: 'DS_CNN',
  modelVersion: '-',
  modelSize: '-',
  inputShape: '200 x 8 x 1',
  noOfClasses: String(keywords.length),
  nodes: '-',
  powerConsumption: '-',
  keywords,
  supportsEdgeLearning: false,
});

const APPS = [
  card('keyword', 'Keyword Spotting', ['yes', 'no']),
  card('fall', 'Fall Detection', ['no_fall', 'fall']),
];

/**
 * Render an element inside the app's theme provider.
 *
 * @param element - What to render.
 */
const mount = async (
  element: React.ReactElement,
): Promise<ReactTestRenderer.ReactTestRenderer> => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(
      <PaperProvider>{element}</PaperProvider>,
    );
  });
  return renderer;
};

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

const unmount = async (renderer: ReactTestRenderer.ReactTestRenderer) => {
  await ReactTestRenderer.act(() => renderer.unmount());
};

/** The board reports a fall, as the session records one. */
const reportFall = async () => {
  await ReactTestRenderer.act(() => {
    useBleCommandStore.setState({
      latestDetection: 'fall',
      confidence: 93.41,
      receivedAt: new Date(),
    });
  });
};

/**
 * Let time pass on screen.
 *
 * @param ms - How long.
 */
const wait = async (ms: number) => {
  await ReactTestRenderer.act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
};

beforeEach(() => {
  jest.useFakeTimers();
  useBleCommandStore.setState({
    connectedDevice: { id: 'AA:BB:CC:DD:EE:03', name: 'AkidaTag' },
    appsList: APPS,
    activeApp: 'fall',
    latestDetection: 'Waiting...',
    confidence: 0,
    receivedAt: null,
    imuCalibration: 'calibrated',
  });
});

afterEach(() => {
  useBleCommandStore.getState().endDeviceSession();
  jest.useRealTimers();
});

describe('the Fall Detection card', () => {
  beforeEach(() => {
    mockRouteParams = {
      deviceId: 'AA:BB:CC:DD:EE:03',
      deviceName: 'AkidaTag',
      rssi: -50,
    };
  });

  it('sits below Keyword Spotting', async () => {
    const renderer = await mount(<DeviceApplicationsScreen />);

    const shown = textOf(renderer);
    expect(shown.indexOf('Keyword Spotting')).toBeGreaterThan(-1);
    expect(shown.indexOf('Fall Detection')).toBeGreaterThan(
      shown.indexOf('Keyword Spotting'),
    );
    await unmount(renderer);
  });

  it('says it is detecting while it runs', async () => {
    const renderer = await mount(<DeviceApplicationsScreen />);

    expect(textOf(renderer)).toContain('Detecting…');
    await unmount(renderer);
  });

  it('holds a fall on screen, then goes back to detecting', async () => {
    const renderer = await mount(<DeviceApplicationsScreen />);

    await reportFall();
    expect(textOf(renderer)).toContain('Fall detected 93.4% Confidence');

    await wait(FALL_ALERT_HOLD_MS - 2000);
    expect(textOf(renderer)).toContain('Fall detected');
    expect(textOf(renderer)).toContain('28 s ago');

    await wait(2000);
    expect(textOf(renderer)).not.toContain('Fall detected');
    expect(textOf(renderer)).toContain('Detecting… Last fall 30 s ago');
    await unmount(renderer);
  });

  // A banner that grew by a line when a fall arrived pushed Stop
  // Application under a finger reaching for it, so every state has two.
  it('shows two lines in every state, so its buttons stay put', async () => {
    useBleCommandStore.setState({ imuCalibration: 'uncalibrated' });
    const renderer = await mount(<DeviceApplicationsScreen />);
    /** The banner's text, run together. */
    const banner = () =>
      textOf({ root: renderer.root.findByType(FallDetectionBanner) } as never);

    expect(banner()).toBe(
      'Calibrate the board to start detecting It reports no falls until it is calibrated.',
    );
    await ReactTestRenderer.act(() => {
      useBleCommandStore.setState({ imuCalibration: 'calibrated' });
    });
    expect(banner()).toBe('Detecting… No fall detected yet');
    await reportFall();
    expect(banner()).toBe('Fall detected 93.4% Confidence just now');
    await unmount(renderer);
  });

  it('labels its classes in words', async () => {
    const renderer = await mount(<DeviceApplicationsScreen />);
    const moreInformation = renderer.root
      .findAllByType(Button)
      .filter(button =>
        textOf({ root: button } as never).includes('More Information'),
      );

    await ReactTestRenderer.act(() => moreInformation[1].props.onPress());

    const shown = textOf(renderer);
    expect(shown).toContain('Labels: No fall Fall');
    await unmount(renderer);
  });
});

describe('the Fall Detection dashboard', () => {
  beforeEach(() => {
    mockRouteParams = { appType: 'fall', title: 'Fall Detection' };
  });

  it('shows detection, calibration and the start control, and no streaming', async () => {
    const renderer = await mount(<LiveSensorDataScreen />);

    const shown = textOf(renderer);
    expect(shown).toContain('Detecting…');
    expect(shown).toContain('Calibration');
    expect(shown).toContain('Calibrated');
    expect(shown).toContain('Stop Inference');
    expect(shown).not.toContain('Streaming');
    expect(shown).not.toContain('Edge Learning');
    await unmount(renderer);
  });

  it('follows fall detection, not the keyword spotting state', async () => {
    useBleCommandStore.setState({
      boardReportsKwsState: true,
      isInferenceRunning: false,
    });
    const renderer = await mount(<LiveSensorDataScreen />);

    expect(textOf(renderer)).toContain('Stop Inference');
    await unmount(renderer);
  });

  it('says detection is stopped when it is', async () => {
    useBleCommandStore.setState({ activeApp: null });
    const renderer = await mount(<LiveSensorDataScreen />);

    const shown = textOf(renderer);
    expect(shown).toContain('Fall detection is stopped');
    expect(shown).toContain('Start Inference');
    await unmount(renderer);
  });

  it('asks for a calibration when the board is not calibrated', async () => {
    useBleCommandStore.setState({ imuCalibration: 'uncalibrated' });
    const renderer = await mount(<LiveSensorDataScreen />);

    const shown = textOf(renderer);
    expect(shown).toContain('Calibrate the board to start detecting');
    expect(shown).toContain('Not calibrated');
    await unmount(renderer);
  });

  it('holds a fall on screen as the card does', async () => {
    const renderer = await mount(<LiveSensorDataScreen />);

    await reportFall();
    expect(textOf(renderer)).toContain('Fall detected 93.4% Confidence');
    await wait(FALL_ALERT_HOLD_MS);
    expect(textOf(renderer)).toContain('Detecting…');
    await unmount(renderer);
  });
});

describe('the calibration dialog', () => {
  it('tells the person how to lay the board down', async () => {
    useBleCommandStore.setState({ calibrationDialogVisible: true });
    const renderer = await mount(<CalibrationModal />);

    const shown = textOf(renderer);
    expect(shown).toContain('Calibrate the IMU');
    expect(shown).toContain('Lay the board flat on a table, top side up');
    await unmount(renderer);
  });

  it('shows why the last calibration failed', async () => {
    useBleCommandStore.setState({
      calibrationDialogVisible: true,
      calibrationError: 'Calibration failed. Lay it flat, top side up.',
    });
    const renderer = await mount(<CalibrationModal />);

    expect(textOf(renderer)).toContain('Calibration failed');
    await unmount(renderer);
  });
});
