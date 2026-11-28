import {normalizeHitboxFamily} from './hitboxes.js';
import {normalizeArena} from './arenas.js';
import {
  PartySignaler,
  partySecret,
  partyInvite,
  parsePartyInvite,
} from './party-transport.js';
import {RoomTransport} from './network-transport.js';
import {
  NET_BUILD,
  appearance,
  RemoteInputs,
  packInputFrames,
} from './network-protocol.js';
import {Simulation, makeCar, C} from './physics.js';
import {
  GuestReplica,
  makeState,
  validState,
  cleanEvents,
} from './network-state.js';
import {ConnectionQuality} from './network-quality.js';
import {playerName, chatText} from './social.js';
import {ChatHistory} from './chat-history.js';
import {compactSnapshot} from './snapshot.js';

const colors = {
    blue: '#299bff',
    ivory: '#e8efec',
    violet: '#a985fc',
    mint: '#53dbbd',
  },
  validToken = (value) =>
    typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
export function partyOptions(value = {}) {
  value ||= {};
  return {
    mode: 'custom',
    duration: Math.max(
      60,
      Math.min(1800, Math.round(Number(value.duration) || 300))
    ),
    maxPeople: Math.max(
      2,
      Math.min(8, Math.round(Number(value.maxPeople) || 4))
    ),
    arena: normalizeArena(value.arena),
  };
}
const publicMember = (member) => ({
  id: member.id,
  name: member.look.name,
  look: member.look,
  team: member.team,
  ready: member.ready,
  connected: member.connected,
  rematch: !!member.rematch,
  ...(member.squadId ? {partyId: member.squadId} : {}),
});
const compact = compactSnapshot;

