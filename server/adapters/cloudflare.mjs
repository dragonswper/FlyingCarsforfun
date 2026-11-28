import {AdminAuth} from '../admin/auth.mjs';
import {adminMailer} from '../admin/mail.mjs';
import {handleAdmin, adminJSON} from '../admin/http.mjs';
import {secureResponse, privatePath} from '../http/security.mjs';
import {edgePing} from '../http/edge-ping.mjs';
import {CAPABILITIES} from '../runtime/capabilities.mjs';
import {COMPATIBLE_BUILDS} from '../../dist/build-compatibility.js';
import {handleAPI, jsonHeaders} from '../http/api.mjs';
import {DurableObject} from 'cloudflare:workers';
import {GameService} from '../runtime/game-service.mjs';
import {SocialService} from '../social/service.mjs';
import {CompetitionService} from '../competition/service.mjs';
import {createTournamentRoom} from '../competition/runtime.mjs';
import {MatchDirectory, MATCH_LEASE_MS} from '../runtime/match-directory.mjs';
import {NET_BUILD} from '../../dist/network-protocol.js';
import {randomUUID, randomBytes} from 'node:crypto';
import {
  REGIONS,
  matchPath,
  parseMatchPath,
  chooseRegion,
} from '../runtime/regions.mjs';

const BROKER = 'flyingcarsforfun-oceania-v1';
const dynamic = (path) =>
  ['/multiplayer', '/health', '/server-config.json'].includes(path) ||
  path.startsWith('/api/');
const json = (status, data, origin) =>
  new Response(JSON.stringify(data), {status, headers: jsonHeaders(origin)});
const broker = (env) =>
  env.ARENA.get(env.ARENA.idFromName(BROKER), {locationHint: 'oc'});
const matchStub = (env, region, id) =>
  env.MATCHES.get(env.MATCHES.idFromName(region + ':' + id), {
    locationHint: REGIONS[region].hint,
  });
const roomShadow = (room) => ({
  code: room.code,
  closed: room.closed,
  matchmade: room.matchmade,
  ownerId: room.ownerId,
  options: room.options,
  matchId: room.matchId || null,
  sim: room.sim ? {phase: room.sim.phase} : null,
  members: room.members.map((member) => ({...member})),
  entries: [...room.entries].map(([id, entry]) => [
    id,
    {member: {...entry.member}},
  ]),
});
export default {
  async fetch(request, env) {
    return secureResponse(
      await route(request, env),
      new URL(request.url).pathname
    );
  },
};
async function route(request, env) {
  const url = new URL(request.url);
  if (url.protocol !== 'https:')
    return json(426, {error: 'HTTPS is required.'});
  if (privatePath(url.pathname)) return json(404, {error: 'Not found.'});
  if (url.pathname === '/edge-ping')
    return edgePing(request, env.ALLOWED_ORIGINS);
  const regional =
    /^\/regional-ping\/(oceania|asia|europe|uswest|useast)$/.exec(url.pathname);
  if (regional) {
    if (request.method !== 'GET' || url.search)
      return json(400, {error: 'Invalid regional probe.'});
    return matchStub(env, regional[1], 'probe-v1').fetch(request);
  }
  const match = parseMatchPath(url.pathname);
  if (match) return matchStub(env, match.region, match.id).fetch(request);
  if (url.pathname.startsWith('/matches/'))
    return json(404, {error: 'Not found.'});
  if (!dynamic(url.pathname)) return env.ASSETS.fetch(request);
  return broker(env).fetch(request);
}

