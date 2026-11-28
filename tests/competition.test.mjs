import test from 'node:test';
import assert from 'node:assert/strict';
import {CompetitionService, division} from '../server/competition/service.mjs';
import {
  createCompetitionClient,
  competitionAddress,
} from '../dist/competition/client.js';
import {
  serverOptions,
  serverPlayers,
  modePlayers,
} from '../dist/server-options.js';

class Store {
  constructor() {
    this.rows = new Map();
    this.fail = false;
  }
  async list({prefix = '', startAfter = '', limit = 1000} = {}) {
    return new Map(
      [...this.rows]
        .filter(([key]) => key.startsWith(prefix) && key > startAfter)
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, limit)
        .map(([k, v]) => [k, structuredClone(v)])
    );
  }
  async transaction(write) {
    const draft = new Map(structuredClone([...this.rows]));
    await write({put: async (k, v) => draft.set(k, structuredClone(v))});
    if (this.fail) throw Error('storage offline');
    this.rows = draft;
  }
}
function fixture(extra = {}) {
  const profiles = Array.from({length: 30}, (_, i) => ({
      id: 'BC-' + (i + 1).toString(16).padStart(12, '0').toUpperCase(),
      name: 'Driver ' + i,
    })),
    store = new Store(),
    launches = [];
  const service = new CompetitionService({
    store,
    authenticate: async (secret) => profiles[Number(secret)] || null,
    bindSession: (token, profile) => token === 'valid-session' && !!profile.id,
    launchMatch: async (value) => {
      launches.push(value);
      return {
        code: 'BCS-invite-' + launches.length,
        address: 'https://arena.test',
      };
    },
    ...extra,
  });
  const op = async (index, op, body = {}) => {
    const result = await service.handle({op, ...body}, String(index));
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return result.data;
  };
  return {service, profiles, store, launches, op};
}
const humans = (f) =>
  f.profiles
    .slice(0, 2)
    .map((p, team) => ({profileId: p.id, name: p.name, team}));
async function readyCup(f, size = 4, mode = 'duel') {
  await f.op(0, 'create-cup', {
    name: 'Weekend Cup',
    teamName: 'Blue',
    size,
    mode,
  });
  let cup = [...f.service.cups.values()][0];
  for (let i = 1; i < size; i++)
    await f.op(i, 'join-cup', {code: cup.code, teamName: 'Team ' + i});
  if (mode !== 'duel') {
    cup = [...f.service.cups.values()][0];
    for (let i = 0; i < size; i++) {
      const team = cup.teams[i],
        peer = size + i;
      await f.op(peer, 'request-team', {cupId: cup.id, teamId: team.id});
      await f.op(i, 'approve-member', {
        cupId: cup.id,
        profileId: f.profiles[peer].id,
      });
    }
  }
  for (let i = 0; i < size; i++)
    await f.op(i, 'ready', {cupId: cup.id, ready: true});
  await f.op(0, 'start-cup', {cupId: cup.id});
  return f.service.cups.get(cup.id);
}
function fixturePlayers(f, cup, match) {
  return match.teamIds.flatMap((id, team) =>
    cup.teams
      .find((t) => t.id === id)
      .members.map((p) => ({profileId: p.id, name: p.name, team}))
  );
}

test('competition requires verified device profiles and never accepts HTTP result submissions', async () => {
  const f = fixture();
  assert.equal(
    (await f.service.handle({op: 'snapshot'}, 'unverified')).status,
    401
  );
  assert.equal(
    (await f.service.handle({op: 'submit-result', winner: 0}, '0')).status,
    400
  );
  assert.equal(
    (await f.service.handle({op: 'bind-session', token: 'bad'}, '0')).status,
    401
  );
  assert.equal(
    (await f.op(0, 'bind-session', {token: 'valid-session'})).bound,
    true
  );
  const state = await f.op(0, 'snapshot');
  assert.equal(state.serverVerified, true);
  assert.equal(state.ratings.duel.division.name, 'Unranked');
  assert.equal(state.leaderboard.length, 0);
});

