import {matchRules, botStyle} from './match-rules.js';
import {normalizeArena} from './arenas.js';
import {normalizeHitboxFamily} from './hitboxes.js';
// This contract is shared by the headless server and the browser. Private
// rooms may contain spectators; competitive/practice modes cap active drivers.
export const SERVER_MODES = Object.freeze([
  'duel',
  'doubles',
  'free',
  'training',
  'custom',
  'hoops',
  'standard',
  'snowday',
]);
export const modePlayers = (mode) =>
  ({
    duel: 2,
    doubles: 4,
    hoops: 4,
    standard: 6,
    snowday: 6,
    free: 1,
    training: 1,
    custom: 8,
  })[mode] || 2;
export function serverOptions(value = {}) {
  value ||= {};
  const mode = SERVER_MODES.includes(value.mode) ? value.mode : 'custom';
  return {
    dedicated: true,
    ...(value.randomArena === true ? {randomArena: true} : {}),
    arena:
      mode === 'hoops'
        ? 'skyline'
        : mode === 'snowday'
          ? 'glacier'
          : normalizeArena(value.arena),
    playlist:
      value.playlist === 'ranked' &&
      ['duel', 'doubles', 'standard'].includes(mode)
        ? 'ranked'
        : 'casual',
    hitboxFamily: normalizeHitboxFamily(value.hitboxFamily),
    rules: matchRules(
      ['custom', 'hoops'].includes(mode) ? value.rules : undefined
    ),
    botStyle: botStyle(value.botStyle),
    mode,
    duration: Math.max(
      60,
      Math.min(1800, Math.round(Number(value.duration) || 300))
    ),
    maxPeople: Math.max(
      2,
      Math.min(
        8,
        Math.round(
          Number(value.maxPeople) ||
            (['standard', 'snowday'].includes(mode) ? 6 : 4)
        )
      )
    ),
    difficulty: ['rookie', 'pro', 'allstar', 'expert'].includes(
      value.difficulty
    )
      ? value.difficulty
      : 'pro',
  };
}
export function serverPlayers(options, humans) {
  const players = humans.map((player) => ({
    ...player,
    hitboxFamily: normalizeHitboxFamily(
      player.hitboxFamily ?? player.look?.hitboxFamily ?? options.hitboxFamily
    ),
    bot: false,
  }));
  if (
    !['duel', 'doubles', 'hoops', 'standard', 'snowday'].includes(options.mode)
  )
    return players;
  const perTeam = modePlayers(options.mode) / 2,
    used = new Set(players.map((player) => player.id));
  for (const team of [0, 1])
    for (
      let n = players.filter((player) => player.team === team).length;
      n < perTeam;
      n++
    ) {
      const id = Array.from({length: 8}, (_, i) => i).find(
        (id) => !used.has(id)
      );
      used.add(id);
      players.push({
        id,
        team,
        bot: true,
        look: {body: 'fennec', paint: 'blue', name: 'Circuit Bot ' + (id + 1)},
      });
    }
  return players.sort((a, b) => a.id - b.id);
}
