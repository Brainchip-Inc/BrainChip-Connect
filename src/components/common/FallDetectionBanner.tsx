import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { useBleCommandStore } from '../../app/store/useBleCommandStore';
import { describeAge, useNow } from './DetectionBanner';

/** How long a fall stays on screen after the board reports it. */
export const FALL_ALERT_HOLD_MS = 30000;

/** The class label the board reports a fall under. */
const FALL_LABEL = 'fall';

/**
 * Say whether a fall the board reported is still being shown.
 *
 * @param label - The latest detection label, or the store's placeholder.
 * @param receivedAt - When that detection arrived, or null before the first.
 * @param now - The current time.
 */
export const isFallHeld = (
  label: string | undefined,
  receivedAt: Date | null,
  now: Date,
): boolean =>
  label === FALL_LABEL &&
  receivedAt !== null &&
  now.getTime() - receivedAt.getTime() < FALL_ALERT_HOLD_MS;

interface FallDetectionBannerProps {
  running: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * What fall detection is doing, for the card and the dashboard alike.
 *
 * The board reports a fall once and then says nothing, so a fall stays on
 * screen for a while with its age under it, then the banner goes back to
 * detecting and says how long ago the last fall was. A board that is not
 * calibrated reports nothing, so it says so. Every state is two lines high,
 * so a fall arriving never moves the buttons under the banner.
 *
 * @param running - Whether the board is running fall detection.
 * @param style - Layout of the banner within its parent.
 */
const FallDetectionBanner = ({ running, style }: FallDetectionBannerProps) => {
  const theme = useTheme();
  const label = useBleCommandStore(state => state.latestDetection);
  const confidence = useBleCommandStore(state => state.confidence);
  const receivedAt = useBleCommandStore(state => state.receivedAt);
  const calibration = useBleCommandStore(state => state.imuCalibration);
  const lastFall = label === FALL_LABEL ? receivedAt : null;
  const now = useNow(running && lastFall !== null);

  if (running && lastFall !== null && isFallHeld(label, lastFall, now)) {
    return (
      <View
        style={[
          styles.block,
          styles.alert,
          { borderColor: theme.colors.error },
          style,
        ]}
      >
        <View style={styles.row}>
          <Text style={[styles.value, { color: theme.colors.error }]}>
            Fall detected
          </Text>
          <Text style={[styles.value, { color: theme.colors.error }]}>
            {`${(confidence ?? 0).toFixed(1)}% Confidence`}
          </Text>
        </View>
        <Text style={[styles.detail, { color: theme.colors.onSurfaceVariant }]}>
          {describeAge(lastFall, now)}
        </Text>
      </View>
    );
  }

  const status = !running
    ? {
        text: 'Fall detection is stopped',
        color: theme.colors.onSurfaceVariant,
        detail: 'Start it to watch for falls.',
      }
    : calibration === 'uncalibrated'
    ? {
        text: 'Calibrate the board to start detecting',
        color: theme.colors.onSurfaceVariant,
        detail: 'It reports no falls until it is calibrated.',
      }
    : {
        text: 'Detecting…',
        color: theme.colors.secondary,
        detail:
          lastFall === null
            ? 'No fall detected yet'
            : `Last fall ${describeAge(lastFall, now)}`,
      };

  return (
    <View style={[styles.block, { borderColor: theme.colors.primary }, style]}>
      <Text style={[styles.value, { color: status.color }]}>{status.text}</Text>
      <Text style={[styles.detail, { color: theme.colors.onSurfaceVariant }]}>
        {status.detail}
      </Text>
    </View>
  );
};

export default FallDetectionBanner;

const styles = StyleSheet.create({
  block: {
    padding: 12,
    borderWidth: 1,
    backgroundColor: 'rgba(0,97,237,0.05)',
  },
  alert: { backgroundColor: 'rgba(255,0,78,0.06)' },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  value: { fontSize: 12, fontWeight: '600' },
  detail: { fontSize: 11, marginTop: 4 },
});
