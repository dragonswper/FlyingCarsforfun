# 1.37 — Christmas Break

Send **christmas** as a complete chat message (case-insensitive) to play the
supplied animated Christmas tree. The same live message opens the scene for
everyone connected to that room, including spectators and the sender. Offline
chat opens it locally. Ordinary sentences mentioning Christmas remain chat.

- The supplied film plays automatically and returns after its approximately
  31-second animation. A monotonic two-minute limit also closes paused playback.
- A persistent top-right **Exit** button, Escape, or controller Back closes it
  for that player. Leaving early does not close another player's scene.
- The scene respects the game's sound mute and master/music volumes. If a
  browser blocks automatic audio, tap the scene or its song button to enable it.
- Repeated commands cannot extend playback or reopen it during the same
  two-minute window. Chat history, late-join snapshots and reconnect history
  never replay the effect.
- Offline play pauses its simulation. Online sessions stay connected and keep
  running, with neutral driving inputs while the scene covers the game. Match
  time continues online. Closing restores control without reloading the page.
- The background 3D render stops while the film is visible. Game/lobby audio
  fades out; removing the iframe releases its canvas and audio context. Settings
  and room membership are retained.

The original attachment is preserved at `art/supplied/christmas-tree.html`.
`python3 scripts/prepare-christmas-film.py` extracts its CSS and classic script
and applies the small playback/cleanup bridge reproducibly. The scene runs in
an opaque sandbox with scripts enabled and no parent DOM/storage access. Only
its HTML route allows same-site framing; the game and admin remain unframeable.
Messages are checked against the iframe Window and per-run ID. The iframe CSP
blocks network connections and nested frames. No new network protocol, external
asset host, paid service or installation is needed. The compatible multiplayer
build remains 1.33.0.

## Verification

```sh
npm run check
npm test
node tests/browser/christmas.mjs
npm run cloudflare:check
```

Focused tests cover exact keyword matching, accepted live chat versus history,
duplicate suppression, independent exit, cooldown, hard timeout, delayed tab
timers, isolated frame access, natural film completion, mobile touch targets,
offline pause/resume and two real dedicated-server clients sharing the trigger.

For two-PC testing, join the same private room, start a match and send
`christmas` through Text Chat. Both players should see the tree. Exit on one PC:
the other should keep watching, and the first should be able to drive again.
Let the remaining film finish and confirm it returns to the same match. A
reconnect or late join showing the old chat message should not open the scene.
