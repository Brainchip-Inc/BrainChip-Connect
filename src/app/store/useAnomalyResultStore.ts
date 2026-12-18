import { create } from 'zustand';
import { AnomalyMap, AnomalyResult } from '../../services/ble/bleParser';
import {
  PlacedWindow,
  placeWindow,
} from '../../services/anomaly/scatterGeometry';

/** How long results can stop before the map counts them as stopped. One comes every 2 s. */
export const ANOMALY_STALE_REPORT_AFTER_MS = 3000;

/** How many windows the trail keeps until the map says how many the tag's median uses. */
export const TRAIL_LENGTH_WITHOUT_A_MAP = 10;

const SCORE_PERCENT_PER_LIMIT = 100;

/** One scored window of the trail the anomaly map draws. */
export interface AnomalyTrailWindow {
  receivedAtMs: number;
  windowScorePercentOfThreshold: number;
  /** The stored points its score was taken over, nearest first. Never empty. */
  nearestReferenceIndices: number[];
  /** Where the window is drawn, null while there is no map or the map lacks its index. */
  placed: PlacedWindow | null;
}

interface AnomalyResultState {
  latestFrame: AnomalyResult | null;
  latestFrameReceivedAtMs: number | null;
  /** The tag's reference map, null until it has arrived. No points means the tag has none. */
  map: AnomalyMap | null;
  /**
   * The windows the tag's label is taken over, oldest first. A new array on
   * every change. It empties when the machine goes off, when a window could not be
   * scored and when results stop for longer than the stale gap, as the tag's
   * own history does.
   */
  trail: AnomalyTrailWindow[];
  acceptFrame: (frame: AnomalyResult, receivedAtMs?: number) => void;
  acceptMap: (map: AnomalyMap) => void;
  forgetMap: () => void;
  reset: () => void;
}

const trailLengthFor = (map: AnomalyMap | null): number =>
  map !== null && map.medianWindowCount > 0
    ? map.medianWindowCount
    : TRAIL_LENGTH_WITHOUT_A_MAP;

const placeOnMap = (
  map: AnomalyMap | null,
  nearestReferenceIndex: number,
  windowScorePercentOfThreshold: number,
  previousDirectionRad: number,
): PlacedWindow | null =>
  map !== null && nearestReferenceIndex < map.points.length
    ? placeWindow(
        map.points,
        nearestReferenceIndex,
        windowScorePercentOfThreshold / SCORE_PERCENT_PER_LIMIT,
        previousDirectionRad,
      )
    : null;

/** The direction the next window carries on from: that of the newest placed window, or 0. */
const directionOfNewestPlaced = (trail: AnomalyTrailWindow[]): number => {
  for (let index = trail.length - 1; index >= 0; index--) {
    const placed = trail[index].placed;
    if (placed !== null) return placed.directionRad;
  }
  return 0;
};

const placeWholeTrail = (
  map: AnomalyMap | null,
  trail: AnomalyTrailWindow[],
): AnomalyTrailWindow[] => {
  const placedTrail: AnomalyTrailWindow[] = [];
  for (const window of trail) {
    placedTrail.push({
      ...window,
      placed: placeOnMap(
        map,
        window.nearestReferenceIndices[0],
        window.windowScorePercentOfThreshold,
        directionOfNewestPlaced(placedTrail),
      ),
    });
  }
  return placedTrail;
};

export const useAnomalyResultStore = create<AnomalyResultState>(set => ({
  latestFrame: null,
  latestFrameReceivedAtMs: null,
  map: null,
  trail: [],

  acceptFrame: (frame, receivedAtMs = Date.now()) =>
    set(state => {
      const windowScore = frame.windowScorePercentOfThreshold;

      const resultsHadStopped =
        state.latestFrameReceivedAtMs !== null &&
        receivedAtMs - state.latestFrameReceivedAtMs >
          ANOMALY_STALE_REPORT_AFTER_MS;
      const keptTrail =
        resultsHadStopped ||
        frame.state === 'machine off' ||
        frame.state === 'not scoring'
          ? []
          : state.trail;
      const nearestReferenceIndices = frame.nearestRows;
      const trail =
        windowScore === null || nearestReferenceIndices.length === 0
          ? keptTrail
          : [
              ...keptTrail,
              {
                receivedAtMs,
                windowScorePercentOfThreshold: windowScore,
                nearestReferenceIndices,
                placed: placeOnMap(
                  state.map,
                  nearestReferenceIndices[0],
                  windowScore,
                  directionOfNewestPlaced(keptTrail),
                ),
              },
            ].slice(-trailLengthFor(state.map));

      return {
        latestFrame: frame,
        latestFrameReceivedAtMs: receivedAtMs,
        trail,
      };
    }),

  acceptMap: map =>
    set(state => ({
      map,
      trail: placeWholeTrail(map, state.trail.slice(-trailLengthFor(map))),
    })),

  forgetMap: () =>
    set(state => ({
      map: null,
      trail: placeWholeTrail(null, state.trail),
    })),

  reset: () =>
    set({
      latestFrame: null,
      latestFrameReceivedAtMs: null,
      map: null,
      trail: [],
    }),
}));
