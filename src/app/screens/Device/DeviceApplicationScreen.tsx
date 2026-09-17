import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  BatteryMedium,
  BatteryWarning,
  Cpu,
  Eye,
  LayoutDashboard,
  Mic,
} from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Button, Text, useTheme } from 'react-native-paper';
import { RootParamList } from '../../../../App';
import CalibrationModal from '../../../components/common/CalibrationModal';
import DetectionBanner from '../../../components/common/DetectionBanner';
import DeviceInfoModal from '../../../components/common/DeviceInfoModal';
import BottomNavigationBar from '../../../components/custom/BottomNavigationBar';
import DeviceHeader from '../../../components/custom/DeviceHeader';
import { AppsList } from '../../../services/ble/bleParser';
import { BatteryStateStrings } from '../../../types/batteryStateEnum';
import { RouteName, ROUTES } from '../../../types/routes';
import {
  AppTransition,
  useBleCommandStore,
} from '../../store/useBleCommandStore';
import { useBleStore } from '../../store/useBleStore';
import { AppType } from '../../store/useLiveSensorStore';
import { Colors } from '../../theme/theme';
import { formatInputShape } from '../../utils/formatInputShape';

type DeviceApplicationsRouteProp = RouteProp<
  RootParamList,
  'DeviceApplications'
>;
type NavigationProp = NativeStackNavigationProp<RootParamList>;

const APP_ICON_MAP: Record<string, typeof Cpu> = {
  keyword: Mic,
  anomaly: Activity,
  vision: Eye,
  imu: AlertTriangle,
};

/** How an application card titles the class labels its board reports. */
type ClassLabelField = {
  heading: string;
  formatLabel: (label: string) => string;
};

/**
 * Capitalize the first letter of a class label the board sends in lowercase.
 *
 * @param label - The label as the board reported it.
 */
const capitalize = (label: string): string =>
  label.charAt(0).toUpperCase() + label.slice(1);

/** Height of a class label chip, which its heading's line matches. */
const CHIP_HEIGHT = 26;

const KEYWORDS_FIELD: ClassLabelField = {
  heading: 'Keywords',
  formatLabel: label => label,
};

/**
 * Class label fields that differ from keyword spotting's, by application.
 *
 * A vision model reports what it detects rather than words it listens for,
 * so calling its labels keywords misdescribes the demo.
 */
const CLASS_LABEL_FIELDS: Partial<Record<AppType, ClassLabelField>> = {
  vision: {
    heading: 'Label',
    formatLabel: label => `${capitalize(label)} detected`,
  },
  imu: {
    heading: 'Classes',
    formatLabel: label => label,
  },
};

// Fall detection tab: once a "fall" label is reported, keep the alert banner
// up for this long, unless a different label arrives first.
const FALL_ALERT_HOLD_MS = 30_000;

/**
 * The status badge on an application card.
 *
 * A start or stop the board has not yet confirmed is shown as such, because
 * on a board that fits one model a start is a model swap that takes a couple
 * of seconds, and a card that says Inactive for all of it reads as ignored.
 *
 * @param isActive - Whether the board is running this application.
 * @param transition - The unconfirmed change to this application, if any.
 */
const appBadge = (
  isActive: boolean,
  transition: AppTransition['kind'] | null,
): { text: string; tone: 'active' | 'inactive' | 'changing' } => {
  if (transition === 'starting') {
    return { text: '● Starting', tone: 'changing' };
  }
  if (transition === 'stopping') {
    return { text: '● Stopping', tone: 'changing' };
  }
  return isActive
    ? { text: '● Active', tone: 'active' }
    : { text: '● Inactive', tone: 'inactive' };
};

