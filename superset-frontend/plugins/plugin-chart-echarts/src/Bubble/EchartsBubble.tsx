/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */
import { useEffect, useMemo, useRef, useCallback } from 'react';
import {
  ContextMenuFilters,
  DataRecordValue,
  getColumnLabel,
  getNumberFormatter,
  getTimeFormatter,
  QueryFormColumn,
  QueryObjectFilterClause,
  WithLegend,
} from '@superset-ui/core';
import { BubbleChartTransformedProps } from './types';
import Echart from '../components/Echart';
import {
  EventHandlers,
  EchartsHandler,
} from '../types';
import { useLegendEventHandlers } from '../utils/legendEventHandlers';
import { applyHighlightOpacity, formatSeriesName } from '../utils/series';
import {
  BubbleDatum,
  ENTITY_INDEX,
  getBubbleCrossFilterDataMask,
  getSelectedBubbleKeys,
  isBubbleDatum,
  SERIES_INDEX,
  toJsonSafeFilterValue,
} from './crossFilter';
import { useSeriesHighlight } from '../hooks/useSeriesHighlight';
import { DEFAULT_HIGHLIGHT_FORM_DATA } from '../constants';
import TimeseriesLegend from '../Timeseries/TimeseriesLegend';
import ChartLegendControls from '../components/ChartLegendControls';
import { styled } from '@apache-superset/core/theme';
import { LegendOrientation } from '../types';

const noop = () => {};

const BUBBLE_LEGEND_CONTROLS_WIDTH = 240;

const BubbleLegendControlsOverlay = styled.div`
  position: absolute;
  right: 8px;
  top: 0;
  width: ${BUBBLE_LEGEND_CONTROLS_WIDTH}px;
  z-index: 2;
`;

type BubbleEvent = {
  componentType?: string;
  data?: unknown;
  event?: { stop: () => void; event: PointerEvent };
};

function buildDrillFilters(
  entity: QueryFormColumn,
  series: QueryFormColumn | undefined,
  datum: BubbleDatum,
  dateFormat: string | undefined,
  coltypeMapping: BubbleChartTransformedProps['coltypeMapping'],
): QueryObjectFilterClause[] {
  const columns: Array<{ col: QueryFormColumn; value: DataRecordValue }> = [
    { col: entity, value: datum[ENTITY_INDEX] },
  ];
  if (series) {
    columns.push({ col: series, value: datum[SERIES_INDEX] });
  }
  const timeFormatter = getTimeFormatter(dateFormat);
  const numberFormatter = getNumberFormatter();
  return columns.map(({ col, value }) => {
    const formattedVal = formatSeriesName(value, {
      timeFormatter,
      numberFormatter,
      coltype: coltypeMapping?.[getColumnLabel(col)],
    });
    if (value == null) {
      return { col, op: 'IS NULL' as const, formattedVal };
    }
    return {
      col,
      op: '==' as const,
      val: toJsonSafeFilterValue(value),
      formattedVal,
    };
  });
}

