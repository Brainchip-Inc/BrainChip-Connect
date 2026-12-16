/** @format */

import React from 'react';
import { Provider as PaperProvider } from 'react-native-paper';
import { Circle, Line, Text as SvgText } from 'react-native-svg';
import ReactTestRenderer from 'react-test-renderer';
import AnomalyScatter, {
  NORMAL_ZONE_COLOR,
  STORED_POINT_COLOR,
  WINDOW_INSIDE_COLOR,
} from '../src/components/anomaly/AnomalyScatter';
import { AnomalyTrailWindow } from '../src/app/store/useAnomalyResultStore';
import { Colors } from '../src/app/theme/theme';
import { AnomalyMap } from '../src/services/ble/bleParser';

const mount = async (
  element: React.ReactElement,
): Promise<ReactTestRenderer.ReactTestRenderer> => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(
      <PaperProvider>{element}</PaperProvider>,
    );
  });
  return renderer;
};

/** Every string a rendered tree puts on screen, run together. */
const textOf = (renderer: ReactTestRenderer.ReactTestRenderer): string =>
  renderer.root
    .findAll(node => typeof node.type === 'string')
    .flatMap(node =>
      (Array.isArray(node.props.children)
        ? node.props.children
        : [node.props.children]
      ).filter(
        (child: unknown) =>
          typeof child === 'string' || typeof child === 'number',
      ),
    )
    .join(' ')
    .replace(/\s+/g, ' ');

const circlesFilled = (
  renderer: ReactTestRenderer.ReactTestRenderer,
  fill: string,
) =>
  renderer.root
    .findAllByType(Circle)
    .filter(circle => circle.props.fill === fill);

/** How many of the tally's squares carry a window's colour. */
const tallySquaresColoured = (
  renderer: ReactTestRenderer.ReactTestRenderer,
): number =>
  renderer.root.findAll(
    node =>
      typeof node.type === 'string' &&
      node.props.testID === 'anomaly-tally-square-coloured',
  ).length;

const scoreLabels = (renderer: ReactTestRenderer.ReactTestRenderer) =>
  renderer.root
    .findAllByType(SvgText)
    .map(label => String(label.props.children));

const threePointMap: AnomalyMap = {
  medianWindowCount: 3,
  points: [
    { xLimits: -1, yLimits: 0 },
    { xLimits: 0, yLimits: 0 },
    { xLimits: 1, yLimits: 0 },
  ],
};

const window = (
  windowScorePercentOfThreshold: number,
  xLimits: number,
  yLimits: number,
): AnomalyTrailWindow => ({
  receivedAtMs: 0,
  windowScorePercentOfThreshold,
  nearestReferenceIndices: [1],
  placed: { xLimits, yLimits, directionRad: 0 },
});

const scatter = (
  overrides: Partial<React.ComponentProps<typeof AnomalyScatter>>,
) => (
  <AnomalyScatter
    map={threePointMap}
    trail={[]}
    stateLabel="normal"
    isStale={false}
    mapRequestGaveUp={false}
    sizePx={320}
    {...overrides}
  />
);

it('draws the zone and the stored points of the map', async () => {
  const renderer = await mount(scatter({}));
  expect(circlesFilled(renderer, NORMAL_ZONE_COLOR)).toHaveLength(3);
  expect(circlesFilled(renderer, STORED_POINT_COLOR)).toHaveLength(3);
  expect(scoreLabels(renderer)).toContain('one limit (score 1.00)');
});

it('draws the zone one limit wide around each stored point', async () => {
  const renderer = await mount(scatter({}));
  // Three points two limits apart plus 1.9 limits either side: 5.8 limits in 320 px.
  const [zoneCircle] = circlesFilled(renderer, NORMAL_ZONE_COLOR);
  expect(Number(zoneCircle.props.r)).toBeCloseTo(320 / 5.8);
});

it('joins the newest window to its matched point and prints its score', async () => {
  const renderer = await mount(
    scatter({ trail: [window(80, 0.2, 0.3), window(91, 0.4, 0.5)] }),
  );
  // The scale bar and the link to the matched point.
  expect(renderer.root.findAllByType(Line)).toHaveLength(2);
  expect(scoreLabels(renderer)).toContain('0.91');
  expect(scoreLabels(renderer)).not.toContain('0.80');
  expect(circlesFilled(renderer, WINDOW_INSIDE_COLOR)).toHaveLength(2);
});

it('joins the newest window to each of its nearest stored points', async () => {
  const twoNearest: AnomalyTrailWindow = {
    ...window(91, 0.4, 0.5),
    nearestReferenceIndices: [1, 2],
  };
  const renderer = await mount(scatter({ trail: [twoNearest] }));
  // The scale bar, and one link to each of the two nearest points.
  expect(renderer.root.findAllByType(Line)).toHaveLength(3);
  // Each of the two is ringed in white.
  expect(circlesFilled(renderer, Colors.white)).toHaveLength(2);
  expect(scoreLabels(renderer)).toContain('0.91');
});

it('draws no link to a nearest point the map does not hold', async () => {
  const oneUnknown: AnomalyTrailWindow = {
    ...window(91, 0.4, 0.5),
    nearestReferenceIndices: [1, 9],
  };
  const renderer = await mount(scatter({ trail: [oneUnknown] }));
  expect(renderer.root.findAllByType(Line)).toHaveLength(2);
  expect(circlesFilled(renderer, Colors.white)).toHaveLength(1);
});

