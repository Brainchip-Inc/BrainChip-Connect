import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import BleService from '../../services/ble/bleManager';
import {
  describeEdgeCommand,
  describeEdgeCommandFailure,
} from '../../services/ble/edgeLearningAnnouncement';
import { EdgeCommand } from '../../types/edgeLearning';
import { nameForDevice, useBleStore } from '../store/useBleStore';

/**
 * Owns edge learning on the connected board: whether it is on, the command
 * waiting for the board, and what to tell the user when one fails.
 */
export const useEdgeLearning = () => {
  const connectedDevice = useBleStore(state => state.connectedDevice);
  const deviceId = connectedDevice?.id ?? 'Unknown';
  const boardName = nameForDevice(connectedDevice);
  const [learningOn, setLearningOn] = useState(false);
  const [pendingCommand, setPendingCommand] = useState<EdgeCommand | null>(
    null,
  );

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
   * The controls keep showing the state the board last confirmed until this
   * resolves, so a board that has stopped answering is never shown as one
   * that took the command.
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
   * Send a class command, which the board takes silently, and confirm it.
   *
   * @param command - Delete the current class or move to the next one.
   */
  const sendClassCommand = async (
    command: EdgeCommand.DeleteClass | EdgeCommand.NextClass,
  ) => {
    if (await send(command)) {
      Alert.alert(
        'Command sent',
        `Your ${boardName} took the ${describeEdgeCommand(command)} command.`,
      );
    }
  };

  const toggle = async () => {
    if (await send(EdgeCommand.ToggleLearningMode)) {
      setLearningOn(on => !on);
    }
  };

  return {
    boardName,
    learningOn,
    pendingCommand,
    toggle,
    startLearning: () => send(EdgeCommand.StartLearning),
    nextClass: () => sendClassCommand(EdgeCommand.NextClass),
    deleteClass: () => sendClassCommand(EdgeCommand.DeleteClass),
  };
};
