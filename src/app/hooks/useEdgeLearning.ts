import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import BleService from '../../services/ble/bleManager';
import {
  describeEdgeCommand,
  describeEdgeCommandFailure,
} from '../../services/ble/edgeLearningAnnouncement';
import { EdgeCommand } from '../../types/edgeLearning';
import { useBleCommandStore } from '../store/useBleCommandStore';
import { nameForDevice, useBleStore } from '../store/useBleStore';

/**
 * Owns edge learning on the connected board: what the board last reported,
 * the command waiting for it, and what to tell the user when one fails.
 *
 * A board that sends state reports is the only judge of what a command did,
 * since it ignores one that does not apply, so its controls follow those
 * reports. Firmware without them leaves the controls following the commands
 * the board acknowledged, as they always have.
 */
export const useEdgeLearning = () => {
  const connectedDevice = useBleStore(state => state.connectedDevice);
  const deviceId = connectedDevice?.id ?? 'Unknown';
  const boardName = nameForDevice(connectedDevice);
  const reportsState = useBleCommandStore(state => state.boardReportsKwsState);
  const edgeLearning = useBleCommandStore(state => state.edgeLearning);
  const requestKwsState = useBleCommandStore(state => state.requestKwsState);
  const [pendingCommand, setPendingCommand] = useState<EdgeCommand | null>(
    null,
  );

  useEffect(() => {
    requestKwsState();
  }, [requestKwsState]);

  useEffect(() => {
    const sub = BleService.subscribeToEdgeLearningAck(deviceId, ack => {
      if (ack === BleService.getAckEdgeMode()) {
        Alert.alert('Completed', 'Edge Learning is completed');
      }
      if (ack === BleService.getAckEdgeStartMode()) {
        Alert.alert(
          'Ready to Speak',
          'Edge Learning Mode is active. Please start speaking now.',
        );
      }
    });

    return () => sub.remove();
  }, [deviceId]);

  /**
   * Send one edge learning command and say so if the board does not take it.
   *
   * @param command - The command to write.
   * @returns Whether the board acknowledged it.
   */
  const send = async (command: EdgeCommand): Promise<boolean> => {
    setPendingCommand(command);
    try {
      await BleService.sendEdgeCommand(deviceId, command);
      return true;
    } catch (error) {
      const failure = describeEdgeCommandFailure(
        command,
        boardName,
        error instanceof Error ? error.message : String(error),
      );
      Alert.alert(failure.title, failure.message);
      return false;
    } finally {
      setPendingCommand(null);
    }
  };

  /**
   * Confirm a class command to a board whose reports will not show it.
   *
   * @param command - The command the board acknowledged.
   */
  const confirmWithoutReport = (command: EdgeCommand) => {
    if (!reportsState) {
      Alert.alert(
        'Command sent',
        `Your ${boardName} took the ${describeEdgeCommand(command)} command.`,
      );
    }
  };

  const toggle = async () => {
    if ((await send(EdgeCommand.ToggleLearningMode)) && !reportsState) {
      useBleCommandStore.setState(state => ({
        edgeLearning: {
          ...state.edgeLearning,
          phase: state.edgeLearning.phase === 'off' ? 'selecting' : 'off',
        },
      }));
    }
  };

  const nextClass = async () => {
    if (await send(EdgeCommand.NextClass)) {
      confirmWithoutReport(EdgeCommand.NextClass);
    }
  };

  const resetAllClasses = () => {
    Alert.alert(
      'Reset all classes?',
      `Your ${boardName} forgets every class it has learned, and every label goes back to its default.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset All',
          style: 'destructive',
          onPress: async () => {
            if (await send(EdgeCommand.ResetAllClasses)) {
              confirmWithoutReport(EdgeCommand.ResetAllClasses);
            }
          },
        },
      ],
    );
  };

  return {
    boardName,
    reportsState,
    edgeLearning,
    pendingCommand,
    toggle,
    startLearning: () => send(EdgeCommand.StartLearning),
    nextClass,
    resetAllClasses,
  };
};
