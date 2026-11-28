import {SocketLink} from '../transport/socket-link.mjs';
import {sessionHeartbeat} from '../runtime/session-heartbeat.mjs';
import {randomBytes} from 'node:crypto';
import {randomArena} from '../../dist/arenas.js';
import {PartyRoom} from '../../dist/party-room.js';
import {partySecret} from '../../dist/party-transport.js';
import {NET_BUILD, appearance} from '../../dist/network-protocol.js';
import {
  ConnectionQuality,
  networkPreferences,
} from '../../dist/network-quality.js';
import {
  serverOptions,
  serverPlayers,
  modePlayers,
} from '../../dist/server-options.js';
import {ServerInputs} from '../input/player-inputs.mjs';
import {C} from '../../dist/physics.js';
import {makeState} from '../../dist/network-state.js';
import {encodeSnapshotWorld} from '../../dist/snapshot-wire.js';

export class ServerSession extends PartyRoom {
  constructor({
    code,
    options,
    matchmade = false,
    onEmpty = () => {},
    chooseArena = randomArena,
    canStart = () => true,
    onMemberRemoved = () => {},
    onLoadingAborted = () => {},
    migrate = null,
    diagnostics = () => ({}),
    competitionBegin = async () => {},
    competitionComplete = async () => {},
    directoryChanged = () => {},
    ...callbacks
  } = {}) {
    super(callbacks);
    this.role = 'host';
    this.id = -1;
    this.key = partySecret();
    this.code = code;
    this.options = serverOptions(options);
    this.matchmade = matchmade;
    this.look = appearance({name: 'Dedicated Server'});
    this.signaler = {id: 'dedicated', close() {}};
    this.status = 'lobby';
    this.ownerId = null;
    this.onEmpty = onEmpty;
    this.chooseArena = chooseArena;
    this.canStart = canStart;
    this.onMemberRemoved = onMemberRemoved;
    this.onLoadingAborted = onLoadingAborted;
    Object.assign(this, {
      migrate,
      diagnostics,
      competitionBegin,
      competitionComplete,
      directoryChanged,
    });
    this.beat();
  }
  abortLoading(message) {
    super.abortLoading(message);
    this.onLoadingAborted(this);
  }
  startMatch() {
    // Tournament teams/rules are admissions from the trusted bracket, not host
    // preferences. Never start a partial fixture or silently fill it with bots.
    if (
      this.fixedProfiles &&
      (this.members.length !== this.fixedProfiles.size ||
        this.members.some(
          (member) =>
            !member.connected ||
            !member.ready ||
            member.team !== this.fixedProfiles.get(member.profileId)
        ))
    ) {
      this.notice = 'Waiting for every registered tournament player.';
      this.sendLobby();
      return false;
    }
    if (
      this.options.playlist === 'ranked' &&
      (this.members.filter((member) => member.team !== null).length !==
        modePlayers(this.options.mode) ||
        this.members.some((member) => !member.connected))
    ) {
      this.notice =
        'Ranked requires every human driving slot. Find the next match to search again.';
      this.sendLobby();
      return false;
    }
    if (this.transferring) return false;
    if (this.migrate && !this.matchId) {
      const drivers = this.members.filter((m) => m.team !== null);
      if (!drivers.length || this.members.some((m) => !m.connected || !m.ready))
        return false;
      this.transferring = true;
      Promise.resolve(this.migrate(this)).catch(() => {
        this.transferring = false;
        this.notice = 'The regional match could not start. Please retry.';
        this.sendLobby();
      });
      return true;
    }
    if (!this.canStart(this)) {
      this.notice =
        'The free arena is in use. Wait for it to finish, or join the matchmaking queue.';
      this.sendLobby();
      return false;
    }
    return super.startMatch();
  }
  sendLobby() {
    super.sendLobby();
    this.directoryChanged(this);
    if (this.notice && this.notice !== this.lastNotice) {
      this.lastNotice = this.notice;
      this.broadcast({t: 'party-notice', message: this.notice});
    }
  }
  normalizeOptions(value) {
    return serverOptions(value);
  }
  beat() {
    sessionHeartbeat(this);
    if (
      this.matchId &&
      this.clock() - (this.lastDirectoryLease || 0) >= 30000
    ) {
      this.lastDirectoryLease = this.clock();
      this.directoryChanged(this);
    }
    if (this.matchId && !this.closed) {
      const metrics = this.diagnostics();
      this.broadcast(
        {
          t: 'server-diagnostics',
          callbackP95Ms: metrics.callbackP95Ms || 0,
          discardedMs: metrics.discardedMs || 0,
          snapshotDrops: this.snapshotDrops || 0,
          authorityRole: metrics.authorityRole,
          region: metrics.requestedRegion,
        },
        true
      );
    }
    if (
      this.importExpected &&
      this.importDeadline &&
      this.clock() >= this.importDeadline
    ) {
      for (const entry of [...this.entries.values()])
        if (!entry.link?.open)
          this.remove(entry.id, 'The regional connection did not complete.');
      this.importExpected = 0;
      this.notice =
        'A player did not reconnect to the regional match. Please return to your party and retry.';
      this.sendLobby();
    }
  }
  reserve(player) {
    if (
      !Number.isInteger(player.id) ||
      player.id < 0 ||
      player.id > 7 ||
      this.entries.has(player.id) ||
      this.members.length >= 8
    )
      throw Error('Invalid reserved player.');
    const member = {
      id: player.id,
      authId: player.identity.id,
      profileId: player.identity.profileId,
      token: randomBytes(16).toString('hex'),
      look: appearance(player.look),
      team: [0, 1].includes(player.team) ? player.team : null,
      ready: player.ready === true,
      network: networkPreferences(player.network),
      connected: false,
      squadId: player.squadId,
    };
    const entry = {
      id: player.id,
      member,
      remote: new ServerInputs(),
      quality: new ConnectionQuality(),
      lastReceive: this.clock(),
      lastRealtimeAt: this.clock(),
      pings: new Map(),
      chatAt: -Infinity,
    };
    this.members.push(member);
    this.entries.set(player.id, entry);
    return entry;
  }
  attach(socket, packet, identity) {
    let entry = [...this.entries.values()].find(
      (item) =>
        item.member.authId === identity.id ||
        (this.allowedProfiles &&
          identity.profileId &&
          item.member.profileId === identity.profileId)
    );
    if (packet.t === 'server-resume' && !entry)
      throw Error(
        'This player’s recovery slot has expired. Join again with the invite.'
      );
    if (entry?.link?.open && !entry.link.closed)
      throw Error('That player is already connected.');
    if (!entry) {
      if (this.members.length >= this.options.maxPeople)
        throw Error('This lobby is full.');
      const used = new Set(this.members.map((member) => member.id)),
        id = Array.from({length: 8}, (_, n) => n).find((n) => !used.has(n)),
        member = {
          id,
          authId: identity.id,
          profileId: identity.profileId,
          token: randomBytes(16).toString('hex'),
          look: appearance(packet.look),
          team: this.fixedProfiles?.get(identity.profileId) ?? null,
          ready: true,
          connected: true,
        };
      entry = {
        id,
        member,
        remote: new ServerInputs(),
        quality: new ConnectionQuality(),
        lastReceive: this.clock(),
        lastRealtimeAt: this.clock(),
        pings: new Map(),
        chatAt: -Infinity,
      };
      this.members.push(member);
      this.entries.set(id, entry);
      if (this.ownerId === null) this.ownerId = id;
    }
    if (packet.network)
      entry.member.network = networkPreferences(packet.network);
    if (this.allowedProfiles) entry.member.authId = identity.id;
    const resuming =
        !!entry.recovering && !!this.matchId && packet.matchId === this.matchId,
      link = new SocketLink(socket, {build: packet.build || NET_BUILD});
    entry.link = link;
    entry.lastReceive = entry.lastRealtimeAt = this.clock();
    entry.remote = new ServerInputs();
    entry.member.connected = !resuming;
    entry.recovering = resuming;
    entry.resumeSent = resuming;
    link.send({
      t: 'server-welcome',
      build: NET_BUILD,
      key: this.key,
      code: this.code,
      selfId: entry.id,
      ownerId: this.ownerId,
      token: entry.member.token,
      matchId: this.matchId || null,
      matchmade: this.matchmade,
    });
    if (resuming)
      link.send({
        ...this.config(entry, true),
        t: 'party-resume-state',
        key: this.key,
        token: entry.member.token,
      });
    else {
      entry.member.connected = true;
      entry.recovering = false;
      this.sendLobby();
      if (this.matchId) this.sendConfig(entry, !this.pendingMatch);
    }
    this.recovering =
      !!this.matchId &&
      [...this.entries.values()].every((item) => item.recovering);
    return {entry, link};
  }
  chooseFor(member, team) {
    if (
      this.fixedProfiles &&
      team !== this.fixedProfiles.get(member.profileId)
    ) {
      this.notice = 'Tournament teams are locked to the registered roster.';
      this.sendLobby();
      return false;
    }
    if (this.matchmade && this.matchId && this.sim?.phase !== 'ended')
      return false;
    const capacity = modePlayers(this.options.mode),
      perTeam = capacity === 1 ? 1 : capacity / 2;
    if (team !== null && team !== undefined && this.options.mode !== 'custom') {
      if (capacity === 1) team = 0;
      if (
        this.members.filter(
          (other) => other.id !== member.id && other.team !== null
        ).length >= capacity ||
        this.members.filter(
          (other) => other.id !== member.id && other.team === team
        ).length >= perTeam
      ) {
        this.notice = 'That mode’s driving slots are full. You can spectate.';
        this.sendLobby();
        return false;
      }
    }
    return super.chooseFor(member, team);
  }
  configure(options) {
    if (this.fixedProfiles) return false;
    if (
      this.pendingMatch ||
      (this.matchId && this.sim?.phase !== 'ended') ||
      this.matchmade
    )
      return false;
    const next = serverOptions({
      ...options,
      ...(this.options.randomArena ? {randomArena: true} : {}),
    });
    if (
      this.members.filter((member) => member.team !== null).length >
      modePlayers(next.mode)
    ) {
      this.notice =
        'Select Spectate before switching to a mode with fewer driving slots.';
      this.sendLobby();
      return false;
    }
    const modeChanged = this.options.mode !== next.mode;
    this.options = next;
    this.options.maxPeople = Math.max(
      this.options.maxPeople,
      this.members.length
    );
    for (const member of this.members) {
      if (modeChanged) {
        member.team = null;
        member.ready = true;
      }
      // New host settings require fresh rematch consent, while an arena or
      // duration change alone should preserve everyone's chosen team.
      member.rematch = false;
    }
    this.sendLobby();
    return true;
  }
  selectMatchArena() {
    if (['hoops', 'snowday'].includes(this.options.mode)) {
      this.options = {
        ...this.options,
        arena: this.options.mode === 'snowday' ? 'glacier' : 'skyline',
      };
      return;
    }

    if (this.options.randomArena)
      this.options = {
        ...this.options,
        arena: this.chooseArena(this.sim?.options.arena),
      };
  }
  makeSimulation(id, players) {
    super.makeSimulation(id, serverPlayers(this.options, players));
    // Clients build their visible replay from received states. The headless
    // authority never consumes its own camera replay or needs those copies.
    this.sim.recordReplay = false;
    this.competitionStarted = false;
    this.competitionFinished = false;
    this.competitionRetries = 0;
    this.competitionReady = Promise.resolve();
    if (this.options.playlist === 'ranked' || this.competitionContext) {
      const humans = players.filter((p) => !p.bot && this.entries.has(p.id));
      this.competitionReady = Promise.resolve(
        this.competitionBegin({
          id,
          mode: this.options.mode,
          playlist: this.competitionContext
            ? 'tournament'
            : this.options.playlist,
          players: humans.map((p) => ({
            profileId: this.entries.get(p.id).member.profileId,
            name: this.entries.get(p.id).member.look.name,
            team: p.team,
          })),
          botFilled: humans.length < modePlayers(this.options.mode),
          ...this.competitionContext,
        })
      )
        .then((result) => {
          this.competitionStarted = result?.accepted === true;
          if (!this.competitionStarted)
            throw Error('Competitive admission was rejected.');
        })
        .catch(() => {
          this.competitionStarted = false;
          this.notice =
            'Competition tracking is unavailable. This match will not award a rating.';
          this.broadcast({t: 'party-notice', message: this.notice});
        });
    }

    for (const entry of this.entries.values())
      entry.remote = new ServerInputs();
  }
  stateFor(entry, world = null) {
    return {
      ...super.stateFor(entry, world),
      net: {
        inputQueueMs: Math.round(entry.remote.queue.length * C.step * 1000),
        inputTick: entry.remote.inputTick ?? entry.remote.ack,
      },
    };
  }
  config(entry, join = false) {
    return {...super.config(entry, join), matchmade: this.matchmade};
  }
  receiveClient(entry, packet) {
    if (this.transferring) return;
    if (packet.t === 'party-appearance') {
      if (
        !this.pendingMatch &&
        (!this.matchId || this.sim?.phase === 'ended')
      ) {
        entry.member.look = appearance({...entry.member.look, ...packet.look});
        this.sendLobby();
      }
      return;
    }
    if (packet.t === 'server-configure' || packet.t === 'server-start') {
      if (entry.id !== this.ownerId || this.matchmade) {
        entry.link?.send({
          t: 'party-notice',
          message: 'Only the lobby owner can change settings or start.',
        });
        return;
      }
      if (packet.t === 'server-configure') this.configure(packet.options);
      else this.startMatch();
      return;
    }
    if (
      packet.t === 'practice' &&
      packet.matchId === this.matchId &&
      this.active &&
      this.matchOwners?.get(entry.id) === entry.member.token &&
      this.sim.cars[0]?.id === entry.id
    ) {
      if (packet.action === 'reset') this.sim.resetPractice();
      else if (packet.action === 'next') this.sim.nextDrill();
      this.publish(true);
      return;
    }
    // Position, velocity, score and time fields from clients are never applied.
    this.receiveHost(entry, packet);
  }
  lostPeer(entry) {
    if (this.closed || this.entries.get(entry.id) !== entry || entry.recovering)
      return;
    entry.recovering = true;
    entry.resumeSent = false;
    entry.deadline = this.clock() + 20000;
    entry.member.connected = false;
    entry.remote = new ServerInputs();
    const old = entry.link;
    entry.link = null;
    old?.close();
    this.recovering =
      !!this.matchId &&
      [...this.entries.values()].every((item) => item.recovering);
    if (this.recovering) this.recoveryDeadline = entry.deadline;
    this.sendLobby();
  }
  recoverLink() {} // Browsers reconnect to the same public server, not a peer queue.
  retryRecovery(entry) {
    const old = entry.link;
    entry.link = null;
    entry.resumeSent = false;
    old?.close();
  }
  publish(force = false) {
    const now = this.clock();
    if (
      !this.active ||
      (!force &&
        (this.hostPaused ||
          this.sim.phase === 'ended' ||
          now - this.lastPublish < 1000 / 30))
    )
      return;
    this.lastPublish = now;
    let world, encoded;
    for (const entry of this.entries.values())
      if (entry.link?.open && !entry.recovering) {
        world ??= makeState(this.sim, 0, 0, this.matchId);
        encoded ??= encodeSnapshotWorld(world);
        if (!entry.link.sendSnapshot(encoded, this.stateFor(entry, world)))
          this.snapshotDrops = (this.snapshotDrops || 0) + 1;
      }
  }
  finishCompetition(forfeitTeam, reason = 'ended') {
    if (this.competitionFinished || !this.sim) return;
    this.competitionFinished = true;
    const result = {
      id: this.matchId,
      score: [...this.sim.score],
      ...(forfeitTeam === undefined ? {} : {forfeitTeam}),
      reason,
    };
    if (forfeitTeam !== undefined)
      this.broadcast({
        t: 'party-competition-result',
        matchId: this.matchId,
        winner: 1 - forfeitTeam,
        forfeitTeam,
        score: result.score,
      });
    this.competitionReady
      .then(() =>
        this.competitionStarted ? this.competitionComplete(result) : null
      )
      .catch(() => {
        if ((this.competitionRetries = (this.competitionRetries || 0) + 1) <= 3)
          this.later(() => {
            this.competitionFinished = false;
            this.finishCompetition(forfeitTeam, reason);
          }, 1000);
      });
  }
  remove(id, reason) {
    const member = this.entries.get(id)?.member;
    if (!member) return;
    const competitive =
      this.sim &&
      this.sim.phase !== 'ended' &&
      !this.pendingMatch &&
      (this.options.playlist === 'ranked' || this.competitionContext);
    super.remove(id, reason);
    if (competitive && member?.team !== null && member?.team !== undefined) {
      const remains = [...this.entries.values()].some(
        (e) => e.member.team === member.team
      );
      if (!remains) {
        this.finishCompetition(member.team, 'disconnect');
        if (this.sim.phase !== 'ended') this.sim.end();
        this.publish(true);
      }
    }
    if (this.ownerId === id) {
      this.ownerId =
        this.members.find((m) => m.connected)?.id ??
        this.members[0]?.id ??
        null;
      this.broadcast({t: 'server-owner', ownerId: this.ownerId});
    }
    this.onMemberRemoved(member, this);
    if (!this.entries.size) this.onEmpty(this);
  }
  pump(dt, deferPublish = false) {
    if (!this.matchId || this.pendingMatch || this.recovering || this.closed)
      return;
    this.hostStep({}, dt);
    const events = this.sim.events.splice(0);
    if (events.length) this.events(events);
    if (
      (this.options.playlist === 'ranked' || this.competitionContext) &&
      this.sim.phase === 'ended'
    )
      this.finishCompetition();
    if (!deferPublish) this.publish();
  }
}