test('ranked results need every distinct human profile, compatible teams and no bot filling', async () => {
  const f = fixture(),
    players = humans(f);
  for (const [index, patch] of [
    {botFilled: true},
    {players: [players[0]]},
    {players: [players[0], {...players[1], profileId: players[0].profileId}]},
    {players: [players[0], {...players[1], team: 0}]},
    {players: [players[0], {...players[1], profileId: 'forged'}]},
  ].entries()) {
    const result = await f.service.beginMatch({
      id: 'ranked-' + index,
      mode: 'duel',
      playlist: 'ranked',
      players,
      ...patch,
    });
    assert.equal(result.accepted, false);
  }
  assert.equal(f.service.matches.size, 0);
  assert.equal(
    (
      await f.service.beginMatch({
        id: 'casual',
        mode: 'duel',
        playlist: 'casual',
        players,
      })
    ).accepted,
    false
  );
});

test('five authoritative placement matches produce persistent divisions and idempotent rating changes', async () => {
  const f = fixture();
  for (let n = 0; n < 5; n++) {
    const id = 'placement-' + n;
    assert.equal(
      (
        await f.service.beginMatch({
          id,
          mode: 'duel',
          playlist: 'ranked',
          players: humans(f),
        })
      ).accepted,
      true
    );
    assert.equal(
      (await f.service.completeMatch({id, score: [2, 1]})).recorded,
      true
    );
    const before = f.service.rating(f.profiles[0].id, 'duel').rating;
    assert.equal(
      (await f.service.completeMatch({id, score: [0, 100]})).duplicate,
      true
    );
    assert.equal(f.service.rating(f.profiles[0].id, 'duel').rating, before);
  }
  const state = await f.op(0, 'snapshot');
  assert.equal(state.ratings.duel.played, 5);
  assert.equal(state.ratings.duel.wins, 5);
  assert.notEqual(state.ratings.duel.division.name, 'Unranked');
  assert.equal(state.leaderboard.length, 2);
  assert.ok(state.ratings.duel.rating > 600);
  const reload = new CompetitionService({store: f.store});
  await reload.load();
  assert.equal(reload.rating(f.profiles[0].id, 'duel').wins, 5);
  assert.equal(
    (await reload.completeMatch({id: 'placement-4', score: [99, 0]})).duplicate,
    true
  );
  assert.equal(division({played: 0, rating: 2000}).name, 'Unranked');
});

test('ranked ties and server-confirmed forfeits affect the right side without trusting player scores', async () => {
  const f = fixture();
  await f.service.beginMatch({
    id: 'draw',
    mode: 'duel',
    playlist: 'ranked',
    players: humans(f),
  });
  await f.service.completeMatch({id: 'draw', score: [1, 1]});
  assert.equal(f.service.rating(f.profiles[0].id, 'duel').draws, 1);
  assert.equal(f.service.rating(f.profiles[0].id, 'duel').rating, 600);
  await f.service.beginMatch({
    id: 'forfeit',
    mode: 'duel',
    playlist: 'ranked',
    players: humans(f),
  });
  await f.service.completeMatch({
    id: 'forfeit',
    score: [0, 3],
    forfeitTeam: 1,
    reason: 'disconnect',
  });
  assert.equal(f.service.rating(f.profiles[0].id, 'duel').wins, 1);
  assert.equal(f.service.rating(f.profiles[1].id, 'duel').losses, 1);
});

test('failed persistent result writes do not advance ranks and a retry records exactly once', async () => {
  const f = fixture();
  await f.service.beginMatch({
    id: 'write-failure',
    mode: 'duel',
    playlist: 'ranked',
    players: humans(f),
  });
  f.store.fail = true;
  await assert.rejects(
    f.service.completeMatch({id: 'write-failure', score: [1, 0]})
  );
  assert.equal(f.service.rating(f.profiles[0].id, 'duel').played, 0);
  assert.equal(f.service.matches.get('write-failure').complete, false);
  f.store.fail = false;
  await f.service.completeMatch({id: 'write-failure', score: [1, 0]});
  assert.equal(f.service.rating(f.profiles[0].id, 'duel').played, 1);
});