export default function EchartsBubble(props: BubbleChartTransformedProps) {
  const {
    height,
    width,
    echartOptions,
    refs,
    formData,
    customLegend,
    emitCrossFilters,
    filterState,
    setDataMask = noop,
    onContextMenu,
    coltypeMapping,
    onLegendStateChanged,
    onLegendScroll,
  } = props;
  const { entity, series, dateFormat } = formData;

  const showHighlightLegend = Boolean(formData.showHighlightLegend);
  const deselectedSeries = useMemo<string[]>(
    () =>
      Array.isArray(formData.highlightDeselectedSeries)
        ? formData.highlightDeselectedSeries.filter(
            (name: unknown): name is string => typeof name === 'string',
          )
        : [],
    [formData.highlightDeselectedSeries],
  );
  const deselectedOpacity =
    typeof formData.highlightOpacity === 'number'
      ? formData.highlightOpacity
      : DEFAULT_HIGHLIGHT_FORM_DATA.highlightOpacity;


  const showHighlight =
    showHighlightLegend ||
    (deselectedSeries.length > 0 && deselectedOpacity !== 1);

  const crossFilterHandlers: EventHandlers = useMemo(() => {
    const selectedKeys = getSelectedBubbleKeys(filterState?.selectedValues);
    const seriesColumn = series || undefined;

    const crossFilterFor = (datum: BubbleDatum) =>
      getBubbleCrossFilterDataMask({
        entity,
        series: seriesColumn,
        datum,
        selectedKeys,
        coltypeMapping,
        dateFormat,
      });

    return {
      click: (event: BubbleEvent) => {
        if (!emitCrossFilters || !isBubbleDatum(event.data)) {
          return;
        }
        const { dataMask } = crossFilterFor(event.data);
        setDataMask(dataMask);
      },
      contextmenu: (event: BubbleEvent) => {
        if (!onContextMenu || !isBubbleDatum(event.data)) {
          return;
        }
        event.event?.stop();
        const pointerEvent = event.event?.event;
        if (!pointerEvent) {
          return;
        }
        // The context menu types only binary operators. IS NULL is unary, and
        // both drill paths forward `op` to the query unchanged.
        const drillFilters = buildDrillFilters(
          entity,
          seriesColumn,
          event.data,
          dateFormat,
          coltypeMapping,
        ) as NonNullable<ContextMenuFilters['drillToDetail']>;
        onContextMenu(pointerEvent.clientX, pointerEvent.clientY, {
          drillToDetail: drillFilters,
          crossFilter: crossFilterFor(event.data),
          drillBy: {
            filters: drillFilters,
            groupbyFieldName: 'entity',
          },
        });
      },
    };
  }, [
    coltypeMapping,
    dateFormat,
    emitCrossFilters,
    entity,
    filterState?.selectedValues,
    onContextMenu,
    series,
    setDataMask,
  ]);

  const echartRef = useRef<EchartsHandler | null>(null);
  refs.echartRef = echartRef;
  const dispatchLegendAction = useCallback(
    (action: { name?: string; seriesName?: string; type: string }) => {
      echartRef.current?.getEchartInstance()?.dispatchAction(action);
    },
    [],
  );

  const {
    highlightMode: rawHighlightMode,
    highlightedSeriesNames,
    otherSeriesOpacity,
    selectHighlightedSeries,
    setOtherSeriesOpacity,
    toggleHighlightMode,
    getLegendSelectChangeHandler,
  } = useSeriesHighlight({ echartRef, dispatchLegendAction });

  useEffect(() => {
   if (!showHighlight && rawHighlightMode) {
      toggleHighlightMode();
    }
  }, [showHighlight, rawHighlightMode, toggleHighlightMode])

  const highlightMode = showHighlight && rawHighlightMode;

  const chartEchartOptions = useMemo(() => {
    if (!Array.isArray(echartOptions.series)) {
      return echartOptions;
    }

    if (highlightMode && highlightedSeriesNames.length > 0) {
      return {
        ...echartOptions,
        series: applyHighlightOpacity(
          echartOptions.series,
          highlightedSeriesNames,
          otherSeriesOpacity,
        ),
      };
    }

    if (deselectedSeries.length > 0 && deselectedOpacity !== 1) {
      const deselected = new Set(deselectedSeries);
      const keptSeriesNames = echartOptions.series
        .map(s => (s as { name?: unknown })?.name)
        .filter(
          (name): name is string =>
            typeof name === 'string' && !deselected.has(name),
        );
      return {
        ...echartOptions,
        series: applyHighlightOpacity(
          echartOptions.series,
          keptSeriesNames,
          deselectedOpacity,
        ),
      };
    }

    return echartOptions;
   }, [
     echartOptions,
     highlightMode,
     highlightedSeriesNames,
     otherSeriesOpacity,
    deselectedSeries,
    deselectedOpacity,
   ]);

  const legendEventHandlers = useLegendEventHandlers(
    onLegendStateChanged,
    onLegendScroll,
  );
  const handleLegendSelectChange = getLegendSelectChangeHandler();

  const eventHandlers = {
    ...legendEventHandlers,
    ...crossFilterHandlers,
    legendselectchanged: params => {
      if (!highlightMode || typeof params.name !== 'string') {
        legendEventHandlers.legendselectchanged(params);
        return;
      }
      handleLegendSelectChange(params);
    },
  };

    const renderChart = (chartHeight: number, chartWidth: number) => (
    <Echart
      height={chartHeight}
      width={chartWidth}
      echartOptions={chartEchartOptions}
      eventHandlers={eventHandlers}
      ref={echartRef}
      refs={refs}
      vizType={formData.vizType}
    />
  );

  if (!customLegend) {
    return renderChart(height, width);
  }
  const controlsInOverlay = customLegend.orientation === LegendOrientation.Top;
  const chartWithLegend = (
    <WithLegend
      height={height}
      position={customLegend.orientation}
      width={width}
      renderLegend={() => (
        <TimeseriesLegend
          {...customLegend}
          controlsInOverlay={controlsInOverlay}
          highlightedSeriesNames={highlightedSeriesNames}
          highlightMode={highlightMode}
          maxHeight={Math.min(160, Math.floor(height * 0.3))}
          onAll={() => dispatchLegendAction({ type: 'legendAllSelect' })}
          onHighlightToggle={toggleHighlightMode}
          onInverse={() => dispatchLegendAction({ type: 'legendInverseSelect' })}
          onOtherSeriesOpacityChange={setOtherSeriesOpacity}
          onSelectHighlight={selectHighlightedSeries}
          otherSeriesOpacity={otherSeriesOpacity}
          onToggle={name =>
            dispatchLegendAction({ name, type: 'legendToggleSelect' })
          }
          showHighlight={showHighlight}
          showOpacityControl={showHighlightLegend}
        />
      )}
      renderChart={({ height: chartHeight, width: chartWidth }) =>
        renderChart(chartHeight, chartWidth)
      }
    />
  );
  if (!controlsInOverlay) {
    return chartWithLegend;
  }

  return (
    <div style={{ position: 'relative', height, width }}>
      {chartWithLegend}
      <BubbleLegendControlsOverlay>
        <ChartLegendControls
          highlightMode={highlightMode}
          onAll={() => dispatchLegendAction({ type: 'legendAllSelect' })}
          onHighlightToggle={toggleHighlightMode}
          onInverse={() => dispatchLegendAction({ type: 'legendInverseSelect' })}
          onOtherSeriesOpacityChange={setOtherSeriesOpacity}
          otherSeriesOpacity={otherSeriesOpacity}
          overlay
          showHighlight={showHighlight}
          showOpacityControl={showHighlightLegend}
          showSelectors={formData.showSelectorLegend !== false}
        />
      </BubbleLegendControlsOverlay>
    </div>
  );
}
