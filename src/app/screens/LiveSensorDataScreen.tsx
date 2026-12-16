import { useNavigation, useRoute } from '@react-navigation/native';
import {
  Accessibility,
  Activity,
  Box,
  Camera,
  ChevronLeft,
  Crosshair,
  Mic,
  PersonStanding,
  Play,
  Square,
} from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  Dimensions,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Button, ProgressBar, Text, useTheme } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Polyline } from 'react-native-svg';
import CameraPreview from '../../components/common/CameraPreview';
import DetectionBanner from '../../components/common/DetectionBanner';
import AnomalyBanner from '../../components/common/AnomalyBanner';
import AnomalyScatter from '../../components/anomaly/AnomalyScatter';
import FallDetectionBanner from '../../components/common/FallDetectionBanner';
import AppControlsSection from '../../components/custom/AppControlsSection';
import BottomNavigationBar from '../../components/custom/BottomNavigationBar';
import DeviceHeader from '../../components/custom/DeviceHeader';
import EdgeLearningSection from '../../components/custom/EdgeLearningSection';
import { RouteName, ROUTES } from '../../types/routes';
import { nameForDevice, useBleStore } from '../store/useBleStore';
import { AppType, useLiveSensorStore } from '../store/useLiveSensorStore';
import { Colors } from '../theme/theme';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootParamList } from '../../../App';
import {
  ImuCalibration,
  selectRunningApp,
  useBleCommandStore,
} from '../store/useBleCommandStore';
import {
  ANOMALY_STALE_REPORT_AFTER_MS,
  useAnomalyResultStore,
} from '../store/useAnomalyResultStore';

const ANOMALY_MAP_REDRAW_INTERVAL_MS = 1000;
const SCREEN_WIDTH = Dimensions.get('window').width;
const CHART_WIDTH = SCREEN_WIDTH - 40 - 32; // margins (20*2) + card padding
const CHART_HEIGHT = 120;

// ─── Reusable Section Row (same as SettingsScreen's SettingRow) ───────────────
const SectionHeader = ({
  icon,
  title,
}: {
  icon: React.ReactNode;
  title: string;
}) => (
  <View style={styles.sectionHeader}>
    {icon}
    <Text style={styles.sectionTitle}>{title}</Text>
  </View>
);

// ─── Line Chart ───────────────────────────────────────────────────────────────
type ChartData = ArrayLike<number>;

// Straight-forward rescale used for the sensor (accel/gyro) charts — assumes a
// small, already-normalized value range and maps evenly across the chart width.
const legacyPoints = (data: ChartData) => {
  const len = data.length;
  if (len < 2) return '';
  const max = 5000;
  const min = 0;
  const range = max - min || 1;
  const out: string[] = [];
  for (let i = 0; i < len; i++) {
    const x = (i / (len - 1)) * CHART_WIDTH;
    const y = CHART_HEIGHT - ((data[i] - min) / range) * CHART_HEIGHT;
    out.push(`${x},${y}`);
  }
  return out.join(' ');
};

