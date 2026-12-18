import { useAnomalyResultStore } from '../src/app/store/useAnomalyResultStore';
import { AnomalyResult } from '../src/services/ble/bleParser';

const T0 = 1_700_000_000_000;
const frame = (
  state: AnomalyResult['state'],
  median: number | null,
  window: number | null,
): AnomalyResult => ({
  state,
  medianScorePercentOfThreshold: median,
  windowScorePercentOfThreshold: window,
  nearestRows: window === null ? [] : [0],
});

beforeEach(() => useAnomalyResultStore.getState().reset());

it('keeps the latest frame and when it arrived', () => {
  useAnomalyResultStore.getState().acceptFrame(frame('normal', 84, 91), T0);
  const state = useAnomalyResultStore.getState();
  expect(state.latestFrame).toEqual(frame('normal', 84, 91));
  expect(state.latestFrameReceivedAtMs).toBe(T0);
});

it('keeps a frame without scores as the latest frame', () => {
  useAnomalyResultStore
    .getState()
    .acceptFrame(frame('machine off', null, null), T0);
  expect(useAnomalyResultStore.getState().latestFrame?.state).toBe(
    'machine off',
  );
  expect(useAnomalyResultStore.getState().trail).toEqual([]);
});

it('keeps the windows the median is taken over and places them once the map comes', () => {
  const store = useAnomalyResultStore.getState();
  store.acceptFrame(frame('normal', 50, 40), T0);
  expect(useAnomalyResultStore.getState().trail).toHaveLength(1);
  expect(useAnomalyResultStore.getState().trail[0].placed).toBeNull();

  store.acceptMap({
    points: [{ xLimits: 0, yLimits: 0 }],
    medianWindowCount: 2,
  });
  const placed = useAnomalyResultStore.getState().trail[0].placed;
  expect(Math.hypot(placed!.xLimits, placed!.yLimits)).toBeCloseTo(0.4);

  store.acceptFrame(frame('normal', 50, 60), T0 + 4000);
  store.acceptFrame(frame('normal', 50, 70), T0 + 6000);
  expect(
    useAnomalyResultStore
      .getState()
      .trail.map(w => w.windowScorePercentOfThreshold),
  ).toEqual([60, 70]);
});

it('empties the trail when the machine goes off, a window is not scored or results stop', () => {
  const store = useAnomalyResultStore.getState();
  store.acceptFrame(frame('normal', 50, 40), T0);
  store.acceptFrame(frame('machine off', null, null), T0 + 2000);
  expect(useAnomalyResultStore.getState().trail).toEqual([]);
  store.acceptFrame(frame('normal', 50, 40), T0 + 4000);
  store.acceptFrame(frame('not scoring', null, null), T0 + 6000);
  expect(useAnomalyResultStore.getState().trail).toEqual([]);
  store.acceptFrame(frame('normal', 50, 40), T0 + 8000);
  store.acceptFrame(frame('normal', 50, 40), T0 + 12000);
  expect(useAnomalyResultStore.getState().trail).toHaveLength(1);
});

it('starts over on reset', () => {
  useAnomalyResultStore.getState().acceptFrame(frame('anomaly', 150, 160), T0);
  useAnomalyResultStore.getState().reset();
  expect(useAnomalyResultStore.getState()).toMatchObject({
    latestFrame: null,
    latestFrameReceivedAtMs: null,
    map: null,
    trail: [],
  });
});
