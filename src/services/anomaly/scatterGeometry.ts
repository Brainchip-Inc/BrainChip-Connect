// scatterGeometry.ts
//
// Where things go on the anomaly map. Every length here is in limits: one limit
// is the distance at which a window's score reads 1.00, and the map's stored
// points are laid out to that scale.
//
// A scored window is not projected onto the map. The tag reports two measured
// things, which stored point the window was closest to and how far away it was,
// and the window is drawn from those:
//   - inside the limit, at its score's distance from its matched point;
//   - outside the limit, far enough out that no stored point on the map is
//     nearer than its score says, so a window is outside the shaded zone
//     exactly when its score is over 1.
// The direction is a drawing choice, taken from 72 candidates.

import { AnomalyMapPoint } from '../ble/bleParser';

/** Room around the map for windows that score outside the zone. */
export const SCATTER_VIEW_MARGIN_LIMITS = 1.9;
const VIEW_EDGE_INSET_PX = 8;

const DIRECTION_COUNT = 72;
/** Per radian turned from the previous window's direction, so the dot does not jump sides. */
const TURN_PENALTY_LIMITS_PER_RAD = 0.02;
const SMALLEST_OUTWARD_STEP_LIMITS = 0.04;
const SCORE_AT_THE_LIMIT = 1;

export interface ScatterViewBox {
  centreXLimits: number;
  centreYLimits: number;
  /** Width and height of the square view. */
  extentLimits: number;
}

export interface PlacedWindow {
  xLimits: number;
  yLimits: number;
  /** The direction from the matched point, kept for the next window's placement. */
  directionRad: number;
}

/** Counts point comparisons, for the test that bounds the work of one placement. */
export interface ComparisonCount {
  value: number;
}

export const scatterViewBox = (points: AnomalyMapPoint[]): ScatterViewBox => {
  if (points.length === 0) {
    return {
      centreXLimits: 0,
      centreYLimits: 0,
      extentLimits: 2 * SCATTER_VIEW_MARGIN_LIMITS,
    };
  }
  let lowestX = Infinity;
  let highestX = -Infinity;
  let lowestY = Infinity;
  let highestY = -Infinity;
  for (const point of points) {
    lowestX = Math.min(lowestX, point.xLimits);
    highestX = Math.max(highestX, point.xLimits);
    lowestY = Math.min(lowestY, point.yLimits);
    highestY = Math.max(highestY, point.yLimits);
  }
  return {
    centreXLimits: (lowestX + highestX) / 2,
    centreYLimits: (lowestY + highestY) / 2,
    extentLimits:
      Math.max(highestX - lowestX, highestY - lowestY) +
      2 * SCATTER_VIEW_MARGIN_LIMITS,
  };
};

export const distanceToNearestPointLimits = (
  points: AnomalyMapPoint[],
  xLimits: number,
  yLimits: number,
  comparisonCount?: ComparisonCount,
): number => {
  let smallestSquaredDistance = Infinity;
  for (let pointIndex = 0; pointIndex < points.length; pointIndex++) {
    const deltaX = points[pointIndex].xLimits - xLimits;
    const deltaY = points[pointIndex].yLimits - yLimits;
    const squaredDistance = deltaX * deltaX + deltaY * deltaY;
    if (squaredDistance < smallestSquaredDistance) {
      smallestSquaredDistance = squaredDistance;
    }
  }
  if (comparisonCount) {
    comparisonCount.value += points.length;
  }
  return Math.sqrt(smallestSquaredDistance);
};

const turnBetweenRad = (directionRad: number, otherDirectionRad: number) => {
  const difference = directionRad - otherDirectionRad;
  return Math.abs(Math.atan2(Math.sin(difference), Math.cos(difference)));
};

/**
 * Where to draw a window that was closest to points[nearestReferenceIndex] and
 * scored windowScoreLimits. The same inputs always give the same answer.
 */