// The existing object keeps its name/storage. Only match physics moves to new
// objects; profiles, friendships, admin keys and competitive records stay here.
export class ArenaService extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.directory = new MatchDirectory(ctx.storage);
    this.remoteRooms = this.directory.rooms;
    this.pendingTransfers = 0;
    ctx.blockConcurrencyWhile(() => this.directory.load());
    this.allowedOrigins = String(env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    this.admin = new AdminAuth({
      pinHash: env.ADMIN_PIN_HASH,
      email: env.ADMIN_EMAIL,
      secret: env.ADMIN_SECRET,
      store: ctx.storage,
      sendMail: adminMailer(env),
    });
    this.service = new GameService({
      maxRooms: Math.max(1, Math.min(8, Number(env.MAX_ROOMS) || 1)),
      region: 'oceania',
      authority: 'broker',
      relocateRoom: (room) => this.relocateRoom(room),
      resolveRoom: (request) => this.forwardJoin(request),
    });
    this.social = new SocialService({
      store: ctx.storage,
      room: (code) =>
        this.service.rooms.get(code) || this.remoteRooms.get(code)?.shadow,
    });
    this.competition = new CompetitionService({
      store: ctx.storage,
      authenticate: (secret) => this.social.authenticateProfile(secret),
      bindSession: (token, profile) =>
        this.service.auth.bindProfile(token, profile),
      launchMatch: (request) => this.launchCompetition(request),
    });
    this.service.competition = this.competition;
  }
  async fetch(request) {
    return authorityFetch(this, request);
  }
  async relocateRoom(room) {
    await this.directory.prune();
    if (
      this.remoteRooms.size + this.pendingTransfers >=
      Math.max(1, Math.min(16, Number(this.env.MAX_MATCHES) || 4))
    )
      throw Error('Regional match capacity is reached.');
    this.pendingTransfers++;
    try {
      const plan = this.service.transferPlan(room, {kind: 'start'}),
        region = plan.region,
        id = randomUUID(),
        address = this.origin + matchPath(region, id) + '/multiplayer';
      const stub = matchStub(this.env, region, id),
        admissions = await stub.admitTransfer({
          ...plan,
          region,
          id,
          origin: this.origin,
        });
      if (room.closed || !this.service.rooms.has(room.code)) {
        await stub.cancelTransfer();
        throw Error('The lobby closed.');
      }
      const shadow = roomShadow(room);
      shadow.entries = new Map(shadow.entries);
      try {
        await this.directory.set(room.code, {
          region,
          id,
          address,
          shadow,
          at: Date.now(),
        });
      } catch (error) {
        await stub.cancelTransfer();
        throw error;
      }
      for (const entry of room.entries.values()) {
        const session = admissions.find((a) => a.id === entry.id);
        if (session)
          entry.link?.send({
            t: 'server-relocate',
            build: NET_BUILD,
            address,
            session: {token: session.token, expires: session.expires},
            request: {t: 'server-resume', code: room.code},
            requestedRegion: region,
          });
      }
      this.service.releaseTransfer(room);
    } finally {
      this.pendingTransfers--;
    }
  }
  async forwardJoin({socket, identity, origin, packet}) {
    const record = this.remoteRooms.get(packet.code);
    if (!record || Date.now() - record.at > MATCH_LEASE_MS)
      throw Error('The match invite expired.');
    const session = await matchStub(
      this.env,
      record.region,
      record.id
    ).admitGuest({identity, origin, code: packet.code});
    socket.send(
      JSON.stringify({
        t: 'server-relocate',
        build: NET_BUILD,
        address: record.address,
        session,
        request: {t: packet.t, code: packet.code},
        requestedRegion: record.region,
      })
    );
  }
  async importParty(plan) {
    const {room, admissions} = this.service.importTransfer(plan);
    await this.directory.delete(room.code);
    return {admissions, address: this.origin + '/multiplayer'};
  }
  async updateDirectory({code, region, id, shadow}) {
    if (
      !/^BCS-[A-Za-z0-9_-]{22}$/.test(code) ||
      !REGIONS[region] ||
      !/^[a-f0-9-]{36}$/.test(id)
    )
      return false;
    if (shadow.closed || !shadow.members.length) {
      await this.directory.delete(code);
      return true;
    }
    shadow.entries = new Map(shadow.entries);
    await this.directory.set(code, {
      region,
      id,
      address: this.origin + matchPath(region, id) + '/multiplayer',
      shadow,
      at: Date.now(),
    });
    return true;
  }
  async authenticateProfile(secret) {
    return this.social.authenticateProfile(secret);
  }
  async beginCompetition(value) {
    return this.competition.beginMatch(value);
  }
  async completeCompetition(value) {
    return this.competition.completeMatch(value);
  }
  async launchCompetition(request) {
    return createTournamentRoom(this.service, request, this.origin);
  }
}

