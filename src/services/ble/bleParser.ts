// bleParser.ts

import { AppType } from '../../app/store/useLiveSensorStore';
import { BleCommand } from './bleCommands';
import {
  BINARY_FRAME_MAGIC,
  PREVIEW_COMMAND,
  PreviewChunk,
  parsePreviewChunk,
} from './cameraPreview';
import {
  EdgeLabelReply,
  KwsStateReport,
  parseEdgeLabelReply,
  parseKwsStateReport,
} from './kwsState';

export interface DeviceInfo {
  vendor: string;
  model: string;
  firmware: string;
  hardware: string;
  // Permanent 64-bit hardware serial, 16 lowercase hex characters. It is not
  // advertised, so it only exists once the device-info burst has arrived.
  serial: string;
}
export interface AppsList {
  id: AppType;
  name: string;
  description: string;
  size: string;
  processor: string;
  modelName: string;
  modelVersion: string;
  modelSize: string;
  inputShape: string;
  noOfClasses: string;
  nodes: string;
  powerConsumption: string;
  keywords: string[];
  // Whether the model the board runs for this application can learn new
  // classes on the chip, from the last field of its details reply.
  supportsEdgeLearning: boolean;
}
export interface WavePayload {
  cmd: number;
  seq: number;
  mode: 'envelope' | 'decimation';
  samples: Int16Array;
}

export type ConfigSetReason = 'ID' | 'RANGE' | 'PARSE' | 'NVS' | string;

// Firmware ACK_DONE payload for single-token "done" responses (0xAA = 170).
export const ACK_DONE_TOKEN = '170';

export type AnomalyState = 'pump off' | 'not scoring' | 'normal' | 'anomaly';

/**
 * One window's result from anomaly detection, as command 17 reports it. The
 * scores are percent of the model's threshold: above 100 is unlike normal
 * running. They are null while the pump is off, when nothing is scored, and
 * for a window the board could not score. nearestRows are the stored rows the
 * window score was taken over, nearest first, as indices into the map's points.
 */
export interface AnomalyResult {
  state: AnomalyState;
  medianScorePercentOfThreshold: number | null;
  windowScorePercentOfThreshold: number | null;
  nearestRows: number[];
}

/**
 * The anomaly model's map, as command 18 reports it: one point per stored row,
 * in limits, so a window scoring 100% of the threshold is one unit away.
 * No points means the board has no map to send.
 */
export interface AnomalyMapPoint {
  xLimits: number;
  yLimits: number;
}

export interface AnomalyMap {
  points: AnomalyMapPoint[];
  medianWindowCount: number;
}

const signedInt16 = (littleEndianHex: string): number => {
  const value =
    parseInt(littleEndianHex.slice(0, 2), 16) +
    parseInt(littleEndianHex.slice(2, 4), 16) * 256;
  return value >= 0x8000 ? value - 0x10000 : value;
};

/**
 * Read the joined reply `<points>,<median windows>;<hex>`, 8 hex characters
 * per point: int16 x then y, little-endian, in 1/1024 of the limit. Returns
 * null for anything else, which is also how a reply that lost a frame shows.
 */
export const parseAnomalyMap = (data: string): AnomalyMap | null => {
  const match = /^(\d{1,4}),(\d{1,2});([0-9a-f]*)$/.exec(data.trim());
  if (!match || match[3].length !== Number(match[1]) * 8) return null;
  const points: AnomalyMapPoint[] = [];
  for (let start = 0; start < match[3].length; start += 8) {
    points.push({
      xLimits: signedInt16(match[3].slice(start, start + 4)) / 1024,
      yLimits: signedInt16(match[3].slice(start + 4, start + 8)) / 1024,
    });
  }
  return { points, medianWindowCount: Number(match[2]) };
};

// Reuse: the pump is this demo's machine. Rename the state, and the banner's
// wording, for an idle machine of any kind before a second machine type ships;
// the letter P comes from the firmware, which changes with it.
const ANOMALY_STATES: Record<string, AnomalyState> = {
  P: 'pump off',
  E: 'not scoring',
  N: 'normal',
  A: 'anomaly',
};

/**
 * Read `<P|E>,-,-,-` or `<N|A>,<median>,<window>,<rows>`, the rows joined by
 * `;`. Returns null for anything else.
 */
export const parseAnomalyResult = (data: string): AnomalyResult | null => {
  const [letter, median, window, rows, ...extra] = data.trim().split(',');
  const state = Object.hasOwn(ANOMALY_STATES, letter)
    ? ANOMALY_STATES[letter]
    : undefined;
  if (!state || rows === undefined || extra.length > 0) return null;
  if (state === 'pump off' || state === 'not scoring') {
    return median === '-' && window === '-' && rows === '-'
      ? {
          state,
          medianScorePercentOfThreshold: null,
          windowScorePercentOfThreshold: null,
          nearestRows: [],
        }
      : null;
  }
  const isScore = (field: string) => /^\d{1,3}$/.test(field);
  return isScore(median) && isScore(window) && /^\d{1,5}(;\d{1,5})*$/.test(rows)
    ? {
        state,
        medianScorePercentOfThreshold: Number(median),
        windowScorePercentOfThreshold: Number(window),
        nearestRows: rows.split(';').map(Number),
      }
    : null;
};

