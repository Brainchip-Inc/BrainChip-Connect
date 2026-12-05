import {
  EdgeLearningClass,
  EdgeLearningPhase,
  EdgeLearningState,
} from '../../types/edgeLearning';

/**
 * The board's keyword spotting state report (command 15): whether inference
 * runs, and where edge learning is.
 */
export interface KwsStateReport {
  inferenceRunning: boolean;
  edgeLearning: EdgeLearningState;
}

/** The board's answer to a label it was asked to store. */
export type EdgeLabelReply =
  | { index: number; ok: true }
  | { index: number; ok: false; reason: string };

const PHASES: Record<string, EdgeLearningPhase> = {
  '0': 'off',
  '1': 'selecting',
  '2': 'learning',
};

const FLAGS: Record<string, boolean> = { '0': false, '1': true };

// The firmware refuses edge learning for a model declaring more classes than
// its learned-class mask holds.
const MAX_CLASSES = 32;

/**
 * Read a whole number field, refusing anything else.
 *
 * @param field - The field as the board sent it.
 * @returns The number, or null when the field is not a whole number.
 */
const wholeNumber = (field: string | undefined): number | null =>
  field !== undefined && /^\d+$/.test(field) ? Number(field) : null;

/**
 * Parse a state report from its joined frames:
 * `<inference>,<edge>,<selected>,<count>,` then `<index>,<learned>,<label>,`
 * for each class.
 *
 * @param data - The report's data, its frames joined.
 * @returns The report, or null when any field is missing or out of range.
 */
export const parseKwsStateReport = (data: string): KwsStateReport | null => {
  const fields = data.split(',');
  const inferenceRunning = FLAGS[fields[0]];
  const phase = PHASES[fields[1]];
  const selectedIndex = wholeNumber(fields[2]);
  const count = wholeNumber(fields[3]);
  if (
    inferenceRunning === undefined ||
    phase === undefined ||
    selectedIndex === null ||
    count === null ||
    count > MAX_CLASSES ||
    fields.length < 4 + count * 3
  ) {
    return null;
  }

  const classes: EdgeLearningClass[] = [];
  for (let i = 0; i < count; i++) {
    const [indexField, learnedField, label] = fields.slice(4 + i * 3);
    const index = wholeNumber(indexField);
    const learned = FLAGS[learnedField];
    if (index === null || learned === undefined) {
      return null;
    }
    classes.push({ index, learned, label });
  }

  return {
    inferenceRunning,
    edgeLearning: { phase, selectedIndex, classes },
  };
};

/**
 * Parse the board's answer to a label: `LABEL:<index>:OK` or
 * `LABEL:<index>:ERR:<reason>`.
 *
 * @param data - The reply's data.
 * @returns The answer, or null when the data is not a label reply.
 */
export const parseEdgeLabelReply = (data: string): EdgeLabelReply | null => {
  const [tag, indexField, status, reason] = data.split(':');
  const index = wholeNumber(indexField);
  if (tag !== 'LABEL' || index === null) {
    return null;
  }
  if (status === 'OK') {
    return { index, ok: true };
  }
  if (status === 'ERR') {
    return { index, ok: false, reason: reason ?? '' };
  }
  return null;
};