export class MatchService extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.allowedOrigins = String(env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    this.region = 'oceania';
    this.id = null;
    this.service = new GameService({
      maxRooms: 1,
      maxLobbies: 1,
      region: this.region,
      authority: 'match',
      returnRoom: (room, entry, packet) =>
        this.returnParty(room, entry, packet),
      onRoomChanged: (room) => this.directoryChanged(room),
      onEmpty: (room) => this.directoryChanged(room),
    });
    this.service.competition = {
      handle: async (body, secret) => {
        if (body?.op !== 'bind-session')
          return {
            status: 404,
            data: {
              error: 'Competition profiles are managed by the lobby server.',
            },
          };
        const profile = await broker(env).authenticateProfile(secret);
        return profile && this.service.auth.bindProfile(body.token, profile)
          ? {status: 200, data: {bound: true, profileId: profile.id}}
          : {
              status: 401,
              data: {error: 'Open Competitive to verify your player profile.'},
            };
      },
    };
    this.service.competitionBegin = (value) =>
      broker(env).beginCompetition(value);
    this.service.competitionComplete = (value) => {
      const task = broker(env).completeCompetition(value);
      ctx.waitUntil(task);
      return task;
    };
  }
  async fetch(request) {
    const url = new URL(request.url),
      probe = /^\/regional-ping\/(oceania|asia|europe|uswest|useast)$/.exec(
        url.pathname
      );
    if (probe)
      return json(200, {
        scope: 'regional',
        requestedRegion: probe[1],
        placement: 'best-effort',
        build: NET_BUILD,
      });
    const route = parseMatchPath(url.pathname);
    if (!route) return json(404, {error: 'Not found.'});
    if (!this.id || this.id !== route.id || this.region !== route.region)
      return json(404, {error: 'This regional match is not active.'});
    return authorityFetch(
      this,
      request,
      route.path,
      matchPath(route.region, route.id)
    );
  }
  async admitTransfer(plan) {
    if (this.service.rooms.size)
      throw Error('This match object is already in use.');
    if (!REGIONS[plan?.region] || !/^[a-f0-9-]{36}$/.test(plan?.id || ''))
      throw Error('Invalid regional admission.');
    this.region = plan.region;
    this.id = plan.id;
    this.origin = plan.origin;
    this.service.region = plan.region;
    const {room, admissions} = this.service.importTransfer(plan);
    if (plan.competitionContext)
      room.competitionContext = plan.competitionContext;
    if (plan.fixedProfiles) {
      room.fixedProfiles = new Map(plan.fixedProfiles);
      room.allowedProfiles = new Set(room.fixedProfiles.keys());
      room.cupRosterSize = room.fixedProfiles.size;
    }
    return admissions;
  }
  async cancelTransfer() {
    this.service.close();
    return true;
  }
  async admitGuest({identity, code}) {
    const room = this.service.rooms.get(code);
    if (!room || room.closed || room.members.length >= room.options.maxPeople)
      throw Error('The regional room is full or closed.');
    if (room.allowedProfiles && !room.allowedProfiles.has(identity.profileId))
      throw Error('This player is not registered in the tournament.');
    return this.service.auth.importSession(identity);
  }
  directoryChanged(room) {
    if (!this.id) return;
    this.ctx.waitUntil(
      broker(this.env)
        .updateDirectory({
          code: room.code,
          region: this.region,
          id: this.id,
          shadow: roomShadow(room),
        })
        .catch(() => {})
    );
  }
  async returnParty(room, entry, packet) {
    if (room.matchId && room.sim?.phase !== 'ended')
      throw Error('Finish this match before returning to your party.');
    const group = this.service.squads.groups.get(entry.member.squadId);
    if (!group || group.owner !== entry.member.authId)
      throw Error('Only your party leader can choose the next match.');
    const action = packet
      ? {
          kind: 'queue',
          packet:
            packet.t === 'squad-next'
              ? {...packet, options: {...room.options, rules: undefined}}
              : packet,
        }
      : null;
    const plan = this.service.transferPlan(room, action, group.id);
    plan.code = 'BCS-' + randomBytes(16).toString('base64url');
    plan.options = {
      mode: 'custom',
      duration: room.options.duration,
      maxPeople: 8,
      arena: room.options.arena,
    };
    plan.matchmade = false;
    plan.ownerId = entry.id;
    const reply = await broker(this.env).importParty(plan);
    for (const player of plan.players) {
      const current = room.entries.get(player.id),
        session = reply.admissions.find((a) => a.id === player.id);
      current?.link?.send({
        t: 'server-relocate',
        build: NET_BUILD,
        address: reply.address,
        session: {token: session.token, expires: session.expires},
        request: {t: 'server-resume', code: plan.code},
        requestedRegion: 'oceania',
      });
    }
    this.service.releaseTransfer(
      room,
      plan.players.map((p) => p.id)
    );
    this.directoryChanged(room);
  }
}

