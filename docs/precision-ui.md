# Camera, input profiles and hitbox tools

The precision interface extends the existing Camera, Controls and Garage panels.
It adds no account, purchase or game-physics advantage. Camera and controller
ranges continue to use the existing validated settings contract.

## Player controls

Camera has four named starting points: Balanced, Close control, Field awareness
and Aerial practice. Choosing one changes the isolated preview. **Apply Preview**
commits it to the real camera; **Preview Current** returns to the current saved
settings. The miniature uses the production `ChaseCamera` solver and shows all
numeric camera fields alongside the image. Its ball-camera checkbox affects only
the preview.

Five named camera slots can be saved, previewed, deleted, exported or imported.
Importing fills the selected slot without applying it. Profile codes are bounded
JSON with a format/version marker and validated camera fields.

Controls has five slots for each of Keyboard & mouse, Controller and Touch.
Saving captures that device's current bindings and applicable preferences.
Applying a keyboard or controller profile also restores the shared steering,
aerial sensitivity and deadzone settings used by the current input system.
Applying a Touch profile leaves keyboard/controller bindings unchanged. Profiles
are switched explicitly; connecting a device does not silently replace settings.
Export excludes usernames, friends, credentials, career data and unrelated
settings. A code for one device cannot be imported as another device's profile.

Garage adds the six supported hitbox families, a measured wireframe with front,
side and top views, and dimensions/centre offsets in centimetres. The box is built
from the same immutable family data as authoritative collision. It represents
collision rather than the supplied model's visual bounds. Family changes are
submitted through the application's validated next-match configuration callback.
The optional world overlay is intended only for Garage and solo practice.

Teammate boost labels follow the rendered car positions. They show only living
teammates, exclude the local car and opponents, hide during replay/spectating, and
reuse a bounded pool of DOM elements. The application can disable them without
allocating another renderer or network stream.

All profile saves use browser local storage. If storage is blocked or full, the
profile remains usable for the current visit and the status explicitly says it
was not persisted. Export any profile that needs to survive clearing browser data.

## Integration

Load `precision-ui/style.css` from the existing HTML, and import:

```js
import { mountPrecisionUI, TeammateBoostLayer } from "./precision-ui/index.js";
```

`mountPrecisionUI` accepts the Camera/Controls/Garage containers, mutable settings,
`save`, `applyCamera(camera)`, `applyControls(patch)`, `applyHitbox(family)` and an
optional Three.js `scene`. Candidate settings are assigned before the callback;
throwing or returning `false` restores the previous settings. A callback should
reject an unavailable action before changing the live view or roster. The save
callback returns `false` when local persistence is unavailable.

The result exposes `draw()`, `sync()`, `dispose()`, `showHitbox`, `hitboxView`,
`cameraView`, `garageView` and `profiles`. Call `draw()` from the existing frame
loop; both miniature renderers remain unallocated until visible and redraw only
when their configuration or size changes. Call `sync()` after an external
settings change. Passing a scene creates `hitboxView`, a `HitboxOverlay`; update
it with the actual car/rendered pose and gate visibility to Garage or solo
practice. An online match should never show this debug overlay.

`new TeammateBoostLayer(nameplateContainer)` exposes
`update(view, sim, {enabled, replay})`, `hide()` and `dispose()`. Call it after
ordinary nameplates so both use the interpolated rendered car poses. Disable it
while menus obscure gameplay or the match has ended.

## Verification

```sh
node --test tests/precision-ui.test.mjs
BROWSER_EXECUTABLE=/path/to/chromium node tests/browser/precision-ui.mjs
```

The focused tests cover real chase-camera poses, profile round trips, invalid
codes/buttons/axes/sensitivity, blocked storage, measured geometry/orientation,
team filtering and spectator ownership. The Chromium interaction test exercises
preview/apply, saves and imports, device-specific restoration, rejected hitbox
changes and 320/390 px portrait plus 844 px landscape layout bounds. It uses the
production modules in an isolated same-origin fixture; the main gameplay browser
suite remains responsible for the application's integration and live matches.
