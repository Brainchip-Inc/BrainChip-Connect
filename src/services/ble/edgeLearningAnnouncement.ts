import { EDGE_LABEL_MAX_LENGTH, EdgeCommand } from '../../types/edgeLearning';

/** What each edge learning command is called on the control that sends it. */
const COMMAND_LABELS: Record<EdgeCommand, string> = {
  [EdgeCommand.ToggleLearningMode]: 'Edge Learning',
  [EdgeCommand.StartLearning]: 'Start Learning',
  [EdgeCommand.ResetAllClasses]: 'Reset All Classes',
  [EdgeCommand.NextClass]: 'Next Class',
};

/** What stays as it was when the board does not take each command. */
const UNCHANGED_OUTCOMES: Record<EdgeCommand, string> = {
  [EdgeCommand.ToggleLearningMode]: 'Edge Learning stays as it was.',
  [EdgeCommand.StartLearning]: 'Learning has not started.',
  [EdgeCommand.ResetAllClasses]: 'No class was reset.',
  [EdgeCommand.NextClass]: 'The class was not changed.',
};

/**
 * Name an edge learning command the way its control is labelled on screen.
 *
 * @param command - The command to name.
 * @returns The label the user pressed or switched.
 */
export const describeEdgeCommand = (command: EdgeCommand): string =>
  COMMAND_LABELS[command];

/**
 * Put an edge learning command the board did not take into words, saying only
 * what is known: which command, which board, why the app gave up on it, and
 * that nothing on the board has changed as a result.
 *
 * The switch and buttons only change once the board acknowledges a command,
 * so this is also where the user learns that they still show the old state.
 *
 * @param command - The command that failed.
 * @param deviceName - What the board calls itself.
 * @param reason - Why the command failed, as the BLE layer reported it.
 * @returns Title and message for an alert.
 */
export const describeEdgeCommandFailure = (
  command: EdgeCommand,
  deviceName: string,
  reason: string,
): { title: string; message: string } => ({
  title: `No answer from ${deviceName}`,
  message:
    `The ${describeEdgeCommand(command)} command was sent, but your ` +
    `${deviceName} did not confirm it. ${reason} ${UNCHANGED_OUTCOMES[command]}`,
});

/** What a label may contain, as the board accepts it. */
export const EDGE_LABEL_RULE =
  `Use up to ${EDGE_LABEL_MAX_LENGTH} letters, digits, spaces, - or _, ` +
  'with no space at the start or end.';

/** Why the board refused a label, for each reason it gives. */
const LABEL_REFUSALS: Record<string, string> = {
  STATE: 'The model it runs cannot learn, so its classes take no labels.',
  INDEX: 'It has no such class.',
  LEN: EDGE_LABEL_RULE,
  CHARS: EDGE_LABEL_RULE,
  FS: 'It could not save the label. Try again.',
};

/**
 * Put a label the board refused into words.
 *
 * @param reason - The reason the board gave, such as CHARS.
 * @param deviceName - What the board calls itself.
 * @returns A sentence or two for the label dialog.
 */
export const describeLabelRefusal = (
  reason: string,
  deviceName: string,
): string =>
  `Your ${deviceName} did not save the label. ` +
  (LABEL_REFUSALS[reason] ?? `It answered "${reason}".`);