export const placeWindow = (
  points: AnomalyMapPoint[],
  nearestReferenceIndex: number,
  windowScoreLimits: number,
  previousDirectionRad: number,
  comparisonCount?: ComparisonCount,
): PlacedWindow => {
  const matchedPoint = points[nearestReferenceIndex];
  const isOutsideTheLimit = windowScoreLimits > SCORE_AT_THE_LIMIT;
  // A position this far from the matched point is at least the score from
  // every stored point, whatever the direction, so every direction's march
  // ends by here having reached the score.
  let furthestPointFromMatchLimits = 0;
  if (isOutsideTheLimit) {
    for (const point of points) {
      furthestPointFromMatchLimits = Math.max(
        furthestPointFromMatchLimits,
        Math.hypot(
          point.xLimits - matchedPoint.xLimits,
          point.yLimits - matchedPoint.yLimits,
        ),
      );
    }
  }
  const furthestReachLimits = furthestPointFromMatchLimits + windowScoreLimits;

  let best: PlacedWindow | null = null;
  let bestMerit = -Infinity;
  let bestReachedItsScore = false;
  for (let step = 0; step < DIRECTION_COUNT; step++) {
    const directionRad = (step * 2 * Math.PI) / DIRECTION_COUNT;
    const directionX = Math.cos(directionRad);
    const directionY = Math.sin(directionRad);

    let reachLimits = windowScoreLimits;
    let xLimits = matchedPoint.xLimits + directionX * reachLimits;
    let yLimits = matchedPoint.yLimits + directionY * reachLimits;
    let clearanceLimits = distanceToNearestPointLimits(
      points,
      xLimits,
      yLimits,
      comparisonCount,
    );
    if (isOutsideTheLimit) {
      // Each step out is at least the shortfall, since one step cannot bring a
      // stored point more than its own length nearer or further.
      while (
        clearanceLimits < windowScoreLimits &&
        reachLimits < furthestReachLimits
      ) {
        reachLimits = Math.min(
          furthestReachLimits,
          reachLimits +
            Math.max(
              SMALLEST_OUTWARD_STEP_LIMITS,
              windowScoreLimits - clearanceLimits,
            ),
        );
        xLimits = matchedPoint.xLimits + directionX * reachLimits;
        yLimits = matchedPoint.yLimits + directionY * reachLimits;
        clearanceLimits = distanceToNearestPointLimits(
          points,
          xLimits,
          yLimits,
          comparisonCount,
        );
      }
    }

    const reachedItsScore =
      !isOutsideTheLimit || clearanceLimits >= windowScoreLimits;
    const merit =
      (isOutsideTheLimit ? -reachLimits : clearanceLimits) -
      TURN_PENALTY_LIMITS_PER_RAD *
        turnBetweenRad(directionRad, previousDirectionRad);
    // A direction that reached the score beats one that was given up, and
    // among equals the first candidate stands.
    if (
      best === null ||
      (reachedItsScore && !bestReachedItsScore) ||
      (reachedItsScore === bestReachedItsScore && merit > bestMerit)
    ) {
      best = { xLimits, yLimits, directionRad };
      bestMerit = merit;
      bestReachedItsScore = reachedItsScore;
    }
  }
  return best as PlacedWindow;
};

/** A position in limits as pixels in a square view, held inside the view's edge. */
export const toViewPx = (
  view: ScatterViewBox,
  sizePx: number,
  xLimits: number,
  yLimits: number,
): { xPx: number; yPx: number; isPinnedToEdge: boolean } => {
  const pxPerLimit = sizePx / view.extentLimits;
  const rawXPx = (xLimits - view.centreXLimits) * pxPerLimit + sizePx / 2;
  const rawYPx = (yLimits - view.centreYLimits) * pxPerLimit + sizePx / 2;
  const hold = (valuePx: number) =>
    Math.max(
      VIEW_EDGE_INSET_PX,
      Math.min(sizePx - VIEW_EDGE_INSET_PX, valuePx),
    );
  const xPx = hold(rawXPx);
  const yPx = hold(rawYPx);
  return { xPx, yPx, isPinnedToEdge: xPx !== rawXPx || yPx !== rawYPx };
};
