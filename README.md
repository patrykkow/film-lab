# Film Lab

**Film looks for your photos, rendered on your GPU in the browser.** Nothing is uploaded.

[**Open Film Lab →**](https://patrykkow.github.io/film-lab/)

Film Lab applies film looks to a photo in real time, lets you fine-tune them and exports the result as a full-resolution JPG, or as a `.cube` LUT for Photoshop, Premiere, Final Cut or DaVinci Resolve. The looks started as a Python script I wrote to grade my own photos; this is its interactive, browser-based version.

## Features

- **Three looks**: Negative (cyan-teal shadows, crimson reds), Chrome (muted colour, olive greens, deep skies) and Nostalgic (amber highlights, gentle contrast), each with a live thumbnail of your photo.
- **Adjust any look**: saturation in the shadows and highlights, split-tone tints, black and white points. Each change rebuilds the LUT in a few dozen milliseconds.
- **Film grain**: monochrome, clumped and strongest in the midtones, with amount and size controls.
- **Compare**: a draggable before/after split, hold Space for the original, and a 100% view with panning.
- **Export**: a full-resolution JPG, and a 33-point `.cube` LUT of the current look with your edits.
- **Private by design**: photos are decoded and processed on your device; there is no server.

Shortcuts: `1`–`4` looks · `S` split · `Z` 100% view · hold `Space` to compare.

## How it works

1. Each look is a colour transform in [OKLab/OKLCh](https://bottosson.github.io/posts/oklab/): a monotone (PCHIP) tone curve per channel, hue-dependent shifts of hue, chroma and lightness, split toning, and less shadow tint on skin tones.
2. The transform is baked into a 33×33×33 3D LUT in TypeScript (`src/lut.ts`) and uploaded as an `RGB16F` 3D texture.
3. A WebGL2 fragment shader (`src/shaders.ts`) looks every pixel up in the LUT with trilinear filtering, mixes it with the original by the strength setting and adds grain from a [pcg3d](https://jcgt.org/published/0009/03/02/) hash: Gaussian noise blended over ~1.3 px cells and weighted towards the midtones.
4. Export renders the full-size image into an offscreen framebuffer, reads it back and encodes it as a JPEG.

### Verified against the original

The looks were designed in Python ([`reference/fuji_sim.py`](reference/fuji_sim.py)), and the TypeScript port is checked against it:

- `npm test` compares the colour transform with 1,044 samples from the Python script (348 colours × 3 looks); the largest difference is below 10⁻⁹.
- On a 1500×2000 photo, the WebGL render differs from Pillow applying the same LUT by at most 1/255 (0.03 levels on average), and the grain's standard deviation in the midtones measures 3.21 levels against the 3.2 target.

## Running locally

Requires Node.js 22.12 or newer.

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # port vs the Python reference
npm run build    # static site in dist/
```

Pushing to `main` deploys the site to GitHub Pages with `.github/workflows/deploy.yml`.

## Project layout

| Path | Purpose |
|---|---|
| `src/color.ts` | sRGB transfer, OKLab, PCHIP tone curve, hue response |
| `src/looks.ts` | the three look presets |
| `src/lut.ts` | colour transform, LUT baking, `.cube` export |
| `src/renderer.ts`, `src/shaders.ts` | WebGL2 rendering, grain and offscreen export |
| `src/main.ts` | UI: looks, sliders, compare, zoom, export |
| `reference/` | the original Python script and the test fixture generator |
| `tests/` | Vitest checks against the Python fixture |

## Notes

The looks are inspired by classic film stocks and in-camera film simulations; Film Lab is not affiliated with Fujifilm.

## Author

Patryk Kowalczyk, Graphic Designer and Web & AI Developer, Wrocław.
[LinkedIn](https://www.linkedin.com/in/patryk-kowalczyk-it/) · [Behance](https://www.behance.net/patrykdesign) · [GitHub](https://github.com/patrykkow)
