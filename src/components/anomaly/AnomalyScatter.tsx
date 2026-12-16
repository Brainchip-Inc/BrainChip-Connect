import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import Svg, { Circle, Line, Text as SvgText } from 'react-native-svg';
import { AnomalyTrailWindow } from '../../app/store/useAnomalyResultStore';
import { Colors } from '../../app/theme/theme';
import {
  ScatterViewBox,
  scatterViewBox,
  toViewPx,
} from '../../services/anomaly/scatterGeometry';
import { AnomalyMap, AnomalyState } from '../../services/ble/bleParser';

export const NORMAL_ZONE_COLOR = '#DDF0E5';
export const STORED_POINT_COLOR = '#8793A7';
export const WINDOW_INSIDE_COLOR = '#1F9D55';
const MARK_COLOR = '#16181D';

const STORED_POINT_RADIUS_PX = 1.9;
const EARLIER_WINDOW_RADIUS_PX = 4;
const NEWEST_WINDOW_RADIUS_PX = 6.5;
const MATCHED_POINT_RADIUS_PX = 4;
/** The link to the nearest stored point is solid; links to the others are lighter. */
const FURTHER_MATCH_LINK_OPACITY = 0.45;
const OLDEST_WINDOW_OPACITY = 0.12;
const OPACITY_GAINED_ACROSS_THE_TRAIL = 0.5;
const SCALE_BAR_INSET_PX = 12;
const PUMP_OFF_MAP_OPACITY = 0.45;
const THRESHOLD_SCORE_PERCENT = 100;
const SCORE_PERCENT_PER_LIMIT = 100;

const windowColor = (windowScorePercentOfThreshold: number): string =>
  windowScorePercentOfThreshold > THRESHOLD_SCORE_PERCENT
    ? Colors.error
    : WINDOW_INSIDE_COLOR;

/**
 * The part of the map that changes only with the model: the zone, the stored
 * points and the scale bar. It is two circles per stored point, so it is kept
 * apart and memoised, and a new window every 2 s does not rebuild it.
 */
const StoredPointsLayer = React.memo(
  ({
    map,
    view,
    sizePx,
  }: {
    map: AnomalyMap;
    view: ScatterViewBox;
    sizePx: number;
  }) => {
    const pxPerLimit = sizePx / view.extentLimits;
    const storedPointsPx = map.points.map(point =>
      toViewPx(view, sizePx, point.xLimits, point.yLimits),
    );
    const scaleBarY = sizePx - SCALE_BAR_INSET_PX;
    return (
      <>
        {storedPointsPx.map((pointPx, pointIndex) => (
          <Circle
            key={`zone-${pointIndex}`}
            cx={pointPx.xPx}
            cy={pointPx.yPx}
            r={pxPerLimit}
            fill={NORMAL_ZONE_COLOR}
          />
        ))}
        {storedPointsPx.map((pointPx, pointIndex) => (
          <Circle
            key={`point-${pointIndex}`}
            cx={pointPx.xPx}
            cy={pointPx.yPx}
            r={STORED_POINT_RADIUS_PX}
            fill={STORED_POINT_COLOR}
          />
        ))}
        <Line
          x1={SCALE_BAR_INSET_PX}
          y1={scaleBarY}
          x2={SCALE_BAR_INSET_PX + pxPerLimit}
          y2={scaleBarY}
          stroke={MARK_COLOR}
          strokeWidth="2"
        />
        <SvgText
          x={SCALE_BAR_INSET_PX + pxPerLimit + 6}
          y={scaleBarY + 4}
          fontSize="10"
          fill={MARK_COLOR}
        >
          one limit (score 1.00)
        </SvgText>
      </>
    );
  },
);

/**
 * The anomaly model's stored normal points as a map drawn to scale, with the
 * windows the tag's label is taken over.
 *
 * Grey dots are the stored points and the tinted zone is everything within one
 * limit of one of them, so a window is outside the zone exactly when its score
 * is over 1.00. The newest window carries its score and is joined to each of the
 * stored points that score was taken over: a solid line to the nearest and a
 * lighter one to any other. What is measured is which points those are and the
 * score, which is the mean distance to them; where a window sits, and so the
 * length of each line, is a drawing choice made in scatterGeometry from the
 * nearest point and the score.
 */
