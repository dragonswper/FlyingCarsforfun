import test from 'node:test';
import assert from 'node:assert/strict';
import {MatchDirectory} from '../server/runtime/match-directory.mjs';
const code = 'BCS-AAAAAAAAAAAAAAAAAAAAAA',
  id = '12345678-1234-1234-1234-123456789abc';
const record = (at) => ({
  region: 'oceania',
  id,
  address: 'wss://arena.test/matches/oceania/' + id + '/multiplayer',
  at,
  shadow: {
    code,
    closed: false,
    options: {mode: 'custom', maxPeople: 8},
    members: [
      {
        id: 0,
        authId: 'guest',
        token: 'never-store-a-room-token',
        connected: true,
      },
    ],
    entries: [
      [
        0,
        {
          member: {
            id: 0,
            authId: 'guest',
            token: 'never-store-a-room-token',
            connected: true,
          },
        },
      ],
    ],
  },
});
function store() {
  const rows = new Map();
  return {
    fail: false,
    async get(k) {
      return structuredClone(rows.get(k));
    },
    async put(k, v) {
      if (this.fail) throw Error('offline');
      rows.set(k, structuredClone(v));
    },
  };
}
test('a broker reload retains active routes, ownership and capacity without storing room credentials', async () => {
  const storage = store(),
    first = new MatchDirectory(storage, {clock: () => 1000});
  await first.load();
  await first.set(code, record(1000));
  const reload = new MatchDirectory(storage, {clock: () => 1100});
  await reload.load();
  assert.equal(reload.rooms.size, 1);
  assert.equal(
    reload.rooms.get(code).shadow.entries.get(0).member.authId,
    'guest'
  );
  assert.ok(
    !JSON.stringify(await storage.get('regional-directory:v1')).includes(
      'never-store'
    )
  );
  await reload.delete(code);
  const empty = new MatchDirectory(storage);
  await empty.load();
  assert.equal(empty.rooms.size, 0);
});
test('leases expire, fresh heartbeats renew them and a failed write cannot advertise a non-durable route', async () => {
  let now = 1000;
  const storage = store(),
    d = new MatchDirectory(storage, {clock: () => now});
  await d.set(code, record(now));
  now += 60000;
  await d.set(code, record(now));
  now += 110000;
  await d.prune();
  assert.equal(d.rooms.size, 1);
  now += 20000;
  await d.prune();
  assert.equal(d.rooms.size, 0);
  storage.fail = true;
  await assert.rejects(d.set(code, record(now)));
  assert.equal(d.rooms.size, 0);
  storage.fail = false;
  await d.set(code, record(now));
  assert.equal(d.rooms.size, 1);
  await assert.rejects(d.set(code, {...record(now), region: '__proto__'}));
});
