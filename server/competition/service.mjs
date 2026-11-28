import {randomUUID, createHash} from 'node:crypto';

const MODES = Object.freeze({duel: 2, doubles: 4, standard: 6});
const PLACEMENTS = 5;
const PROFILE = /^BC-[A-F0-9]{12}$/;
const SAFE_ID = /^[A-Za-z0-9:_-]{1,100}$/;
const KEY = 'competition:';
const clone = (value) => structuredClone(value);
const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), {status});
};
const label = (value, max = 32) =>
  String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);
const ratingKey = (profileId, mode) => `${profileId}:${mode}`;
const freshRating = (profileId, mode, name = 'Driver') => ({
  profileId,
  mode,
  name: label(name, 20) || 'Driver',
  rating: 600,
  played: 0,
  wins: 0,
  losses: 0,
  draws: 0,
  lastDelta: 0,
  updatedAt: 0,
});
export function division(rating) {
  if (rating.played < PLACEMENTS)
    return {name: 'Unranked', placement: rating.played, total: PLACEMENTS};
  const names = [
    'Bronze',
    'Silver',
    'Gold',
    'Platinum',
    'Diamond',
    'Champion',
    'Grand Champion',
  ];
  const index = Math.min(
    names.length - 1,
    Math.floor(Math.max(0, rating.rating) / 300)
  );
  return {
    name: names[index],
    level: Math.min(
      3,
      1 + Math.floor((Math.max(0, rating.rating) % 300) / 100)
    ),
    placement: PLACEMENTS,
    total: PLACEMENTS,
  };
}
const publicRating = (r) => ({...r, division: division(r)});
function seededTeams(teams, id) {
  return teams.slice().sort((a, b) =>
    createHash('sha256')
      .update(id + a.id)
      .digest('hex')
      .localeCompare(
        createHash('sha256')
          .update(id + b.id)
          .digest('hex')
      )
  );
}
function bracket(cup) {
  const teams = seededTeams(cup.teams, cup.id),
    out = [];
  for (let round = 0, count = cup.size / 2; count >= 1; round++, count /= 2)
    for (let index = 0; index < count; index++)
      out.push({
        id: `r${round}-${index}`,
        round,
        index,
        teamIds:
          round === 0
            ? [teams[index * 2].id, teams[index * 2 + 1].id]
            : [null, null],
        state: round === 0 ? 'ready' : 'waiting',
        score: null,
        winnerTeamId: null,
        admission: null,
      });
  return out;
}