const AnomalyScatter = ({
  map,
  trail,
  stateLabel,
  isStale,
  mapRequestGaveUp,
  sizePx,
}: {
  /** Null until the tag has sent it. No points means the model has no map. */
  map: AnomalyMap | null;
  trail: AnomalyTrailWindow[];
  stateLabel: AnomalyState | null;
  /** True when results have stopped arriving, so the trail is no longer current. */
  isStale: boolean;
  /** True when the app asked for the map and stopped asking without an answer. */
  mapRequestGaveUp: boolean;
  sizePx: number;
}) => {
  const view = useMemo(
    () => (map === null ? null : scatterViewBox(map.points)),
    [map],
  );

  if (map === null || view === null || map.points.length === 0) {
    let emptyMessage = 'No map for this model';
    if (map === null) {
      emptyMessage = mapRequestGaveUp
        ? 'The tag did not send its map'
        : 'Loading the map';
    }
    return (
      <View style={styles.card}>
        <Text style={styles.emptyMessage}>{emptyMessage}</Text>
      </View>
    );
  }

  const isPumpOff = stateLabel === 'pump off';
  // A trail that is no longer current is not shown at all: not as dots, not in
  // the count and not in the squares, so the card cannot disagree with a banner
  // that says PUMP OFF or NO DATA.
  const shownTrail = isPumpOff || isStale ? [] : trail;
  const placedWindows = shownTrail.filter(window => window.placed !== null);
  const newestWindow =
    placedWindows.length > 0 ? placedWindows[placedWindows.length - 1] : null;
  const earlierWindows = placedWindows.slice(0, -1);
  const newestWindowPx =
    newestWindow !== null && newestWindow.placed !== null
      ? toViewPx(
          view,
          sizePx,
          newestWindow.placed.xLimits,
          newestWindow.placed.yLimits,
        )
      : null;
  // The stored points the newest window's score was taken over, nearest first.
  // A point the map does not hold is left out.
  const matchedPointsPx =
    newestWindow !== null
      ? newestWindow.nearestReferenceIndices
          .filter(pointIndex => pointIndex < map.points.length)
          .map(pointIndex =>
            toViewPx(
              view,
              sizePx,
              map.points[pointIndex].xLimits,
              map.points[pointIndex].yLimits,
            ),
          )
      : [];

  const outsideCount = shownTrail.filter(
    window => window.windowScorePercentOfThreshold > THRESHOLD_SCORE_PERCENT,
  ).length;
  let tallyText = `${outsideCount} of the last ${shownTrail.length} outside`;
  if (isPumpOff) {
    tallyText = 'Not scoring while the pump is off';
  } else if (isStale) {
    tallyText = 'No results from the tag';
  } else if (shownTrail.length === 0) {
    tallyText = 'Waiting for the first window';
  }

  return (
    <View style={styles.card}>
      <Text style={styles.caption}>
        Grey dots are the normal sounds stored on the tag. The shaded area is
        within the limit of one of them.
      </Text>
      <View style={[styles.mapBox, isPumpOff && styles.mapBoxPumpOff]}>
        <Svg width={sizePx} height={sizePx}>
          <StoredPointsLayer map={map} view={view} sizePx={sizePx} />
          {earlierWindows.map((window, windowIndex) => {
            const windowPx = toViewPx(
              view,
              sizePx,
              window.placed!.xLimits,
              window.placed!.yLimits,
            );
            return (
              <Circle
                key={`window-${window.receivedAtMs}-${windowIndex}`}
                cx={windowPx.xPx}
                cy={windowPx.yPx}
                r={EARLIER_WINDOW_RADIUS_PX}
                fill={windowColor(window.windowScorePercentOfThreshold)}
                opacity={
                  OLDEST_WINDOW_OPACITY +
                  (OPACITY_GAINED_ACROSS_THE_TRAIL * (windowIndex + 1)) /
                    placedWindows.length
                }
              />
            );
          })}
          {newestWindow !== null &&
            newestWindowPx !== null &&
            matchedPointsPx.length > 0 && (
              <>
                {matchedPointsPx.map((matchedPointPx, nearestRank) => (
                  <Line
                    key={`link-${nearestRank}`}
                    x1={matchedPointPx.xPx}
                    y1={matchedPointPx.yPx}
                    x2={newestWindowPx.xPx}
                    y2={newestWindowPx.yPx}
                    stroke={MARK_COLOR}
                    strokeWidth="1.3"
                    opacity={nearestRank === 0 ? 1 : FURTHER_MATCH_LINK_OPACITY}
                  />
                ))}
                {matchedPointsPx.map((matchedPointPx, nearestRank) => (
                  <Circle
                    key={`matched-${nearestRank}`}
                    cx={matchedPointPx.xPx}
                    cy={matchedPointPx.yPx}
                    r={MATCHED_POINT_RADIUS_PX}
                    fill={Colors.white}
                    stroke={MARK_COLOR}
                    strokeWidth="1.6"
                  />
                ))}
                <Circle
                  cx={newestWindowPx.xPx}
                  cy={newestWindowPx.yPx}
                  r={NEWEST_WINDOW_RADIUS_PX}
                  fill={windowColor(newestWindow.windowScorePercentOfThreshold)}
                  stroke={Colors.white}
                  strokeWidth="2"
                />
                <SvgText
                  x={Math.min(newestWindowPx.xPx + 10, sizePx - 30)}
                  y={Math.max(newestWindowPx.yPx - 8, 12)}
                  fontSize="11"
                  fontWeight="700"
                  fill={MARK_COLOR}
                >
                  {(
                    newestWindow.windowScorePercentOfThreshold /
                    SCORE_PERCENT_PER_LIMIT
                  ).toFixed(2)}
                </SvgText>
              </>
            )}
        </Svg>
      </View>
      <View style={styles.tally}>
        <Text style={styles.tallyText}>{tallyText}</Text>
        <View style={styles.tallySquares}>
          {Array.from({ length: map.medianWindowCount }, (_, slotIndex) => {
            const window = shownTrail[slotIndex];
            return window === undefined ? (
              <View key={slotIndex} style={styles.tallySquare} />
            ) : (
              <View
                key={slotIndex}
                testID="anomaly-tally-square-coloured"
                style={[
                  styles.tallySquare,
                  {
                    backgroundColor: windowColor(
                      window.windowScorePercentOfThreshold,
                    ),
                  },
                ]}
              />
            );
          })}
        </View>
      </View>
    </View>
  );
};

// Same card and text look as the charts on LiveSensorDataScreen.
const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderColor: Colors.border.light,
    padding: 16,
    backgroundColor: Colors.white,
    marginBottom: 8,
  },
  caption: {
    fontFamily: 'Inter',
    fontSize: 12,
    opacity: 0.7,
    marginBottom: 8,
  },
  mapBox: {
    overflow: 'hidden',
  },
  mapBoxPumpOff: {
    opacity: PUMP_OFF_MAP_OPACITY,
  },
  emptyMessage: {
    fontFamily: 'Inter',
    opacity: 0.4,
    textAlign: 'center',
    fontStyle: 'italic',
    paddingVertical: 10,
  },
  tally: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 10,
  },
  tallyText: {
    fontFamily: 'Inter',
    fontSize: 12,
    opacity: 0.7,
    flexShrink: 1,
  },
  tallySquares: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 3,
  },
  tallySquare: {
    width: 12,
    height: 12,
    borderRadius: 2,
    backgroundColor: Colors.border.light,
  },
});

// The screen re-renders with every audio frame while streaming, and none of
// this component's props change then.
export default React.memo(AnomalyScatter);
