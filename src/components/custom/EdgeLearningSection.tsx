import { Box } from 'lucide-react-native';
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Switch, Text } from 'react-native-paper';
import { useEdgeLearning } from '../../app/hooks/useEdgeLearning';
import { useBleCommandStore } from '../../app/store/useBleCommandStore';
import { AppType } from '../../app/store/useLiveSensorStore';
import { Colors } from '../../app/theme/theme';
import {
  EdgeCommand,
  EdgeLearningClass,
  isDefaultEdgeLabel,
} from '../../types/edgeLearning';
import EdgeLearningClassList from './EdgeLearningClassList';
import EdgeLearningLabelDialog from './EdgeLearningLabelDialog';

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
 * The switch, the classes the board can learn with their labels, and the
 * commands that learn, move between and reset them.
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
    reportsState,
    edgeLearning,
    pendingCommand,
    toggle,
    startLearning,
    nextClass,
    resetAllClasses,
    saveLabel,
  } = useEdgeLearning();
  const [labelTarget, setLabelTarget] = useState<EdgeLearningClass | null>(
    null,
  );

  const learningOn = edgeLearning.phase !== 'off';
  // Only a board that reports its state says when a session is under way;
  // until then every command stays available, as it always has.
  const learningClass = reportsState && edgeLearning.phase === 'learning';
  const waitingForBoard = pendingCommand !== null;
  const selectedClass = reportsState
    ? edgeLearning.classes.find(
        edgeClass => edgeClass.index === edgeLearning.selectedIndex,
      )
    : undefined;

  const note = () => {
    if (!supportsEdgeLearning) {
      return `${title} supports edge learning. To use it, upload the edge learning model from Model Update.`;
    }
    if (waitingForBoard) return `Waiting for ${boardName} to confirm…`;
    if (learningOn) return 'Inference is paused while Edge Learning is on.';
    return `Teach ${boardName} keywords of your own. Inference pauses while Edge Learning is on.`;
  };

  const instruction = () => {
    if (!selectedClass || !learningOn) return null;
    // A default label such as cls_13 is no word to say, so until the user
    // labels the class the hints name the class instead.
    const labelled = !isDefaultEdgeLabel(selectedClass.label);
    if (learningClass) {
      const keyword = labelled
        ? `"${selectedClass.label}"`
        : 'your new keyword';
      return `Say ${keyword} each time ${boardName} asks for it. Stop Learning keeps what it has learned so far.`;
    }
    const lesson = labelled
      ? `${boardName} "${selectedClass.label}"`
      : `Class ${selectedClass.index + 1} a new keyword`;
    return `Tap Start Learning to teach ${lesson}, or Next Class to pick another.`;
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
      {reportsState && edgeLearning.classes.length > 0 && (
        <EdgeLearningClassList
          edgeLearning={edgeLearning}
          editable={!waitingForBoard}
          onEditLabel={setLabelTarget}
        />
      )}
      {learningOn && (
        <>
          {instruction() && (
            <Text style={styles.instruction}>{instruction()}</Text>
          )}
          <View style={styles.buttons}>
            <Button
              mode="contained"
              loading={pendingCommand === EdgeCommand.StartLearning}
              disabled={waitingForBoard}
              onPress={startLearning}
            >
              {learningClass ? 'Stop Learning' : 'Start Learning'}
            </Button>
            <Button
              mode="outlined"
              loading={pendingCommand === EdgeCommand.NextClass}
              disabled={waitingForBoard || learningClass}
              onPress={nextClass}
            >
              Next Class
            </Button>
            <Button
              mode="outlined"
              textColor={Colors.error}
              style={!(waitingForBoard || learningClass) && styles.resetButton}
              loading={pendingCommand === EdgeCommand.ResetAllClasses}
              disabled={waitingForBoard || learningClass}
              onPress={resetAllClasses}
            >
              Reset All Classes
            </Button>
          </View>
          <Text style={styles.note}>
            Classes can only be reset together: Reset All Classes forgets every
            learned class and puts every label back to its default.
          </Text>
        </>
      )}
      <EdgeLearningLabelDialog
        edgeClass={labelTarget}
        onClose={() => setLabelTarget(null)}
        onSave={label => saveLabel(labelTarget?.index ?? 0, label)}
      />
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
  instruction: {
    fontFamily: 'Inter',
    fontSize: 13,
    fontWeight: '600',
    color: Colors.primary,
    marginTop: 10,
  },
  buttons: {
    marginTop: 12,
    gap: 10,
  },
  resetButton: {
    borderColor: Colors.error,
  },
});