const DeviceApplicationsScreen: React.FC = () => {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const route = useRoute<DeviceApplicationsRouteProp>();
  const navigation = useNavigation<NavigationProp>();
  const {
    batteryLevel,
    batteryLoading,
    batteryError,
    deployApp,
    stopApp,
    latestDetection,
    confidence,
    receivedAt,
    requestAppInfo,
    batteryStateLabel,
    appTransition,
  } = useBleCommandStore();

  const { connectedDevice } = useBleStore();

  const deviceName =
    route.params?.deviceName ?? connectedDevice?.name ?? 'Unknown Device';

  const deviceId = route.params?.deviceId ?? connectedDevice?.id ?? null;

  const [activeRoute, setActiveRoute] = useState<RouteName>(ROUTES.HOME);
  const [infoAppId, setInfoAppId] = useState<string | null>(null);

  const spacing = width < 375 ? 12 : 16;

  const [showDeviceInfo, setShowDeviceInfo] = useState(false);

  const activeApp = useBleCommandStore(state => state.activeApp);
  const appList = useBleCommandStore(state => state.appsList);

  // IMU (Fall Detection) calibration popup.
  // Show the popup when Fall Detection is active and the firmware
  // says calibration is required.
  // The dismissed flag only prevents the popup from reopening after
  // the user closes it. It is reset when the active app changes, so
  // the popup can appear again when Fall Detection is started again.
  const calibrationRequired = useBleCommandStore(
    state => state.calibrationRequired,
  );
  const [calibrationDismissed, setCalibrationDismissed] = useState(false);

  useEffect(() => {
    setCalibrationDismissed(false);
  }, [activeApp]);

  const showCalibrationModal =
    activeApp === 'imu' && calibrationRequired && !calibrationDismissed;

  // Keep the fall detection state based on the BLE store instead of
  // using a separate local state. This prevents stale fall alerts when
  // the app is stopped or started again. The store resets receivedAt
  // when needed, so the fall state stays in sync with the actual BLE data.
  const liveWord = (latestDetection ?? '').toLowerCase().trim();
  const isFallHeld =
    liveWord === 'fall' &&
    receivedAt !== null &&
    Date.now() - receivedAt.getTime() < FALL_ALERT_HOLD_MS;

  // Re-check the fall state when the hold time expires.
  // This makes sure the UI changes back to "Detecting…" even if
  // there are no new BLE events or other state updates.
  const [, forceFallHoldRecheck] = useState(0);
  useEffect(() => {
    if (!receivedAt) return;
    const msRemaining = receivedAt.getTime() + FALL_ALERT_HOLD_MS - Date.now();
    if (msRemaining <= 0) {
      forceFallHoldRecheck(n => n + 1);
      return;
    }
    const timer = setTimeout(
      () => forceFallHoldRecheck(n => n + 1),
      msRemaining + 50,
    );
    return () => clearTimeout(timer);
  }, [receivedAt]);

  const shouldShowLabel =
    batteryStateLabel &&
    batteryStateLabel !== BatteryStateStrings.NotCharging &&
    batteryStateLabel !== BatteryStateStrings.Unknown;

  const getBatteryStateColors = (batteryStateLabel: string | null) => {
    // Charging state has highest priority
    if (batteryStateLabel === BatteryStateStrings.Charging) {
      return {
        borderColor: `${Colors.border.light}`,
        textColor: `${Colors.success}`,
        iconColor: `${Colors.success}`,
      };
    }

    if (batteryStateLabel === BatteryStateStrings.Warning) {
      return {
        borderColor: `${Colors.border.light}`,
        textColor: `${Colors.warning}`,
        iconColor: `${Colors.warning}`,
      };
    }

    if (batteryStateLabel === BatteryStateStrings.Fault) {
      return {
        borderColor: `${Colors.border.light}`,
        textColor: `${Colors.error}`,
        iconColor: `${Colors.error}`,
      };
    }

    return {
      borderColor: `${Colors.border.light}`,
      textColor: undefined,
      iconColor: undefined,
    };
  };

  const getProgressBarColor = (
    batteryLevel: string | undefined | null,
  ): string => {
    const parsed = Number(batteryLevel);

    if (!batteryLevel || Number.isNaN(parsed)) {
      return Colors.veryLightGrey;
    }

    if (parsed <= 20) return Colors.error;
    if (parsed <= 50) return Colors.warning;
    return Colors.success;
  };

  const handleDeploy = async (app: AppsList) => {
    if (!deviceId) {
      Alert.alert('Error', 'Device not connected');
      return;
    }
    if (appTransition) return;

    try {
      await deployApp(app.id);
    } catch (error) {
      if (__DEV__) console.error('Deploy error:', error);
      Alert.alert('Error', 'Failed to deploy application');
    }
  };

  const handleStop = async (app: AppsList) => {
    if (!deviceId || appTransition) return;

    try {
      await stopApp(app.id);
    } catch (error: any) {
      if (__DEV__) console.error('Stop error:', error);
      Alert.alert('Error', 'Failed to stop application');
    }
  };

  const navigateToLiveSensor = (app: AppsList) => {
    navigation.navigate('LiveSensorData', {
      appType: app.id,
      title: app.name,
    });
  };

  const getAppInfo = (appId: string | null) => {
    setInfoAppId(appId);
    if (appId) {
      requestAppInfo(appId);
    }
  };

  const renderAppCard = (app: AppsList) => {
    const isActive = activeApp === app.id;
    const isInfoVisible = infoAppId === app.id;
    const transition =
      appTransition?.appId === app.id ? appTransition.kind : null;
    const badge = appBadge(isActive, transition);
    const classLabelField = CLASS_LABEL_FIELDS[app.id] ?? KEYWORDS_FIELD;
    const badgeColor = {
      active: theme.colors.secondary,
      inactive: theme.colors.error,
      changing: theme.colors.primary,
    }[badge.tone];
    // Only one application runs at a time, so while the board is changing
    // one, every card waits for its answer.
    const buttonsBusy = appTransition !== null;
    const buttonLabelColor = buttonsBusy
      ? theme.colors.onSurfaceDisabled
      : theme.colors.surface;

    return (
      <View
        key={app.id}
        style={[
          styles.appCard,
          {
            backgroundColor: theme.colors.surface,
            borderColor: isActive ? theme.colors.primary : Colors.border.light,
          },
        ]}
      >
        {/* Header */}
        <View style={styles.appHeader}>
          <View style={[styles.iconBox, { borderColor: theme.colors.outline }]}>
            {(() => {
              const AppIcon = APP_ICON_MAP[app.id] ?? Cpu;
              return <AppIcon size={18} color={theme.colors.primary} />;
            })()}
          </View>
          <View style={{ flex: 1 }}>
            <View style={styles.titleRow}>
              <Text variant="titleMedium">{app.name}</Text>
              <Text style={[styles.activeBadge, { color: badgeColor }]}>
                {badge.text}
              </Text>
            </View>
            <Text
              style={{
                ...styles.appDesc,
                color: theme.colors.onSurfaceVariant,
              }}
            >
              {app.description}
            </Text>

            {isInfoVisible && (
              <View style={styles.infoBlock}>
                {[
                  ['Model Name', app.modelName],
                  ['Input Shape', formatInputShape(app.inputShape)],
                  ['Classes', app.noOfClasses],
                ].map(([label, value]) => (
                  <View key={label} style={styles.infoRow}>
                    <Text
                      style={[styles.bullet, { color: theme.colors.primary }]}
                    >
                      ✱
                    </Text>
                    <Text
                      style={[
                        styles.infoText,
                        { color: theme.colors.onSurface },
                      ]}
                    >
                      <Text style={styles.label}>{label}:</Text> {value}
                    </Text>
                  </View>
                ))}

                <View style={[styles.infoRow, styles.classLabelRow]}>
                  <Text
                    style={[
                      styles.bullet,
                      styles.classLabelText,
                      { color: theme.colors.primary },
                    ]}
                  >
                    ✱
                  </Text>
                  <View style={styles.classLabelLine}>
                    <Text
                      style={[
                        styles.infoText,
                        styles.classLabelText,
                        { color: theme.colors.onSurface },
                      ]}
                    >
                      <Text style={styles.label}>
                        {classLabelField.heading}:
                      </Text>
                    </Text>
                    {app.keywords?.length ? (
                      app.keywords.map(kw => (
                        <View
                          key={kw}
                          style={[
                            styles.chip,
                            {
                              borderColor: theme.colors.primary,
                              backgroundColor: 'rgba(0,97,237,0.03)',
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              { color: theme.colors.primary },
                            ]}
                          >
                            {classLabelField.formatLabel(kw)}
                          </Text>
                        </View>
                      ))
                    ) : (
                      <Text
                        style={[
                          styles.infoText,
                          styles.classLabelText,
                          { color: theme.colors.onSurfaceVariant },
                        ]}
                      >
                        -
                      </Text>
                    )}
                  </View>
                </View>
              </View>
            )}
          </View>
        </View>

        {/* Active Block */}
        {isActive &&
          app.id === 'imu' &&
          (() => {
            // Fall detection states:
            // - No fall detected -> "Detecting…"
            // - Fall detected -> show "⚠ Fall Detected" with confidence
            // - Keep the alert visible for FALL_ALERT_HOLD_MS
            // - A new fall updates the confidence and restarts the timer
            // - When the timer expires, return to "Detecting…"
            const isFallDetected = isFallHeld;
            const displayedConfidence = confidence;

            return (
              <View
                style={[
                  styles.fallBlock,
                  {
                    borderColor: isFallDetected
                      ? theme.colors.error
                      : theme.colors.primary,
                    backgroundColor: isFallDetected
                      ? 'rgba(239,68,68,0.08)'
                      : 'rgba(0,97,237,0.05)',
                  },
                ]}
              >
                <View style={styles.activeRow}>
                  <Text
                    style={[
                      styles.activeValue,
                      {
                        color: isFallDetected
                          ? theme.colors.error
                          : Colors.success,
                      },
                    ]}
                  >
                    {isFallDetected ? '⚠ Fall Detected' : 'Detecting…'}
                  </Text>
                  {isFallDetected && (
                    <Text
                      style={[
                        styles.activePercent,
                        { color: theme.colors.secondary },
                      ]}
                    >
                      {displayedConfidence ?? 0}% Confidence
                    </Text>
                  )}
                </View>
              </View>
            );
          })()}
        {isActive && app.id !== 'imu' && (
          <DetectionBanner
            appId={app.id}
            label={latestDetection}
            confidence={confidence}
            receivedAt={receivedAt}
            style={styles.activeBlock}
          />
        )}

        {/* Action Buttons */}
        <View style={[styles.actionRow, { marginTop: spacing }]}>
          <Button
            mode="outlined"
            style={{ flex: 1, borderColor: theme.colors.primary }}
            onPress={() => getAppInfo(isInfoVisible ? null : app.id)}
          >
            <Text
              variant="labelSmall"
              style={{
                color: theme.colors.primary,
              }}
            >
              {isInfoVisible ? 'Less Information' : 'More Information'}
            </Text>
          </Button>

          {!isActive ? (
            <Button
              mode="contained"
              style={{ flex: 1 }}
              onPress={() => handleDeploy(app)}
              loading={transition === 'starting'}
              disabled={buttonsBusy}
            >
              <Text variant="labelSmall" style={{ color: buttonLabelColor }}>
                {transition === 'starting' ? 'Starting…' : 'Run Application'}
              </Text>
            </Button>
          ) : (
            <Button
              mode="contained"
              buttonColor={theme.colors.error}
              style={{ flex: 1 }}
              onPress={() => handleStop(app)}
              loading={transition === 'stopping'}
              disabled={buttonsBusy}
            >
              <Text variant="labelSmall" style={{ color: buttonLabelColor }}>
                {transition === 'stopping' ? 'Stopping…' : 'Stop Application'}
              </Text>
            </Button>
          )}
        </View>

        {isActive && (
          <Button
            mode="contained"
            style={{ marginTop: spacing }}
            icon={() => <LayoutDashboard size={16} color={Colors.white} />}
            onPress={() => navigateToLiveSensor(app)}
          >
            Application Dashboard
          </Button>
        )}
      </View>
    );
  };

  const { borderColor, textColor, iconColor } =
    getBatteryStateColors(batteryStateLabel);

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.background }]}>
      {/* Header */}
      <DeviceHeader
        deviceName={deviceName}
        showConnectionStatus={true}
        onDeviceInfoPress={() => setShowDeviceInfo(true)}
      />

      <View style={styles.content}>
        {/* Title - FIXED */}
        <Text style={[styles.title, { color: theme.colors.onBackground }]}>
          Select the Application
        </Text>

        {/* Scrollable App Cards ONLY */}
        <View style={styles.scrollSection}>
          <ScrollView
            style={{ flex: 1 }}
            showsVerticalScrollIndicator={true}
            contentContainerStyle={{ gap: 12 }}
          >
            {appList.map(app => renderAppCard(app))}
          </ScrollView>
        </View>

        {/* Device Status - FIXED at bottom */}
        <Text style={styles.statusTitle}>Device Status</Text>
        {batteryError ? (
          <View
            style={[
              styles.statusCard,
              {
                borderColor: theme.colors.error,
                backgroundColor: `${Colors.lightWhite}`,
              },
            ]}
          >
            <Text style={{ color: theme.colors.error }}>
              ⚠ {batteryError}. Please check your device connection.
            </Text>
          </View>
        ) : batteryLoading ? (
          <View style={styles.statusCard}>
            <Text style={{ color: theme.colors.onSurfaceVariant }}>
              Loading battery information…
            </Text>
          </View>
        ) : batteryLevel ? (
          <View style={[styles.statusCard, { borderColor }]}>
            <View style={styles.statusRow}>
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
              >
                <BatteryMedium size={18} />
                <Text style={styles.statusLabel}>Battery</Text>
              </View>

              <Text
                style={{
                  fontWeight: '700',
                  color: getProgressBarColor(batteryLevel),
                }}
              >
                {batteryLevel}%
              </Text>
            </View>

            <View style={styles.progressContainer}>
              <View
                style={[
                  styles.progressFill,
                  {
                    backgroundColor: getProgressBarColor(batteryLevel),
                  },
                ]}
              />
            </View>

            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                marginTop: 8,
              }}
            >
              <Text variant="labelMedium" style={{ fontWeight: '600' }}>
                {deviceName}:{' '}
              </Text>
              <Text variant="labelSmall" style={{ color: Colors.success }}>
                Connected
              </Text>

              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  marginLeft: 'auto',
                }}
              >
                {batteryStateLabel === BatteryStateStrings.Charging ? (
                  <BatteryCharging size={16} color={iconColor} />
                ) : batteryStateLabel === BatteryStateStrings.Warning ? (
                  <BatteryWarning size={16} color={iconColor} />
                ) : batteryStateLabel === BatteryStateStrings.Fault ? (
                  <BatteryWarning size={16} color={iconColor} />
                ) : null}

                {shouldShowLabel ? (
                  <Text
                    style={{
                      marginLeft: 6,
                      fontWeight: '600',
                      color: textColor,
                    }}
                  >
                    {batteryStateLabel}
                  </Text>
                ) : null}
              </View>
            </View>
          </View>
        ) : null}
      </View>

      <DeviceInfoModal
        visible={showDeviceInfo}
        onClose={() => setShowDeviceInfo(false)}
        deviceName={deviceName}
      />
      <CalibrationModal
        visible={showCalibrationModal}
        onDismiss={() => setCalibrationDismissed(true)}
      />
      {/* Bottom Navigation */}
      <BottomNavigationBar
        activeRoute={activeRoute}
        onNavigate={route => setActiveRoute(route)}
        notificationCount={0}
      />
    </View>
  );
};

