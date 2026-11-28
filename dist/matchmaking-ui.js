import {reloadGame} from './build-compatibility.js';
export function setupMatchmakingUI(
  {
    search = () => {},
    cancel = () => {},
    reload = reloadGame,
    preferences = {},
    save = () => {},
  },
  root = document
) {
  const node = (id) => root.getElementById(id),
    dialog = node('matchmaking-dialog');
  let currentState = {phase: 'idle'};
  node('matchmaking-search').addEventListener('click', search);
  node('matchmaking-cancel').addEventListener('click', cancel);
  const reloadButton = node('matchmaking-reload');
  reloadButton?.addEventListener('click', () => {
    save();
    cancel();
    reload();
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    cancel();
  });
  const connection = node('search-connection'),
    address = node('search-server-url'),
    mode = node('search-mode'),
    shared = node('search-shared-practice'),
    playlist = node('search-playlist');
  const arena = node('search-arena');
  if (arena) {
    arena.value = 'random';
    arena.disabled = true;
  }
  if (shared) shared.checked = preferences.sharedPractice === true;
  if (playlist)
    playlist.value =
      preferences.onlinePlaylist === 'ranked' ? 'ranked' : 'casual';
  const practice = () =>
    connection?.value === 'server' &&
    ['free', 'training'].includes(mode?.value);
  const localPractice = () => practice() && shared && !shared.checked;
  function fields() {
    if (node('search-server-field'))
      node('search-server-field').hidden =
        connection?.value !== 'server' || localPractice();
    if (mode) mode.disabled = connection?.value !== 'server';
    if (node('search-shared-practice-field'))
      node('search-shared-practice-field').hidden = !practice();
    if (node('search-playlist-field'))
      node('search-playlist-field').hidden =
        connection?.value !== 'server' ||
        !['duel', 'doubles', 'standard'].includes(mode?.value);
  }
  if (connection) {
    connection.value =
      preferences.onlineConnection === 'server' ? 'server' : 'peer';
    address.value = preferences.serverURL || '';
    mode.value = preferences.onlineMode || 'duel';
  }
  function changed() {
    if (connection) {
      preferences.onlineConnection = connection.value;
      preferences.onlineMode = mode.value;
      preferences.serverURL = address.value.trim().slice(0, 500);
    }
    if (shared) preferences.sharedPractice = shared.checked;
    if (playlist)
      preferences.onlinePlaylist =
        playlist.value === 'ranked' ? 'ranked' : 'casual';
    fields();
    save();
    render(currentState.phase === 'update' ? {phase: 'idle'} : currentState);
  }
  for (const field of [connection, address, mode, shared, playlist])
    field?.addEventListener('change', changed);
  fields();
  function render(state = {phase: 'idle'}) {
    currentState = state;
    const needsUpdate = state.phase === 'update',
      active = [
        'searching',
        'connecting',
        'checking',
        'preparing',
        'starting',
      ].includes(state.phase),
      finding = ['searching', 'connecting'].includes(state.phase),
      remaining = state.remaining ?? 60;
    node('matchmaking-search').hidden = active || needsUpdate;
    if (reloadButton) reloadButton.hidden = !needsUpdate;
    node('matchmaking-cancel').textContent = active ? 'CANCEL SEARCH' : 'BACK';
    node('matchmaking-clock').hidden = !finding;
    node('matchmaking-progress').hidden = !finding;
    node('matchmaking-remaining').textContent = String(remaining);
    node('matchmaking-progress').value = state.elapsed || 0;
    if (
      needsUpdate &&
      connection?.value === 'server' &&
      node('matchmaking-advanced')
    )
      node('matchmaking-advanced').open = true;
    const title = {
      idle: 'FIND A MATCH',
      searching: 'SEARCHING FOR PLAYERS',
      connecting: 'CONNECTING',
      checking: 'CHECKING CONNECTION',
      preparing: 'MATCH FOUND',
      starting: 'STARTING MATCH',
      matched: 'MATCH READY',
      bots: 'STARTING A BOT MATCH',
      cancelled: 'SEARCH STOPPED',
    };
    node('matchmaking-status').textContent = needsUpdate
      ? 'UPDATE NEEDED'
      : title[state.phase] || 'FIND A MATCH';
    const slow = state.connection?.warning
      ? state.connection.ping +
        ' ms game ping · above your preference. Connecting with a warning. '
      : '';
    const solo =
        connection?.value === 'server' &&
        ['free', 'training', 'custom'].includes(mode?.value),
      ranked =
        ['duel', 'doubles', 'standard'].includes(mode?.value) &&
        playlist?.value === 'ranked';
    const idleText = localPractice()
      ? 'Practise on your device with no server delay. Enable shared online practice if you want spectators.'
      : solo
        ? mode.value === 'custom'
          ? 'Create a private lobby. Choose teams, match length and who plays.'
          : 'Create a solo online session. Friends can join as spectators.'
        : ranked
          ? 'Find human opponents for a rated match. Bot games never change your rank.'
          : 'Search for real opponents. Empty casual seats fill with bots after 60 seconds.';
    if (!active)
      node('matchmaking-search').textContent = solo
        ? {
            free: localPractice() ? 'PLAY LOCALLY' : 'OPEN FREE PLAY',
            training: localPractice() ? 'TRAIN LOCALLY' : 'START TRAINING',
            custom: 'CREATE LOBBY',
          }[mode.value]
        : ranked
          ? 'FIND RANKED MATCH'
          : 'FIND MATCH';
    node('matchmaking-detail').textContent =
      state.reason ||
      (state.phase === 'checking'
        ? 'Checking connection stability…'
        : state.phase === 'preparing'
          ? slow +
            (state.prepared
              ? 'Waiting for teammates and opponents to finish loading…'
              : 'Preparing the field and vehicles…')
          : state.phase === 'starting'
            ? 'Your match will begin shortly.'
            : active
              ? 'Searching for players. You can warm up in local free play.'
              : idleText);
    root
      .getElementById('matchmaking-preferences')
      ?.querySelectorAll('select,input')
      .forEach((select) => {
        select.disabled =
          active ||
          select === arena ||
          (select === mode && connection?.value !== 'server');
      });
    dialog.dataset.phase = state.phase;
  }
  render();
  return {
    render,
    selection() {
      return {
        kind: connection?.value || 'peer',
        address: address?.value.trim() || '',
        mode: mode?.value || 'duel',
        arena: 'random',
        ...(shared ? {sharedPractice: shared.checked} : {}),
        ...(playlist
          ? {
              playlist:
                ['duel', 'doubles', 'standard'].includes(mode?.value) &&
                playlist.value === 'ranked'
                  ? 'ranked'
                  : 'casual',
            }
          : {}),
      };
    },
    open() {
      if (address && preferences.serverURL)
        address.value = preferences.serverURL;
      if (
        connection?.value === 'server' &&
        !address?.value &&
        !localPractice() &&
        node('matchmaking-advanced')
      )
        node('matchmaking-advanced').open = true;
      if (!dialog.open) dialog.showModal();
    },
  };
}
