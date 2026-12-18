import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { useAnomalyResultStore } from '../../app/store/useAnomalyResultStore';

interface AnomalyBannerProps {
  running: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * What anomaly detection is doing, for the card and the dashboard alike.
 *
 * The board scores every 2 s window of sound while the machine runs and reports
 * the median of the recent windows' scores, as percent of the model's
 * threshold. Every state is two lines high, so a result arriving never moves
 * the buttons under the banner.
 *
 * @param running - Whether the board is running anomaly detection.
 * @param style - Layout of the banner within its parent.
 */
const AnomalyBanner = ({ running, style }: AnomalyBannerProps) => {
  const theme = useTheme();
  const result = useAnomalyResultStore(state => state.latestFrame);

  const status = !running
    ? {
        text: 'Anomaly detection is stopped',
        detail: 'Start it to listen to the machine.',
      }
    : result === null
    ? {
        text: 'Listening…',
        detail: 'The first result comes after 2 s of sound.',
      }
    : result.state === 'machine off'
    ? {
        text: 'Machine off',
        detail: 'Nothing is scored while the machine is off.',
      }
    : result.state === 'not scoring'
    ? {
        text: 'Not scoring',
        detail: 'The board could not score the last window.',
      }
    : {
        text: result.state === 'anomaly' ? 'Anomaly' : 'Normal',
        score: `${result.medianScorePercentOfThreshold}% of threshold`,
        detail: `Last window ${result.windowScorePercentOfThreshold}% of threshold`,
      };
  const isAnomaly = running && result?.state === 'anomaly';
  const color = isAnomaly
    ? theme.colors.error
    : running && result !== null
    ? theme.colors.secondary
    : theme.colors.onSurfaceVariant;

  return (
    <View
      style={[
        styles.block,
        isAnomaly && styles.alert,
        { borderColor: isAnomaly ? theme.colors.error : theme.colors.primary },
        style,
      ]}
    >
      <View style={styles.row}>
        <Text style={[styles.value, { color }]}>{status.text}</Text>
        {'score' in status && (
          <Text style={[styles.value, { color }]}>{status.score}</Text>
        )}
      </View>
      <Text style={[styles.detail, { color: theme.colors.onSurfaceVariant }]}>
        {status.detail}
      </Text>
    </View>
  );
};

export default AnomalyBanner;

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
