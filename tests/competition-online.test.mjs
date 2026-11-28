import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {createGameServer} from '../server/index.mjs';
import {DedicatedRoom} from '../dist/dedicated-room.js';
import {ServerCredentials} from '../dist/server-auth.js';
import {tls, secureFetch, TrustedLink} from './helpers/secure-server.mjs';
import {cloudflareServer, until} from './helpers/cloudflare-server.mjs';

async function fixture(t, cloud) {
  let base, app;
  if (cloud) ({base} = await cloudflareServer(t));
  else {
    app = createGameServer({tls});
    base = 'https://127.0.0.1:' + (await app.listen(0)).port;
    t.after(() => app.close());
  }
  const rooms = [];
  t.after(() => rooms.forEach((room) => room.close()));
  async function player(name) {
    const secret = randomBytes(32).toString('hex'),
      url = base.replace('https:', 'wss:') + '/multiplayer';
    const post = async (path, body, token = secret) => {
      const response = await secureFetch(base + path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify(body),
      });
      return {status: response.status, data: await response.json()};
    };
    const profile = await post('/api/social', {
      op: 'sync',
      name,
      tab: randomUUID(),
    });
    assert.equal(profile.status, 200);
    const credentials = new ServerCredentials(url, {fetcher: secureFetch});
    credentials.session = (await post('/api/session', {})).data;
    assert.equal(
      (
        await post('/api/competition', {
          op: 'bind-session',
          token: credentials.session.token,
        })
      ).status,
      200
    );
    const room = new DedicatedRoom({
      address: url,
      Link: TrustedLink,
      credentials,
      network: {region: 'oceania'},
    });
    rooms.push(room);
    return {
      room,
      profile: profile.data.self,
      post,
      async op(op, body = {}) {
        const result = await post('/api/competition', {op, ...body});
        assert.equal(result.status, 200, JSON.stringify(result.data));
        return result.data;
      },
    };
  }
  return {base, app, player};
}

for (const cloud of [false, true])
  test(
    (cloud ? 'Cloudflare regional' : 'Node TLS') +
      ' ranked matchmaking records only an authoritative human result',
    async (t) => {
      const h = await fixture(t, cloud),
        a = await h.player('Ranked A'),
        b = await h.player('Ranked B');
      for (const p of [a, b]) {
        p.room.create(
          {mode: 'custom', maxPeople: 8, arena: 'coast'},
          {name: p.profile.name}
        );
        await until(() => p.room.admitted, 'party');
        p.room.chooseTeam(0);
        p.room.setReady(true);
      }
      await until(() => [a, b].every((p) => p.room.self.ready), 'ready');
      for (const p of [a, b])
        p.room.queueParty(
          {mode: 'duel', playlist: 'ranked'},
          {region: 'oceania'}
        );
      await until(() => a.room.active && b.room.active, 'ranked match', 15000);
      assert.equal(a.room.matchId, b.room.matchId);
      assert.equal(a.room.sim.options.playlist, 'ranked');
      assert.ok(a.room.sim.cars.every((car) => !car.bot));
      if (cloud) {
        assert.match(a.room.address, /\/matches\/oceania\//);
        const base = a.room.credentials.base;
        const session = await secureFetch(base + 'session', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: '{}',
        });
        assert.equal(session.status, 201);
        // A scoped refresh must still reach the protected profile-binding endpoint.
        const denied = await secureFetch(base + 'competition', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            op: 'bind-session',
            token: (await session.json()).token,
          }),
        });
        assert.equal(denied.status, 401);
      }
      await until(() => a.room.sim.phase === 'playing', 'playing', 12000);
      assert.equal(
        (
          await a.post('/api/competition', {
            op: 'submit-result',
            score: [99, 0],
          })
        ).status,
        400
      );
      const loser = b.room.sim.cars.find((c) => c.id === b.room.id).team;
      b.room.close();
      await until(
        () => a.room.sim.phase === 'ended',
        'authoritative disconnect forfeit'
      );
      let state;
      for (let n = 0; n < 30; n++) {
        state = await a.op('snapshot');
        if (state.ratings.duel.played) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.equal(state.ratings.duel.played, 1);
      assert.equal(state.ratings.duel.wins, 1);
      assert.equal(state.ratings.duel.losses, 0);
      assert.equal(a.room.sim.competitiveResult.forfeitTeam, loser);
      if (cloud) {
        assert.equal(a.room.returnParty(), true);
        await until(
          () =>
            a.room.admitted &&
            !a.room.matchId &&
            new URL(a.room.address).pathname === '/multiplayer',
          'party returns to broker',
          12000
        );
      }
    }
  );

