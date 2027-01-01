# Track table

All track lists use one table: All Tracks, Favorites, Recently Added and linked Rekordbox lists. `Rows` in [src/views.jsx](../src/views.jsx) renders the table. [src/track-table.css](../src/track-table.css) is the only stylesheet for it. Styles supply colors through tokens. Do not add table rules to other stylesheets.

## Principles

1. **One grid.** The header and the rows use the same `grid-template-columns` value (`--track-columns`). Each label is directly above its values at every width.
2. **Alignment follows the data.** Numbers (BPM, Duration, Bitrate) are end-aligned and use tabular figures. The key chip is centred. Text is start-aligned. Each header label has the same alignment as its values. On end-aligned columns, the sort arrow is in the column gap, so the label edge stays on the value edge.
3. **No horizontal scroll.** When the table is too narrow, optional columns go in this sequence: Bitrate, Genre, Rating, Energy, Waveform, Duration. Title, BPM and Key always stay. The Columns menu shows "No space" next to a column that the table removed. The title column keeps 48 px of extra room before optional columns show.
4. **Nothing moves on hover.** Row actions have their own column. The checkbox and the row number use the same cell. The play control is on the artwork.
5. **One signal for each state.** Colour has a meaning. The accent shows the loaded track and checked rows only.
6. **Tokens, not values.** All colours come from the active style. All sizes are custom properties.

## Geometry

| Item | Value |
| --- | --- |
| Row height | 52 px (Compact list: 36 px, touch: 48 px) |
| Header height | 36 px, sticky |
| Outer padding | 12 px (`--tt-edge`) |
| Column gap | 12 px (`--tt-gap`). Genre has 8 px more, because it follows an end-aligned column. |
| Index column | 32 px (`--tt-index`) |
| Actions column | 76 px (`--tt-actions`): Favorite, Add to set, More |
| Artwork | 36 px, radius 4 px or less (Compact list: 24 px) |
| Action buttons | 24 × 24 px, 14 px icons |
| Key chip | 20 px high, minimum 32 px wide, 6 px padding |
| Rating | 12 px stars with a 2 px gap |

`trackTable` in `views.jsx` uses the same index, actions, gap and edge values to calculate which columns fit. If you change a value in one file, change it in the other file.

| Column | Minimum | Share of free space | Alignment |
| --- | --- | --- | --- |
| Title (artwork, title, artist) | 152 px | 2 | Start |
| Waveform | 96 px | 1.6 | — |
| BPM | 40 px | — | End |
| Key | 40 px | — | Centre |
| Duration | 56 px | — | End |
| Genre | 72 px | 1 | Start |
| Energy | 56 px | — | Start |
| Rating | 70 px | — | Start |
| Bitrate | 52 px | — | End |

## Type

| Text | Face | Size / line | Weight | Colour |
| --- | --- | --- | --- | --- |
| Header label | Interface | 12 / 16, sentence case | 500 | Muted. Ink on hover and when sorted. |
| Title | Interface | 13 / 16 | 500 | Ink. Accent for the loaded track. |
| Artist, genre | Interface | 12 / 16 | 400 | Muted |
| BPM | Data (mono) | 12 / 16, tabular | 500 | Ink |
| Duration, bitrate, energy | Data (mono) | 12 / 16, tabular | 500 | Muted |
| Key chip, row number | Data (mono) | 11 | 500 | Ink, muted |

Bitrate shows the value only. The header gives the meaning, and the tooltip gives the unit. An estimated bitrate starts with "≈".

## States

| State | Treatment |
| --- | --- |
| Hover | Ink at 4 % |
| Loaded track (`.selected`) | Ink at 7.5 %, accent title, accent equalizer in the index cell |
| Checked | Accent at 12 %, accent checkbox. When one row is checked, all rows show their checkbox. |
| Keyboard focus | 2 px accent outline inside the row |
| Offline | Text and values at 45 % opacity. Actions stay at full contrast. |
| Unrated | Empty cell. Empty stars show on hover or focus. |
| Favorite | The heart stays visible in the favorite colour. |
| No beat grid | A 6 px warning dot after the waveform. The status strip uses the same dot. |

In forced-colours mode, selected rows use `Highlight` and the key chip gets a border.

## Header

- Click a label to sort. Sorted columns show an arrow. Other sortable columns show a faint arrow on hover.
- Click `#` to check all rows or clear the check marks.
- The Columns button is at the end of the header. Right-click the header to open the same menu. Hidden columns stay with the library (`hiddenTrackColumns` setting).

## Status strip

All track tables show the same strip: track count and total time, tempo range with a distribution, file formats, the number of checked tracks, and the tracks without a beat grid. Click the no-grid control to show only those tracks.

## References

Carbon and Primer data tables (alignment, sentence-case headers, units in headers), Spotify and Apple Music (artwork play control, row number and equalizer, reserved action space), Linear and Airtable (checkbox in the index cell, neutral selection), Fluent 2 DataGrid (density steps), and Rekordbox (DJ column set).
