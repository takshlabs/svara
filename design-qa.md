# Taalsamhit layout verification

The [grid specification](docs/LAYOUT-GRID.md) and [Figma workspace frames](https://www.figma.com/design/73rNg04moAhi6UzsitN1CL) define the geometry. The app retains the active theme. Figma shows the module spans together. The app presents the library and map in separate views.

## Comparison

All captures use one image pixel per CSS pixel. The 1280 × 640 Figma frame excludes navigation and playback. Compare horizontal positions from the workspace origin. The app uses the available height.

| Demo state | Viewport and PNG size | Result |
| --- | --- | --- |
| [Scatter Map](docs/grid/map.png) | 1504 × 900 | After 224 px of navigation, the two 64 px margins leave 1152 px. The plot uses 760 px and the rail uses 368 px with 24 px between them. |
| [Small map](docs/grid/mobile.png) | 320 × 900 | The drawer closes. Browse sits above the plot. Both axes and the legend fit. |
| [Track table](docs/grid/table.png) | 832 × 900 | The 64 px rail leaves a 768 px workspace. The heading and table share the same left edge. |
| [WebKit gallery](docs/grid/gallery.png) | 1504 × 900 | All four cards fit inside the content width. |

## Corrections

- In the first WebKit capture, the last card extended past the right edge. Normal grid placement and a spacer for skipped rows restored the edge. The gallery capture shows the fourth card and its actions.
- The player covered the lower part of the first 1280 × 800 map. Reducing the heading space and reserving plot height restored the horizontal axis and legend in the [second capture](docs/grid/short.png).

## Checks

The responsive suite checked five views at 15 viewport widths in Chromium and WebKit. It also checked navigation and keyboard focus after Browse. Both UI suites passed with demo data. They covered playback, cue editing, map selection, export, graph navigation, set editing, import and settings. All 33 unit tests passed.

The tests did not use a personal Rekordbox database or physical touch devices.

Final result: passed