// This service accepts results exclusively through trusted runtime methods.
// HTTP handle() deliberately has no operation that can submit wins or ratings.
export class CompetitionService {
  constructor({
    store = null,
    authenticate = async () => null,
    bindSession = () => false,
    launchMatch = async () => {
      throw Error('Tournament matches are unavailable.');
    },
    clock = () => Date.now(),
    maxProfiles = 4096,
    maxCups = 16,
    maxMatches = 4096,
  } = {}) {
    Object.assign(this, {
      store,
      authenticate,
      bindSession,
      launchMatch,
      clock,
      maxProfiles,
      maxCups,
      maxMatches,
    });
    this.ratings = new Map();
    this.cups = new Map();
    this.matches = new Map();
    this.matchSlots = new Map();
    this.rates = new Map();
    this.chain = Promise.resolve();
  }
  async load() {
    if (!this.loading)
      this.loading = (async () => {
        if (!this.store) return;
        let startAfter;
        for (;;) {
          const rows = await this.store.list({
            prefix: KEY,
            limit: 1000,
            ...(startAfter ? {startAfter} : {}),
          });
          for (const [key, value] of rows) {
            if (
              key.startsWith(KEY + 'rating:') &&
              PROFILE.test(value?.profileId) &&
              Object.hasOwn(MODES, value.mode)
            )
              this.ratings.set(ratingKey(value.profileId, value.mode), value);
            else if (
              key.startsWith(KEY + 'cup:') &&
              value?.id &&
              Array.isArray(value.teams)
            )
              this.cups.set(value.id, value);
            else if (
              key.startsWith(KEY + 'match:') &&
              SAFE_ID.test(value?.id || '') &&
              Number.isInteger(value.slot) &&
              value.slot >= 0 &&
              value.slot < this.maxMatches
            ) {
              this.matches.set(value.id, value);
              this.matchSlots.set(value.slot, value.id);
            }
          }
          if (rows.size < 1000) break;
          startAfter = [...rows.keys()].at(-1);
        }
      })().catch((error) => {
        this.loading = null;
        this.ratings.clear();
        this.cups.clear();
        this.matches.clear();
        this.matchSlots.clear();
        throw error;
      });
    return this.loading;
  }
  serial(callback) {
    const task = this.chain.then(async () => {
      await this.load();
      return callback();
    });
    this.chain = task.catch(() => {});
    return task;
  }
  async commit(records) {
    if (this.store) {
      const write = async (store) => {
        for (const [key, value] of records) await store.put(KEY + key, value);
      };
      if (this.store.transaction) await this.store.transaction(write);
      else await write(this.store);
    }
    for (const [key, value] of records) {
      if (key.startsWith('rating:'))
        this.ratings.set(key.slice(7), clone(value));
      else if (key.startsWith('cup:'))
        this.cups.set(key.slice(4), clone(value));
      else if (key.startsWith('match:')) {
        const old = this.matchSlots.get(value.slot);
        if (old && old !== value.id) this.matches.delete(old);
        this.matchSlots.set(value.slot, value.id);
        this.matches.set(value.id, clone(value));
      }
    }
  }
  async expireReservations() {
    const records = [];
    // A platform restart can lose the in-memory authority. Retire abandoned
    // ranked slots without awarding results, so profiles cannot stay locked.
    for (const record of this.matches.values()) {
      if (
        record.playlist === 'ranked' &&
        !record.complete &&
        record.startedAt < this.clock() - 2 * 60 * 60 * 1000
      )
        records.push([
          'match:' + record.slot,
          {...record, complete: true, reason: 'expired', endedAt: this.clock()},
        ]);
    }
    for (const existing of this.cups.values()) {
      if (existing.phase !== 'active') continue;
      const cup = clone(existing);
      let changed = false;
      for (const match of cup.matches) {
        if (
          match.state === 'starting' &&
          match.admission?.expires <= this.clock()
        ) {
          match.state = 'ready';
          match.admission = null;
          match.requestId = null;
          changed = true;
        }
        if (match.state === 'playing') {
          const record = this.matches.get(match.gameId);
          if (
            record &&
            !record.complete &&
            record.startedAt < this.clock() - 2 * 60 * 60 * 1000
          ) {
            const retired = {
              ...record,
              complete: true,
              reason: 'expired',
              endedAt: this.clock(),
            };
            records.push(['match:' + retired.slot, retired]);
            match.state = 'void';
            match.admission = null;
            cup.phase = 'cancelled';
            cup.reason = 'The match expired without an authoritative result.';
            changed = true;
          }
        }
      }
      if (changed) records.push(['cup:' + cup.id, cup]);
    }
    if (records.length) await this.commit(records);
  }
  permit(id) {
    const now = this.clock();
    for (const [key, b] of this.rates)
      if (b.until <= now) this.rates.delete(key);
    const bucket = this.rates.get(id) || {count: 0, until: now + 60000};
    bucket.count++;
    this.rates.set(id, bucket);
    return bucket.count <= 90;
  }
  handle(body, secret) {
    return this.serial(async () => {
      const profile = await this.authenticate(secret);
      if (!PROFILE.test(profile?.id || ''))
        fail('A verified player profile is required.', 401);
      await this.expireReservations();
      if (!this.permit(profile.id))
        fail('Too many competition requests. Wait a minute.', 429);
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        typeof body.op !== 'string'
      )
        fail('Choose a competition action.');
      const op = body.op;
      if (op === 'bind-session') {
        if (
          typeof body.token !== 'string' ||
          body.token.length > 256 ||
          !(await this.bindSession(body.token, profile))
        )
          fail('The game session expired. Reconnect.', 401);
        return {
          status: 200,
          data: {bound: true, self: {id: profile.id, name: profile.name}},
        };
      }
      if (op === 'snapshot')
        return {status: 200, data: this.snapshot(profile, body.mode)};
      if (op === 'find-cup') {
        const cup = [...this.cups.values()].find(
          (c) =>
            c.code ===
            String(body.code || '')
              .toUpperCase()
              .replace(/[\s-]/g, '')
        );
        if (!cup) fail('Check the tournament code.', 404);
        return {
          status: 200,
          data: {
            self: {id: profile.id, name: profile.name},
            cup: this.publicCup(cup, profile.id),
          },
        };
      }
      if (op === 'create-cup') await this.createCup(profile, body);
      else if (op === 'join-cup') await this.joinCup(profile, body);
      else if (op === 'request-team') await this.requestTeam(profile, body);
      else if (op === 'approve-member') await this.approveMember(profile, body);
      else if (op === 'leave-cup') await this.leaveCup(profile, body);
      else if (op === 'ready') await this.setReady(profile, body);
      else if (op === 'start-cup') await this.startCup(profile, body);
      else if (op === 'open-match') await this.openMatch(profile, body);
      else if (op === 'forfeit') await this.forfeit(profile, body);
      else fail('Unknown competition action.');
      return {status: 200, data: this.snapshot(profile, body.mode)};
    }).catch((error) => ({
      status: error.status || 503,
      data: {
        error: error.status
          ? error.message
          : 'Competition is temporarily unavailable. Try again.',
      },
    }));
  }
  isPlaying(id) {
    return [...this.matches.values()].some(
      (m) =>
        !m.complete &&
        m.startedAt >= this.clock() - 2 * 60 * 60 * 1000 &&
        m.players.some((p) => p.profileId === id)
    );
  }
  rating(id, mode, name) {
    return this.ratings.get(ratingKey(id, mode)) || freshRating(id, mode, name);
  }
  snapshot(profile, mode = 'duel') {
    mode = Object.hasOwn(MODES, mode) ? mode : 'duel';
    return {
      self: {id: profile.id, name: label(profile.name, 20) || 'Driver'},
      placements: PLACEMENTS,
      ratings: Object.fromEntries(
        Object.keys(MODES).map((key) => [
          key,
          publicRating(this.rating(profile.id, key, profile.name)),
        ])
      ),
      leaderboard: [...this.ratings.values()]
        .filter((r) => r.mode === mode && r.played >= PLACEMENTS)
        .sort(
          (a, b) =>
            b.rating - a.rating ||
            b.wins - a.wins ||
            a.profileId.localeCompare(b.profileId)
        )
        .slice(0, 30)
        .map(publicRating),
      cups: [...this.cups.values()]
        .filter(
          (c) =>
            c.owner === profile.id ||
            c.teams.some(
              (t) =>
                t.members.some((p) => p.id === profile.id) ||
                t.requests?.some((p) => p.id === profile.id)
            )
        )
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 8)
        .map((c) => this.publicCup(c, profile.id)),
      serverVerified: true,
    };
  }
  publicCup(cup, id) {
    const copy = clone(cup);
    for (const team of copy.teams) if (team.owner !== id) delete team.requests;
    for (const match of copy.matches || []) {
      const member = cup.teams.some(
        (t) =>
          match.teamIds.includes(t.id) && t.members.some((p) => p.id === id)
      );
      if (!member) delete match.admission;
    }
    return copy;
  }
  getCup(id) {
    const cup = this.cups.get(String(id || ''));
    if (!cup) fail('That tournament does not exist.', 404);
    return clone(cup);
  }
  team(cup, id) {
    return cup.teams.find((t) => t.members.some((p) => p.id === id));
  }
  requireCaptain(cup, id) {
    const team = this.team(cup, id);
    if (!team || team.owner !== id)
      fail('Only your team captain can do that.', 403);
    return team;
  }
  registration(cup) {
    if (cup.phase !== 'registration') fail('The tournament roster is locked.');
  }
  activeMembership(id, except) {
    return [...this.cups.values()].some(
      (c) =>
        c.id !== except &&
        ['registration', 'active'].includes(c.phase) &&
        this.team(c, id)
    );
  }
  async createCup(profile, body) {
    if (this.activeMembership(profile.id))
      fail('Finish or leave your current tournament first.');
    if (
      [...this.cups.values()].filter((c) =>
        ['registration', 'active'].includes(c.phase)
      ).length >= this.maxCups
    )
      fail('All tournament slots are in use.', 409);
    const size = Number(body.size),
      mode = body.mode || 'duel';
    if (![4, 8].includes(size) || !Object.hasOwn(MODES, mode))
      fail('Choose four or eight teams and a soccer mode.');
    const id = randomUUID(),
      team = {
        id: randomUUID(),
        owner: profile.id,
        name: label(body.teamName) || label(profile.name, 20) + ' Team',
        members: [{id: profile.id, name: label(profile.name, 20)}],
        requests: [],
        ready: false,
      };
    const cup = {
      id,
      code: randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase(),
      name: label(body.name) || 'Circuit Cup',
      owner: profile.id,
      size,
      mode,
      teamSize: MODES[mode] / 2,
      phase: 'registration',
      teams: [team],
      matches: [],
      createdAt: this.clock(),
      updatedAt: this.clock(),
      winnerTeamId: null,
    };
    await this.commit([['cup:' + id, cup]]);
  }
  async joinCup(profile, body) {
    const code = String(body.code || '')
      .toUpperCase()
      .replace(/[\s-]/g, '');
    const original = [...this.cups.values()].find((c) => c.code === code);
    if (!original) fail('Check the twelve-character tournament code.', 404);
    const cup = clone(original);
    this.registration(cup);
    if (this.team(cup, profile.id)) return;
    if (this.activeMembership(profile.id, cup.id))
      fail('Finish or leave your current tournament first.');
    if (cup.teams.length >= cup.size)
      fail(
        'The tournament has all its teams. Ask a captain to approve you into an existing team.'
      );
    cup.teams.push({
      id: randomUUID(),
      owner: profile.id,
      name: label(body.teamName) || label(profile.name, 20) + ' Team',
      members: [{id: profile.id, name: label(profile.name, 20)}],
      requests: [],
      ready: false,
    });
    cup.updatedAt = this.clock();
    await this.commit([['cup:' + cup.id, cup]]);
  }
  async requestTeam(profile, body) {
    let cup;
    if (body.cupId) cup = this.getCup(body.cupId);
    else {
      const c = [...this.cups.values()].find(
        (c) =>
          c.code ===
          String(body.code || '')
            .toUpperCase()
            .replace(/[\s-]/g, '')
      );
      if (!c) fail('Check the tournament code.', 404);
      cup = clone(c);
    }
    this.registration(cup);
    if (this.team(cup, profile.id))
      fail('Leave your existing team before requesting another.');
    if (this.activeMembership(profile.id, cup.id))
      fail('Finish or leave your current tournament first.');
    const team = cup.teams.find((t) => t.id === body.teamId);
    if (!team || team.members.length >= cup.teamSize)
      fail('That team is full or unavailable.');
    team.requests ??= [];
    if (!team.requests.some((p) => p.id === profile.id)) {
      if (team.requests.length >= 8)
        fail('That team has too many pending requests.');
      team.requests.push({id: profile.id, name: label(profile.name, 20)});
    }
    await this.commit([['cup:' + cup.id, cup]]);
  }
  async approveMember(profile, body) {
    const cup = this.getCup(body.cupId);
    this.registration(cup);
    const team = this.requireCaptain(cup, profile.id),
      request = team.requests?.find((p) => p.id === body.profileId);
    if (!request || team.members.length >= cup.teamSize)
      fail('That team request is unavailable.');
    if (this.team(cup, request.id) || this.activeMembership(request.id, cup.id))
      fail('That player already joined a team.');
    team.members.push(request);
    team.requests = team.requests.filter((p) => p.id !== request.id);
    team.ready = false;
    await this.commit([['cup:' + cup.id, cup]]);
  }
  async leaveCup(profile, body) {
    const cup = this.getCup(body.cupId);
    this.registration(cup);
    const team = this.team(cup, profile.id);
    if (team) {
      if (team.owner === profile.id)
        cup.teams = cup.teams.filter((t) => t !== team);
      else {
        team.members = team.members.filter((p) => p.id !== profile.id);
        team.ready = false;
      }
    }
    for (const t of cup.teams)
      t.requests = (t.requests || []).filter((p) => p.id !== profile.id);
    if (cup.owner === profile.id) cup.owner = cup.teams[0]?.owner || null;
    if (!cup.teams.length) cup.phase = 'cancelled';
    await this.commit([['cup:' + cup.id, cup]]);
  }
  async setReady(profile, body) {
    const cup = this.getCup(body.cupId);
    this.registration(cup);
    const team = this.requireCaptain(cup, profile.id);
    if (body.ready === true && team.members.length !== cup.teamSize)
      fail(`Your team needs ${cup.teamSize} players before readying.`);
    team.ready = body.ready === true;
    await this.commit([['cup:' + cup.id, cup]]);
  }
  async startCup(profile, body) {
    const cup = this.getCup(body.cupId);
    this.registration(cup);
    if (cup.owner !== profile.id)
      fail('Only the tournament organizer can start.', 403);
    if (
      cup.teams.length !== cup.size ||
      cup.teams.some((t) => !t.ready || t.members.length !== cup.teamSize)
    )
      fail('Fill every team and have every captain ready up first.');
    cup.phase = 'active';
    cup.matches = bracket(cup);
    cup.updatedAt = this.clock();
    await this.commit([['cup:' + cup.id, cup]]);
  }
  async openMatch(profile, body) {
    const cup = this.getCup(body.cupId);
    if (cup.phase !== 'active') fail('That tournament is not active.');
    const match = cup.matches.find((m) => m.id === body.matchId);
    if (!match || !match.teamIds.every(Boolean))
      fail('The previous round has not finished.');
    const team = this.team(cup, profile.id);
    if (!team || !match.teamIds.includes(team.id))
      fail('Only the scheduled teams can open this match.', 403);
    if (['starting', 'playing'].includes(match.state) && match.admission)
      return;
    if (match.state !== 'ready') fail('That match is not ready.');
    if (
      cup.matches.some(
        (m) => m.id !== match.id && ['starting', 'playing'].includes(m.state)
      )
    )
      fail('Another cup match is playing. Wait for it to finish.', 409);
    const players = match.teamIds.flatMap((id, team) =>
      cup.teams
        .find((t) => t.id === id)
        .members.map((p) => ({profileId: p.id, name: p.name, team}))
    );
    const requestId = randomUUID();
    const admission = await this.launchMatch({
      cupId: cup.id,
      cupMatchId: match.id,
      requestId,
      options: {
        mode: cup.mode,
        playlist: 'tournament',
        duration: 300,
        maxPeople: MODES[cup.mode],
        arena: 'random',
      },
      players,
    });
    if (
      typeof admission?.code !== 'string' ||
      admission.code.length > 2048 ||
      typeof admission.address !== 'string'
    )
      fail('The tournament server did not return an invite.', 503);
    const url = new URL(admission.address);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      fail('The tournament server address is invalid.', 503);
    match.requestId = requestId;
    match.admission = {
      code: admission.code,
      address: admission.address,
      expires: Number.isFinite(admission.expires)
        ? admission.expires
        : this.clock() + 15 * 60000,
    };
    match.state = 'starting';
    cup.updatedAt = this.clock();
    await this.commit([['cup:' + cup.id, cup]]);
  }
  async forfeit(profile, body) {
    const cup = this.getCup(body.cupId);
    if (cup.phase !== 'active') fail('That tournament is not active.');
    const team = this.requireCaptain(cup, profile.id),
      match = cup.matches.find((m) => m.id === body.matchId);
    if (
      !match ||
      !match.teamIds.includes(team.id) ||
      match.state === 'complete'
    )
      fail('Your team has no such active match.');
    if (match.state === 'playing')
      fail('Leave the match to forfeit through the authoritative game server.');
    this.advance(
      cup,
      match,
      match.teamIds.find((id) => id !== team.id),
      null,
      'forfeit'
    );
    await this.commit([['cup:' + cup.id, cup]]);
  }
  advance(cup, match, winner, score, reason) {
    match.state = 'complete';
    match.winnerTeamId = winner;
    match.score = score;
    match.reason = reason;
    match.admission = null;
    const next = cup.matches.find(
      (m) =>
        m.round === match.round + 1 && m.index === Math.floor(match.index / 2)
    );
    if (next) {
      next.teamIds[match.index % 2] = winner;
      if (next.teamIds.every(Boolean)) next.state = 'ready';
    } else {
      cup.phase = 'complete';
      cup.winnerTeamId = winner;
    }
    cup.updatedAt = this.clock();
  }
  beginMatch(value) {
    return this.serial(async () => {
      await this.expireReservations();
      if (
        !SAFE_ID.test(value?.id || '') ||
        !Object.hasOwn(MODES, value.mode) ||
        !Array.isArray(value.players)
      )
        fail('Invalid authoritative competition match.');
      if (this.matches.has(value.id)) return {accepted: true, duplicate: true};
      let slot = Array.from({length: this.maxMatches}, (_, i) => i).find(
        (i) => !this.matchSlots.has(i)
      );
      if (slot === undefined) {
        const oldest = [...this.matches.values()]
          .filter((m) => m.complete)
          .sort((a, b) => a.endedAt - b.endedAt)[0];
        if (!oldest) fail('All competition match slots are active.', 503);
        slot = oldest.slot;
      }
      const players = value.players.map((p) => ({
          profileId: p.profileId,
          team: p.team,
          name: label(p.name, 20),
        })),
        capacity = MODES[value.mode];
      if (
        value.botFilled ||
        players.length !== capacity ||
        new Set(players.map((p) => p.profileId)).size !== capacity ||
        players.some(
          (p) => !PROFILE.test(p.profileId || '') || ![0, 1].includes(p.team)
        ) ||
        [0, 1].some(
          (team) =>
            players.filter((p) => p.team === team).length !== capacity / 2
        )
      )
        return {
          accepted: false,
          reason: 'Verified human players are required in every slot.',
        };
      if (players.some((p) => this.isPlaying(p.profileId)))
        return {
          accepted: false,
          reason: 'A player is already in another competitive match.',
        };
      if (!['ranked', 'tournament'].includes(value.playlist))
        return {
          accepted: false,
          reason: 'Casual matches do not change competitive records.',
        };
      if (
        this.ratings.size +
          players.filter(
            (p) => !this.ratings.has(ratingKey(p.profileId, value.mode))
          ).length >
        this.maxProfiles * Object.keys(MODES).length
      )
        fail('Competition player capacity is reached.', 503);
      const record = {
        id: value.id,
        slot,
        mode: value.mode,
        playlist: value.playlist,
        players,
        startedAt: this.clock(),
        complete: false,
      };
      const records = [];
      if (value.playlist === 'tournament') {
        const cup = this.getCup(value.cupId),
          match = cup.matches.find((m) => m.id === value.cupMatchId);
        if (
          cup.phase !== 'active' ||
          !match ||
          match.state !== 'starting' ||
          !match.requestId ||
          match.requestId !== value.requestId
        )
          fail('The tournament match is unavailable.');
        for (const p of players) {
          const registered = cup.teams.find(
            (t) => t.id === match.teamIds[p.team]
          );
          if (!registered?.members.some((member) => member.id === p.profileId))
            fail('The tournament roster does not match.');
        }
        record.cupId = cup.id;
        record.cupMatchId = match.id;
        match.state = 'playing';
        match.gameId = value.id;
        records.push(['cup:' + cup.id, cup]);
      }
      records.push(['match:' + record.slot, record]);
      await this.commit(records);
      return {accepted: true};
    });
  }
  completeMatch(value) {
    return this.serial(async () => {
      const original = this.matches.get(value?.id);
      if (!original)
        return {recorded: false, reason: 'No registered competitive match.'};
      if (original.complete) return {recorded: false, duplicate: true};
      const score = value.score;
      if (
        !Array.isArray(score) ||
        score.length !== 2 ||
        score.some((n) => !Number.isSafeInteger(n) || n < 0 || n > 1000)
      )
        fail('Invalid authoritative score.');
      if (
        value.forfeitTeam !== undefined &&
        ![0, 1].includes(value.forfeitTeam)
      )
        fail('Invalid forfeiting team.');
      const record = clone(original),
        winner =
          value.forfeitTeam === undefined
            ? score[0] === score[1]
              ? null
              : score[0] > score[1]
                ? 0
                : 1
            : 1 - value.forfeitTeam;
      record.complete = true;
      record.endedAt = this.clock();
      record.score = score.slice();
      record.winner = winner;
      record.reason = ['forfeit', 'disconnect', 'ended'].includes(value.reason)
        ? value.reason
        : 'ended';
      const records = [];
      if (record.playlist === 'ranked') {
        const ratings = record.players.map((p) =>
            clone(this.rating(p.profileId, record.mode, p.name))
          ),
          averages = [0, 1].map(
            (team) =>
              ratings
                .filter((r, i) => record.players[i].team === team)
                .reduce((n, r) => n + r.rating, 0) /
              (record.players.length / 2)
          );
        for (const [index, r] of ratings.entries()) {
          const team = record.players[index].team,
            expected =
              1 / (1 + 10 ** ((averages[1 - team] - averages[team]) / 400)),
            result = winner === null ? 0.5 : winner === team ? 1 : 0,
            k = r.played < PLACEMENTS ? 40 : 24;
          const next = Math.max(
            0,
            Math.min(3000, r.rating + Math.round(k * (result - expected)))
          );
          r.lastDelta = next - r.rating;
          r.rating = next;
          r.played++;
          r.wins += winner === team ? 1 : 0;
          r.losses += winner !== null && winner !== team ? 1 : 0;
          r.draws += winner === null ? 1 : 0;
          r.updatedAt = this.clock();
          r.name = record.players[index].name || r.name;
          records.push(['rating:' + ratingKey(r.profileId, r.mode), r]);
        }
      } else if (record.playlist === 'tournament') {
        const cup = this.getCup(record.cupId),
          match = cup.matches.find((m) => m.id === record.cupMatchId);
        if (!match || match.gameId !== record.id || match.state !== 'playing')
          fail('The authoritative tournament match changed.');
        if (winner === null)
          fail('A tournament match must resolve overtime before it ends.');
        this.advance(
          cup,
          match,
          match.teamIds[winner],
          score.slice(),
          record.reason
        );
        records.push(['cup:' + cup.id, cup]);
      }
      records.push(['match:' + record.slot, record]);
      await this.commit(records);
      return {recorded: true, winner, playlist: record.playlist};
    });
  }
}
