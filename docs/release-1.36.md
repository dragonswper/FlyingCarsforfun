# 1.36 — Smooth Control

This release makes settings easier to find and reduces unnecessary graphics
work while changing them. The existing game modes, physics, controls, network
protocol and player records keep their current rules. Presentation is 1.36.0;
the compatible wire build remains 1.33.0.

## Easier options

- Desktop uses a labelled category sidebar. Phones use a native category selector; short landscape screens place it beside the title to leave more room for controls.
- Search covers every category, including camera FOV, keyboard bindings, controller inputs, sound, grass and cartoon looks. Choosing a result switches category, opens its advanced section and focuses the control. Search results are capped at eight and rendered as plain text.
- The category title explains what belongs there. Navigation, search, Close and Done remain outside the scrolling content pane.
- Advanced resolution, exposure, shadows, lighting and grass controls are grouped in an expandable section. Search opens that section automatically.
- Sliders have a 44-pixel interaction area and a thinner visible track. Portrait/landscape layouts respect mobile safe areas. Opening Options does not automatically summon a phone keyboard.
- Main settings changes report when browser storage is unavailable: changes remain usable for the current visit, without claiming that they were saved.

## Quick graphics setup

Open **Options → Video → Quick setup**:

| Setup | Behaviour |
| --- | --- |
| Performance | Automatic detail, 90% desktop / 80% mobile render scale, basic lighting, no preset grass/shadow map, Fast cartoon detail, 60 FPS limit. |
| Balanced | Automatic detail, normal render scale, preset lighting/grass/shadows and Auto cartoon detail, 60 FPS limit. |
| Quality | High detail, normal render scale, 2048 shadows, reflections and preset grass, Auto cartoon detail, 60 FPS limit. |

These setups retain the selected cartoon era, its intensity, exposure, animation
motion, camera and input preferences. Individual graphics overrides show a
**Custom setup** label instead of leaving an inaccurate preset selected. Existing
saved preferences are retained until the player chooses a setup or changes them.
Quality requires more GPU work; Performance provides a simpler way to reduce it.

## Rendering and diagnostics

- Changing exposure, frame limit, animation motion, cartoon era or positive cartoon intensity updates the relevant preferences/uniforms without reattaching every cel material or resetting the drawing buffer.
- Turning cartoon mode on/off or moving intensity to/from zero still performs the necessary material/lighting/grass transition. Render-scale and genuine viewport/DPR changes resize the buffer once. Repeated unchanged resize calls leave it intact.
- Mobile device identity survives manual quality choices, so **Auto** cartoon detail continues to select the lighter path on a phone, including with High selected. Explicit Full cartoon detail is still available.
- A quick graphics setup applies its quality and rendering choices together, rather than applying an intermediate quality level with the previous rendering options.
- The Video page shows actual render resolution, draw calls and active detail. After driving, it also shows recent gameplay FPS, mean frame time and the interval covering 95% of frames. The fixed history holds at most 120 draw intervals.
- Frame-time measurements use the real draw interval, preserving long visible stalls. Animation dt remains safely clamped separately. Menu/pause intervals do not pollute gameplay timing history. Returning from a hidden tab resets draw pacing and adaptive warmup.

Menu previews remain limited to 30 FPS. The panel identifies menu-only readings
before gameplay samples exist. Lower resolution and fewer effects can improve
GPU headroom; a lower server ping or a particular frame rate is not promised.

## Verification

```sh
npm run check
npm test
node tests/browser/settings.mjs
node tests/browser/graphics.mjs
node tests/browser/cartoon.mjs
npm run cloudflare:check
```

Focused unit checks cover bounded/unclipped timings, preset preservation and
override detection, mobile identity and unnecessary canvas allocation. Actual
production-browser checks cover search and focus, advanced-section opening,
keyboard category navigation, preset effects, local persistence/reload,
blocked-storage feedback, real local driving and frame-time reporting,
portrait/landscape controls, and shader/buffer retention during repeated
cartoon adjustments. Existing graphics and cartoon tests also run against the
new settings navigation. Screenshots use a software GPU and are visual checks,
not physical-device FPS measurements.