export default DeviceApplicationsScreen;

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: {
    flex: 1,
    paddingHorizontal: 20,
  },
  title: {
    fontFamily: 'Sora',
    fontSize: 24,
    fontWeight: '700',
    lineHeight: 31,
    paddingTop: 20,
    paddingBottom: 16,
  },
  scrollSection: {
    flex: 1,
    position: 'relative',
    borderWidth: 1,
    borderColor: `${Colors.border.light}`,
    backgroundColor: `${Colors.background}`,
  },
  appCard: { padding: 15, borderWidth: 1 },
  appHeader: { flexDirection: 'row', gap: 16 },
  iconBox: {
    width: 48,
    height: 48,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  appDesc: { fontSize: 13, lineHeight: 20, fontWeight: '400', marginTop: 4 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  activeBadge: { fontSize: 12, fontWeight: '600' },
  activeBlock: { marginTop: 12 },
  fallBlock: { marginTop: 12, padding: 12, borderWidth: 1 },
  activeRow: { flexDirection: 'row', justifyContent: 'space-between' },
  activeValue: { fontSize: 12, fontWeight: '600' },
  activePercent: { fontSize: 12, fontWeight: '600' },
  infoBlock: { marginTop: 12 },
  infoRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  bullet: { fontSize: 12, marginRight: 8 },
  infoText: { fontSize: 13 },
  label: { fontWeight: '700' },
  classLabelRow: { alignItems: 'flex-start' },
  classLabelLine: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  classLabelText: { lineHeight: CHIP_HEIGHT },
  chip: {
    height: CHIP_HEIGHT,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, fontWeight: '500' },
  progress: {
    height: 8,
    marginBottom: 6,
  },
  statusTitle: {
    fontFamily: 'Sora',
    fontSize: 14,
    fontWeight: '700',
    marginTop: 12,
    marginBottom: 8,
  },

  statusCard: {
    padding: 12,
    borderWidth: 1,
    borderColor: `${Colors.border.light}`,
    backgroundColor: `${Colors.white}`,
    marginBottom: 12,
  },

  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },

  statusLabel: {
    fontFamily: 'Sora',
    fontSize: 13,
    fontWeight: '700',
    color: `${Colors.black}`,
  },

  statusValue: {
    fontFamily: 'Inter',
    fontSize: 13,
    fontWeight: '700',
    color: `${Colors.black}`,
  },

  statusSub: {
    fontSize: 12,
    color: `${Colors.black}`,
    fontWeight: 400,
    marginTop: 2,
  },

  progressContainer: {
    height: 10,
    width: '100%',
    backgroundColor: '#eee',
    borderRadius: 10,
    overflow: 'hidden',
    marginTop: 10,
  },

  progressFill: {
    height: '100%',
    borderRadius: 10,
  },
});
