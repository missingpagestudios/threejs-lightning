# three.js lightning, built up in 7 layers

![Lightning in ORDER: MIDNIGHT](docs/in-game.jpg)

Real-time lightning for three.js (r185). No textures, and no audio files: the repo ships silent, see Thunder sound below. Each layer is one small file you can read in a few minutes:

| # | Layer | File | The trick |
|---|-------|------|-----------|
| 1 | Bolt | `versions/ours/bolt.js` | Midpoint displacement for the channel, forks that branch sideways and taper, a camera-facing ribbon with a white-hot core and blue glow. A dim stepped leader feels its way down, then 3-5 return strokes flicker down the same channel. |
| 2 | Sky flash | `versions/ours/flash.js` | The bolt is a light: a point light with shadows on the channel, the sky and fog brighten so the skyline turns into a silhouette, and an fbm cloud base lights up around the top of the bolt. |
| 3 | Glow | `versions/ours/lightning.js` | `UnrealBloomPass` with a high threshold, so only the HDR core blooms. |
| 4 | Sparks | `versions/ours/impact.js` | ~650 CPU particles with gravity and bounce, drawn as velocity streaks, cooling white to orange to red. |
| 5 | Road crack | `versions/ours/crack.js` | A branching crack drawn into a canvas (sharp lines, blurred halo, scorch in three channels), glowing white-hot and cooling over ~2 s. Road chunks fly out. |
| 6 | Wet road | `versions/ours/bolt.js` | The same bolt mesh mirrored under the road and drawn with `depthFunc = GreaterDepth`, so it only shows where the road is in front of it. One extra draw instead of a reflection pass. |
| 7 | Thunder | `versions/ours/thunder.js` | Timing, not sound: thunder lands distance / 343 m/s after the flash, duller with distance, plus a small camera shake. Bring your own recording (see below). |

Two details that make it read as real:
- **MAX blending on the bolt ribbon.** Additive blending stacks wherever the ribbon overlaps itself at a sharp kink, which draws bright "ladder" bars across the bolt.
- **A smoothed flash envelope.** The bolt flickers with every stroke, but the whole-screen light follows a slower envelope, so the screen never strobes (keeps full-screen flashes under 3 a second).

## Run it

```
npm install
npx http-server -c-1 .
```

Open `http://localhost:8080/?v=ours`. Click once to enable sound (browsers block audio until you interact).

**Thunder sound.** The repo ships with no sound. Drop in a thunder recording you have the rights to and pass it as `?thunder=sounds/your-thunder.wav` (or call `loadThunder()` and `thunder(...)` yourself). The distance delay and filtering are applied for you. The thunder in our video is a licensed library sound and isn't included.

- `?L=1` to `?L=7` turns on layers 1 through L.
- `?cam=street`, `?cam=close` or `?cam=hero` picks the camera.
- `?v=raw-opus`, `raw-fable`, `raw-neon` and `raw-gpt` load four AI models' untouched first tries at the same prompt (`PROMPT.md`), for comparison.

## Use it in your scene

```js
import { createLightning } from './versions/ours/lightning.js';
const fx = createLightning({ THREE, scene, camera, renderer, strikePoint, station, params });
// every frame:
fx.update(dt);
fx.render ? fx.render() : renderer.render(scene, camera);
```

`station` gives it the hemisphere light, rain and fog to drive during the flash (see `src/station.js`). Pass your own objects with the same names.

## Capture

`tools/clip.mjs` renders deterministic video through headless Chrome (fixed 1/60 s steps, seeded random); `SPF=1` gives half-speed slow motion. `tools/thunder-times.mjs` prints when each thunder lands, for laying your own sound in the edit.

Made by Missing Page Studios for ORDER: MIDNIGHT. MIT license.
