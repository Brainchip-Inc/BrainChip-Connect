import React from 'react';
import {
  ActivityIndicator,
  Dimensions,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Button, Modal, Portal, Text } from 'react-native-paper';
import { Crosshair, X } from 'lucide-react-native';
import { Colors } from '../../app/theme/theme';
import { useBleCommandStore } from '../../app/store/useBleCommandStore';

const { width, height } = Dimensions.get('window');

/**
 * The dialog that asks the board to calibrate its IMU for fall detection.
 *
 * It opens when the board says, after a fall detection start, that it is not
 * calibrated, and from the dashboard's Calibrate button. The app mounts it
 * once, so it shows over whichever screen is open. It closes itself once the
 * board reports a calibration, and stays open with the reason when one fails.
 */
const CalibrationModal = () => {
  const visible = useBleCommandStore(state => state.calibrationDialogVisible);
  const calibrating = useBleCommandStore(state => state.calibrating);
  const calibrationError = useBleCommandStore(state => state.calibrationError);
  const calibrateImu = useBleCommandStore(state => state.calibrateImu);
  const close = useBleCommandStore(state => state.closeCalibrationDialog);

  return (
    <Portal>
      <Modal
        visible={visible}
        onDismiss={close}
        contentContainerStyle={styles.modalContainer}
        dismissable={!calibrating}
      >
        <View style={styles.backdrop} />

        <View style={styles.modal}>
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <View style={styles.iconBox}>
                <Crosshair size={20} color={Colors.primary} />
              </View>
              <Text style={styles.title}>Calibrate the IMU</Text>
            </View>

            <TouchableOpacity
              onPress={close}
              style={styles.closeBtn}
              disabled={calibrating}
            >
              <X size={18} />
            </TouchableOpacity>
          </View>

          <Text style={styles.subText}>
            Fall detection needs to know which way is down. Lay the board flat
            on a table, top side up, and keep it still while it calibrates,
            which takes about three seconds.
          </Text>

          <View style={styles.actions}>
            <Button
              mode="outlined"
              onPress={close}
              style={styles.cancelBtn}
              disabled={calibrating}
            >
              Not Now
            </Button>

            <Button
              mode="contained"
              onPress={calibrateImu}
              style={styles.startBtn}
              disabled={calibrating}
            >
              {calibrating ? (
                <ActivityIndicator size="small" color={Colors.white} />
              ) : (
                'Calibrate'
              )}
            </Button>
          </View>

          {calibrating && (
            <Text style={styles.hintText}>
              Calibrating… keep the board still.
            </Text>
          )}

          {calibrationError && !calibrating && (
            <Text style={styles.errorText}>{calibrationError}</Text>
          )}
        </View>
      </Modal>
    </Portal>
  );
};

export default CalibrationModal;

const styles = StyleSheet.create({
  modalContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },

  backdrop: {
    position: 'absolute',
    width,
    height,
    backgroundColor: 'rgba(0,0,0,0.45)',
    top: 0,
    left: 0,
  },

  modal: {
    width: '90%',
    backgroundColor: `${Colors.white}`,
    padding: 20,
  },

  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },

  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },

  iconBox: {
    width: 36,
    height: 36,
    backgroundColor: `${Colors.lightWhite}`,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
  },

  closeBtn: {
    padding: 6,
    backgroundColor: `${Colors.background}`,
    borderRadius: 4,
  },

  title: {
    fontFamily: 'Sora',
    fontSize: 18,
    fontWeight: '700',
    color: `${Colors.primary}`,
    flexShrink: 1,
  },

  subText: {
    fontFamily: 'Inter',
    fontSize: 13,
    color: `${Colors.black}`,
    opacity: 0.7,
    lineHeight: 18,
  },

  actions: {
    flexDirection: 'row',
    marginTop: 24,
  },

  cancelBtn: {
    flex: 1,
    borderColor: `${Colors.border.light}`,
    marginRight: 8,
  },

  startBtn: {
    flex: 1,
    backgroundColor: `${Colors.primary}`,
    marginLeft: 8,
  },

  hintText: {
    fontFamily: 'Inter',
    fontSize: 12,
    color: `${Colors.black}`,
    opacity: 0.6,
    marginTop: 12,
    textAlign: 'center',
  },

  errorText: {
    fontFamily: 'Inter',
    fontSize: 13,
    fontWeight: '600',
    color: `${Colors.error}`,
    marginTop: 12,
    textAlign: 'center',
  },
});