test('four real teams fill, ready and play every tournament fixture before a champion exists', async () => {
  const f = fixture();
  let cup = await readyCup(f);
  assert.equal(cup.matches.length, 3);
  assert.equal(cup.phase, 'active');
  const outsider = await f.service.handle(
    {op: 'start-cup', cupId: cup.id},
    '8'
  );
  assert.equal(outsider.status, 400);
  for (let game = 0; game < 3; game++) {
    cup = f.service.cups.get(cup.id);
    const match = cup.matches.find((m) => m.state === 'ready');
    assert.ok(match);
    const actor = cup.teams.find((t) => t.id === match.teamIds[0]).owner,
      index = f.profiles.findIndex((p) => p.id === actor);
    await f.op(index, 'open-match', {cupId: cup.id, matchId: match.id});
    const launch = f.launches.at(-1);
    assert.equal(launch.players.length, 2);
    const admissionCup = (await f.op(index, 'snapshot')).cups.find(
      (c) => c.id === cup.id
    );
    assert.ok(admissionCup.matches.find((m) => m.id === match.id).admission);
    const different = cup.teams.find((t) => !match.teamIds.includes(t.id));
    if (different) {
      const other = f.profiles.findIndex((p) => p.id === different.owner),
        view = (await f.op(other, 'snapshot')).cups.find(
          (c) => c.id === cup.id
        );
      assert.equal(
        view.matches.find((m) => m.id === match.id).admission,
        undefined
      );
    }
    const id = 'cup-game-' + game;
    await f.service.beginMatch({
      id,
      mode: 'duel',
      playlist: 'tournament',
      players: launch.players,
      cupId: cup.id,
      cupMatchId: match.id,
      requestId: launch.requestId,
    });
    await f.service.completeMatch({id, score: [2, 1]});
  }
  cup = f.service.cups.get(cup.id);
  assert.equal(cup.phase, 'complete');
  assert.ok(cup.winnerTeamId);
  assert.equal(cup.matches.filter((m) => m.state === 'complete').length, 3);
  assert.equal(
    f.service.ratings.size,
    0,
    'cup results are distinct from ranked'
  );
});

test('eight-team cups advance only scheduled winning teams through seven authoritative matches', async () => {
  const f = fixture();
  let cup = await readyCup(f, 8);
  for (let game = 0; game < 7; game++) {
    cup = f.service.cups.get(cup.id);
    const match = cup.matches.find((m) => m.state === 'ready'),
      captain = cup.teams.find((t) => t.id === match.teamIds[0]).owner;
    await f.op(
      f.profiles.findIndex((p) => p.id === captain),
      'open-match',
      {cupId: cup.id, matchId: match.id}
    );
    const launch = f.launches.at(-1);
    await f.service.beginMatch({
      id: 'eight-' + game,
      mode: 'duel',
      playlist: 'tournament',
      players: launch.players,
      cupId: cup.id,
      cupMatchId: match.id,
      requestId: launch.requestId,
    });
    await f.service.completeMatch({id: 'eight-' + game, score: [0, 1]});
  }
  assert.equal(f.service.cups.get(cup.id).phase, 'complete');
  assert.equal(
    f.service.cups.get(cup.id).matches.filter((m) => m.winnerTeamId).length,
    7
  );
});

test('team membership requires captain approval and roster locking stops post-start changes', async () => {
  const f = fixture();
  await f.op(0, 'create-cup', {size: 4, mode: 'doubles'});
  let cup = [...f.service.cups.values()][0],
    team = cup.teams[0];
  assert.equal(
    (await f.service.handle({op: 'ready', cupId: cup.id, ready: true}, '0'))
      .status,
    400
  );
  await f.op(1, 'request-team', {code: cup.code, teamId: team.id});
  assert.equal(
    (
      await f.service.handle(
        {op: 'approve-member', cupId: cup.id, profileId: f.profiles[1].id},
        '1'
      )
    ).status,
    403
  );
  await f.op(0, 'approve-member', {cupId: cup.id, profileId: f.profiles[1].id});
  assert.equal(f.service.cups.get(cup.id).teams[0].members.length, 2);
  await f.op(0, 'ready', {cupId: cup.id, ready: true});
  assert.equal(f.service.cups.get(cup.id).teams[0].ready, true);
});

