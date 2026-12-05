import { Pencil, X } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import {
  Keyboard,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Button, Modal, Portal, Text } from 'react-native-paper';
import { Colors } from '../../app/theme/theme';
import { EDGE_LABEL_RULE } from '../../services/ble/edgeLearningAnnouncement';
import {
  EDGE_LABEL_MAX_LENGTH,
  EdgeLearningClass,
  isValidEdgeLabel,
} from '../../types/edgeLearning';

interface EdgeLearningLabelDialogProps {
  /** The class being labelled, or null when the dialog is closed. */
  edgeClass: EdgeLearningClass | null;
  onClose: () => void;
  /**
   * Store a label on the board.
   *
   * @returns Null once it is stored, else what to tell the user.
   */
  onSave: (label: string) => Promise<string | null>;
}

/**
 * Track how much of the screen the keyboard covers.
 *
 * @returns The keyboard's height, 0 while it is hidden.
 */
const useKeyboardHeight = (): number => {
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', event =>
      setHeight(event.endCoordinates.height),
    );
    const hidden = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  return height;
};

/**
 * Ask for the label one edge learning class should carry, check it, and
 * keep the dialog open with the reason when the board does not store it.
 *
 * @returns The dialog, shown while a class is given.
 */
const EdgeLearningLabelDialog = ({
  edgeClass,
  onClose,
  onSave,
}: EdgeLearningLabelDialogProps) => {
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const keyboardHeight = useKeyboardHeight();

  useEffect(() => {
    setDraft(edgeClass?.label ?? '');
    setProblem(null);
  }, [edgeClass]);

  const label = draft.trim();
  const valid = isValidEdgeLabel(label);

  const save = async () => {
    if (!valid || saving) return;
    setSaving(true);
    const refusal = await onSave(label);
    setSaving(false);
    if (refusal) {
      setProblem(refusal);
    } else {
      onClose();
    }
  };

  const message = valid ? problem : EDGE_LABEL_RULE;

  return (
    <Portal>
      <Modal
        visible={edgeClass !== null}
        onDismiss={onClose}
        dismissable={!saving}
        // The dialog is centred on the whole screen, so the keyboard would
        // cover its buttons; centre it in the space above the keyboard instead.
        style={
          keyboardHeight > 0 ? { marginBottom: keyboardHeight } : undefined
        }
        contentContainerStyle={styles.modal}
      >
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <View style={styles.iconBox}>
              <Pencil size={18} color={Colors.primary} />
            </View>
            <Text style={styles.title}>
              Label class {(edgeClass?.index ?? 0) + 1}
            </Text>
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Close"
            disabled={saving}
            onPress={onClose}
            style={styles.closeButton}
          >
            <X size={18} />
          </TouchableOpacity>
        </View>
        <TextInput
          style={[styles.input, message !== null && styles.inputProblem]}
          value={draft}
          onChangeText={text => {
            setDraft(text);
            setProblem(null);
          }}
          maxLength={EDGE_LABEL_MAX_LENGTH}
          autoFocus
          selectTextOnFocus
          autoCorrect={false}
          editable={!saving}
          returnKeyType="done"
          onSubmitEditing={save}
        />
        {message !== null ? (
          <Text style={styles.problem}>{message}</Text>
        ) : (
          <Text style={styles.hint}>
            Shown when your board hears this keyword. Leave it empty to go back
            to the default name.
          </Text>
        )}
        <View style={styles.actions}>
          <Button
            mode="outlined"
            disabled={saving}
            onPress={onClose}
            style={styles.action}
          >
            Cancel
          </Button>
          <Button
            mode="contained"
            loading={saving}
            disabled={saving || !valid}
            onPress={save}
            style={styles.action}
          >
            Save
          </Button>
        </View>
      </Modal>
    </Portal>
  );
};

export default EdgeLearningLabelDialog;

const styles = StyleSheet.create({
  modal: {
    marginHorizontal: '5%',
    backgroundColor: Colors.white,
    padding: 20,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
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
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontFamily: 'Sora',
    fontSize: 18,
    fontWeight: '700',
  },
  closeButton: {
    padding: 6,
    backgroundColor: Colors.background,
  },
  input: {
    borderWidth: 1,
    borderColor: Colors.border.light,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontFamily: 'Inter',
    fontSize: 14,
    color: Colors.text.primary,
  },
  inputProblem: {
    borderColor: Colors.error,
  },
  hint: {
    fontFamily: 'Inter',
    fontSize: 12,
    color: Colors.text.tertiary,
    marginTop: 6,
    lineHeight: 17,
  },
  problem: {
    fontFamily: 'Inter',
    fontSize: 12,
    color: Colors.error,
    marginTop: 6,
    lineHeight: 17,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
  },
  action: {
    flex: 1,
  },
});
