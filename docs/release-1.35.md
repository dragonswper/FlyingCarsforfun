# 1.35 — Cartoon Classics

An optional cartoon renderer adds genuine stepped surface lighting to the cars,
ball and lit arena materials. It sits on top of the 1.34 Stadium Finish update.
The normal graphics remain the default.

## Choose a look

Open **Options → Video → Cartoon Look**. Changes apply immediately, including
during a match, and save to this browser alongside the existing graphics settings.

| Era | Look |
| --- | --- |
| 1960s | Three light bands, softer colours, cream highlights and warm ink. |
| 1970s | Three light bands, ochre/olive shadows and warmer paper colour. |
| 1980s | Four light bands, punchier colours and blue/purple shadows. |
| 1990s | Four light bands, bright clean colour and blue-black ink. |

These are original era-inspired treatments. Existing model artwork and team
colours remain visible. Menus, nameplates, chat, touch controls and the HUD are
separate from the filtered 3D canvas, so their text stays readable.

- **Auto** uses Full on desktop quality tiers and Fast on Mobile/Low.
- **Fast · Cel + Colour** keeps stepped lighting and palette grading, with no depth-outline samples or paper texture.
- **Full · Cel + Ink** adds fine silhouette ink and a subtle, static paper texture where appropriate. There are no flickering film effects, camera shake, scanlines or motion blur.
- **Cartoon Intensity** blends the cel shading and final treatment. Zero bypasses the effect.
- **Off** restores the existing lighting, grass and reflections from your graphics preferences. Reset Rendering Details also switches the effect off.

Cartoon mode uses painted turf and suspends reflection lighting rather than
combining detailed grass and metal reflections with the flatter style. It keeps
the saved grass/lighting choices for when you switch back. The effect does not
change handling, collisions, network timing, matchmaking or other players' looks.
The presentation version is 1.35.0; the compatible network build remains 1.33.0.

## Implementation and cost

`dist/graphics/cartoon-presets.js` holds validated preferences and the four palettes.
`cel-materials.js` quantises normal-based lighting and shadow bands while chaining
existing material shader hooks. Material identity, decals, wind, mapped textures,
emissive details and the close-camera transparency guard are retained. Switching
off restores the original callbacks; disposal removes the material listeners.

`cartoon-renderer.js` allocates one world render target lazily, renders the world
once, then runs one fullscreen colour/ink pass. It uses the game's tone mapping
and display conversion once. The Full mode also reads the world depth for ink;
Fast skips those samples. The target follows the existing render scale and
resizes in place. Off and view disposal release the buffer, depth texture,
fullscreen geometry and material. Diagnostics count world geometry plus the
fullscreen pass, rather than reporting only one draw call.

This is an additional GPU effect, not a promise of higher FPS. Phones start on
the lighter path. Lower render scale, Fast detail or Off are available without
changing physics. No external assets, browser permissions or paid services are
needed for the filter.

## Verification

```sh
npm run check
npm test
node tests/browser/cartoon.mjs
node tests/browser/graphics.mjs
npm run cloudflare:check
```

Focused browser checks render all four treatments in the production game, check
world-only image differences, restore grass/reflections on Off, switch to Fast,
resize and dispose the effect, and exercise the real mobile settings across
portrait/landscape and reload. The suite checks console/WebGL errors. Unit checks
cover invalid/old saved preferences, device detail selection, material identity,
custom hook chaining and restoration/disposal. Cloud screenshots use Chromium's
software GPU; they are visual checks rather than physical phone benchmarks.