test('tournament overtime ties cannot award a winner and forfeit permission belongs to the scheduled captain', async () => {
  const f = fixture();
  let cup = await readyCup(f),
    match = cup.matches.find((m) => m.state === 'ready'),
    players = fixturePlayers(f, cup, match),
    index = f.profiles.findIndex((p) => p.id === players[0].profileId);
  assert.equal(
    (
      await f.service.handle(
        {op: 'forfeit', cupId: cup.id, matchId: match.id},
        '20'
      )
    ).status,
    403
  );
  await f.op(index, 'open-match', {cupId: cup.id, matchId: match.id});
  const launch = f.launches.at(-1);
  await f.service.beginMatch({
    id: 'overtime',
    mode: 'duel',
    playlist: 'tournament',
    players,
    cupId: cup.id,
    cupMatchId: match.id,
    requestId: launch.requestId,
  });
  await assert.rejects(
    f.service.completeMatch({id: 'overtime', score: [1, 1]})
  );
  assert.equal(
    f.service.cups.get(cup.id).matches.find((m) => m.id === match.id).state,
    'playing'
  );
  assert.equal(
    (
      await f.service.handle(
        {op: 'forfeit', cupId: cup.id, matchId: match.id},
        String(index)
      )
    ).status,
    400
  );
  await f.service.completeMatch({id: 'overtime', score: [2, 1]});
  assert.equal(
    f.service.cups.get(cup.id).matches.find((m) => m.id === match.id).state,
    'complete'
  );
  assert.equal(
    (await f.service.handle({op: 'join-cup', code: cup.code}, '20')).status,
    400
  );
});

test('a cup reserves only one playing fixture and rejects stale or forged match rosters', async () => {
  const f = fixture();
  let cup = await readyCup(f),
    match = cup.matches.find((m) => m.state === 'ready'),
    players = fixturePlayers(f, cup, match),
    index = f.profiles.findIndex((p) => p.id === players[0].profileId);
  await f.op(index, 'open-match', {cupId: cup.id, matchId: match.id});
  const launch = f.launches.at(-1);
  await assert.rejects(
    f.service.beginMatch({
      id: 'stale',
      mode: 'duel',
      playlist: 'tournament',
      players,
      cupId: cup.id,
      cupMatchId: match.id,
      requestId: 'stale',
    })
  );
  const other = cup.matches.find(
      (m) => m.id !== match.id && m.state === 'ready'
    ),
    captain = cup.teams.find((t) => t.id === other.teamIds[0]).owner;
  assert.equal(
    (
      await f.service.handle(
        {op: 'open-match', cupId: cup.id, matchId: other.id},
        String(f.profiles.findIndex((p) => p.id === captain))
      )
    ).status,
    409
  );
  await assert.rejects(
    f.service.beginMatch({
      id: 'forged',
      mode: 'duel',
      playlist: 'tournament',
      players: humans(f).map((p, i) => ({
        ...p,
        profileId: f.profiles[20 + i].id,
      })),
      cupId: cup.id,
      cupMatchId: match.id,
      requestId: launch.requestId,
    })
  );
});

