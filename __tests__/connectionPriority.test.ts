/**
 * Pins the connection interval the app asks Android for, and when.
 *
 * The board asks for a relaxed link, about 30 to 50 ms with idle check-ins
 * skipped, at connect and when a stream ends, and for a 15 ms link while it
 * streams. The app asks Android for high priority only while streaming and for
 * balanced, Android's default, when the stream stops; at connect it asks for
 * nothing, so it never pulls against the board. Each request goes out before
 * the stream command, so the board's own request is the last word.
 *
 * @format
 */

const mockCalls: string[] = [];

jest.mock('react-native-ble-plx', () => {
  const { ConnectionPriority } = jest.requireActual('react-native-ble-plx');
  const device = {
    id: 'AA:BB:CC:DD:EE:01',
    mtu: 247,
    requestConnectionPriority: jest.fn(async (priority: number) => {
      mockCalls.push(`priority ${priority}`);
    }),
    requestMTU: jest.fn(async (mtu: number) => {
      mockCalls.push(`mtu ${mtu}`);
      return { mtu };
    }),
    discoverAllServicesAndCharacteristics: jest.fn(async () => {
      mockCalls.push('discover');
    }),
  };
  return {
    State: { PoweredOn: 'PoweredOn' },
    ConnectionPriority,
    BleManager: jest.fn().mockImplementation(() => ({
      connectToDevice: jest.fn(async () => device),
      onDeviceDisconnected: jest.fn(() => ({ remove: jest.fn() })),
      isDeviceConnected: jest.fn(async () => true),
      requestConnectionPriorityForDevice: jest.fn(
        async (_deviceId: string, priority: number) => {
          mockCalls.push(`priority ${priority}`);
        },
      ),
      writeCharacteristicWithoutResponseForDevice: jest.fn(
        async (_deviceId: string, _service: string, _char: string, value) => {
          const frame = Buffer.from(value, 'base64').toString('utf-8');
          mockCalls.push(`command ${frame.split(',').slice(3).join(',')}`);
        },
      ),
    })),
  };
});

const BleService = require('../src/services/ble/bleManager').default;
const { useBleCommandStore } = require('../src/app/store/useBleCommandStore');
const { ConnectionPriority } = require('react-native-ble-plx');

const BOARD = {
  id: 'AA:BB:CC:DD:EE:01',
  name: 'AkidaTag',
  rssi: null,
  deviceInfo: null,
  serviceUUIDs: null,
};

beforeEach(() => {
  mockCalls.length = 0;
});

describe('connecting to a board', () => {
  it('leaves the interval to Android and the board', async () => {
    await BleService.connectDevice(BOARD.id);

    expect(mockCalls).toEqual(['mtu 247', 'discover']);
  });
});

describe('streaming', () => {
  beforeEach(() => {
    useBleCommandStore.setState({ connectedDevice: BOARD });
  });

  it('asks for high priority before the stream starts', async () => {
    await useBleCommandStore.getState().startStreaming('keyword');

    expect(mockCalls).toEqual([
      `priority ${ConnectionPriority.High}`,
      'command 9:keyword,1\r',
    ]);
  });

  it('gives the interval back before the stream stops', async () => {
    await useBleCommandStore.getState().stopStreaming('keyword');

    expect(mockCalls).toEqual([
      `priority ${ConnectionPriority.Balanced}`,
      'command 11:keyword,0\r',
    ]);
  });
});
