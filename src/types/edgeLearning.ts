/**
 * The edge learning commands the app can write to the board, one byte each.
 *
 * The firmware treats each value as a button press on the board rather than
 * as an instruction, so what a command does depends on the state the board is
 * in, and one that does not apply is ignored. `ToggleLearningMode` turns edge
 * learning on or off, and the board pauses and resumes inference around it.
 * The other three only mean anything while it is on: `StartLearning` and
 * `NextClass` while it is choosing a class, either of them ending a learning
 * session early, and `ResetAllClasses` while it is choosing. The codes are
 * fixed by `edge_learning_cmd_process` in the AkidaTag firmware.
 */
export enum EdgeCommand {
  ToggleLearningMode = 0,
  StartLearning = 1,
  ResetAllClasses = 2,
  NextClass = 3,
}

/** One class the board can learn on the chip, as the board reports it. */
export interface EdgeLearningClass {
  /** The class's place in the board's list, from 0. */
  index: number;
  /** The label the user gave it, or the board's default such as cls_12. */
  label: string;
  /** Whether the board holds learned data for the class. */
  learned: boolean;
}

/** Where the board is in edge learning: off, choosing a class, or learning it. */
export type EdgeLearningPhase = 'off' | 'selecting' | 'learning';

/** Edge learning on the board, as it last reported it. */
export interface EdgeLearningState {
  phase: EdgeLearningPhase;
  /** The index of the class the next learning session trains. */
  selectedIndex: number;
  /** Empty for a model that cannot learn. */
  classes: EdgeLearningClass[];
}

/** Edge learning before the board has said anything about it. */
export const EDGE_LEARNING_OFF: EdgeLearningState = {
  phase: 'off',
  selectedIndex: 0,
  classes: [],
};

// The board names a class cls_<class id> until the user labels it.
const DEFAULT_EDGE_LABEL_PATTERN = /^cls_\d+$/;

/**
 * Whether a label is still the board's default name for its class.
 *
 * @param label - The label as the board reports it.
 * @returns True for a name such as cls_13.
 */
export const isDefaultEdgeLabel = (label: string): boolean =>
  DEFAULT_EDGE_LABEL_PATTERN.test(label);

/** The longest label the board stores for a class. */
export const EDGE_LABEL_MAX_LENGTH = 16;

// Letters, digits, space, '-' and '_', with no space at either end: anything
// else would break the comma and colon delimited frames the label travels in.
const EDGE_LABEL_PATTERN =
  /^(?:[A-Za-z0-9_-]|[A-Za-z0-9_-][A-Za-z0-9 _-]*[A-Za-z0-9_-])$/;

/**
 * Whether the board will store a label, checked before it is sent.
 *
 * @param label - The label to check; empty asks for the default back.
 * @returns True for an empty label or one the board accepts.
 */
export const isValidEdgeLabel = (label: string): boolean =>
  label === '' ||
  (label.length <= EDGE_LABEL_MAX_LENGTH && EDGE_LABEL_PATTERN.test(label));
