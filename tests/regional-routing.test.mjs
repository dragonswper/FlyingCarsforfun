import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseRegion,
  regionSamples,
  parseMatchPath,
} from '../server/runtime/regions.mjs';
import {ServerMatchQueue} from '../server/matchmaking/queue.mjs';
import {networkPreferences} from '../dist/network-quality.js';
const profile = (n) => 'BC-' + String(n).padStart(12, '0');
const socket = () => ({
  readyState: 1,
  messages: [],
  send(raw) {
    this.messages.push(JSON.parse(raw));
  },
  close() {
    this.readyState = 3;
  },
});
const player = (n, mode = 'duel', playlist = 'ranked') => ({
  socket: socket(),
  identity: {id: 'guest-' + n, profileId: profile(n)},
  packet: {options: {mode, playlist}, look: {name: 'Driver ' + n}},
});

test('worldwide placement minimizes the worst participant route and explicit Oceania stays explicit', () => {
  const players = [
    {
      network: {
        region: 'worldwide',
        routes: {oceania: 35, asia: 85, europe: 270, uswest: 170},
      },
    },
    {
      network: {
        region: 'worldwide',
        routes: {oceania: 45, asia: 60, europe: 240, uswest: 180},
      },
    },
  ];
  assert.equal(chooseRegion(players), 'oceania');
  players[1].network.routes.oceania = 260;
  assert.equal(chooseRegion(players), 'asia');
  players[0].network.region = players[1].network.region = 'oceania';
  assert.equal(chooseRegion(players), 'oceania');
  assert.deepEqual(
    regionSamples({oceania: Infinity, asia: -1, europe: 50, admin: 0}),
    {europe: 50}
  );
  assert.equal(chooseRegion([]), 'oceania');
  const path =
    '/matches/oceania/12345678-1234-1234-1234-123456789abc/multiplayer';
  assert.equal(parseMatchPath(path).region, 'oceania');
  for (const bad of [
    path + '?token=secret',
    path.replace('multiplayer', 'api/admin'),
    '/matches/constructor/id/multiplayer',
  ])
    assert.equal(parseMatchPath(bad), null);
  assert.deepEqual(
    networkPreferences({region: 'oceania', routes: {oceania: 35, europe: NaN}})
      .routes,
    {oceania: 35}
  );
});
test('casual and ranked queues cannot mix and ranked timeout never manufactures bot ratings', () => {
  let now = 0;
  const matches = [],
    q = new ServerMatchQueue({
      clock: () => now,
      onMatch: (p, o, b) => matches.push({p, o, b}),
    });
  const a = player(1),
    b = player(2, 'duel', 'casual');
  q.add(a.socket, a.identity, a.packet);
  q.add(b.socket, b.identity, b.packet);
  assert.equal(matches.length, 0);
  now = 60001;
  q.pump();
  assert.equal(matches.length, 1);
  assert.equal(matches[0].o.playlist, 'casual');
  assert.equal(matches[0].b, true);
  assert.ok(
    a.socket.messages.some(
      (m) => m.phase === 'cancelled' && /human/.test(m.reason)
    )
  );
  assert.equal(q.waiting.size, 0);
});
test('three-player parties stay intact in Standard and duplicate ranked profiles are rejected', () => {
  const matches = [],
    q = new ServerMatchQueue({onMatch: (p, o, b) => matches.push({p, o, b})}),
    a = [1, 2, 3].map((n) => player(n, 'standard')),
    b = [4, 5, 6].map((n) => player(n, 'standard'));
  q.addParty({code: 'a'}, a, {options: {mode: 'standard', playlist: 'ranked'}});
  q.addParty({code: 'b'}, b, {options: {mode: 'standard', playlist: 'ranked'}});
  assert.equal(matches.length, 1);
  assert.equal(matches[0].p.length, 6);
  assert.equal(matches[0].b, false);
  for (const party of [a, b])
    assert.equal(
      new Set(
        matches[0].p
          .filter((p) => party.some((v) => v.identity.id === p.identity.id))
          .map((p) => p.team)
      ).size,
      1
    );
  const q2 = new ServerMatchQueue(),
    c = player(8),
    d = player(9);
  d.identity.profileId = c.identity.profileId;
  q2.add(c.socket, c.identity, c.packet);
  assert.throws(
    () => q2.add(d.socket, d.identity, d.packet),
    /one ranked slot/
  );
  const invalid = player(10);
  delete invalid.identity.profileId;
  assert.throws(
    () => q2.add(invalid.socket, invalid.identity, invalid.packet),
    /verify/
  );
});
