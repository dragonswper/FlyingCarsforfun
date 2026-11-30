import {ARENAS} from './arenas.js';

export const arenaTitle = (name) =>
  String(name)
    .toLowerCase()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());

// Reuse the existing controls and launcher buttons so their game handlers,
// saved values and controller bindings stay intact. Run after feature mounting.
export function setupPlayScreen(settings, root = document) {
  const panel = root.getElementById('play-screen');
  // Keep references while their new containers are temporarily detached.
  const controls = new Map(
    [...panel.querySelectorAll('[id]')].map((element) => [element.id, element])
  );
  const node = (id) => controls.get(id) || root.getElementById(id);
  const make = (tag, text, className) => {
    const element = root.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  const header = make('header', null, 'play-heading-row'),
    heading = make('div');
  const intro = make('p', null, 'play-intro'),
    kind = make('span', null, 'play-kind');
  heading.append(node('play-heading'), intro);
  header.append(heading, kind);
  const content = make('div', null, 'play-content');
  content.id = 'play-content';
  const core = make('div', null, 'play-core');
  const modes = make('section', null, 'play-section'),
    setup = make('section', null, 'play-section');
  const modeTitle = make('h2', 'Game mode'),
    setupTitle = make('h2', 'Match settings');
  modeTitle.id = 'play-modes-title';
  setupTitle.id = 'play-setup-title';
  modes.setAttribute('aria-labelledby', modeTitle.id);
  setup.setAttribute('aria-labelledby', setupTitle.id);
  modes.append(modeTitle, panel.querySelector('.mode-selector'));
  setup.append(
    setupTitle,
    panel.querySelector('.match-options'),
    node('mode-description'),
    node('harbour-preview')
  );
  node('harbour-preview').querySelector('img').loading = 'eager';
  core.append(modes, setup);
  content.append(core);
  const rules = panel.querySelector('.mutator-options');
  if (rules) {
    rules.querySelector('summary').textContent = 'Custom rules & bot style';
    content.append(rules);
  }
  const more = make('details', null, 'play-more');
  more.id = 'play-more';
  const summary = make('summary', 'More ways to play');
  summary.append(make('small', 'Extra modes, training, cups and replays'));
  const tools = make('div', null, 'play-tools');
  const groups = [
    [
      'Play',
      [
        [
          'overdrive-modes',
          'Extra modes',
          'Hoops, targets and obstacle course',
        ],
        ['cup-button', 'Circuit Cup', 'Local knockout tournament'],
        [
          'open-competition',
          'Ranked & online cups',
          'Online competition with other players',
        ],
      ],
    ],
    [
      'Practice & review',
      [
        ['academy-button', 'Training Academy', '24 guided drills'],
        [
          'custom-training-button',
          'Custom training',
          'Create or import shot packs',
        ],
        ['replay-studio-button', 'Replay Studio', 'Review your saved matches'],
      ],
    ],
  ];
  for (const [title, entries] of groups) {
    const group = make('section');
    group.append(make('h3', title));
    for (const [id, label, description] of entries) {
      const button = node(id);
      if (!button) continue;
      button.className = 'play-tool-button';
      button.replaceChildren(make('strong', label), make('small', description));
      group.append(button);
    }
    tools.append(group);
  }
  more.append(summary, tools);
  content.append(more);
  const footer = make('footer', null, 'play-actions'),
    selection = make('p', null, 'play-summary'),
    buttons = make('div');
  selection.id = 'play-summary';
  buttons.append(node('play-back'), node('play-button'));
  footer.append(selection, buttons);
  node('play-button').setAttribute('aria-describedby', selection.id);
  const arenaNote = make('small', 'Snow Day uses Glacier.', 'arena-mode-note');
  arenaNote.id = 'arena-mode-note';
  node('arena-select').parentElement.append(arenaNote);
  panel.prepend(header);
  panel.append(content, footer);
  panel.dataset.layout = 'clear';
  for (const option of node('arena-select').options)
    if (ARENAS[option.value])
      option.textContent = arenaTitle(ARENAS[option.value].name);
  for (const select of [node('duration'), node('difficulty')])
    for (const option of select.options)
      option.textContent = arenaTitle(option.textContent);
  const copy = {
    duel: ['Duel', 'Vs. one bot'],
    doubles: ['Doubles', 'Bot teammate'],
    standard: ['Standard', 'Teams of three'],
    snowday: ['Snow Day', 'Car hockey'],
    free: ['Free play', 'Unlimited boost'],
    training: ['Shooting drills', 'Goals, aerials and saves'],
  };
  for (const button of panel.querySelectorAll('[data-mode]')) {
    if (!copy[button.dataset.mode]) continue;
    const [title, detail] = copy[button.dataset.mode];
    button.querySelector('strong').textContent = title;
    button.querySelector('small').textContent = detail;
    if (button.dataset.mode === 'snowday')
      button.querySelector('.mode-symbol').textContent = '3v3';
  }
  function update() {
    const practice = ['free', 'training'].includes(settings.mode),
      snowday = settings.mode === 'snowday';
    node('play-heading').textContent = practice
      ? 'Training'
      : 'Exhibition match';
    intro.textContent = practice
      ? 'Free play or guided shooting drills.'
      : 'Choose a mode, arena and bot difficulty.';
    kind.textContent = practice ? 'SOLO' : 'VS BOTS';
    const arena = node('arena-select');
    arena.disabled = snowday;
    arena.value = snowday ? 'glacier' : settings.arena;
    arenaNote.hidden = !snowday;
    if (snowday) arena.setAttribute('aria-describedby', arenaNote.id);
    else arena.removeAttribute('aria-describedby');
    node('harbour-preview').querySelector('strong').textContent = arenaTitle(
      ARENAS[arena.value].name
    );
    node('play-button').textContent =
      settings.mode === 'free'
        ? 'Start free play'
        : settings.mode === 'training'
          ? 'Start training'
          : 'Create match';
    selection.textContent = practice
      ? settings.mode === 'free'
        ? 'Unlimited boost · No timer'
        : '5 drills · 15 seconds per shot'
      : `${settings.mode === 'duel' ? '1v1' : settings.mode === 'doubles' ? '2v2' : '3v3'}${snowday ? ' hockey' : ''} · ${settings.duration / 60} minutes · ${node('difficulty').selectedOptions[0]?.textContent || arenaTitle(settings.difficulty)} bots`;
    setupTitle.textContent = practice ? 'Practice arena' : 'Match settings';
  }
  update();
  return {update};
}
