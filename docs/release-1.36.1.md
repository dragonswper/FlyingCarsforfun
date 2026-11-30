# 1.36.1 — Clear Match Setup

The exhibition screen now gives match creation a clear hierarchy: choose a game
mode, adjust the match settings, then use the persistent Create match button.

- The large arena promotion becomes a small preview beside the selected field's details. Arena names in the dropdown use readable names without the repeated NEW/holiday labels.
- Arena, match length and bot difficulty are grouped together, with labels above their fields. Wider screens place the mode choices beside the settings; phones stack them.
- Back, a short summary of the selected rules and the primary start action remain visible while the content scrolls. Unrelated showroom labels no longer compete with this panel.
- Custom rules retain a standard expandable section. Extra modes, local/online cups, Academy, custom training and Replay Studio move into a separate **More ways to play** section with short explanations. All existing launch actions remain available.
- Selected modes have a check mark as well as a distinct colour. Touch targets, keyboard/controller navigation, native selects/disclosures and safe areas remain supported.
- Practice shows only Free play and Shooting drills, with the arena picker. Disabled match-length and difficulty controls stay out of that screen.
- Standard and Snow Day now retain their last exhibition selection when returning from Training. They no longer leak into the remembered practice family.
- Snow Day explicitly shows its fixed Glacier arena and an explanation. The normal arena preference is retained for other modes.

The changes reuse existing controls and launcher buttons so their handlers and
saved values stay intact. Match duration, difficulty, mutators and launch rules
keep their existing behaviour. The presentation version is 1.36.1; the compatible
network build remains 1.33.0. Graphics, physics and server timing are unchanged.

## Checks

```sh
npm run check
npm test
node tests/browser/play-screen.mjs
node tests/browser/mega.mjs
npm run cloudflare:check
```

The focused checks cover the photographed screen size, portrait/landscape
layout, a visible/tappable start button after scrolling, expanded rule fields,
access to the grouped launchers, mode-family retention and real Snow Day/free
play launches. The existing broader browser suite also exercises custom
training and the other match modes through the reorganised navigation.