export type ParsedResponse =
  | { type: 'BATTERY'; data: string }
  | { type: 'DEVICE_INFO'; data: DeviceInfo }
  | { type: 'RAW'; cmd: BleCommand; data: string }
  | { type: 'DEPLOYSTART'; data: string }
  | { type: 'DEPLOYSTART_ACK' }
  | { type: 'DEPLOYSTART_REFUSED'; reason: string }
  | { type: 'STREAMSTART'; data: string }
  | { type: 'DEPLOYSTOP'; data: string }
  | { type: 'DEPLOYSTOP_ACK' }
  | { type: 'STREAMSTOP'; data: string }
  | { type: 'APPS'; data: string }
  | { type: 'APPS_INFO'; data: string }
  | { type: 'WAVE'; data: WavePayload }
  | { type: 'PREVIEW_CHUNK'; data: PreviewChunk }
  | { type: 'CONFIG_VALUE'; paramId: number; rawValue: string }
  | { type: 'CONFIG_SET_ACK'; paramId: number; ok: true }
  | {
      type: 'CONFIG_SET_ACK';
      paramId: number;
      ok: false;
      reason: ConfigSetReason;
    }
  | { type: 'CONFIG_RESET_ACK' }
  | { type: 'KWS_STATE'; data: KwsStateReport }
  | { type: 'EDGE_LABEL_REPLY'; data: EdgeLabelReply }
  | { type: 'IMU_CALIBRATION'; calibrated: boolean }
  | { type: 'ANOMALY_RESULT'; data: AnomalyResult }
  | { type: 'ANOMALY_MAP'; data: AnomalyMap };

/** The board's calibration state, as command 16 reports it. */
const CALIBRATION_STATES: Record<string, boolean> = { '1': true, '0': false };

// Binary mic-stream frame (first byte 0x42 'B', cmd 0x0C CMD_STREAM_WAVE).
// Envelope mode: 134 bytes, n_samples=64 (32 min/max pairs).
// Fallback mode: 70 bytes,  n_samples=32 (raw int16 samples).
// A camera preview chunk shares the magic byte and is told apart by cmd 0x0D.
const WAVE_CMD = 0x0c;

export const parseBinaryFrame = (buf: Buffer): ParsedResponse | null => {
  if (buf.length < 6 || buf[0] !== BINARY_FRAME_MAGIC) return null;
  const cmd = buf[1];
  if (cmd === PREVIEW_COMMAND) {
    const chunk = parsePreviewChunk(buf);
    return chunk ? { type: 'PREVIEW_CHUNK', data: chunk } : null;
  }
  if (cmd !== WAVE_CMD) return null;

  const seq = buf.readUInt16LE(2);
  const nSamples = buf.readUInt16LE(4);
  const expectedBytes = 6 + nSamples * 2;
  if (buf.length < expectedBytes) return null;

  const mode: 'envelope' | 'decimation' =
    nSamples === 64 ? 'envelope' : 'decimation';

  const samples = new Int16Array(nSamples);
  for (let i = 0; i < nSamples; i++) {
    samples[i] = buf.readInt16LE(6 + i * 2);
  }

  return { type: 'WAVE', data: { cmd, seq, mode, samples } };
};

// Multi-frame buffer (keyed by command enum)
const multiFrameBuffer: Record<number, string[]> = {};

export const parseBleMessage = (raw: string): ParsedResponse | null => {
  if (__DEV__) console.log('buildResponse', raw);
  // Remove CR
  const cleaned = raw.replace('\r', '');

  // Split frame
  const parts = cleaned.split(',');
  if (parts.length < 4) return null;

  const frameType = Number(parts[0]); // 0=SF, 1=START, 2=MID, 3=END

  // Payload = everything after length.
  // Preserve every colon after the first one — CONFIG responses (opcode 4)
  // carry a second colon in their data (e.g. "4:0:550", "4:0:OK", "4:RESET:OK").
  const payload = parts.slice(3).join(',');
  const [cmdStr, ...rest] = payload.split(':');
  const data = rest.join(':');

  const cmd = Number(cmdStr) as BleCommand;

  // CONFIG (opcode 4) frames are self-contained — each frame is one of:
  //   "<id>:<value>"           (value from GET/RESET burst)
  //   "<id>:OK"                (SET ack, success)
  //   "<id>:ERR:<reason>"      (SET ack, failure)
  //   "RESET:OK"               (reset ack)
  // The 6-frame GET/RESET burst uses MF_START/MID/LAST for ordering, but the
  // payloads don't need concatenation — ignore the multi-frame machinery and
  // hand each frame to the builder directly.
  if (cmd === BleCommand.CONFIG) {
    return buildResponse(cmd, data);
  }

  // ---------- SINGLE FRAME ----------
  if (frameType === 0) {
    return buildResponse(cmd, data);
  }

  // ---------- MULTI FRAME ----------=

  // START → begin new message
  if (frameType === 1) {
    multiFrameBuffer[cmd] = [data];
    return null;
  }

  // MID → continue only if started
  if (frameType === 2) {
    if (multiFrameBuffer[cmd]) {
      multiFrameBuffer[cmd].push(data);
    }
    return null;
  }

  // END → finish only if started
  if (frameType === 3) {
    if (!multiFrameBuffer[cmd]) {
      // ❌ END without START → ignore
      return null;
    }

    multiFrameBuffer[cmd].push(data);

    const fullData = multiFrameBuffer[cmd].join('');
    delete multiFrameBuffer[cmd];

    return buildResponse(cmd, fullData);
  }

  // START or MID ? wait for more frames
  return null;
};

