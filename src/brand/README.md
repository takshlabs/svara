# Srāva Edition 03

Use [theme.css](theme.css) for the Srāva and Srāva Light themes. Use Bricolage Grotesque for titles and controls. Use Azeret Mono for numbers, keys, and time. The app includes both fonts for offline use.

| Element | Srāva | Srāva Light |
| --- | --- | --- |
| Canvas | `#0B0C10` | `#F4F6FF` |
| Text | `#F4F6FF` | `#0B0C10` |
| Key and active controls | `#C2F2FA` | `#314CFF` |
| Tempo | `#79E6BF` | `#00634D` |
| Cues and energy | `#FF6B47` | `#BF3A1B` |

## Sample sleeves

<img width="96" alt="Red sleeve" src="track-1.svg"> <img width="96" alt="Blue sleeve" src="track-2.svg"> <img width="96" alt="Violet sleeve" src="track-3.svg"> <img width="96" alt="Orange sleeve" src="track-4.svg"> <img width="96" alt="Teal sleeve" src="track-5.svg"> <img width="96" alt="Cobalt sleeve" src="track-6.svg"> <img width="96" alt="Silver sleeve" src="track-7.svg">

Keep the square cover, offset radial gradient, two faint circles, and 14 Chladni contours. Use a single vermilion dot at the center. Keep titles and track data outside the image.

[Art](../art.jsx) uses the original cover when the track has one. Otherwise, the track seed sets the contour and colors. Use the same image in the table, grid, player, and inspector.

To regenerate the seven samples from [sleeves.mjs](sleeves.mjs), run this command from the project root.

```sh
node --input-type=module <<'JS'
import { writeFileSync } from "node:fs";
import { palettes, sleeve } from "./src/brand/sleeves.mjs";
for (let n = 1; n <= 7; n++) {
  writeFileSync(`src/brand/track-${n}.svg`, sleeve(n * 101, palettes[n - 1]));
}
JS
```
