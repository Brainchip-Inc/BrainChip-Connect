import { Box } from 'lucide-react-native';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Switch, Text } from 'react-native-paper';
import { useEdgeLearning } from '../../app/hooks/useEdgeLearning';
import { useBleCommandStore } from '../../app/store/useBleCommandStore';
import { AppType } from '../../app/store/useLiveSensorStore';
import { Colors } from '../../app/theme/theme';
import { EdgeCommand } from '../../types/edgeLearning';

interface EdgeLearningSectionProps {
  appType: AppType;
  /** The application's name, as its card shows it. */
  title: string;
}

/**
 * The Edge Learning section of an application dashboard.
 *
 * @returns The controls on the keyword spotting dashboard, the only pipeline
 *   on the board that can learn on the chip, and nothing on the others.
 */
const EdgeLearningSection = ({ appType, title }: EdgeLearningSectionProps) =>
  appType === 'keyword' ? (
    <EdgeLearningControls appType={appType} title={title} />
  ) : null;

/**
 * The switch and the commands that learn and move between classes.
 *
 * @returns The controls.
 */
const EdgeLearningControls = ({ appType, title }: EdgeLearningSectionProps) => {
  const supportsEdgeLearning = useBleCommandStore(
    state =>
      state.appsList.find(app => app.id === appType)?.supportsEdgeLearning ??
      false,
  );
  const {
    boardName,
    edgeLearning,
    pendingCommand,
    toggle,
    startLearning,
    nextClass,
    deleteClass,
  } = useEdgeLearning();

  const learningOn = edgeLearning.phase !== 'off';
  const waitingForBoard = pendingCommand !== null;

  const note = () => {
    if (!supportsEdgeLearning) {
      return `${title} supports edge learning. To use it, upload the edge learning model from Model Update.`;
    }
    if (waitingForBoard) return `Waiting for ${boardName} to confirm…`;
    if (learningOn) return 'Inference is paused while Edge Learning is on.';
    return `Teach ${boardName} keywords of your own. Inference pauses while Edge Learning is on.`;
  };

  return (
    <>
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <Box size={20} />
          <Text style={styles.title}>Edge Learning</Text>
        </View>
        <View style={styles.switchRow}>
          {pendingCommand === EdgeCommand.ToggleLearningMode && (
            <ActivityIndicator size="small" color={Colors.primary} />
          )}
          <Switch
            value={learningOn}
            disabled={waitingForBoard || !supportsEdgeLearning}
            onValueChange={toggle}
            trackColor={{ false: '#ccc', true: Colors.primary }}
            thumbColor="#fff"
          />
        </View>
      </View>
      <Text style={styles.note}>{note()}</Text>
      {learningOn && (
        <View style={styles.buttons}>
          <Button
            mode="contained"
            loading={pendingCommand === EdgeCommand.StartLearning}
            disabled={waitingForBoard}
            onPress={startLearning}
          >
            Start Learning
          </Button>
          <Button
            mode="contained"
            loading={pendingCommand === EdgeCommand.NextClass}
            disabled={waitingForBoard}
            onPress={nextClass}
          >
            Next Class
          </Button>
          <Button
            mode="contained"
            buttonColor={Colors.error}
            loading={pendingCommand === EdgeCommand.DeleteClass}
            disabled={waitingForBoard}
            onPress={deleteClass}
          >
            Delete Class
          </Button>
        </View>
      )}
    </>
  );
};

export default EdgeLearningSection;

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 20,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  title: {
    fontFamily: 'Sora',
    fontSize: 15,
    fontWeight: '700',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  note: {
    fontFamily: 'Inter-Regular',
    fontSize: 13,
    color: Colors.text.secondary,
    marginTop: 4,
  },
  buttons: {
    marginTop: 12,
    gap: 10,
  },
});
