import { Check, Circle, CircleDot, Pencil } from 'lucide-react-native';
import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from 'react-native-paper';
import { Colors } from '../../app/theme/theme';
import { EdgeLearningClass, EdgeLearningState } from '../../types/edgeLearning';

interface EdgeLearningClassListProps {
  edgeLearning: EdgeLearningState;
  /** Whether labels can be changed, which waits while a command is in flight. */
  editable: boolean;
  onEditLabel: (edgeClass: EdgeLearningClass) => void;
}

/**
 * What the board is doing with one class.
 *
 * @param edgeLearning - What the board last reported.
 * @param index - The class's place in the board's list.
 * @returns A word for the class it is on, or null for the others.
 */
const statusOf = (
  { phase, selectedIndex }: EdgeLearningState,
  index: number,
): string | null => {
  if (phase === 'off' || index !== selectedIndex) return null;
  return phase === 'learning' ? 'Learning now' : 'Selected';
};

/**
 * The classes the board can learn: their labels, which ones it has learned,
 * and, while edge learning is on, which one it is on.
 *
 * @returns A card with one row per class.
 */
const EdgeLearningClassList = ({
  edgeLearning,
  editable,
  onEditLabel,
}: EdgeLearningClassListProps) => {
  const { classes } = edgeLearning;
  const learnedCount = classes.filter(edgeClass => edgeClass.learned).length;

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>Classes</Text>
        <Text style={styles.cardCount}>
          {`${learnedCount} of ${classes.length} learned`}
        </Text>
      </View>
      {classes.map(edgeClass => (
        <ClassRow
          key={edgeClass.index}
          edgeClass={edgeClass}
          status={statusOf(edgeLearning, edgeClass.index)}
          showSelection={edgeLearning.phase !== 'off'}
          editable={editable}
          onEditLabel={onEditLabel}
        />
      ))}
    </View>
  );
};

interface ClassRowProps {
  edgeClass: EdgeLearningClass;
  /** What the board is doing with this class, or null when nothing. */
  status: string | null;
  /** Whether to mark the class the board is on, which it is only while on. */
  showSelection: boolean;
  editable: boolean;
  onEditLabel: (edgeClass: EdgeLearningClass) => void;
}

/**
 * One class: its label, its place in the list, what the board is doing with
 * it, and whether it has been learned.
 *
 * @returns The row.
 */
const ClassRow = ({
  edgeClass,
  status,
  showSelection,
  editable,
  onEditLabel,
}: ClassRowProps) => {
  const selected = status !== null;
  const Marker = selected ? CircleDot : Circle;
  const details = [`Class ${edgeClass.index + 1}`, status]
    .filter(Boolean)
    .join(' · ');

  return (
    <View style={[styles.row, selected && styles.rowSelected]}>
      {showSelection && (
        <Marker
          size={18}
          color={selected ? Colors.primary : Colors.text.disabled}
        />
      )}
      <View style={styles.rowText}>
        <Text style={styles.label} numberOfLines={1}>
          {edgeClass.label}
        </Text>
        <Text
          style={[styles.details, selected && styles.detailsSelected]}
          numberOfLines={1}
        >
          {details}
        </Text>
      </View>
      <View style={[styles.badge, edgeClass.learned && styles.badgeLearned]}>
        {edgeClass.learned && <Check size={12} color={Colors.black} />}
        <Text style={styles.badgeText}>
          {edgeClass.learned ? 'Learned' : 'Empty'}
        </Text>
      </View>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`Label ${edgeClass.label}`}
        disabled={!editable}
        onPress={() => onEditLabel(edgeClass)}
        style={styles.editButton}
      >
        <Pencil
          size={16}
          color={editable ? Colors.text.secondary : Colors.text.disabled}
        />
      </TouchableOpacity>
    </View>
  );
};

export default EdgeLearningClassList;

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderColor: Colors.border.light,
    padding: 16,
    backgroundColor: Colors.white,
    marginTop: 12,
    gap: 8,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardTitle: {
    fontFamily: 'Sora',
    fontSize: 14,
    fontWeight: '700',
  },
  cardCount: {
    fontFamily: 'Inter',
    fontSize: 12,
    color: Colors.text.tertiary,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: Colors.border.light,
    paddingVertical: 10,
    paddingLeft: 12,
    paddingRight: 4,
  },
  rowSelected: {
    borderColor: Colors.primary,
    backgroundColor: '#EFF6FF',
  },
  rowText: {
    flex: 1,
  },
  label: {
    fontFamily: 'Inter',
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  details: {
    fontFamily: 'Inter',
    fontSize: 12,
    color: Colors.text.tertiary,
    marginTop: 2,
  },
  detailsSelected: {
    color: Colors.primary,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: Colors.background,
    borderWidth: 1,
    borderColor: Colors.border.light,
  },
  badgeLearned: {
    backgroundColor: Colors.success,
    borderColor: Colors.success,
  },
  badgeText: {
    fontFamily: 'Inter',
    fontSize: 11,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  editButton: {
    padding: 8,
  },
});
