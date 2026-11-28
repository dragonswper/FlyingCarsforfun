import {SquadService} from '../matchmaking/squads.mjs';
import {FixedStepScheduler} from './scheduler.mjs';
import {RuntimeMetrics} from './metrics.mjs';
import {randomArena} from '../../dist/arenas.js';
import {randomBytes} from 'node:crypto';
import {NET_BUILD, decodePacket} from '../../dist/network-protocol.js';
import {
  compatibleBuild,
  COMPATIBLE_BUILDS,
} from '../../dist/build-compatibility.js';
import {C} from '../../dist/physics.js';
import {GuestAuth} from '../auth/guest-auth.mjs';
import {ServerSession} from '../session/session.mjs';
import {ServerMatchQueue} from '../matchmaking/queue.mjs';
import {chooseRegion} from './regions.mjs';

// Transport-independent authority. Node and Cloudflare use the exact same room,
// input, authentication, matchmaking and recovery implementation.
export class GameService {
  constructor({
    maxRooms = 8,
    maxLobbies = 8,
    region = 'oceania',
    queueClock,
    clock = () => performance.now(),
    autostart = true,
    arenaRandom = Math.random,
    setIntervalFn = (callback, ms) => setInterval(callback, ms),
    clearIntervalFn = (timer) => clearInterval(timer),
    relocateRoom = null,
    returnRoom = null,
    authority = 'node',
    onEmpty = () => {},
    resolveRoom = null,
    competition = null,
    competitionBegin = null,
    competitionComplete = null,
    onRoomChanged = () => {},
  } = {}) {
    Object.assign(this, {
      maxRooms,
      maxLobbies,
      region,
      clock,
      autostart,
      setIntervalFn,
      clearIntervalFn,
      relocateRoom,
      returnRoom,
      authority,
      onEmpty,
      resolveRoom,
      competition,
      competitionBegin,
      competitionComplete,
      onRoomChanged,
    });
    this.rooms = new Map();
    this.bindings = new Map();
    this.sockets = new Set();
    this.connections = new Map();
    this.auth = new GuestAuth();
    this.closed = false;
    this.timer = null;
    this.physicsRooms = [];
    this.scheduler = new FixedStepScheduler({step: C.step});
    this.metrics = new RuntimeMetrics();
    this.arenaRandom = arenaRandom;
    this.squads = new SquadService(this);
    this.queue = new ServerMatchQueue({
      clock: queueClock,
      onMatch: (players, options, bots) => this.matched(players, options, bots),
    });
  }
  makeRoom(options, matchmade = false, returning = false) {
    const idle = [...this.rooms.values()].filter(
      (r) => !r.pendingMatch && (!r.matchId || r.sim?.phase === 'ended')
    ).length;
    if (
      (!matchmade && !returning && idle >= this.maxLobbies) ||
      this.rooms.size >= this.maxLobbies + this.maxRooms * 3
    )
      throw Error('This server has no free lobby slots. Try again shortly.');
    const code = 'BCS-' + randomBytes(16).toString('base64url');
    const room = new ServerSession({
      code,
      options,
      matchmade,
      migrate: this.relocateRoom
        ? (session) => this.relocateRoom(session)
        : null,
      diagnostics: () => ({
        ...this.metrics.snapshot(),
        authorityRole: this.authority,
        requestedRegion: this.region,
        placement: this.authority === 'node' ? 'configured' : 'best-effort',
      }),
      directoryChanged: (session) => this.onRoomChanged(session),
      competitionBegin: (value) =>
        this.competitionBegin
          ? this.competitionBegin(value)
          : this.competition?.beginMatch(value),
      competitionComplete: (value) =>
        this.competitionComplete
          ? this.competitionComplete(value)
          : this.competition?.completeMatch(value),
      clock: this.clock,
      canStart: (session) => this.canStart(session),
      onLoadingAborted: (session) => this.squads.returnAll(session),
      onMemberRemoved: (member, session) =>
        this.squads.removed(member, session),
      chooseArena: (previous) => {
        const arena = randomArena(
          previous || this.lastOnlineArena,
          this.arenaRandom
        );
        this.lastOnlineArena = arena;
        return arena;
      },
      onEmpty: (session) => {
        this.rooms.delete(session.code);
        session.close(false);
        this.stopIfIdle();
        this.onEmpty(session);
      },
    });
    this.rooms.set(code, room);
    return room;
  }
  canStart(candidate = null) {
    return (
      [...this.rooms.values()].filter(
        (room) =>
          room !== candidate &&
          !room.closed &&
          (room.pendingMatch || (room.matchId && room.sim?.phase !== 'ended'))
      ).length < this.maxRooms
    );
  }
  matched(players, options, bots) {
    if (!this.canStart()) return false;
    const room = this.makeRoom(options, options.mode !== 'custom');
    for (const player of players) {
      this.squads.single(player);
      player.socket.send(
        JSON.stringify({
          t: this.bindings.has(player.socket) ? 'party-queue' : 'server-queue',
          phase: 'preparing',
          remaining: 0,
          reason: bots
            ? 'Search finished after 60 seconds. Empty driving slots use bots.'
            : 'Players found. Preparing a shared arena…',
        })
      );
    }
    this.squads.transfer(players, room);
    if (options.mode !== 'custom') room.startMatch();
    return true;
  }
  transferPlan(room, action = null, groupId = null) {
    const entries = [...room.entries.values()].filter(
      (e) => !groupId || e.member.squadId === groupId
    );
    if (!entries.length || entries.some((e) => !e.link?.open || e.recovering))
      throw Error('Everyone must be connected before changing servers.');
    const players = entries.map((e) => {
      const connection = this.connections.get(e.link.socket);
      if (!connection?.identity) throw Error('A player must reconnect.');
      return {
        id: e.id,
        identity: connection.identity,
        origin: connection.origin,
        look: e.member.look,
        team: e.member.team,
        ready: e.member.ready,
        network: e.member.network,
        squadId: e.member.squadId,
      };
    });
    const groups = [...new Set(entries.map((e) => e.member.squadId))]
      .map((id) => this.squads.groups.get(id))
      .filter(Boolean)
      .map((g) => ({...g, members: [...g.members]}));
    const returning = Boolean(groupId),
      owner = returning
        ? entries.find(
            (e) => e.member.authId === this.squads.groups.get(groupId)?.owner
          ) || entries[0]
        : entries.find((e) => e.id === room.ownerId) || entries[0];
    return {
      code: returning
        ? 'BCS-' + randomBytes(16).toString('base64url')
        : room.code,
      options: returning
        ? {
            mode: 'custom',
            maxPeople: 8,
            duration: room.options.duration,
            arena: room.options.arena,
          }
        : room.options,
      matchmade: returning ? false : room.matchmade,
      ownerId: owner.id,
      players,
      groups,
      action,
      allowedProfiles:
        !returning && room.allowedProfiles ? [...room.allowedProfiles] : null,
      fixedProfiles:
        !returning && room.fixedProfiles ? [...room.fixedProfiles] : null,
      region: chooseRegion(
        players.map((p) => ({
          network:
            p.network || this.squads.groups.get(p.squadId)?.network || {},
        }))
      ),
      competitionContext: returning ? null : room.competitionContext,
    };
  }
  importTransfer(plan) {
    if (
      !plan ||
      !Array.isArray(plan.players) ||
      !plan.players.length ||
      plan.players.length > 8 ||
      this.rooms.has(plan.code)
    )
      throw Error('Invalid server transfer.');
    const room = this.makeRoom(plan.options, plan.matchmade, true);
    this.rooms.delete(room.code);
    room.code = plan.code;
    this.rooms.set(room.code, room);
    room.ownerId = plan.ownerId;
    room.importAction = plan.action;
    room.importExpected = plan.players.length;
    room.importIds = plan.players.map((p) => p.id);
    room.importDeadline = this.clock() + 60000;
    room.competitionContext = plan.competitionContext;
    room.allowedProfiles = plan.allowedProfiles
      ? new Set(plan.allowedProfiles)
      : null;
    room.fixedProfiles = plan.fixedProfiles
      ? new Map(plan.fixedProfiles)
      : null;
    for (const group of plan.groups || [])
      this.squads.groups.set(group.id, {
        ...group,
        members: new Set(group.members),
      });
    const admissions = [];
    for (const player of plan.players) {
      room.reserve(player);
      const credentials = this.auth.importSession(
        player.identity,
        player.origin
      );
      admissions.push({id: player.id, ...credentials});
    }
    return {room, admissions};
  }
  finishImport(room) {
    if (
      !room.importExpected ||
      !room.importIds.every((id) => room.entries.get(id)?.member.connected)
    )
      return;
    room.importExpected = 0;
    const action = room.importAction;
    room.importAction = null;
    if (action?.kind === 'start') room.startMatch();
    else if (action?.kind === 'queue') {
      const entry = room.entries.get(room.ownerId);
      if (entry) this.squads.search(room, entry, action.packet);
    }
  }
  releaseTransfer(room, selected = null) {
    const sockets = [];
    const ids = selected ? new Set(selected) : new Set(room.entries.keys());
    for (const [socket, binding] of this.bindings)
      if (binding.room === room && ids.has(binding.entry.id)) {
        this.bindings.delete(socket);
        sockets.push(socket);
      }
    for (const id of ids) {
      const entry = room.entries.get(id);
      if (entry) entry.link = null;
      room.entries.delete(id);
    }
    room.members = room.members.filter((m) => !ids.has(m.id));
    if (!room.entries.size) {
      room.close(false);
      this.rooms.delete(room.code);
    } else {
      if (!room.entries.has(room.ownerId)) room.ownerId = room.members[0].id;
      room.sendLobby();
    }
    for (const socket of sockets) socket.close(1000, 'Changing game authority');
    this.stopIfIdle();
  }
  reject(socket, message, details = {}) {
    if (socket.readyState === 1)
      socket.send(JSON.stringify({t: 'server-error', message, ...details}));
    socket.close(1008);
  }
  accept(socket, origin = '') {
    if (this.closed || this.sockets.size >= 128) {
      this.reject(socket, 'The server is full. Try again later.');
      return false;
    }
    const connection = {
      origin,
      identity: null,
      messages: 0,
      bucket: this.clock(),
      handshake: setTimeout(
        () => this.reject(socket, 'Authenticate within ten seconds.'),
        10000
      ),
    };
    connection.handshake.unref?.();
    this.sockets.add(socket);
    this.connections.set(socket, connection);
    socket.addEventListener('message', (event) =>
      this.receive(socket, event.data)
    );
    socket.addEventListener('error', () => {});
    socket.addEventListener('close', () => this.disconnect(socket));
    if (this.autostart) this.start();
    return true;
  }
  receive(socket, raw) {
    const connection = this.connections.get(socket);
    if (!connection || this.closed) return;
    connection.receivedAt = performance.now();
    if (typeof raw !== 'string') {
      this.reject(socket, 'Use JSON text packets.');
      return;
    }
    const packet = decodePacket(raw);
    if (!packet) {
      this.reject(socket, 'Invalid game packet.');
      return;
    }
    const now = this.clock();
    if (now - connection.bucket > 1000) {
      connection.bucket = now;
      connection.messages = 0;
    }
    if (++connection.messages > 240) {
      this.reject(socket, 'Too many game packets.');
      return;
    }
    const current = this.bindings.get(socket);
    if (current) {
      try {
        if (
          [
            'squad-search',
            'squad-next',
            'squad-return',
            'squad-cancel',
          ].includes(packet.t)
        ) {
          if (packet.t === 'squad-cancel') {
            const group = this.squads.groups.get(current.entry.member.squadId);
            if (
              current.entry.id !== current.room.ownerId &&
              group?.owner !== connection.identity.id
            )
              throw Error('Only the party leader can cancel the search.');
            this.queue.remove(current.room);
          } else if (packet.t === 'squad-return') {
            if (this.returnRoom) this.moveParty(current, null);
            else this.squads.returnParty(current.room, current.entry);
          } else if (this.returnRoom) this.moveParty(current, packet);
          else
            this.squads.search(
              current.room,
              current.entry,
              packet.t === 'squad-next'
                ? {
                    ...packet,
                    options: {...current.room.options, rules: undefined},
                  }
                : packet
            );
          this.updateCadence();
          return;
        }
        if (
          this.queue.waiting.has(current.room) &&
          [
            'party-choice',
            'party-ready',
            'server-configure',
            'server-start',
          ].includes(packet.t)
        )
          this.queue.remove(
            current.room,
            'Party choices changed. Start a fresh search when everyone is ready.'
          );
        current.room.receiveClient(current.entry, packet);
      } catch (error) {
        current.link.send({
          t: 'party-notice',
          message: error.message || 'The game packet could not be applied.',
        });
      }
      if (packet.t !== 'input') this.updateCadence();
      return;
    }
    if (!connection.identity) {
      if (!compatibleBuild(packet.build)) {
        this.reject(
          socket,
          'Game versions differ. Reload this game or choose an updated server.',
          {
            code: 'version-mismatch',
            build: NET_BUILD,
            compatibleBuilds: COMPATIBLE_BUILDS,
          }
        );
        return;
      }
      const identity =
        packet.t === 'server-auth' &&
        this.auth.consume(packet.ticket, connection.origin);
      if (!identity) {
        this.reject(socket, 'A fresh authenticated guest ticket is required.');
        return;
      }
      connection.identity = identity;
      connection.build = packet.build;
      clearTimeout(connection.handshake);
      connection.handshake = null;
      connection.joinTimer = setTimeout(() => {
        if (!this.bindings.has(socket) && !this.queue.waiting.has(socket))
          this.reject(socket, 'Choose a lobby or search for a match.');
      }, 15000);
      connection.joinTimer.unref?.();
      socket.send(
        JSON.stringify({
          t: 'server-authenticated',
          build: connection.build,
          serverBuild: NET_BUILD,
          region: this.region,
          authorityRole: this.authority,
          regionalRouting: Boolean(this.relocateRoom),
        })
      );
      return;
    }
    if (packet.t === 'server-measure' && Number.isSafeInteger(packet.id)) {
      socket.send(
        JSON.stringify({
          t: 'server-measured',
          id: packet.id,
          processingMs: Math.max(
            0,
            performance.now() - (connection.receivedAt || performance.now())
          ),
          authorityRole: this.authority,
          requestedRegion: this.region,
        })
      );
      return;
    }
    if (packet.t === 'server-cancel') {
      this.queue.remove(socket);
      socket.close();
      return;
    }
    if (
      ![
        'server-create',
        'server-join',
        'server-resume',
        'server-queue',
      ].includes(packet.t) ||
      packet.build !== connection.build
    ) {
      this.reject(socket, 'Invalid room request or game version.');
      return;
    }
    if (this.queue.waiting.has(socket)) {
      this.reject(socket, 'This connection is already searching.');
      return;
    }
    try {
      const identity = connection.identity;
      if (
        [...this.bindings.values()].some(
          (value) =>
            value.entry.member.authId === identity.id &&
            value.link.open &&
            !value.link.closed
        )
      )
        throw Error('This guest session is already in a room.');
      if (packet.t === 'server-queue') {
        if (this.authority === 'match')
          throw Error(
            'Return to your party before searching for another match.'
          );
        if (
          packet.options?.playlist === 'ranked' &&
          this.competition?.isPlaying?.(identity.profileId)
        )
          throw Error(
            'Finish your current competitive match before searching again.'
          );
        this.queue.add(socket, identity, packet);
        return;
      }
      const room =
        packet.t === 'server-create'
          ? this.makeRoom(packet.options)
          : this.rooms.get(packet.code);
      if (!room && this.resolveRoom && packet.t !== 'server-create') {
        Promise.resolve(
          this.resolveRoom({
            socket,
            identity,
            origin: connection.origin,
            packet,
          })
        ).catch(() =>
          this.reject(
            socket,
            'The regional room is unavailable. Ask for a fresh invite.'
          )
        );
        return;
      }
      if (!room)
        throw Error(
          'That lobby does not exist on this server. Check the URL and BCS invite.'
        );
      if (room.allowedProfiles && !room.allowedProfiles.has(identity.profileId))
        throw Error('Only registered tournament players can join this match.');
      if (
        room.importExpected &&
        ![...room.entries.values()].some((e) => e.member.authId === identity.id)
      )
        throw Error(
          'The regional match is loading. Please retry joining shortly.'
        );
      const count = room.members.length;
      const attached = room.attach(socket, packet, identity);
      if (room.members.length !== count)
        this.queue.remove(
          room,
          'A friend joined your party. Choose roles and search again together.'
        );
      this.squads.admit(room, attached.entry);
      this.bindings.set(socket, {room, ...attached});
      this.squads.info(room);
      this.finishImport(room);
      if (
        room.allowedProfiles &&
        !room.importExpected &&
        room.fixedProfiles.size === room.members.length &&
        room.members.every((m) => m.connected && m.ready) &&
        !room.matchId
      )
        room.startMatch();
    } catch (error) {
      this.reject(socket, error.message || 'The room could not be joined.');
    }
  }
  moveParty(current, packet) {
    Promise.resolve()
      .then(() => this.returnRoom(current.room, current.entry, packet))
      .catch((error) =>
        current.link.send({
          t: 'party-notice',
          message: error.message || 'The party could not move. Please retry.',
        })
      );
  }
  disconnect(socket) {
    const connection = this.connections.get(socket);
    if (!connection) return;
    clearTimeout(connection.handshake);
    clearTimeout(connection.joinTimer);
    this.connections.delete(socket);
    this.sockets.delete(socket);
    this.queue.remove(socket);
    const current = this.bindings.get(socket);
    this.bindings.delete(socket);
    if (current && current.entry.link === current.link)
      current.room.lostPeer(current.entry);
    this.stopIfIdle();
    this.updateCadence();
  }
  start() {
    if (this.timer || this.closed) return;
    this.last = this.clock();
    this.scheduler.reset(this.last);
    this.lastQueue = -Infinity;
    this.updateCadence(true);
  }
  simulating(room) {
    return (
      room.active &&
      !room.closed &&
      !room.recovering &&
      !room.hostPaused &&
      !room.pendingMatch &&
      room.sim?.phase !== 'ended'
    );
  }
  updateCadence(start = false) {
    if (!this.autostart || this.closed || (!start && !this.timer)) return;
    let running = false;
    for (const room of this.rooms.values()) {
      if (this.simulating(room)) {
        running = true;
        break;
      }
    }
    const interval = running ? 1000 / 120 : 100;
    if (this.timer && this.tickInterval === interval) return;
    this.clearIntervalFn(this.timer);
    // A newly started match must not catch up time spent waiting in its lobby.
    this.last = this.clock();
    this.scheduler.reset(this.last);
    this.tickInterval = interval;
    this.timer = this.setIntervalFn(() => this.pump(), interval);
    this.timer.unref?.();
  }
  pump() {
    if (this.closed) return;
    const now = this.clock();
    const started = performance.now();
    this.physicsRooms.length = 0;
    for (const room of this.rooms.values()) {
      if (this.simulating(room)) this.physicsRooms.push(room);
    }
    const result = this.scheduler.advance(
      now,
      this.physicsRooms.length > 0,
      (dt) => {
        for (const room of this.physicsRooms) room.pump(dt, true);
      },
      () => {
        for (const room of this.physicsRooms) room.publish?.();
      }
    );
    this.metrics.record(result, performance.now() - started);
    if (now - (this.lastQueue ?? -Infinity) >= 100) {
      this.lastQueue = now;
      this.queue.pump();
    }
    if (now - (this.lastMaintenance ?? -Infinity) >= 1000) {
      this.lastMaintenance = now;
      this.auth.prune();
    }
    this.updateCadence();
  }
  stopIfIdle() {
    if (this.sockets.size || this.rooms.size || this.queue.waiting.size) return;
    this.clearIntervalFn(this.timer);
    this.timer = null;
    this.physicsRooms.length = 0;
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.clearIntervalFn(this.timer);
    this.timer = null;
    for (const socket of this.sockets)
      if (socket.readyState === 1)
        socket.send(
          JSON.stringify({
            t: 'server-error',
            message:
              'The server is restarting. Please find a new match shortly.',
          })
        );
    for (const room of this.rooms.values()) room.close(false);
    this.rooms.clear();
    this.squads.groups.clear();
    this.queue.waiting.clear();
    for (const [socket, connection] of this.connections) {
      clearTimeout(connection.handshake);
      clearTimeout(connection.joinTimer);
      if (socket.terminate) socket.terminate();
      else socket.close();
    }
    this.sockets.clear();
    this.connections.clear();
    this.bindings.clear();
    this.physicsRooms.length = 0;
  }
}
