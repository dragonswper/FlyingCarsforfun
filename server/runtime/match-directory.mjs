import {REGIONS} from './regions.mjs';
export const MATCH_LEASE_MS = 2 * 60 * 1000;
const KEY = 'regional-directory:v1',
  TTL = MATCH_LEASE_MS;
const member = (m) => ({
  id: m.id,
  authId: m.authId,
  profileId: m.profileId,
  look: m.look,
  team: m.team,
  ready: m.ready,
  connected: m.connected,
  squadId: m.squadId,
});
function clean(code, record, now) {
  if (
    !/^BCS-[A-Za-z0-9_-]{22}$/.test(code) ||
    !record ||
    !Object.hasOwn(REGIONS, record.region) ||
    !/^[a-f0-9-]{36}$/.test(record.id) ||
    !Number.isFinite(record.at) ||
    record.at < now - TTL ||
    record.at > now + 60000
  )
    return null;
  const shadow = record.shadow;
  if (
    !shadow ||
    shadow.closed ||
    !Array.isArray(shadow.members) ||
    shadow.members.length > 8 ||
    !shadow.members.length
  )
    return null;
  const entries =
    shadow.entries instanceof Map ? [...shadow.entries] : shadow.entries;
  if (!Array.isArray(entries) || entries.length > 8) return null;
  return {
    ...record,
    shadow: {
      ...shadow,
      members: shadow.members.map(member),
      entries: new Map(
        entries.map(([id, e]) => [id, {member: member(e.member)}])
      ),
    },
  };
}
// Persist routing leases separately from match physics and profile/admin data.
// A broker eviction must not lose active invites or reset the capacity counter.
export class MatchDirectory {
  constructor(store, {clock = () => Date.now()} = {}) {
    this.store = store;
    this.clock = clock;
    this.rooms = new Map();
    this.chain = Promise.resolve();
  }
  async load() {
    const rows = await this.store.get(KEY);
    for (const [code, value] of Array.isArray(rows) ? rows.slice(0, 16) : []) {
      const record = clean(code, value, this.clock());
      if (record) this.rooms.set(code, record);
    }
  }
  write(change) {
    const task = this.chain.then(async () => {
      const now = this.clock(),
        next = new Map(
          [...this.rooms].filter(([, record]) => record.at >= now - TTL)
        );
      change(next, now);
      if (next.size > 16)
        throw Error('Regional directory capacity is reached.');
      const rows = [...next].map(([code, r]) => [
        code,
        {...r, shadow: {...r.shadow, entries: [...r.shadow.entries]}},
      ]);
      await this.store.put(KEY, rows);
      this.rooms.clear();
      for (const [code, record] of next) this.rooms.set(code, record);
    });
    this.chain = task.catch(() => {});
    return task;
  }
  set(code, value) {
    return this.write((next, now) => {
      const record = clean(code, value, now);
      if (!record) throw Error('Invalid regional directory entry.');
      next.set(code, record);
    });
  }
  delete(code) {
    return this.write((next) => next.delete(code));
  }
  prune() {
    return this.write(() => {});
  }
}
