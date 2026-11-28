# 1.33 — Precision & Competition

This combined mega release implements the 20 accepted Boost Circuit improvements.
The previous public version was 1.31; 1.32 was not published as a separate release.
All clients must reload because hitbox/puck physics and binary snapshot schema v2
must agree with the server. Other Playdock games keep their own versions.

## Networking and practice

| # | Improvement | Result |
| --- | --- | --- |
| 1 | Diagnose delay | Real game RTT remains visible alongside render buffer, input backlog, server callback p95, discarded simulation debt and dropped snapshots. HTTPS route probes stay separate from WSS game ping. |
| 2 | Regional placement | Fresh match authorities request the selected regional placement instead of permanently reusing the original social object for physics. |
| 3 | Isolated matches | Each Cloudflare match runs in its own MatchService; the stable broker preserves existing friends, admin, profiles and queue discovery. |
| 4 | Immediate contacts | Locally predicted car/ball contacts respond before confirmation. A newer dribble contact survives an older touch acknowledgement; authoritative opponent touches still take precedence. |
| 5 | Adaptive buffering | Stable 30 Hz links settle near 36 ms of remote interpolation after warm-up. Jitter/loss grows the buffer, up to 160 ms, and it shrinks gradually. This does not change reported ping. |
| 6 | Bounded runtime | Fixed 120 Hz physics, 60 Hz inputs, 30 Hz snapshots, bounded catch-up and newest-only congested snapshots. Capacity and timing counters expose overload instead of hiding it. |
| 7 | Fair route choice | Sample every candidate region from every player; choose a common explicit preference, otherwise minimize the slowest player's measured route. |
| 8 | Queue warm-up | Drive in local free play while an authenticated search continues; hand off to the prepared real match. Solo free play/training are local by default; shared online practice is opt-in. |

Cloudflare hints are best effort. A fresh OCE match can improve a poor placement,
but cannot guarantee 25–50 ms across Australian ISPs or make an Internet link
lag-free. The HUD continues displaying actual latency. Free-plan limits still
apply: default capacity is four active regional matches, not unlimited hosting.
Each active object and its socket traffic consumes the account's shared quota.
No billing plan, local installation, router or PC setting is changed.

The broker persists bounded active routing leases independently of profile/admin
storage. Match instances renew them every 30 seconds; abandoned entries expire
after two minutes. Transfer reservations prevent simultaneous starts exceeding
the configured capacity. A broker eviction can recover live invites without
retaining room credentials in the directory.

## Gameplay and competition

| # | Improvement | Result |
| --- | --- | --- |
| 9 | Ball setup tools | Possession, hood dribble, pass, launch, defend and stop actions in solo free play. |
| 10 | Custom training | Local pack library/editor with up to 24 shots, position/velocity/spin/angle editing, field capture and bounded validated BCT1 share codes. |
| 11 | Training iteration | Retry, previous/next, mirrored setups, deterministic variation and 2/5-second rewind of local practice. Imported packs execute data only. |
| 12 | Advanced mechanics | Contact-based flip resets, persistent second-jump restoration and wavedash recovery, alongside flip cancels, half-flips and ceiling/wall recovery. Native Rocket League physics parity is not claimed. |
| 13 | Team bots | Coordinated challenger/support/defender roles, shadow and back-post defence, teammate-aware passing and fake challenges. |
| 14 | Camera and input profiles | Real gameplay-camera preview, four presets, five named camera slots and five device-specific keyboard/controller/touch slots, with export/import and explicit Apply. |
| 15 | Hitbox families | Octane, Dominus, Plank, Breakout, Hybrid and Merc use measured shared collision geometry on client/server, plus a garage viewer and optional solo overlay. Visual car artwork may extend outside its box. |
| 16 | Teammate boost | Bounded labels follow rendered living teammates, exclude opponents and disappear while spectating/replaying. |
| 17 | Ranked placements | Five human-only placements, server-owned ratings/divisions and leaderboard. Casual/bot/local games cannot award rank; client score submissions are rejected. |
| 18 | Public Standard | Six balanced slots and parties of up to three in 3v3 matchmaking. |
| 19 | Online cups | Four/eight real teams, captain-approved rosters, readiness, invitation codes, server-fixed teams and actual authoritative results advancing each bracket. Games play sequentially per cup. |
| 20 | Snow Day | 3v3 puck hockey with cylindrical support/contact/inertia and an original Blender Glacier field, puck and sky. Ice/rock scenery replaces grass. |

