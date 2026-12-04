/**
 * Pins the connection interval the app asks for when it connects to a board.
 *
 * A streaming board sends its microphone frames and its detections over the
 * same link. The app used to leave the interval to Android, whose default of
 * 30 to 50 ms leaves a streaming board little room for anything else, so the
 * connection asks for high priority, 11.25 to 15 ms, before it does anything
 * else on the link.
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
    })),
  };
});

const BleService = require('../src/services/ble/bleManager').default;
const { ConnectionPriority } = require('react-native-ble-plx');

describe('connecting to a board', () => {
  it('asks for high priority before anything else on the link', async () => {
    await BleService.connectDevice('AA:BB:CC:DD:EE:01');

    expect(mockCalls).toEqual([
      `priority ${ConnectionPriority.High}`,
      'mtu 247',
      'discover',
    ]);
  });
});
