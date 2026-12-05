/**
 * The edge learning commands the app can write to the board, one byte each.
 *
 * The firmware treats each value as a button press on the board rather than
 * as an instruction, so what a command does depends on the state the board is
 * in: `ToggleLearningMode` moves it between inference and class selection in
 * either direction, and the other three only mean anything once it is
 * selecting or learning a class. The codes are fixed by
 * `edge_learning_cmd_process` in the AkidaTag firmware.
 */
export enum EdgeCommand {
  ToggleLearningMode = 0,
  StartLearning = 1,
  DeleteClass = 2,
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