export class PartyRoom {
  normalizeOptions(value) {
    return partyOptions(value);
  }
  constructor({
    Signaler = PartySignaler,
    Transport = RoomTransport,
    clock = () => performance.now(),
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (id) => clearTimeout(id),
    prepare = async () => {},
    onChange = () => {},
    onMatch = () => {},
    onEvents = () => {},
    onChat = () => {},
    onChatState = () => {},
    onDisconnect = () => {},
  } = {}) {
    Object.assign(this, {
      Signaler,
      Transport,
      clock,
      setTimer,
      clearTimer,
      prepare,
      onChange,
      onMatch,
      onEvents,
      onChat,
      onChatState,
      onDisconnect,
    });
    this.party = true;
    this.matchmade = false;
    this.options = partyOptions();
    this.closed = false;
    this.status = 'idle';
    this.members = [];
    this.entries = new Map();
    this.token = partySecret();
    this.hostPaused = false;
    this.recovering = false;
    this.rtt = 0;
    this.quality = new ConnectionQuality();
    this.lastReceive = this.lastRealtimeAt = clock();
    this.sequence = 0;
    this.lastPublish = -Infinity;
    this.chatAt = -Infinity;
    this.chatSeen = new Set();
    this.tasks = new Set();
    this.chat = new ChatHistory({
      clock,
      setTimer,
      clearTimer,
      onChange: (state) => {
        if (this.closed) return;
        this.onChatState(state);
        if (this.role === 'host')
          this.broadcast({t: 'party-chat-state', state});
      },
    });
  }
  get canManage() {
    return this.role === 'host';
  }
  get connectionInfo() {
    if (this.role !== 'host') return this.link?.connectionInfo;
    return [...this.entries.values()].find(
      (entry) => entry.quality === this.quality
    )?.link?.connectionInfo;
  }
  get connected() {
    return (
      !this.closed &&
      (this.role === 'host'
        ? !!this.signaler?.id
        : !!this.link?.open && this.admitted)
    );
  }
  get active() {
    return (
      this.connected &&
      !!this.matchId &&
      this.status === 'playing' &&
      !this.recovering
    );
  }
  get self() {
    return this.members.find((member) => member.id === this.id);
  }
  get rematchWanted() {
    return !!this.self?.rematch;
  }
  get remoteRematch() {
    return this.members
      .filter((member) => member.team !== null && member.id !== this.id)
      .every((member) => member.rematch);
  }
  change(status = this.status) {
    this.status = status;
    this.onChange(this);
  }
  later(fn, ms) {
    const timer = this.setTimer(() => {
      this.tasks.delete(timer);
      if (!this.closed) fn();
    }, ms);
    timer.unref?.();
    this.tasks.add(timer);
    return timer;
  }
  create(options, look) {
    this.role = 'host';
    this.id = 0;
    this.key = partySecret();
    this.look = appearance(look);
    this.options = partyOptions(options);
    this.members = [
      {
        id: 0,
        token: this.token,
        look: this.look,
        name: this.look.name,
        team: null,
        ready: true,
        connected: true,
      },
    ];
    this.openSignaler();
    this.change('connecting');
  }
  join(code, look) {
    const invite = parsePartyInvite(code);
    this.role = 'guest';
    this.key = invite.key;
    this.hostAddress = invite.host;
    this.code = invite.code;
    this.look = appearance(look);
    this.change('connecting');
    this.openSignaler();
    this.joinTimer = this.later(() => {
      if (!this.admitted)
        this.fail(
          'The lobby could not be reached. Check the invite and ask the host for a fresh code.'
        );
    }, 25000);
  }
  openSignaler() {
    this.signaler = new this.Signaler({
      onRegistered: (id) => {
        if (this.closed) return;
        if (this.role === 'host') {
          this.code = partyInvite(id, this.key);
          this.broadcast({t: 'party-address', host: id});
          this.change();
        } else if (!this.link?.open && !this.recovering) this.requestJoin();
      },
      onRequest: (source, payload) => this.admit(source, payload),
      onResponse: (source, type, payload) => {
        if (this.closed || this.role !== 'guest' || source !== this.hostAddress)
          return;
        if (type === 'party-reject') {
          this.fail(payload?.reason || 'The lobby is unavailable.');
          return;
        }
        if (!this.link || this.link.closed) this.openDirect(source, true);
      },
      onError: (reason) => this.fail(reason),
    });
    this.beat();
  }
  requestJoin() {
    if (this.closed) return;
    this.signaler.send(this.hostAddress, 'party-request', {
      build: NET_BUILD,
      key: this.key,
      token: this.token,
      look: this.look,
    });
  }
  admit(source, payload) {
    if (this.role !== 'host' || this.closed) return;
    let reason = '';
    if (payload?.build !== NET_BUILD)
      reason = 'Game versions differ. Both players should reload.';
    else if (payload.key !== this.key || !validToken(payload.token))
      reason = 'The lobby invite could not be verified.';
    else if (
      this.members.length >= this.options.maxPeople &&
      !this.members.some((member) => member.token === payload.token)
    )
      reason = 'This lobby is full.';
    if (reason) {
      this.signaler.send(source, 'party-reject', {reason});
      return;
    }
    let member = this.members.find((member) => member.token === payload.token);
    if (
      member &&
      this.entries.get(member.id)?.link &&
      !this.entries.get(member.id).link.closed
    ) {
      this.signaler.send(source, 'party-reject', {
        reason: 'That player is already connected.',
      });
      return;
    }
    if (!member) {
      const used = new Set(this.members.map((member) => member.id));
      const id = Array.from({length: 8}, (_, n) => n).find((n) => !used.has(n));
      member = {
        id,
        token: payload.token,
        look: appearance(payload.look),
        team: null,
        ready: true,
        connected: false,
      };
      this.members.push(member);
    }
    const previous = this.entries.get(member.id);
    if (previous) {
      this.entries.delete(member.id);
      previous.link?.close();
    }
    const entry = {
      id: member.id,
      member,
      remote: new RemoteInputs(),
      quality: new ConnectionQuality(),
      lastReceive: this.clock(),
      lastRealtimeAt: this.clock(),
      pings: new Map(),
      chatAt: -Infinity,
    };
    this.entries.set(entry.id, entry);
    this.openDirect(source, false, entry);
    this.signaler.send(source, 'party-accept', {build: NET_BUILD});
    this.change();
  }
  openDirect(source, initiator, entry = null) {
    if (this.closed) return;
    let link;
    const current = () =>
      entry
        ? this.entries.get(entry.id) === entry && entry.link === link
        : this.link === link;
    link = this.signaler.peer(
      source,
      initiator,
      this.callbacks(entry, current)
    );
    if (entry) entry.link = link;
    else this.link = link;
  }
  callbacks(entry, current = () => true) {
    return {
      onOpen: () => {
        if (this.closed || !current()) return;
        if (this.role === 'host') {
          entry.member.connected = true;
          this.sendLobby();
          if (this.matchId) this.sendConfig(entry, true);
        } else this.change('connecting');
      },
      onPacket: (packet) => {
        if (this.closed || !current()) return;
        if (entry) this.receiveHost(entry, packet);
        else this.receiveGuest(packet);
      },
      onClose: (reason) => {
        if (this.closed || !current()) return;
        if (entry) this.lostPeer(entry, reason);
        else this.lostHost(reason);
      },
    };
  }
  sendLobby() {
    if (this.role !== 'host') return;
    const roster = this.members.map(publicMember);
    for (const entry of this.entries.values())
      if (entry.link?.open)
        entry.link.send({
          t: 'party-lobby',
          build: NET_BUILD,
          key: this.key,
          selfId: entry.id,
          roster,
          options: this.options,
          code: this.code,
          preparing: !!this.pendingMatch,
          chatState: this.chat.state(),
        });
    this.change();
  }
  broadcast(packet, realtime = false) {
    for (const entry of this.entries.values())
      if (entry.link?.open && !entry.recovering)
        entry.link.send(packet, realtime);
  }
  receiveHost(entry, packet) {
    if (this.entries.get(entry.id) !== entry) return;
    entry.lastReceive = this.clock();
    if (Number.isSafeInteger(packet.w)) {
      entry.lastRealtimeAt = this.clock();
      entry.quality.delivery.receive(packet.w);
    }
    if (entry.recovering) {
      this.resumeHost(entry, packet);
      return;
    }
    if (packet.t === 'party-choice') {
      this.chooseFor(entry.member, packet.team);
      return;
    }
    if (packet.t === 'party-ready') {
      if (this.pendingMatch) return;
      entry.member.ready = packet.ready === true;
      this.sendLobby();
      this.maybeRematch();
      return;
    }
    if (packet.t === 'party-profile') {
      entry.member.look.name = playerName(packet.name);
      this.applyNames();
      this.sendLobby();
      return;
    }
    if (packet.t === 'party-chat') {
      this.receiveChat(entry, packet);
      return;
    }
    if (packet.t === 'bye') {
      this.remove(
        entry.id,
        packet.reason === 'next'
          ? 'The player is finding their next match.'
          : 'The player left.'
      );
      return;
    }
    if (packet.t === 'ping') {
      entry.quality.report(packet.loss);
      entry.link.send({t: 'pong', id: packet.id, at: packet.at}, true);
      return;
    }
    if (packet.t === 'pong') {
      this.pong(entry, packet);
      return;
    }
    if (packet.t === 'party-loaded' && packet.matchId === this.pendingMatch) {
      this.startWaiting?.delete(entry.id);
      this.maybeGo();
      return;
    }
    if (packet.t === 'party-joined' && packet.matchId === this.matchId) {
      entry.link.send({t: 'party-go', matchId: this.matchId, join: true});
      return;
    }
    if (packet.matchId !== this.matchId) return;
    if (
      packet.t === 'input' &&
      entry.member.team !== null &&
      this.matchOwners?.get(entry.id) === entry.member.token &&
      this.sim?.cars.some((car) => car.id === entry.id)
    )
      entry.remote.receive(packet.frames, this.clock());
    else if (packet.t === 'skip' && this.sim.phase === 'goal') {
      this.sim.skipReplay();
      this.publish(true);
    } else if (packet.t === 'party-rematch' && this.sim?.phase === 'ended') {
      entry.member.rematch = packet.wanted === true;
      this.sendLobby();
      this.maybeRematch();
    }
  }
  receiveGuest(packet) {
    this.lastReceive = this.clock();
    if (Number.isSafeInteger(packet.w)) {
      this.lastRealtimeAt = this.clock();
      this.quality.delivery.receive(packet.w);
    }
    if (this.recovering) {
      this.resumeGuest(packet);
      return;
    }
    if (packet.t === 'party-lobby') {
      if (
        packet.build !== NET_BUILD ||
        packet.key !== this.key ||
        !Array.isArray(packet.roster) ||
        packet.roster.length > 8
      ) {
        this.fail('The lobby could not be verified.');
        return;
      }
      this.id = packet.selfId;
      this.members = packet.roster.map((member) => ({
        ...member,
        look: appearance(member.look),
      }));
      this.preparing = packet.preparing === true;
      this.options = this.normalizeOptions(packet.options);
      this.applyNames();
      this.code = packet.code;
      if (packet.chatState) this.chat.replace(packet.chatState);
      this.admitted = true;
      if (!this.matchId) this.change(this.preparing ? 'starting' : 'lobby');
      else this.change();
      return;
    }
    if (!this.admitted) return;
    if (packet.t === 'party-load-aborted') {
      this.loadGeneration = (this.loadGeneration || 0) + 1;
      this.pendingMatch = this.matchId = this.sim = this.replica = null;
      this.preparing = false;
      this.notice = chatText(packet.message);
      this.change('lobby');
      return;
    }
    if (packet.t === 'party-address') {
      if (/^[a-f0-9-]{36}$/.test(packet.host)) this.hostAddress = packet.host;
      return;
    }
    if (packet.t === 'party-config') {
      this.loadConfig(packet);
      return;
    }
    if (packet.t === 'party-go' && packet.matchId === this.matchId) {
      this.pendingMatch = null;
      this.preparing = false;
      this.change('playing');
      this.present();
      return;
    }
    if (packet.t === 'party-chat') {
      this.displayChat(packet);
      return;
    }
    if (packet.t === 'party-chat-state') {
      this.chat.replace(packet.state);
      return;
    }
    if (packet.t === 'party-notice') {
      this.notice = chatText(packet.message);
      this.change();
      return;
    }
    if (packet.t === 'bye') {
      this.fail(packet.reason || 'The host left the lobby.');
      return;
    }
    if (packet.t === 'ping') {
      this.quality.report(packet.loss);
      this.link.send({t: 'pong', id: packet.id, at: packet.at}, true);
      return;
    }
    if (packet.t === 'pong') {
      this.pong(this, packet);
      return;
    }
    if (packet.matchId !== this.matchId) return;
    if (packet.t === 'state') this.replica?.receive(packet, this.clock());
    else if (packet.t === 'events' && validState(packet.state, this.sim)) {
      this.replica.receive(packet.state, this.clock());
      this.onEvents(
        this.replica.filterAuthoritativeEvents(
          cleanEvents(packet.events),
          packet.state
        )
      );
    } else if (packet.t === 'pause') {
      if (validState(packet.state, this.sim))
        this.replica.receive(packet.state, this.clock());
      this.hostPaused = packet.paused === true;
      this.replica.paused = this.hostPaused;
      if (this.hostPaused) this.replica.pending.length = 0;
      this.change();
    }
  }
  chooseFor(member, team) {
    if (this.pendingMatch) {
      this.notice = 'Teams are locked while vehicles prepare.';
      this.sendLobby();
      return false;
    }
    const next = team === 0 || team === 1 ? team : null;
    if (this.matchId && this.sim?.phase !== 'ended') {
      this.notice = 'Team choices are available again after this match.';
      this.sendLobby();
      return false;
    }
    if (
      next !== null &&
      this.members.filter(
        (other) => other.id !== member.id && other.team === next
      ).length >= 4
    ) {
      this.notice = 'That team already has four players.';
      this.sendLobby();
      return false;
    }
    member.team = next;
    member.ready = next === null;
    member.rematch = false;
    this.notice = '';
    this.sendLobby();
    return true;
  }
  chooseTeam(team) {
    if (this.role === 'host') return this.chooseFor(this.self, team);
    return this.link?.send({t: 'party-choice', team});
  }
  setReady(ready) {
    if (this.pendingMatch || this.preparing) return;
    if (this.role === 'host') {
      this.self.ready = !!ready;
      this.sendLobby();
      this.maybeRematch();
    } else this.link?.send({t: 'party-ready', ready: !!ready});
  }
  configure(options) {
    if (
      this.role !== 'host' ||
      this.pendingMatch ||
      (this.matchId && this.sim?.phase !== 'ended')
    )
      return false;
    this.options = partyOptions(options);
    this.options.maxPeople = Math.max(
      this.options.maxPeople,
      this.members.length
    );
    for (const member of this.members) member.rematch = false;
    this.sendLobby();
    return true;
  }
  players() {
    return this.members
      .filter((member) => member.team !== null && member.connected)
      .map((member) => ({
        id: member.id,
        team: member.team,
        look: member.look,
        token: member.token,
      }));
  }
  selectMatchArena() {}
  async startMatch() {
    if (this.role !== 'host' || this.closed || this.pendingMatch) return false;
    const players = this.players();
    if (
      this.sim?.phase === 'ended' &&
      players.some(
        (player) =>
          !this.members.find((member) => member.id === player.id).rematch
      )
    )
      return false;
    if (
      this.members.some((member) => member.team !== null && !member.connected)
    )
      return false;
    if (
      !players.length ||
      players.some(
        (player) =>
          !this.members.find((member) => member.id === player.id).ready
      )
    )
      return false;
    this.selectMatchArena();
    const id = crypto.randomUUID();
    this.pendingMatch = id;
    this.hostLoaded = false;
    this.change('starting');
    this.sendLobby();
    try {
      await this.prepare(
        players.map((player) => player.look.body),
        this.options
      );
      if (this.closed || this.pendingMatch !== id) return false;
      if (
        players.some(
          (player) =>
            !this.members.some(
              (member) =>
                member.id === player.id &&
                member.token === player.token &&
                member.connected &&
                member.team === player.team
            )
        )
      ) {
        this.pendingMatch = null;
        this.notice =
          'A player left during preparation. Ready up and start again.';
        this.change('lobby');
        this.sendLobby();
        return false;
      }
      this.makeSimulation(id, players);
      this.startWaiting = new Set(
        [...this.entries.values()]
          .filter((entry) => entry.link?.open && !entry.recovering)
          .map((entry) => entry.id)
      );
      this.hostLoaded = true;
      for (const entry of this.entries.values())
        if (this.startWaiting.has(entry.id)) this.sendConfig(entry, false);
      this.maybeGo();
      this.later(() => {
        if (this.pendingMatch === id) {
          this.pendingMatch = null;
          this.abortLoading(
            'A player could not finish loading. Your party can search again.'
          );
        }
      }, 60000);
      return true;
    } catch {
      this.pendingMatch = null;
      this.notice =
        'The arena or a vehicle could not load. Try starting the match again.';
      this.change('lobby');
      this.sendLobby();
      return false;
    }
  }
  abortLoading(message) {
    this.pendingMatch = this.matchId = null;
    this.sim = this.replica = null;
    this.startWaiting?.clear();
    this.notice = message;
    this.broadcast({t: 'party-load-aborted', message});
    this.change('lobby');
    this.sendLobby();
  }
  makeSimulation(id, players) {
    if (this.role === 'host')
      this.matchOwners = new Map(
        players.map((player) => [player.id, player.token])
      );
    this.matchId = id;
    this.sequence = 0;
    this.sim = new Simulation({
      ...this.options,
      players: players.map((player) => ({
        id: player.id,
        team: player.team,
        bot: player.bot === true,
        hitboxFamily: appearance(player.look).hitboxFamily,
      })),
      humanIds: players
        .filter((player) => !player.bot)
        .map((player) => player.id),
    });
    this.sim.localPlayerId = players.some((player) => player.id === this.id)
      ? this.id
      : null;
    for (const car of this.sim.cars) {
      const player = players.find((player) => player.id === car.id),
        look = appearance(player.look);
      car.networkRole = car.id === 0 ? 'host' : 'guest';
      car.playerName = look.name;
      car.appearance = {
        body: look.body,
        style: look.style,
        color:
          look.paint === 'blue' && car.team === 1
            ? '#f39838'
            : colors[look.paint],
      };
    }
    for (const entry of this.entries.values())
      entry.remote = new RemoteInputs();
    for (const member of this.members) member.rematch = false;
    this.hostPaused = false;
  }
  stateFor(entry, world = null) {
    return world
      ? {...world, n: ++this.sequence, ack: entry.remote.ack}
      : makeState(this.sim, ++this.sequence, entry.remote.ack, this.matchId);
  }
  config(entry, join = false) {
    return {
      t: 'party-config',
      build: NET_BUILD,
      matchId: this.matchId,
      join,
      selfId: entry.id,
      playerId:
        this.matchOwners?.get(entry.id) === entry.member.token
          ? entry.id
          : null,
      players: this.sim.cars.map((car) => ({
        id: car.id,
        team: car.team,
        bot: car.bot === true,
        look: {
          body: car.appearance.body,
          name: car.playerName,
          paint: 'blue',
          style: car.appearance.style,
          hitboxFamily: normalizeHitboxFamily(car.hitbox),
        },
        color: car.appearance.color,
      })),
      options: this.options,
      state: this.stateFor(entry),
      paused: this.hostPaused,
      chatState: this.chat.state(),
    };
  }
  sendConfig(entry, join) {
    entry.link.send(this.config(entry, join));
  }
  async loadConfig(packet) {
    if (
      packet.build !== NET_BUILD ||
      typeof packet.matchId !== 'string' ||
      !Array.isArray(packet.players) ||
      packet.players.length < 1 ||
      packet.players.length > 8 ||
      new Set(packet.players.map((player) => player.id)).size !==
        packet.players.length ||
      packet.players.some(
        (player) =>
          !Number.isInteger(player.id) ||
          player.id < 0 ||
          player.id > 7 ||
          ![0, 1].includes(player.team)
      )
    ) {
      this.fail('Invalid custom match configuration.');
      return;
    }
    const generation = (this.loadGeneration = (this.loadGeneration || 0) + 1),
      players = packet.players;
    this.change('starting');
    this.preparing = true;
    this.loadingStage = 'assets';
    try {
      await this.prepare(
        players.map((player) => appearance(player.look).body),
        this.normalizeOptions(packet.options)
      );
      if (
        this.closed ||
        this.recovering ||
        !this.link?.open ||
        generation !== this.loadGeneration
      )
        return;
      this.loadingStage = 'simulation';
      this.options = this.normalizeOptions(packet.options);
      this.makeSimulation(packet.matchId, players);
      this.sim.localPlayerId =
        packet.playerId === this.id &&
        players.some((player) => player.id === this.id)
          ? this.id
          : null;
      for (const car of this.sim.cars) {
        const player = players.find((player) => player.id === car.id);
        if (/^#[a-f0-9]{6}$/i.test(player.color))
          car.appearance.color = player.color;
      }
      this.loadingStage = 'snapshot';
      this.replica = new GuestReplica(this.sim, this.sim.localPlayerId);
      if (!this.replica.receive(packet.state, this.clock())) throw Error();
      this.hostPaused = packet.paused === true;
      this.replica.paused = this.hostPaused;
      if (packet.chatState) this.chat.replace(packet.chatState);
      this.pendingMatch = packet.join ? null : packet.matchId;
      this.link.send({
        t: packet.join ? 'party-joined' : 'party-loaded',
        matchId: packet.matchId,
      });
    } catch (error) {
      if (this.closed || generation !== this.loadGeneration) return;
      this.preparationError =
        this.loadingStage +
        ': ' +
        String(error?.message || 'Invalid initial state').slice(0, 180);
      this.fail('The arena or a selected vehicle could not load.');
    }
  }
  present() {
    if (this.presentedMatch === this.matchId) return;
    this.presentedMatch = this.matchId;
    this.onMatch(this.sim, this);
  }
  maybeGo() {
    if (!this.pendingMatch || !this.hostLoaded || this.startWaiting?.size)
      return;
    if (!this.players().length) {
      this.pendingMatch = null;
      this.hostLoaded = false;
      this.notice = 'No players remain. Choose a team before starting.';
      this.change('lobby');
      this.sendLobby();
      return;
    }
    const id = this.pendingMatch;
    this.pendingMatch = null;
    this.change('playing');
    this.present();
    this.broadcast({t: 'party-go', matchId: id});
    this.sendLobby();
  }
  inputs() {
    const inputs = new Map();
    for (const entry of this.entries.values())
      if (entry.member.team !== null)
        inputs.set(
          entry.id,
          entry.recovering ? {} : entry.remote.next(this.clock())
        );
    return inputs;
  }
  hostStep(input, dt) {
    if (this.role !== 'host' || !this.active || this.hostPaused) return false;
    const inputs = this.inputs();
    if (this.sim.localPlayerId !== null)
      inputs.set(this.sim.localPlayerId, input);
    this.sim.step({}, dt, inputs);
    return true;
  }
  guestStep(input) {
    if (this.active && !this.hostPaused && this.sim.localPlayerId !== null) {
      this.replica.step(input);
      const events = this.replica.drainPredictedEvents();
      if (events.length) this.onEvents(events);
    }
  }
  sendInputs(force = false) {
    const now = this.clock();
    if (
      this.role !== 'guest' ||
      !this.active ||
      this.hostPaused ||
      this.sim.localPlayerId === null ||
      (!force && now - (this.lastInput || 0) < 1000 / 60)
    )
      return;
    this.lastInput = now;
    const frames = packInputFrames(this.replica.inputFrames());
    if (frames.length)
      this.link.send({t: 'input', matchId: this.matchId, frames}, true);
  }
  publish(force = false) {
    const now = this.clock(),
      interval = 1000 / (this.sim?.cars.length > 2 ? 20 : 30);
    if (
      this.role !== 'host' ||
      !this.active ||
      (!force &&
        (this.hostPaused ||
          this.sim.phase === 'ended' ||
          now - this.lastPublish < interval))
    )
      return;
    this.lastPublish = now;
    let world = null;
    for (const entry of this.entries.values())
      if (entry.link?.open && !entry.recovering) {
        const state = world
          ? this.stateFor(entry, world)
          : compact(this.stateFor(entry));
        world ||= state;
        entry.link.send(state, true);
      }
  }
  events(events) {
    if (this.role !== 'host' || !this.active || !events.length) return;
    const cleaned = cleanEvents(events.slice(0, 24));
    let world = null;
    for (const entry of this.entries.values())
      if (entry.link?.open && !entry.recovering) {
        const state = world
          ? this.stateFor(entry, world)
          : compact(this.stateFor(entry));
        world ||= state;
        entry.link.send({
          t: 'events',
          matchId: this.matchId,
          events: cleaned,
          state,
        });
      }
  }
  setPaused(paused) {
    if (this.role !== 'host' || !this.matchId) return;
    this.hostPaused = !!paused;
    for (const entry of this.entries.values())
      if (entry.link?.open && !entry.recovering)
        entry.link.send({
          t: 'pause',
          matchId: this.matchId,
          paused: this.hostPaused,
          state: compact(this.stateFor(entry)),
        });
    this.change();
  }
  skipReplay() {
    if (!this.active) return;
    if (this.role === 'host') {
      this.sim.skipReplay();
      this.publish(true);
    } else this.link.send({t: 'skip', matchId: this.matchId});
  }
  requestRematch(wanted = true) {
    if (!this.active || this.sim.phase !== 'ended' || this.self.team === null)
      return false;
    if (this.role === 'host') {
      this.self.rematch = !!wanted;
      this.sendLobby();
      this.maybeRematch();
    } else
      this.link.send({
        t: 'party-rematch',
        matchId: this.matchId,
        wanted: !!wanted,
      });
    return true;
  }
  maybeRematch() {
    const players = this.members.filter((member) => member.team !== null);
    if (
      this.role === 'host' &&
      this.sim?.phase === 'ended' &&
      players.length &&
      players.every((member) => member.connected && member.rematch)
    )
      this.startMatch();
  }
  updateProfile(name) {
    this.look.name = playerName(name);
    if (this.role === 'host') {
      this.self.look.name = this.look.name;
      this.applyNames();
      this.sendLobby();
    } else this.link?.send({t: 'party-profile', name: this.look.name});
  }
  applyNames() {
    for (const car of this.sim?.cars || []) {
      const member = this.members.find((member) => member.id === car.id);
      if (member) car.playerName = member.look.name;
    }
  }
  sendChat(value) {
    const text = chatText(value);
    if (!text || !this.connected || this.clock() - this.chatAt < 800)
      return false;
    this.chatAt = this.clock();
    const packet = {t: 'party-chat', id: crypto.randomUUID(), text};
    if (this.role === 'host') {
      packet.name = this.look.name;
      this.displayChat(packet);
      this.broadcast(packet);
      this.chat.add(packet);
    } else this.link.send(packet);
    return true;
  }
  receiveChat(entry, packet) {
    if (this.clock() - entry.chatAt < 700) return;
    entry.chatAt = this.clock();
    const text = chatText(packet.text);
    if (!text || typeof packet.id !== 'string' || packet.id.length > 40) return;
    const clean = {
      t: 'party-chat',
      id: packet.id,
      name: entry.member.look.name,
      text,
    };
    this.displayChat(clean);
    this.broadcast(clean);
    this.chat.add(clean);
  }
  displayChat(packet) {
    if (this.chatSeen.has(packet.id)) return;
    this.chatSeen.add(packet.id);
    while (this.chatSeen.size > 64)
      this.chatSeen.delete(this.chatSeen.values().next().value);
    this.onChat({name: playerName(packet.name), text: chatText(packet.text)});
  }
  beat() {
    if (this.closed) return;
    const now = this.clock();
    if (this.role === 'host') {
      for (const entry of this.entries.values()) {
        if (entry.recovering) {
          if (now >= entry.deadline)
            this.remove(
              entry.id,
              'The player could not reconnect in 20 seconds.'
            );
          continue;
        }
        if (entry.link?.open) {
          entry.link.refreshStats?.();
          if (now - entry.lastReceive > 3000) {
            this.lostPeer(entry);
            continue;
          }
          this.ping(entry);
          entry.link.send({t: 'probe'}, true);
        }
      }
      const connected = [...this.entries.values()].filter(
        (entry) => entry.link?.open && !entry.recovering
      );
      this.recovering =
        !!this.matchId && this.entries.size > 0 && !connected.length;
      this.recoveryDeadline = Math.max(
        0,
        ...[...this.entries.values()].map((entry) => entry.deadline || 0)
      );
      if (connected.length) {
        const worst = connected.sort(
          (a, b) =>
            (b.quality.summary(now, b.lastRealtimeAt).ping || 0) -
            (a.quality.summary(now, a.lastRealtimeAt).ping || 0)
        )[0];
        this.quality = worst.quality;
        this.lastReceive = worst.lastReceive;
        this.lastRealtimeAt = worst.lastRealtimeAt;
      }
    } else if (this.recovering) {
      if (now >= this.recoveryDeadline) {
        this.fail(
          'Reconnection timed out after 20 seconds. The lobby has ended.'
        );
        return;
      }
    } else if (this.link?.open && this.admitted) {
      this.link.refreshStats?.();
      if (now - this.lastReceive > 3000) this.lostHost();
      else {
        this.ping(this);
        this.link.send({t: 'probe'}, true);
      }
    }
    this.change();
    if (!this.closed) this.later(() => this.beat(), 1000);
  }
  ping(entry) {
    entry.pings ??= new Map();
    const id = partySecret().slice(0, 12),
      at = this.clock();
    entry.pings.set(id, at);
    while (entry.pings.size > 8)
      entry.pings.delete(entry.pings.keys().next().value);
    (entry.link || this.link)?.send(
      {t: 'ping', id, at, loss: entry.quality.delivery.loss()},
      true
    );
  }
  pong(entry, packet) {
    if (
      typeof packet.id !== 'string' ||
      !Number.isFinite(packet.at) ||
      !entry.pings?.has(packet.id) ||
      entry.pings.get(packet.id) !== packet.at
    )
      return;
    entry.pings.delete(packet.id);
    entry.quality.rtt(this.clock() - packet.at);
    if (this.role === 'guest')
      this.replica?.setLatency(this.clock() - packet.at);
    this.rtt = Math.round(
      Math.max(
        ...[...this.entries.values()].map(
          (item) =>
            item.quality.summary(this.clock(), item.lastReceive).ping || 0
        ),
        this.quality.summary(this.clock(), this.lastReceive).ping || 0
      )
    );
  }
  lostPeer(entry) {
    if (this.closed || entry.recovering) return;
    if (!this.matchId) {
      this.remove(entry.id, 'The player disconnected.');
      return;
    }
    entry.recovering = true;
    entry.resumeSent = false;
    entry.deadline = this.clock() + 20000;
    entry.member.connected = false;
    this.recovering =
      !!this.matchId &&
      [...this.entries.values()].every((other) => other.recovering);
    if (this.recovering) this.recoveryDeadline = entry.deadline;
    entry.remote = new RemoteInputs();
    const old = entry.link;
    entry.link = null;
    old?.close();
    this.recoverLink(entry);
    this.sendLobby();
  }
  lostHost() {
    if (this.closed || this.recovering) return;
    if (!this.matchId) {
      this.fail('The host disconnected from the lobby.');
      return;
    }
    this.recovering = true;
    this.resumeReady = false;
    this.recoveryDeadline = this.clock() + 20000;
    const old = this.link;
    this.link = null;
    old?.close();
    if (this.replica) {
      this.replica.pending.length = 0;
      this.replica.paused = true;
    }
    this.recoverLink();
    this.change('reconnecting');
  }
  recoverLink(entry = null) {
    if (this.closed) return;
    const host = this.role === 'host',
      deadline = entry ? entry.deadline : this.recoveryDeadline;
    if (this.clock() >= deadline) return;
    const token = entry ? entry.member.token : this.token;
    let link;
    const current = () =>
      !this.closed && (entry ? entry.link === link : this.link === link);
    link = new this.Transport({
      onOpen: () => {
        if (current())
          link.send({
            t: 'party-resume',
            build: NET_BUILD,
            key: this.key,
            token,
            role: this.role,
            matchId: this.matchId,
          });
      },
      onPacket: (packet) => {
        if (current())
          host ? this.receiveHost(entry, packet) : this.receiveGuest(packet);
      },
      onClose: () => {
        if (!current()) return;
        if (entry) entry.link = null;
        else this.link = null;
        this.later(() => this.recoverLink(entry), 1000);
      },
    });
    if (entry) entry.link = link;
    else this.link = link;
    try {
      link.connectQueue(
        'boost-party-resume-' + NET_BUILD + '-' + this.key + '-' + token,
        host ? 'host' : 'guest'
      );
    } catch {
      link.close();
      this.later(() => this.recoverLink(entry), 1000);
    }
  }
  resumeHost(entry, packet) {
    if (this.clock() >= entry.deadline) {
      this.remove(entry.id, 'The player could not reconnect.');
      return;
    }
    if (
      packet.key !== this.key ||
      packet.token !== entry.member.token ||
      packet.matchId !== this.matchId
    )
      return;
    if (packet.t === 'party-resume-leave') {
      this.remove(entry.id, 'The player left the match.');
      return;
    }
    if (
      packet.t === 'party-resume' &&
      packet.build === NET_BUILD &&
      packet.role === 'guest'
    ) {
      entry.remote = new RemoteInputs();
      entry.resumeSent = true;
      if (
        !entry.link.send({
          ...this.config(entry, true),
          t: 'party-resume-state',
          key: this.key,
          token: entry.member.token,
        })
      )
        this.retryRecovery(entry);
    } else if (packet.t === 'party-resume-ready' && entry.resumeSent) {
      if (
        !entry.link.send({
          t: 'party-resume-go',
          key: this.key,
          token: entry.member.token,
          matchId: this.matchId,
        })
      ) {
        this.retryRecovery(entry);
        return;
      }
      entry.recovering = false;
      entry.member.connected = true;
      this.startWaiting?.delete(entry.id);
      entry.lastReceive = entry.lastRealtimeAt = this.clock();
      entry.quality = new ConnectionQuality();
      this.recovering = false;
      this.sendLobby();
      this.maybeGo();
    }
  }
  resumeGuest(packet) {
    if (this.clock() >= this.recoveryDeadline) return;
    if (
      packet.key !== this.key ||
      packet.token !== this.token ||
      packet.matchId !== this.matchId
    )
      return;
    if (packet.t === 'party-resume-leave') {
      this.fail('The host left the lobby.');
      return;
    }
    if (
      packet.t === 'party-resume-state' &&
      validState(packet.state, this.sim)
    ) {
      this.replica = new GuestReplica(this.sim, this.sim.localPlayerId);
      this.replica.receive(packet.state, this.clock());
      this.hostPaused = packet.paused === true;
      this.replica.paused = true;
      if (packet.chatState) this.chat.replace(packet.chatState);
      this.resumeReady = true;
      if (
        !this.link.send({
          t: 'party-resume-ready',
          key: this.key,
          token: this.token,
          matchId: this.matchId,
        })
      )
        this.retryRecovery();
    } else if (packet.t === 'party-resume-go' && this.resumeReady) {
      this.recovering = false;
      this.admitted = true;
      this.lastReceive = this.lastRealtimeAt = this.clock();
      this.quality = new ConnectionQuality();
      this.replica.paused = this.hostPaused;
      this.change('playing');
      this.present();
    }
  }
  retryRecovery(entry = null) {
    const old = entry ? entry.link : this.link;
    if (entry) {
      entry.link = null;
      entry.resumeSent = false;
    } else {
      this.link = null;
      this.resumeReady = false;
    }
    old?.close();
    this.later(() => this.recoverLink(entry), 1000);
  }
  remove(id, reason) {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    this.recovering =
      this.entries.size > 0 &&
      [...this.entries.values()].every((other) => other.recovering);
    entry.link?.send(
      entry.recovering
        ? {
            t: 'party-resume-leave',
            key: this.key,
            token: entry.member.token,
            matchId: this.matchId,
          }
        : {t: 'bye', reason}
    );
    entry.link?.close();
    this.members = this.members.filter((member) => member.id !== id);
    const car = this.sim?.cars.find((car) => car.id === id);
    if (car) {
      car.demoTime = 86400;
      car.v.set(0, 0, 0);
    }
    this.startWaiting?.delete(id);
    if (
      this.sim &&
      !this.pendingMatch &&
      this.sim.phase !== 'ended' &&
      !this.players().length
    ) {
      this.sim.end();
      this.publish(true);
    }
    this.notice = reason;
    this.sendLobby();
    this.maybeGo();
    this.maybeRematch();
  }
  fail(reason) {
    if (this.closed) return;
    this.error = reason;
    this.close(false);
    this.change('error');
    this.onDisconnect(reason);
  }
  close(notify = true, reason = 'left') {
    if (this.closed) return;
    if (notify) {
      if (this.role === 'host')
        this.broadcast({
          t: 'bye',
          reason:
            reason === 'next'
              ? 'The host is searching for their next match.'
              : 'The host left the lobby.',
        });
      else
        this.link?.send(
          this.recovering
            ? {
                t: 'party-resume-leave',
                key: this.key,
                token: this.token,
                matchId: this.matchId,
              }
            : {t: 'bye', reason}
        );
      if (this.role === 'host')
        for (const entry of this.entries.values())
          if (entry.recovering && entry.link?.open)
            entry.link.send({
              t: 'party-resume-leave',
              key: this.key,
              token: entry.member.token,
              matchId: this.matchId,
            });
    }
    this.closed = true;
    this.chat.dispose();
    this.loadGeneration = (this.loadGeneration || 0) + 1;
    for (const timer of this.tasks) this.clearTimer(timer);
    this.tasks.clear();
    for (const entry of this.entries.values()) {
      entry.link?.close();
      entry.link = null;
    }
    this.entries.clear();
    this.link?.close();
    this.signaler?.close();
    this.recovering = false;
    this.status = 'closed';
  }
}