it('colours a window by whether its score is over the limit', async () => {
  const renderer = await mount(
    scatter({ trail: [window(100, 0.2, 0.3), window(101, 2.5, 0)] }),
  );
  expect(circlesFilled(renderer, WINDOW_INSIDE_COLOR)).toHaveLength(1);
  expect(circlesFilled(renderer, Colors.error)).toHaveLength(1);
});

it('says how many of the trail are outside', async () => {
  const renderer = await mount(
    scatter({
      stateLabel: 'anomaly',
      trail: [window(150, 2, 0), window(80, 0.1, 0), window(120, 2, 1)],
    }),
  );
  expect(textOf(renderer)).toContain('2 of the last 3 outside');
});

it('draws no window that has no place on the map', async () => {
  const unplaced: AnomalyTrailWindow = { ...window(80, 0, 0), placed: null };
  const renderer = await mount(scatter({ trail: [unplaced] }));
  expect(circlesFilled(renderer, WINDOW_INSIDE_COLOR)).toHaveLength(0);
  expect(renderer.root.findAllByType(Line)).toHaveLength(1);
  expect(textOf(renderer)).toContain('0 of the last 1 outside');
});

it('shows the map without windows while the pump is off', async () => {
  const renderer = await mount(
    scatter({ stateLabel: 'pump off', trail: [window(80, 0.2, 0.3)] }),
  );
  expect(textOf(renderer)).toContain('Not scoring while the pump is off');
  expect(circlesFilled(renderer, WINDOW_INSIDE_COLOR)).toHaveLength(0);
  expect(renderer.root.findAllByType(Line)).toHaveLength(1);
  expect(circlesFilled(renderer, STORED_POINT_COLOR)).toHaveLength(3);
});

it('shows the map without windows or a tally once the results have stopped', async () => {
  const renderer = await mount(
    scatter({
      isStale: true,
      stateLabel: 'anomaly',
      trail: [window(150, 2, 0), window(160, 2, 1)],
    }),
  );
  expect(circlesFilled(renderer, Colors.error)).toHaveLength(0);
  expect(circlesFilled(renderer, STORED_POINT_COLOR)).toHaveLength(3);
  expect(textOf(renderer)).toContain('No results from the tag');
  expect(textOf(renderer)).not.toContain('outside');
  expect(tallySquaresColoured(renderer)).toBe(0);
});

it('colours one tally square per window of the trail', async () => {
  const renderer = await mount(
    scatter({ trail: [window(150, 2, 0), window(80, 0.1, 0)] }),
  );
  expect(tallySquaresColoured(renderer)).toBe(2);
});

it('colours no tally square while the pump is off', async () => {
  const renderer = await mount(
    scatter({ stateLabel: 'pump off', trail: [window(150, 2, 0)] }),
  );
  expect(tallySquaresColoured(renderer)).toBe(0);
});

it('waits for the first window before it counts any', async () => {
  const renderer = await mount(scatter({ trail: [] }));
  expect(textOf(renderer)).toContain('Waiting for the first window');
  expect(textOf(renderer)).not.toContain('0 of the last 0');
});

it('says the tag did not send its map once the app has stopped asking', async () => {
  const renderer = await mount(scatter({ map: null, mapRequestGaveUp: true }));
  expect(textOf(renderer)).toContain('The tag did not send its map');
  expect(textOf(renderer)).not.toContain('Loading the map');
});

it('does not rebuild the stored points when only the windows change', async () => {
  const renderer = await mount(scatter({ trail: [window(80, 0.2, 0.3)] }));
  const zoneCirclePropsBefore = circlesFilled(renderer, NORMAL_ZONE_COLOR).map(
    circle => circle.props,
  );
  await ReactTestRenderer.act(() => {
    renderer.update(
      <PaperProvider>
        {scatter({ trail: [window(80, 0.2, 0.3), window(90, 0.3, 0.3)] })}
      </PaperProvider>,
    );
  });
  const zoneCirclePropsAfter = circlesFilled(renderer, NORMAL_ZONE_COLOR).map(
    circle => circle.props,
  );
  expect(zoneCirclePropsAfter).toHaveLength(3);
  zoneCirclePropsAfter.forEach((props, index) =>
    expect(props).toBe(zoneCirclePropsBefore[index]),
  );
  expect(circlesFilled(renderer, WINDOW_INSIDE_COLOR)).toHaveLength(2);
});

it('says the map is loading until the tag has sent it', async () => {
  const renderer = await mount(scatter({ map: null }));
  expect(textOf(renderer)).toContain('Loading the map');
  expect(renderer.root.findAllByType(Circle)).toHaveLength(0);
});

it('says so when the model has no map', async () => {
  const renderer = await mount(
    scatter({ map: { medianWindowCount: 10, points: [] } }),
  );
  expect(textOf(renderer)).toContain('No map for this model');
  expect(renderer.root.findAllByType(Circle)).toHaveLength(0);
});

it('pins a window far outside the view to its edge and still prints its score', async () => {
  const renderer = await mount(scatter({ trail: [window(450, 40, 0)] }));
  const [farWindow] = circlesFilled(renderer, Colors.error);
  expect(Number(farWindow.props.cx)).toBe(312);
  expect(scoreLabels(renderer)).toContain('4.50');
});