// PCM path: dynamic y-range (clamped to a ±2000 minimum span so silence doesn't
// produce a nervous autoscale) with per-pixel min/max downsampling so the
// polyline point count stays bounded even at 2048 samples.
const pcmPoints = (data: ChartData) => {
  const len = data.length;
  if (len < 2) return '';

  let dMin = Infinity;
  let dMax = -Infinity;
  for (let i = 0; i < len; i++) {
    const v = data[i];
    if (v < dMin) dMin = v;
    if (v > dMax) dMax = v;
  }
  const MIN_SPAN = 2000;
  const yTop = Math.max(dMax, MIN_SPAN);
  const yBot = Math.min(dMin, -MIN_SPAN);
  const yRange = yTop - yBot || 1;

  const pixels = Math.max(2, Math.floor(CHART_WIDTH));
  const points: string[] = [];
  for (let p = 0; p < pixels; p++) {
    const startIdx = Math.floor((p / pixels) * len);
    const endIdx = Math.min(len, Math.floor(((p + 1) / pixels) * len));
    if (startIdx >= endIdx) continue;

    let min = Infinity;
    let max = -Infinity;
    for (let i = startIdx; i < endIdx; i++) {
      const v = data[i];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const yMaxPx = CHART_HEIGHT - ((max - yBot) / yRange) * CHART_HEIGHT;
    const yMinPx = CHART_HEIGHT - ((min - yBot) / yRange) * CHART_HEIGHT;
    // Alternate top/bottom per column → zigzag envelope.
    points.push(`${p},${yMaxPx}`, `${p},${yMinPx}`);
  }
  return points.join(' ');
};

const LineChart = ({
  datasets,
  pcm = false,
}: {
  datasets: { data: ChartData; color: string }[];
  pcm?: boolean;
}) => {
  const toPoints = pcm ? pcmPoints : legacyPoints;
  return (
    <View style={styles.chartBox}>
      <Svg width={CHART_WIDTH} height={CHART_HEIGHT}>
        {datasets.map((ds, idx) => (
          <Polyline
            key={idx}
            points={toPoints(ds.data)}
            fill="none"
            stroke={ds.color}
            strokeWidth="2"
          />
        ))}
      </Svg>
    </View>
  );
};

const EMPTY_MIC_DATA = new Array(50).fill(0);

/** How the dashboard words what the app knows of the board's calibration. */
const CALIBRATION_STATUS: Record<ImuCalibration, string> = {
  unknown: 'Not checked on this connection',
  calibrated: 'Calibrated',
  uncalibrated: 'Not calibrated',
};

/**
 * The fall detection dashboard's calibration card: what the board last said
 * about its calibration, and the button that opens the calibration dialog.
 */
const CalibrationCard = () => {
  const calibration = useBleCommandStore(s => s.imuCalibration);
  const openCalibrationDialog = useBleCommandStore(
    s => s.openCalibrationDialog,
  );
  return (
    <View style={styles.chartCard}>
      <View style={styles.calibrationRow}>
        <Text style={styles.calibrationStatus}>
          {CALIBRATION_STATUS[calibration]}
        </Text>
        <Button mode="outlined" compact onPress={openCalibrationDialog}>
          Calibrate
        </Button>
      </View>
      <Text style={styles.calibrationHint}>
        The board calibrates lying still, flat on a table, top side up, and
        keeps its calibration until it restarts or a calibration fails.
      </Text>
    </View>
  );
};

/**
 * The microphone waveform, drawn from the samples the board streams.
 *
 * It reads the samples itself so that each of the roughly seventeen frames a
 * second redraws only this chart: a whole dashboard redrawn per frame keeps
 * the JavaScript thread too busy to show a detection when it arrives.
 */
const MicrophoneChart = () => {
  const isStreaming = useLiveSensorStore(s => s.isStreaming);
  const micWave = useBleCommandStore(s => s.micWave);
  return (
    <LineChart
      pcm
      datasets={[
        { data: isStreaming ? micWave : EMPTY_MIC_DATA, color: '#3B82F6' },
      ]}
    />
  );
};

// ─── Screen ───────────────────────────────────────────────────────────────────
const LiveSensorDataScreen = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootParamList>>();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const route = useRoute<any>();
  const { connectedDevice } = useBleStore();
  const deviceName = connectedDevice?.name ?? 'Unknown Device';
  const boardName = nameForDevice(connectedDevice);

  const [activeRoute, setActiveRoute] = useState<RouteName>(ROUTES.HOME);

  const { appType, title } = route.params as {
    appType: AppType;
    title: string;
  };

  const {
    startStreaming,
    stopStreaming,
    simulateData,
    anomalyScore,
    systemStatus,
    accel,
    gyro,
  } = useLiveSensorStore();

  const isStreaming = useLiveSensorStore(s => s.isStreaming);
  // Detections and preview frames come straight from the BLE command store
  // rather than the 1 Hz simulator: a report shown a second late reads as a
  // report the board never made.
  const cameraPreview = useBleCommandStore(s => s.cameraPreview);
  const latestDetection = useBleCommandStore(s => s.latestDetection);
  const confidence = useBleCommandStore(s => s.confidence);
  const receivedAt = useBleCommandStore(s => s.receivedAt);
  const anomalyMap = useAnomalyResultStore(state => state.map);
  const anomalyTrail = useAnomalyResultStore(state => state.trail);
  const anomalyStateLabel = useAnomalyResultStore(
    state => state.latestFrame?.state ?? null,
  );
  const latestAnomalyFrameReceivedAtMs = useAnomalyResultStore(
    state => state.latestFrameReceivedAtMs,
  );

  const activeApp = useBleCommandStore(state => state.activeApp);
  // Fall and anomaly detection are not keyword spotting, so the keyword
  // spotting state the board reports says nothing about them; their own
  // acknowledged starts do.
  const isInferenceRunning = useBleCommandStore(s =>
    appType === 'fall' || appType === 'anomaly'
      ? selectRunningApp(s) === appType
      : s.isInferenceRunning,
  );
  const appTransition = useBleCommandStore(s => s.appTransition);
  const deployApp = useBleCommandStore(s => s.deployApp);
  const stopApp = useBleCommandStore(s => s.stopApp);
  const isTogglingInference = appTransition !== null;
  // A board that reports its state stops inference for edge learning and
  // decides itself whether to restart it after, so inference waits for edge
  // learning to end. Starting fall or anomaly detection ends edge learning
  // instead.
  const inferenceHeldByLearning = useBleCommandStore(
    s =>
      appType !== 'fall' &&
      appType !== 'anomaly' &&
      s.boardReportsKwsState &&
      s.edgeLearning.phase !== 'off',
  );

  const playColor = inferenceHeldByLearning
    ? Colors.text.disabled
    : Colors.white;

  const handleToggleInference = async () => {
    if (isTogglingInference || inferenceHeldByLearning) return;
    try {
      if (isInferenceRunning) {
        await stopApp(appType);
      } else {
        await deployApp(appType);
      }
    } catch (err) {
      Alert.alert(
        isInferenceRunning ? 'Stop Inference Failed' : 'Start Inference Failed',
        err instanceof Error ? err.message : 'Unknown error',
      );
    }
  };

  const inferenceButtonLabel = () => {
    if (appTransition?.kind === 'starting') return 'Starting…';
    if (appTransition?.kind === 'stopping') return 'Stopping…';
    return isInferenceRunning ? 'Stop Inference' : 'Start Inference';
  };

  // The map's windows go stale with the clock, so it redraws every second even
  // when the tag has stopped sending results.
  const [, setAnomalyMapRedrawCount] = useState(0);
  useEffect(() => {
    if (appType !== 'anomaly') return;
    const redrawIntervalId = setInterval(
      () => setAnomalyMapRedrawCount(count => count + 1),
      ANOMALY_MAP_REDRAW_INTERVAL_MS,
    );
    return () => clearInterval(redrawIntervalId);
  }, [appType]);

  useEffect(() => {
    const interval = setInterval(() => {
      simulateData();
    }, 1000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- simulateData is re-created every render, so adding it would restart the 1s tick on each one
  }, [activeApp]);

  // ─── Detection Card ─────────────────────────────────────────────────────────
  const renderModelOutput = () => {
    if (appType === 'keyword' || appType === 'vision') {
      return (
        <DetectionBanner
          appId={appType}
          label={latestDetection}
          confidence={confidence}
          receivedAt={receivedAt}
          style={styles.detectionBlock}
        />
      );
    }

    if (appType === 'fall') {
      return (
        <FallDetectionBanner
          running={isInferenceRunning}
          style={styles.detectionBlock}
        />
      );
    }

    if (appType === 'anomaly') {
      return (
        <View style={styles.detectionBlock}>
          <AnomalyBanner running={isInferenceRunning} />
        </View>
      );
    }

    if (appType === 'imu') {
      return (
        <View style={[styles.outputCard, styles.anomalyActive]}>
          <Text style={styles.placeholderCenter}>
            Start streaming to see model output
          </Text>
          <Text style={styles.labelMuted}>System Status</Text>

          <View style={styles.keywordRow}>
            <Text style={styles.keywordText}>{systemStatus}</Text>
            <Text style={styles.keywordPercent}>
              {anomalyScore.toFixed(1)}%
            </Text>
          </View>

          <Text style={styles.labelMuted}>Anomaly Score</Text>
          <ProgressBar
            progress={anomalyScore / 100}
            color={Colors.success}
            style={styles.progress}
          />
        </View>
      );
    }

    return null;
  };
  // ─── Sensor Charts ──────────────────────────────────────────────────────────
  const renderSensors = () => {
    // Anomaly detection listens to the microphone too.
    if (appType === 'keyword' || appType === 'anomaly') {
      return (
        <>
          {appType === 'anomaly' && (
            <>
              <SectionHeader
                icon={<Activity size={20} />}
                title="Anomaly Map"
              />
              <AnomalyScatter
                map={anomalyMap}
                trail={anomalyTrail}
                stateLabel={anomalyStateLabel}
                isStale={
                  latestAnomalyFrameReceivedAtMs !== null &&
                  Date.now() - latestAnomalyFrameReceivedAtMs >
                    ANOMALY_STALE_REPORT_AFTER_MS
                }
                mapRequestGaveUp={false}
                sizePx={CHART_WIDTH}
              />
            </>
          )}
          <SectionHeader icon={<Mic size={20} />} title="Microphone" />
          <View style={[styles.chartCard, styles.dashedGrid]}>
            <MicrophoneChart />
          </View>
        </>
      );
    }

    if (appType === 'vision') {
      return (
        <>
          <SectionHeader icon={<Camera size={20} />} title="Camera" />
          <View style={styles.chartCard}>
            <CameraPreview
              frame={cameraPreview}
              streaming={isStreaming}
              deviceName={boardName}
              maxWidth={CHART_WIDTH}
            />
          </View>
        </>
      );
    }

    if (appType === 'fall') {
      return (
        <>
          <SectionHeader icon={<Crosshair size={20} />} title="Calibration" />
          <CalibrationCard />
        </>
      );
    }

    if (appType === 'imu') {
      return (
        <>
          <SectionHeader icon={<Activity size={20} />} title="Accelerometer" />
          <View style={styles.chartCard}>
            <LineChart
              datasets={[
                { data: accel.x, color: '#EF4444' },
                { data: accel.y, color: '#22C55E' },
                { data: accel.z, color: '#3B82F6' },
              ]}
            />
            <View style={styles.legend}>
              {[
                { label: 'X-axis', color: '#EF4444' },
                { label: 'Y-axis', color: '#22C55E' },
                { label: 'Z-axis', color: '#3B82F6' },
              ].map(l => (
                <View key={l.label} style={styles.legendItem}>
                  <View
                    style={[styles.legendDot, { backgroundColor: l.color }]}
                  />
                  <Text style={styles.legendLabel}>{l.label}</Text>
                </View>
              ))}
            </View>
          </View>

          <SectionHeader icon={<Accessibility size={20} />} title="Gyroscope" />
          <View style={styles.chartCard}>
            <LineChart
              datasets={[
                { data: gyro.x, color: '#EF4444' },
                { data: gyro.y, color: '#22C55E' },
                { data: gyro.z, color: '#3B82F6' },
              ]}
            />
            <View style={styles.legend}>
              {[
                { label: 'X-axis', color: '#EF4444' },
                { label: 'Y-axis', color: '#22C55E' },
                { label: 'Z-axis', color: '#3B82F6' },
              ].map(l => (
                <View key={l.label} style={styles.legendItem}>
                  <View
                    style={[styles.legendDot, { backgroundColor: l.color }]}
                  />
                  <Text style={styles.legendLabel}>{l.label}</Text>
                </View>
              ))}
            </View>
          </View>
        </>
      );
    }

    return null;
  };

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.background }]}>
      {/* Same top bar as SettingsScreen */}
      <DeviceHeader deviceName={deviceName} showConnectionStatus={true} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {/* Header — same style as SettingsScreen */}
        <View style={styles.header}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <ChevronLeft size={24} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Application Dashboard</Text>
        </View>

        <View style={styles.container}>
          <View style={styles.subtitleRow}>
            {appType === 'keyword' ? (
              <Mic size={22} />
            ) : appType === 'vision' ? (
              <Box size={22} />
            ) : appType === 'fall' ? (
              <PersonStanding size={22} />
            ) : (
              <Activity size={22} />
            )}
            <Text style={styles.subtitleText}>{title}</Text>
          </View>

          {/* Detection */}
          <View style={styles.modelOutputHeader}>
            <SectionHeader icon={null} title="Detection" />
          </View>
          {renderModelOutput()}

          {/* Sensor charts */}
          {renderSensors()}

          <Button
            mode="contained"
            buttonColor={isInferenceRunning ? Colors.error : undefined}
            onPress={handleToggleInference}
            loading={isTogglingInference}
            disabled={isTogglingInference || inferenceHeldByLearning}
            icon={() =>
              isInferenceRunning ? (
                <Square fill={Colors.white} size={16} color={Colors.white} />
              ) : (
                <Play fill={playColor} size={16} color={playColor} />
              )
            }
            style={{ marginTop: 12 }}
          >
            {inferenceButtonLabel()}
          </Button>

          {/* The board streams no motion data for fall detection. */}
          {appType !== 'fall' && (
            <Button
              mode="outlined"
              onPress={() =>
                isStreaming ? stopStreaming(appType) : startStreaming(appType)
              }
              icon={() =>
                isStreaming ? (
                  <Square size={16} color={Colors.primary} />
                ) : (
                  <Play size={16} color={Colors.primary} />
                )
              }
              style={styles.streamingButton}
            >
              {isStreaming ? 'Stop Streaming' : 'Start Streaming'}
            </Button>
          )}

          <EdgeLearningSection appType={appType} title={title} />

          <AppControlsSection appType={appType} />
        </View>
      </ScrollView>

      {/* Same bottom nav as SettingsScreen */}
      <BottomNavigationBar
        activeRoute={activeRoute}
        onNavigate={route => setActiveRoute(route)}
      />
    </View>
  );
};