test('public 3v3 and Snow Day reserve six correctly balanced driving slots with sanitized rules', () => {
  for (const mode of ['standard', 'snowday']) {
    const options = serverOptions({
      mode,
      playlist: 'ranked',
      rules: {gravity: 'low'},
      cupId: 'forged',
    });
    assert.equal(modePlayers(mode), 6);
    assert.equal(options.playlist, mode === 'standard' ? 'ranked' : 'casual');
    assert.equal(options.cupId, undefined);
    assert.equal(options.rules.gravity, 'normal');
    const players = serverPlayers(options, [{id: 0, team: 0}]);
    assert.equal(players.length, 6);
    assert.equal(players.filter((p) => p.team === 0).length, 3);
    assert.equal(players.filter((p) => p.team === 1).length, 3);
  }
  assert.equal(serverOptions({mode: 'snowday'}).arena, 'glacier');
  assert.equal(serverOptions({playlist: 'forged'}).playlist, 'casual');
});

test('competition client uses scoped device authorization over HTTPS without credentials in URLs', async () => {
  const calls = [],
    secret = 'a'.repeat(64),
    id = 'BC-000000000001';
  let changes = 0;
  const client = createCompetitionClient({
    address: 'https://arena.test/matches/path',
    settings: {username: 'Driver'},
    secret,
    onChange: () => changes++,
    fetcher: async (url, options) => {
      calls.push({url, options});
      return {
        ok: true,
        json: async () =>
          url.endsWith('/api/social')
            ? {self: {id, name: 'Driver'}}
            : {self: {id}, ratings: {duel: {}}, cups: []},
      };
    },
  });
  await client.sync();
  assert.equal(calls.length, 2);
  assert.ok(
    calls.every(
      (c) =>
        c.options.headers.Authorization === 'Bearer ' + secret &&
        !c.url.includes(secret)
    )
  );
  assert.equal(calls[0].url, 'https://arena.test/api/social');
  assert.equal(calls[1].url, 'https://arena.test/api/competition');
  assert.equal(changes, 1);
  assert.throws(() => competitionAddress('http://plain.test'));
  assert.throws(() => competitionAddress('https://user:password@arena.test'));
  client.dispose();
  await assert.rejects(client.sync());
});

test('abandoned ranked authorities expire without awarding results or permanently locking profiles', async () => {
  let now = 1000;
  const f = fixture({clock: () => now});
  assert.equal(
    (
      await f.service.beginMatch({
        id: 'abandoned-ranked',
        mode: 'duel',
        playlist: 'ranked',
        players: humans(f),
      })
    ).accepted,
    true
  );
  assert.equal(f.service.isPlaying(f.profiles[0].id), true);
  now += 2 * 60 * 60 * 1000 + 1;
  assert.equal(f.service.isPlaying(f.profiles[0].id), false);
  assert.equal((await f.op(0, 'snapshot')).ratings.duel.played, 0);
  assert.equal(f.service.matches.get('abandoned-ranked').reason, 'expired');
  assert.equal(
    (await f.service.completeMatch({id: 'abandoned-ranked', score: [10, 0]}))
      .duplicate,
    true
  );
  assert.equal(
    (
      await f.service.beginMatch({
        id: 'new-ranked',
        mode: 'duel',
        playlist: 'ranked',
        players: humans(f),
      })
    ).accepted,
    true
  );
});

test('an abandoned cup fixture cancels safely rather than inventing a winning team', async () => {
  let now = 1000;
  const f = fixture({clock: () => now});
  const cup = await readyCup(f),
    match = cup.matches.find((m) => m.state === 'ready'),
    players = fixturePlayers(f, cup, match),
    captain = f.profiles.findIndex((p) => p.id === players[0].profileId);
  await f.op(captain, 'open-match', {cupId: cup.id, matchId: match.id});
  await f.service.beginMatch({
    id: 'abandoned-cup',
    mode: 'duel',
    playlist: 'tournament',
    players,
    cupId: cup.id,
    cupMatchId: match.id,
    requestId: f.launches.at(-1).requestId,
  });
  now += 2 * 60 * 60 * 1000 + 1;
  const state = await f.op(captain, 'snapshot'),
    retired = state.cups.find((c) => c.id === cup.id);
  assert.equal(retired.phase, 'cancelled');
  assert.equal(retired.winnerTeamId, null);
  assert.equal(f.service.isPlaying(players[0].profileId), false);
  assert.equal(state.ratings.duel.played, 0);
});
