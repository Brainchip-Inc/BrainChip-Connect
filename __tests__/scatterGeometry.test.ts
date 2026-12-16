import { AnomalyMapPoint } from '../src/services/ble/bleParser';
import {
  distanceToNearestPointLimits,
  placeWindow,
  SCATTER_VIEW_MARGIN_LIMITS,
  scatterViewBox,
  toViewPx,
} from '../src/services/anomaly/scatterGeometry';

/** 25 points on a 5 by 5 grid 0.2 limits apart, centred on the origin. */
const gridMap = (): AnomalyMapPoint[] => {
  const points: AnomalyMapPoint[] = [];
  for (let row = 0; row < 5; row++) {
    for (let column = 0; column < 5; column++) {
      points.push({ xLimits: (column - 2) * 0.2, yLimits: (row - 2) * 0.2 });
    }
  }
  return points;
};

/** 400 points on a 20 by 20 grid, the size of a full map. */
const fullSizeMap = (): AnomalyMapPoint[] => {
  const points: AnomalyMapPoint[] = [];
  for (let row = 0; row < 20; row++) {
    for (let column = 0; column < 20; column++) {
      points.push({
        xLimits: (column - 9.5) * 0.2,
        yLimits: (row - 9.5) * 0.15,
      });
    }
  }
  return points;
};

describe('the view box', () => {
  it('is the map plus the margin on every side', () => {
    const view = scatterViewBox(gridMap());
    expect(view.centreXLimits).toBeCloseTo(0);
    expect(view.centreYLimits).toBeCloseTo(0);
    expect(view.extentLimits).toBeCloseTo(0.8 + 2 * SCATTER_VIEW_MARGIN_LIMITS);
  });
  it('takes the larger of the width and the height', () => {
    const wide = [
      { xLimits: -2, yLimits: 0 },
      { xLimits: 2, yLimits: 1 },
    ];
    const view = scatterViewBox(wide);
    expect(view.extentLimits).toBeCloseTo(4 + 2 * SCATTER_VIEW_MARGIN_LIMITS);
    expect(view.centreYLimits).toBeCloseTo(0.5);
  });
  it('gives a single point a view of twice the margin', () => {
    const view = scatterViewBox([{ xLimits: 2, yLimits: 3 }]);
    expect(view.extentLimits).toBeCloseTo(2 * SCATTER_VIEW_MARGIN_LIMITS);
    expect(view.centreXLimits).toBe(2);
  });
  it('has a size even with no points', () => {
    expect(scatterViewBox([]).extentLimits).toBeCloseTo(
      2 * SCATTER_VIEW_MARGIN_LIMITS,
    );
  });
});

describe('placing a window', () => {
  it('puts a window inside the limit at its score from its match', () => {
    const map = gridMap();
    const placed = placeWindow(map, 12, 0.5, 0);
    expect(
      Math.hypot(
        placed.xLimits - map[12].xLimits,
        placed.yLimits - map[12].yLimits,
      ),
    ).toBeCloseTo(0.5);
  });
  it.each([0, 0.05, 0.4, 0.99, 1.0])(
    'keeps a window scoring %s inside the zone',
    score => {
      const map = gridMap();
      const placed = placeWindow(map, 7, score, 0);
      expect(
        distanceToNearestPointLimits(map, placed.xLimits, placed.yLimits),
      ).toBeLessThanOrEqual(1);
    },
  );
  it.each([1.01, 1.5, 2.4, 4.5, 9.99])(
    'puts a window scoring %s outside the zone by its score',
    score => {
      const map = gridMap();
      for (const index of [0, 12, 24]) {
        const placed = placeWindow(map, index, score, 0);
        expect(
          distanceToNearestPointLimits(map, placed.xLimits, placed.yLimits),
        ).toBeGreaterThanOrEqual(score - 1e-9);
      }
    },
  );
  it('puts a window over the limit outside the zone on a map far wider than its score', () => {
    const wideMap: AnomalyMapPoint[] = [];
    for (let row = 0; row < 16; row++) {
      for (let column = 0; column < 16; column++) {
        wideMap.push({ xLimits: column * 2 - 15, yLimits: row * 2 - 15 });
      }
    }
    for (const index of [0, 17, 120, 135, 255]) {
      for (const score of [1.01, 1.3, 2.5]) {
        const placed = placeWindow(wideMap, index, score, 0);
        expect(
          distanceToNearestPointLimits(wideMap, placed.xLimits, placed.yLimits),
        ).toBeGreaterThanOrEqual(score - 1e-9);
      }
    }
  });

  it('gives the same answer for the same inputs', () => {
    expect(placeWindow(gridMap(), 3, 1.7, 0.4)).toEqual(
      placeWindow(gridMap(), 3, 1.7, 0.4),
    );
  });
  it('prefers the previous direction between equal choices', () => {
    const lone = [{ xLimits: 0, yLimits: 0 }];
    expect(placeWindow(lone, 0, 0.5, Math.PI / 2).directionRad).toBeCloseTo(
      Math.PI / 2,
    );
    expect(placeWindow(lone, 0, 1.5, Math.PI).directionRad).toBeCloseTo(
      Math.PI,
    );
  });
  it('places a window on coincident points without a non-finite value', () => {
    const same = [
      { xLimits: 0, yLimits: 0 },
      { xLimits: 0, yLimits: 0 },
    ];
    for (const score of [0.3, 1.3]) {
      const placed = placeWindow(same, 1, score, 0);
      expect(Number.isFinite(placed.xLimits)).toBe(true);
      expect(Number.isFinite(placed.yLimits)).toBe(true);
    }
  });
  it('places a far window on a full-size map in bounded work', () => {
    const comparisonCount = { value: 0 };
    const placed = placeWindow(fullSizeMap(), 210, 4.5, 0, comparisonCount);
    expect(
      distanceToNearestPointLimits(
        fullSizeMap(),
        placed.xLimits,
        placed.yLimits,
      ),
    ).toBeGreaterThanOrEqual(4.5 - 1e-9);
    expect(comparisonCount.value).toBeLessThan(400_000);
  });
});

describe('view pixels', () => {
  it('maps the centre of the view to the centre of the square', () => {
    const view = scatterViewBox(gridMap());
    expect(toViewPx(view, 320, 0, 0)).toEqual({
      xPx: 160,
      yPx: 160,
      isPinnedToEdge: false,
    });
  });
  it('pins a far window to the edge of the view', () => {
    const view = scatterViewBox(gridMap());
    expect(toViewPx(view, 320, 9, 0)).toEqual({
      xPx: 312,
      yPx: 160,
      isPinnedToEdge: true,
    });
    expect(toViewPx(view, 320, 0, -9)).toEqual({
      xPx: 160,
      yPx: 8,
      isPinnedToEdge: true,
    });
  });
});