async function authorityFetch(
  instance,
  request,
  path = new URL(request.url).pathname,
  prefix = ''
) {
  const url = new URL(request.url),
    origin = request.headers.get('Origin') || '';
  instance.origin = url.origin;
  if (url.protocol !== 'https:')
    return json(426, {error: 'HTTPS is required.'});
  const originOK =
    !origin ||
    origin === url.origin ||
    instance.allowedOrigins.includes(origin);
  if (path === '/health' && request.method === 'GET')
    return json(200, {
      ok: true,
      build: NET_BUILD,
      region: instance.service.region,
      authorityRole: instance.service.authority,
      placement: 'best-effort',
      rooms: instance.service.rooms.size + (instance.remoteRooms?.size || 0),
      brokerRooms:
        instance.service.authority === 'broker'
          ? instance.service.rooms.size
          : 0,
      activeMatches:
        (instance.remoteRooms?.size || 0) +
        [...instance.service.rooms.values()].filter((room) => room.matchId)
          .length,
      queued: instance.service.queue.waiting.size,
    });
  if (path === '/server-config.json' && request.method === 'GET')
    return json(
      200,
      {
        build: NET_BUILD,
        server: url.origin + prefix,
        region: instance.service.region,
        social: !prefix,
        competition: true,
        regionalRouting: !prefix,
        authorityRole: instance.service.authority,
        compatibleBuilds: COMPATIBLE_BUILDS,
        capabilities: CAPABILITIES,
      },
      originOK ? origin : undefined
    );
  if (!originOK) return json(403, {error: 'Origin is not allowed.'});
  if (path.startsWith('/api/admin/')) {
    if (!instance.admin) return json(404, {error: 'Not found.'});
    return adminJSON(
      await handleAdmin({
        method: request.method,
        path,
        origin,
        serverOrigin: url.origin,
        cookieHeader: request.headers.get('Cookie') || '',
        address: request.headers.get('CF-Connecting-IP') || 'unknown',
        contentType: request.headers.get('Content-Type') || '',
        body: request.body,
        admin: instance.admin,
        service: instance.service,
      })
    );
  }
  if (path.startsWith('/api/')) {
    const result = await handleAPI({
      method: request.method,
      path,
      origin,
      serverOrigin: url.origin,
      address: request.headers.get('CF-Connecting-IP') || 'unknown',
      authorization: request.headers.get('Authorization') || '',
      body: request.body,
      service: instance.service,
      social: instance.social,
    });
    return new Response(
      result.data === undefined ? null : JSON.stringify(result.data),
      {status: result.status, headers: result.headers}
    );
  }
  if (path === '/multiplayer') {
    if (
      request.method !== 'GET' ||
      request.headers.get('Upgrade')?.toLowerCase() !== 'websocket' ||
      url.search
    )
      return json(426, {
        error: 'Use a secure WebSocket without query parameters.',
      });
    if (instance.service.sockets.size >= 128)
      return json(503, {error: 'The server is full.'});
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    instance.service.accept(server, origin);
    return new Response(null, {status: 101, webSocket: client});
  }
  return json(404, {error: 'Not found.'});
}