Competitive & Cups opens from the main menu. This uses the existing pseudonymous
device identity, not an Epic/Rocket League account. Local storage holds its secret;
server storage holds only the profile proof and records. Clearing site data loses
device access. The ladder has no client result-writing endpoint. Tournaments are
online human brackets, separate from the older local Cup & Clubhouse mode.

Parties can also choose Casual or Ranked beside Queue Together for Duel,
Doubles and Standard. Hoops/Snow Day remain casual. Every member keeps their own
regional route samples during transfer; the leader's samples do not replace the
rest of the team's measurements.

Camera and hitbox selections apply explicitly; family changes take effect for
the next match. Profiles, packs and exports contain settings/setup data rather
than friends, authentication tokens or admin configuration. Network-owned worlds
cannot use training edits or rewind.

## Original Blender artwork

- `art/glacier.blend`, `art/glacier-sky.blend`, `art/snowday-puck.blend` are editable sources.
- `scripts/create-snowday-art.py` rebuilds field/puck; `scripts/create-sky-domes.py --only glacier` rebuilds the sky.
- Glacier: 17,184 triangles, 8 material batches, 943,916-byte GLB; puck: 1,060 triangles, 73,640 bytes. Both are original MIT artwork, with checked hashes and no runtime dependency on Blender.

## Reproduce verification

```sh
npm run build:games
npm run check
npm run test:games
npm test
npm run cloudflare:check
npm run test:browser
node scripts/benchmark-runtime.mjs docs/benchmarks/runtime-1.33.json
```

The browser suite exercises the production app, camera/input/hitbox controls,
custom pack editing/sharing/rewind, every new mode, local practice, queue warm-up
to a two-human server match, and 320/390 px portrait plus 844 px landscape bounds.
Separate real HTTPS/WSS tests run Node and Cloudflare/workerd: ranked/cup results,
profile binding, fixed rosters, disconnect forfeits, reconnect, late spectators,
regional transfer and party return. Deterministic network tests cover latency,
jitter/loss, touch acknowledgement ordering and clock/sequence rejection.
Unit tests play all rounds of both 4- and 8-team brackets and verify idempotent
rating persistence and failed-storage retries.

The [CPU benchmark](benchmarks/runtime-1.33.json) compares two alternating
repetitions against the previous committed release. For 5,000 ticks with eight
human cars and binary snapshots, baseline medians were 316/320 ms and current
medians were 303/315 ms on this cloud machine. The new contact broad phase avoids
wheel/SAT work for distant balls. These small workload-specific differences are
not a promised FPS gain or an Internet ping measurement.

These checks do not substitute for physical phones/controllers or two Australian
home networks. Browser measurements in cloud CI are not Australian WAN results.

## Two-PC / cross-network check

1. Reload both clients. Open Options → Network, choose the same region and the same server origin. For OCE, choose Oceania on both.
2. Search Casual Duel from different browser profiles. Enter Free Play While Searching on one PC. Confirm it responds locally, then both enter one shared match.
3. Drive, dribble and challenge the ball on both clients. Check true WSS RTT, render buffer, input backlog and server timing; compare with Connection Check. Test both normal and mild simulated loss if your own browser tooling supports it.
4. Briefly disconnect one PC. It should recover the same car within the live grace window; after grace, a competitive departure forfeits through the server. A browser menu must not pause the other player.
5. Create a private Standard or Snow Day lobby. Join using the complete BCS invite from the other network, pick teams, ready and start; check puck contacts and spectator joins. After results, return your party and search again.
6. For ranked, use distinct device profiles and Ranked Duel. Finish the match or explicitly leave; verify exactly one placement result. A bot fallback/casual game must not change it.
7. With four people, create a four-team Duel cup, share its cup code, ready each team and open the first scheduled lobby. Non-roster players must be refused. Complete fixtures and confirm only server results advance the bracket.

Deployments/platform restarts can end in-memory matches. Profiles, friends,
ratings and cup records remain in their persistent broker storage. A newly
interrupted cup fixture expires rather than accepting a client-invented winner.
An active match slot can remain reserved until that expiry; do not redeploy during
a tournament. See [server architecture](../server/README.md),
[free hosting](cloudflare-free.md) and [profiles](precision-ui.md).