export default LiveSensorDataScreen;

const styles = StyleSheet.create({
  root: { flex: 1 },

  // ─── Header (matches SettingsScreen exactly) ────────────────────────────────
  header: {
    flexDirection: 'row',
    paddingTop: 20,
    paddingHorizontal: 20,
    paddingBottom: 16,
    gap: 12,
    alignItems: 'center',
  },
  headerTitle: {
    fontFamily: 'Sora',
    fontSize: 20,
    fontWeight: '700',
  },

  container: {
    paddingHorizontal: 20,
  },

  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  subtitleText: {
    fontFamily: 'Sora',
    fontSize: 18,
    fontWeight: '700',
  },

  // ─── Section headers ────────────────────────────────────────────────────────
  modelOutputHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 10,
    marginTop: 16,
  },
  sectionTitle: {
    fontFamily: 'Sora',
    fontSize: 15,
    fontWeight: '700',
  },

  detectionBlock: {
    marginBottom: 12,
  },

  streamingButton: { marginTop: 8 },

  calibrationRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  calibrationStatus: {
    fontFamily: 'Inter',
    fontSize: 14,
    fontWeight: '600',
  },
  calibrationHint: {
    fontFamily: 'Inter',
    fontSize: 12,
    opacity: 0.6,
    marginTop: 8,
  },

  keywordText: {
    fontFamily: 'Sora',
    fontSize: 24,
    fontWeight: '700',
    color: '#3B82F6', // blue text
  },

  keywordPercent: {
    fontFamily: 'Sora',
    fontSize: 18,
    fontWeight: '700',
    color: Colors.success, // green
  },

  labelMuted: {
    fontFamily: 'Inter',
    fontSize: 13,
    opacity: 0.6,
  },

  // ─── Detection output card (anomaly / imu / vision branches) ────────────────
  outputCard: {
    borderWidth: 1,
    borderColor: Colors.border.light,
    padding: 16,
    backgroundColor: Colors.white,
    marginBottom: 4,
  },
  placeholder: {
    fontFamily: 'Inter',
    opacity: 0.4,
    textAlign: 'center',
    fontStyle: 'italic',
    paddingVertical: 8,
  },
  outputRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  outputLabel: {
    fontFamily: 'Inter',
    fontSize: 13,
    opacity: 0.6,
  },
  outputValue: {
    fontFamily: 'Sora',
    fontSize: 20,
    fontWeight: '700',
  },
  outputPercent: {
    fontFamily: 'Sora',
    fontSize: 14,
    fontWeight: '700',
  },
  progress: {
    height: 6,
    marginTop: 8,
    borderRadius: 0,
  },
  // ─── Chart card (matches SettingRow card style) ──────────────────────────────
  chartCard: {
    borderWidth: 1,
    borderColor: Colors.border.light,
    padding: 16,
    backgroundColor: Colors.white,
    marginBottom: 8,
  },
  chartBox: {
    overflow: 'hidden',
  },
  legend: {
    flexDirection: 'row',
    gap: 16,
    marginTop: 10,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  legendDot: {
    width: 10,
    height: 10,
    borderRadius: 2,
  },
  legendLabel: {
    fontFamily: 'Inter',
    fontSize: 12,
    opacity: 0.7,
  },

  placeholderCenter: {
    fontFamily: 'Inter',
    opacity: 0.4,
    textAlign: 'center',
    fontStyle: 'italic',
    paddingVertical: 10,
  },

  keywordRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },

  keywordActive: {
    borderColor: Colors.primary,
    backgroundColor: '#EFF6FF',
  },

  anomalyActive: {
    borderColor: Colors.success,
    backgroundColor: '#F0FFF4',
  },

  dashedGrid: {
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderStyle: 'dashed',
    padding: 8,
  },
});