// ----------------------------------
// Command-specific response builder
// ----------------------------------
const buildResponse = (cmd: BleCommand, data: string): ParsedResponse => {
  switch (cmd) {
    case BleCommand.BATTERY:
      return {
        type: 'BATTERY',
        data: `${data}`,
      };

    case BleCommand.DEVICE_INFO: {
      // Firmware burst, one value per frame, each frame's payload ending in
      // ',' so the concatenation splits cleanly:
      //   MF_START manufacturer, MF_MID type, MF_MID version,
      //   MF_MID firmware, MF_LAST serial.
      // The serial is the last frame: it is the permanent hardware ID, sent
      // over the connection rather than advertised.
      const [vendor, model, firmware, hardware, serial] = data.split(',');

      return {
        type: 'DEVICE_INFO',
        data: {
          vendor,
          model,
          firmware,
          hardware,
          serial,
        },
      };
    }
    case BleCommand.DEPLOYSTART: {
      // Firmware ≥ new build: "8:170" is the Start-inference ACK (ACK_DONE)
      // and "8:ERR:<reason>" a start it refused. Anything else under opcode 8
      // is a detection.
      if (data.trim() === ACK_DONE_TOKEN) {
        return { type: 'DEPLOYSTART_ACK' };
      }
      const [head, ...reason] = data.trim().split(':');
      if (head === 'ERR') {
        return { type: 'DEPLOYSTART_REFUSED', reason: reason.join(':') };
      }
      return {
        type: 'DEPLOYSTART',
        data: `${data}`,
      };
    }

    case BleCommand.STREAMSTART:
      return {
        type: 'STREAMSTART',
        data: `${data}`,
      };

    case BleCommand.DEPLOYSTOP:
      if (data.trim() === ACK_DONE_TOKEN) {
        return { type: 'DEPLOYSTOP_ACK' };
      }
      return {
        type: 'DEPLOYSTOP',
        data: `${data}`,
      };

    case BleCommand.STREAMSTOP:
      return {
        type: 'STREAMSTOP',
        data: `${data}`,
      };

    case BleCommand.APPS:
      return {
        type: 'APPS',
        data: `${data}`,
      };

    case BleCommand.APPS_INFO:
      return {
        type: 'APPS_INFO',
        data: `${data}`,
      };

    case BleCommand.CONFIG: {
      if (data === 'RESET:OK') {
        return { type: 'CONFIG_RESET_ACK' };
      }
      const [head, mid, ...tail] = data.split(':');
      const paramId = Number(head);
      if (mid === 'OK') {
        return { type: 'CONFIG_SET_ACK', paramId, ok: true };
      }
      if (mid === 'ERR') {
        return {
          type: 'CONFIG_SET_ACK',
          paramId,
          ok: false,
          reason: tail.join(':'),
        };
      }
      return { type: 'CONFIG_VALUE', paramId, rawValue: mid ?? '' };
    }

    case BleCommand.KWS_STATE: {
      // A label reply and a state report share the command; only the reply
      // starts with its tag.
      const reply = parseEdgeLabelReply(data);
      if (reply) {
        return { type: 'EDGE_LABEL_REPLY', data: reply };
      }
      const report = parseKwsStateReport(data);
      return report
        ? { type: 'KWS_STATE', data: report }
        : { type: 'RAW', cmd, data };
    }

    case BleCommand.IMU_CALIBRATE: {
      const calibrated = CALIBRATION_STATES[data.trim()];
      return calibrated === undefined
        ? { type: 'RAW', cmd, data }
        : { type: 'IMU_CALIBRATION', calibrated };
    }

    case BleCommand.ANOMALY_RESULT: {
      const result = parseAnomalyResult(data);
      return result
        ? { type: 'ANOMALY_RESULT', data: result }
        : { type: 'RAW', cmd, data };
    }

    case BleCommand.ANOMALY_MAP: {
      const map = parseAnomalyMap(data);
      return map
        ? { type: 'ANOMALY_MAP', data: map }
        : { type: 'RAW', cmd, data };
    }

    default:
      return {
        type: 'RAW',
        cmd,
        data,
      };
  }
};
