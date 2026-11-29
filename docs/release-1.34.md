# 1.34 — Stadium Finish

The graphics release gives the existing arenas clearer materials, depth and
lighting while preserving the illustrated art style. Game modes, map collisions,
car handling, networking and competitive records keep their 1.33 rules. The
presentation version is 1.34.0; the compatible wire build remains 1.33.0 so a
visual update does not create another multiplayer version mismatch.

## Visible changes

- Desktop WebGL requests hardware edge smoothing. Phones retain the lighter context configuration; browsers may decline MSAA when their hardware does not support it.
- Balanced, High and Cinematic include environment reflections by default. The original stadium lighting probe was authored and rendered in Blender, with overhead light banks and warm/cool highlights for paint, metal and glass.
- Opaque scenery keeps its original PBR textures, roughness, metalness and normals. The old four-band conversion is replaced by softer directional shading. Transparent glass and custom wind/snow shaders keep their own materials.
- Grass fields use more natural greens, subtle crossed mowing bands, clearer white markings, gentler distance-filtered ground grain and more curved short blades. Blade counts and geometry budgets stay unchanged.
- Cars and the ball have feathered contact shadows. Airborne car shadows spread and fade; a single instanced draw handles all eight cars. High sun shadows use 2048 texels and a player-focused frustum to make nearby silhouettes clearer.
- Sunset and night lighting have distinct key/fill balance. Less prominent ceiling surfaces/grid and adjusted atmospheric depth leave the sky clearer.
- The supplied ball panel texture gets a small self-lit contribution for visibility in shade; its artwork, LED material, geometry and physics dimensions are preserved.

## Settings and cost

Use **Options → Video → High** for a desktop starting point, or Cinematic for
higher shadow/grass detail. Balanced includes the new reflections with fewer
grass blades and no preset sun shadow map. **Basic · Faster**, Shadow Quality
Off and Mobile Performance remain available. Existing explicit preferences are
preserved. Changing the lighting setting applies without restarting the match.

The 512×256 RGBE probe is **101,172 bytes**, loaded once only when enhanced
lighting is enabled. Its filtered GPU target is shared between maps; switching
fields does not accumulate a full new probe per arena. If the optional file
cannot load, a bounded procedural fallback still permits play. Closing a view
while it loads releases the source rather than touching a disposed renderer.
Low/mobile presets do not request the HDR asset or enable preset grass/shadows.

This uses ordinary lighting and the existing final tone mapping. It adds no
screen-space reflection, bloom, depth-of-field or motion-blur passes. A comparable
one-car Sunset Coast capture kept **51 draw calls and 210,896 triangles** before
and after at the same grass density. Better shadows and MSAA still cost GPU work;
that count is not an FPS improvement claim or a physical-phone benchmark.

## Original artwork and source

- `art/stadium-lighting.blend` is the editable original lighting stage.
- `scripts/create-stadium-lighting.py` rebuilds the bake using Blender 4.3.2, with no photos or downloaded HDRIs.
- `dist/assets/lighting/stadium-reflections.hdr` and its JSON report include dimensions, encoding, byte count and SHA-256.
- The bake/source are MIT licensed. Three.js's HDR loader retains its existing Three.js license. Previously supplied car, stadium, ball and music assets retain their separate rights.

Rebuild in a prepared cloud workspace:

```sh
blender -b -t 2 --python-exit-code 1 -P scripts/create-stadium-lighting.py
```

## Verification

```sh
npm run check
npm test
npm run cloudflare:check
node tests/browser/graphics.mjs
npm run test:browser
```

The focused tests decode the actual HDR image and check finite values and real
highlights above display white, source/hash integrity, optional-load failure,
pending-load disposal, player containment in the shadow frustum, and preservation
of ball artwork/LED materials. Existing graphics tests check preset budgets and
material/texture sharing.

Chromium checks compile and render the actual production shaders in day and night
fields, verify one shared probe across map changes, exercise the real settings
and local driving, and check mobile defaults and responsive video settings.
Comparative screenshots use a software GPU and fixed poses; they are visual
verification, not native-device FPS or Australian network measurements.

Reload the live game to receive the new presentation. No installation, PC/router
setting or paid hosting change is required.
