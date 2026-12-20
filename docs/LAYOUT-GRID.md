# Taalsamhit responsive grid

## 1. Figma layout grid

Measure the workspace after navigation. Exclude the player from the available height.
Center a content frame with **Fill container** and a maximum width of 1280 px.
Apply the minimum side padding to the workspace. Set **Columns → Stretch** on the content frame with zero internal margin.

All dimensions are in pixels. Use an 8 px spacing unit. Reserve 4 px for the gap between an icon and its label.

| Workspace width | Columns | Minimum per side | Gutter | Section gap | Card padding |
| --- | ---: | ---: | ---: | ---: | ---: |
| Below 768 | 4 | 16 | 16 | 24 | 16 |
| 768–1279 | 8 | 32 | 24 | 32 | 24 |
| 1280–1439 | 12 | 64 | 24 | 48 | 24 |
| 1440 and above | 12 | 80 | 24 | 48 | 24 |

At 1280 px, the content width is 1152 px. At 1440 px, it is 1280 px.
Let the columns stretch to fractional widths. Keep the gutters fixed.

**Page hierarchy**

- On desktop, give the Scatter Map or set overview 8 columns. Give selection actions and key metrics 4 columns in a sticky rail. Set the sticky offset to the header height plus 16 px. Keep long details in a drawer.
- Below 1280 px, put the rail controls in a full-width bar before the primary module. Keep this order in the DOM. On desktop, place the rail on the right with explicit grid positions.
- Put related secondary modules, such as cue coverage and transition suggestions, below the primary module. Use 6 + 6 columns on desktop, 4 + 4 on tablet, and 4 per row on mobile.
- Give the Library track table the full row at every width. Keep BPM, key and duration together in one summary strip. Use 16 px between groups and 8 px within each group.

## 2. CSS Grid and Tailwind

Use the [reference CSS](layout-grid.css) or the equivalent Tailwind utilities. The CSS defines the responsive variables. Use the same container queries for Tailwind. Viewport breakpoints can give incorrect results when navigation is open.

| Element | CSS reference | Tailwind utility |
| --- | --- | --- |
| Workspace | `.ts-frame` | `[container:workspace_inline-size] min-w-0` |
| Frame | `.ts-grid` | `mx-auto w-[calc(100%_-_2_*_var(--margin))] max-w-[1280px]` |
| Tracks | `.ts-grid` | `grid grid-cols-[repeat(var(--columns),minmax(0,1fr))] items-start` |
| Gaps | `.ts-grid` | `gap-x-[var(--gutter)] gap-y-[var(--section)]` |
| Card | `.ts-card` | `min-w-0 p-[var(--pad)] [container:card_inline-size]` |
| Primary / rail / secondary | `.ts-primary` / `.ts-rail` / `.ts-secondary` | Desktop `col-start-1 col-end-9 row-start-1` / `col-start-9 col-end-13 row-start-1 sticky top-4` / `col-span-6`. Tablet `col-span-full` / `col-span-full` / `col-span-4`. Mobile `col-span-full` |
| Local spacing | 4 / 8 / 16 / 24 / 32 / 48 px | `gap-1` / `gap-2` / `gap-4` / `gap-6` / `gap-8` / `gap-12` at a 16 px root |

Use a separate grid for each primary pair. Put the rail first, then the primary module. Use a second grid for secondary modules. Separate grids by the section gap. Avoid the existing 12 px `gutter-md` and 20 px `page-margin` tokens.

**Nested components**

| Component | Layout and overflow | Loading and empty states |
| --- | --- | --- |
| Card | Use one field column below 400 px of inner width. Use two equal columns above or at 400 px with a 16 px gap. Let notes span both. | Reserve the title and value lines while loading. Show “No cues” and an Add cue action when empty. |
| Table | Use one semantic table. Let the track title expand. Keep numeric columns on one line. Give the scroll region a keyboard focus stop and an accessible name. | Keep headers and show five placeholder rows. For zero matches, show Clear filters across all columns. |
| Gallery | Use 144 px minimum tracks with 16 px gaps. Use one flexible track on narrower cards. Crop covers to 1:1. Fit waveform previews inside 16:9 without cropping. | Reserve each aspect ratio while loading. Use a placeholder for missing art. For an empty library, show Add source across the row. |

## 3. Three edge cases

1. **Long copy.** Limit gallery titles to two lines and table titles to one. Use an ellipsis. Make the full text available on focus and tap. Wrap long filenames in details.
2. **Odd item counts.** Keep the last item at its normal width and align it left. Use `auto-fill` for galleries to retain empty tracks.
3. **Dense data.** Keep the track name visible. Move optional metadata into row details first. If the remaining columns exceed the available width, scroll only the table horizontally. Use 40 px rows with a pointer and 48 px rows for touch.

## Application

The [Figma frames](https://www.figma.com/design/73rNg04moAhi6UzsitN1CL) show workspace widths. The app uses [layout.css](../src/layout.css) and the row measurements in [views.jsx](../src/views.jsx). The CSS example above is a standalone reference.

- The navigation drawer overlays the workspace through 610 px. The icon rail uses 64 px through 979 px. Expanded navigation uses 192 px through 1220 px and 224 px above that width.
- The track inspector also reduces the available width when docked. With a 224 px sidebar and the inspector closed, a 1504 px window gives the workspace 1280 px.
- Vinyl cards include playback controls and a waveform. The gallery uses one card below 576 px of inner width, two from 576 px, and four from 1152 px. Each card is 264 px high. The 16 px gap makes the row pitch 280 px. The style gallery uses the 144 px minimum.
- The map and library are separate views. Below 1280 px, use Browse to move from the map to its track list. On short screens, scroll the workspace to reach the remaining controls.