for (const cloud of [false, true])
  test(
    (cloud ? 'Cloudflare regional' : 'Node TLS') +
      ' cup admission fixes teams and a real match advances the bracket',
    async (t) => {
      const h = await fixture(t, cloud),
        players = [];
      for (let n = 0; n < 4; n++) players.push(await h.player('Cup ' + n));
      let state = await players[0].op('create-cup', {
          name: 'Online acceptance',
          teamName: 'Team 0',
          size: 4,
          mode: 'duel',
        }),
        cup = state.cups[0];
      for (let n = 1; n < 4; n++)
        await players[n].op('join-cup', {
          code: cup.code,
          teamName: 'Team ' + n,
        });
      for (const p of players)
        await p.op('ready', {cupId: cup.id, ready: true});
      state = await players[0].op('start-cup', {cupId: cup.id});
      cup = state.cups.find((c) => c.id === cup.id);
      const scheduled = cup.matches.find((m) => m.state === 'ready'),
        roster = scheduled.teamIds.map((id) =>
          players.find(
            (p) =>
              p.profile.id === cup.teams.find((team) => team.id === id).owner
          )
        );
      state = await roster[0].op('open-match', {
        cupId: cup.id,
        matchId: scheduled.id,
      });
      const admission = state.cups
        .find((c) => c.id === cup.id)
        .matches.find((m) => m.id === scheduled.id).admission;
      assert.ok(admission.code);
      roster[0].room.join(admission.code, {name: roster[0].profile.name});
      await until(() => roster[0].room.admitted, 'first cup player');
      roster[0].room.chooseTeam(1);
      roster[0].room.configure({mode: 'free'});
      roster[0].room.startMatch();
      await until(
        () => /registered|locked/.test(roster[0].room.notice || ''),
        'cup roster protection'
      );
      assert.equal(roster[0].room.self.team, 0);
      assert.equal(roster[0].room.active, false);
      assert.equal(roster[0].room.options.mode, 'duel');
      roster[1].room.join(admission.code, {name: roster[1].profile.name});
      await until(
        () => roster.every((p) => p.room.active),
        'cup regional match',
        15000
      );
      assert.equal(roster[0].room.matchId, roster[1].room.matchId);
      for (let team = 0; team < 2; team++)
        assert.equal(roster[team].room.self.team, team);
      const outsider = players.find((p) => !roster.includes(p));
      outsider.room.join(admission.code, {name: outsider.profile.name});
      await until(() => outsider.room.closed, 'reject non-registered player');
      assert.equal(outsider.room.active, false);
      assert.match(
        outsider.room.error,
        /registered|regional room is unavailable/
      );
      await until(
        () => roster[0].room.sim.phase === 'playing',
        'cup playing',
        12000
      );
      roster[1].room.close();
      await until(() => roster[0].room.sim.phase === 'ended', 'cup forfeit');
      for (let n = 0; n < 30; n++) {
        state = await roster[0].op('snapshot');
        cup = state.cups.find((c) => c.id === cup.id);
        if (cup.matches.find((m) => m.id === scheduled.id).state === 'complete')
          break;
        await new Promise((r) => setTimeout(r, 100));
      }
      const result = cup.matches.find((m) => m.id === scheduled.id);
      assert.equal(result.state, 'complete');
      assert.equal(result.winnerTeamId, scheduled.teamIds[0]);
      assert.equal(cup.phase, 'active');
      assert.equal(state.ratings.duel.played, 0);
      if (cloud) {
        const owner = roster[0].room;
        owner.returnParty();
        await until(
          () =>
            owner.admitted &&
            !owner.matchId &&
            new URL(owner.address).pathname === '/multiplayer',
          'cup party returns'
        );
        const friend = await h.player('New party friend');
        friend.room.join(owner.invite, {name: friend.profile.name});
        await until(
          () => friend.room.admitted && owner.members.length === 2,
          'ordinary friends can join the returned party'
        );
        assert.equal(owner.active, false);
      }
    }
  );
