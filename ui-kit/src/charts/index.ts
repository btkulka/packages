// @btkulka/ui-kit/charts: the charts Ben's apps draw, in plain SVG and themed by the kit's --ui-* variables
// (grid in --ui-line, labels in --ui-ink-3, series in --ui-accent unless a colour is given). Each takes any CSS
// colour, a variable included; tints are color-mix steps of it. Styles live in "@btkulka/ui-kit/styles.css".

export { BarChart, type Bar, type BarChartProps, type BarSegment } from "./bar-chart.js";
export { Meter, RankedBars, Ring, StatTile, type MeterProps, type RankedBarsProps, type RankedRow, type RingProps, type StatDelta, type StatTileProps } from "./figures.js";
export { HeatStrip, Heatmap, heatmapLayout, weekStartOf, type HeatCell, type HeatStripProps, type HeatmapProps } from "./heatmap.js";
export { LineChart, type LineChartProps, type LinePoint } from "./line-chart.js";
export { Sparkline, type SparkPoint, type SparklineProps } from "./sparkline.js";
export { niceTop, spread, tint } from "./util.js";
