import {PartyRoom} from './party-room.js';
import {ServerLink, serverEndpoint} from './server-link.js';
import {NET_BUILD, appearance} from './network-protocol.js';
import {serverOptions} from './server-options.js';
import {ServerCredentials} from './server-auth.js';
import {versionMismatch} from './build-compatibility.js';
import {measureRegionalRoutes} from './regional-routes.js';
import {
  ConnectionQuality,
  networkPreferences,
  assessConnection,
} from './network-quality.js';
export const serverCode = (value) => {
  const code = String(value || '').trim();
  if (!/^BCS-[A-Za-z0-9_-]{22}$/.test(code))
    throw Error(
      'Enter the complete BCS dedicated-server invite. Both players must use the same server URL.'
    );
  return code;
};
export function parseServerInvite(value) {
  const raw = String(value || '').trim(),
    split = raw.indexOf('@');
  let address = '';
  try {
    if (split >= 0) address = decodeURIComponent(raw.slice(split + 1));
  } catch {
    throw Error('The server address in this invite is invalid.');
  }
  if (address.length > 500) throw Error('The server address is too long.');
  return {code: serverCode(split < 0 ? raw : raw.slice(0, split)), address};
}
export class DedicatedRoom extends PartyRoom {
  constructor({
    address,
    Link = ServerLink,
    credentials,
    network,
    onQueue = () => {},
    ...options
  } = {}) {
    super(options);
    this.address = serverEndpoint(address);
    this.Link = Link;
    this.credentials =
      credentials ||
      new ServerCredentials(this.address, {profileName: () => this.look?.name});
    this.preferences = networkPreferences(network);
    this.onQueue = onQueue;
    this.dedicated = true;
    this.role = 'guest';
    this.ownerId = null;
  }
  normalizeOptions(value) {
    return serverOptions(value);
  }
  beat() {
    if (this.closed) return;
    const now = this.clock();
    if (this.recovering) {
      if (now >= this.recoveryDeadline) {
        this.fail(
          'Reconnection timed out after 20 seconds. The lobby has ended.'
        );
        return;
      }
    } else if (this.link?.open && this.admitted) {
      this.link.refreshStats?.();
      const timeout =
        this.matchId &&
        !this.pendingMatch &&
        !this.preparing &&
        this.status !== 'starting' &&
        this.sim?.phase !== 'ended'
          ? 3000
          : 60000;
      if (now - this.lastReceive > timeout) this.lostHost();
      else {
        this.ping(this);
        this.link.send({t: 'probe'}, true);
      }
    }
    this.change();
    if (!this.closed) this.later(() => this.beat(), 1000);
  }
  updateAppearance(value) {
    if (
      this.preparing ||
      this.pendingMatch ||
      (this.matchId && this.sim?.phase !== 'ended')
    )
      return false;
    this.look = appearance({...this.look, ...value});
    if (this.self) this.self.look = this.look;
    this.change();
    return this.link?.send({t: 'party-appearance', look: this.look});
  }
  get invite() {
    return this.code ? this.code + '@' + encodeURIComponent(this.address) : '';
  }
  get canManage() {
    return !this.matchmade && this.id !== undefined && this.id === this.ownerId;
  }
  get connectionInfo() {
    return this.link?.connectionInfo;
  }
  create(options, look) {
    this.options = serverOptions(options);
    this.look = appearance(look);
    this.preferences = networkPreferences(options?.network || this.preferences);
    this.startConnection({
      t: 'server-create',
      options: this.options,
      network: this.preferences,
    });
  }
  matchmake(look, options = {}, network = {}) {
    this.matchmade = true;
    this.options = serverOptions(options);
    this.look = appearance(look);
    this.preferences = networkPreferences(network);
    this.startConnection({
      t: 'server-queue',
      options: this.options,
      network: this.preferences,
    });
  }
  join(code, look) {
    this.code = parseServerInvite(code).code;
    this.look = appearance(look);
    this.startConnection({
      t: 'server-join',
      code: this.code,
      network: this.preferences,
    });
  }
  startConnection(request) {
    this.change('connecting');
    this.dial(request);
    this.beat();
    this.later(() => {
      if (!this.admitted)
        this.fail(
          'The dedicated server did not admit this connection. Check its URL and invite.'
        );
    }, 160000);
  }
  async dial(request) {
    if (this.closed) return;
    let link;
    const generation = (this.dialGeneration = (this.dialGeneration || 0) + 1),
      current = () => !this.closed && generation === this.dialGeneration;
    try {
      await this.credentials.checkVersion?.();
      if (!current()) return;
      if (
        this.credentials.regionalRouting &&
        ['server-queue', 'server-create', 'server-join'].includes(request.t) &&
        !this.routesMeasured
      ) {
        this.routesMeasured = true;
        const routes = await measureRegionalRoutes(this.address, {
          fetcher: this.credentials.fetcher,
        }).catch(() => ({}));
        if (!current()) return;
        this.preferences = networkPreferences({...this.preferences, routes});
        request = {...request, network: this.preferences};
      }
      const ticket = await this.credentials.ticket();
      if (!current()) return;
      this.request = request;
      link = new this.Link(this.address, {
        build: this.credentials.build || NET_BUILD,
        onOpen: () => {
          if (current())
            link.send({t: 'server-auth', build: NET_BUILD, ticket});
        },
        onPacket: (packet) => {
          if (current() && this.link === link) this.serverPacket(packet);
        },
        onClose: () => {
          if (current() && this.link === link) this.lostHost();
        },
      });
      this.link = link;
    } catch (error) {
      if (!current()) return;
      if (error?.code === 'VERSION_MISMATCH') {
        this.versionError = error;
        this.fail(error.message);
        return;
      }
      if (this.recovering) this.recoverLink();
      else
        this.fail(
          'Could not authenticate with the secure server. Check its URL; a free server may need a minute to wake.'
        );
    }
  }
  sendRequest() {
    this.link.send({
      ...this.request,
      build: NET_BUILD,
      look: this.look,
      matchId: this.matchId || null,
    });
  }
  measure() {
    const id = (this.measureId || 0) + 1;
    this.measureId = id;
    this.measureAt = this.clock();
    this.link.send({t: 'server-measure', id});
    this.later(() => {
      if (this.measureId === id && this.measureAt !== null && !this.admitted)
        this.fail('The server ping check timed out. Please reconnect.');
    }, 5000);
  }
  serverPacket(packet) {
    if (packet.t === 'server-relocate') {
      this.relocate(packet);
      return;
    }
    if (
      packet.t === 'party-competition-result' &&
      packet.matchId === this.matchId &&
      this.sim &&
      [0, 1].includes(packet.winner) &&
      [0, 1].includes(packet.forfeitTeam)
    ) {
      this.sim.competitiveResult = {
        winner: packet.winner,
        forfeitTeam: packet.forfeitTeam,
      };
      this.change();
      return;
    }
    if (packet.t === 'server-diagnostics') {
      const info = this.link?.connectionInfo;
      if (info) {
        for (const field of [
          'callbackP95Ms',
          'discardedMs',
          'snapshotDrops',
          'processingMs',
          'inputQueueMs',
        ])
          if (
            Number.isFinite(packet[field]) &&
            packet[field] >= 0 &&
            packet[field] <= 1e9
          )
            info[field] = packet[field];
      }
      return;
    }
    if (packet.t === 'server-authenticated') {
      Object.assign(this.link?.connectionInfo || {}, {
        authorityRole: packet.authorityRole,
        requestedRegion: packet.region,
        placement:
          packet.authorityRole === 'node' ? 'configured' : 'best-effort',
      });
      if (packet.build !== NET_BUILD) {
        this.versionError = versionMismatch(packet.serverBuild || packet.build);
        this.fail(this.versionError.message);
        return;
      }
      if (this.request.t === 'server-queue') {
        this.onQueue({
          phase: 'checking',
          reason: 'Measuring your connection to the game server…',
        });
        this.measureSamples = [];
        this.measure();
      } else this.sendRequest();
      return;
    }
    if (
      packet.t === 'server-measured' &&
      packet.id === this.measureId &&
      this.measureAt !== null
    ) {
      this.measureSamples.push(this.clock() - this.measureAt);
      if (Number.isFinite(packet.processingMs) && packet.processingMs >= 0)
        Object.assign(this.link?.connectionInfo || {}, {
          processingMs: packet.processingMs,
        });
      this.measureAt = null;
      if (this.measureSamples.length < 3) {
        this.later(() => this.measure(), 50);
        return;
      }
      const report = assessConnection(this.measureSamples, this.preferences);
      this.connectionReport = report;
      this.replica?.setLatency(report.ping);
      if (!report.accepted) {
        this.fail(
          'Server ping ' +
            report.ping +
            ' ms exceeds your enforced limit. Choose Warn and Connect or another server.'
        );
        return;
      }
      this.sendRequest();
      return;
    }
    if (packet.t === 'server-queue') {
      this.queueState = packet;
      this.onQueue({...packet, connection: this.connectionReport});
      return;
    }
    if (packet.t === 'server-error') {
      if (
        packet.code === 'version-mismatch' ||
        /versions? differ/i.test(packet.message || '')
      ) {
        this.versionError = versionMismatch(packet.build);
        this.fail(this.versionError.message);
        return;
      }
      this.fail(
        packet.message ||
          'The dedicated server could not admit this connection.'
      );
      return;
    }
    if (packet.t === 'server-transfer') {
      if (packet.build !== NET_BUILD) return;
      this.loadGeneration = (this.loadGeneration || 0) + 1;
      this.matchId =
        this.pendingMatch =
        this.presentedMatch =
        this.loadingArenaMatch =
          null;
      this.replica = this.sim = null;
      this.admitted = false;
      this.recovering = false;
      this.members = [];
      this.preparing = false;
      this.quality = new ConnectionQuality();
      this.chat.clear();
      this.squadQueue = null;
      this.change('transferring');
      return;
    }
    if (packet.t === 'party-squad') {
      this.squad = packet.squad;
      this.change();
      return;
    }
    if (packet.t === 'party-queue') {
      this.squadQueue = packet;
      this.change();
      return;
    }
    if (packet.t === 'server-welcome') {
      this.relocating = false;
      if (
        packet.build !== NET_BUILD ||
        typeof packet.key !== 'string' ||
        !/^[a-f0-9]{32}$/.test(packet.key) ||
        typeof packet.token !== 'string' ||
        !/^[a-f0-9]{32}$/.test(packet.token) ||
        !Number.isInteger(packet.selfId) ||
        packet.selfId < 0 ||
        packet.selfId > 7
      ) {
        this.fail('The dedicated server response could not be verified.');
        return;
      }
      try {
        this.code = serverCode(packet.code);
      } catch {
        this.fail('The dedicated server returned an invalid invite.');
        return;
      }
      this.id = packet.selfId;
      this.key = packet.key;
      this.token = packet.token;
      this.ownerId = packet.ownerId;
      this.matchmade = packet.matchmade === true;
      if (
        this.recovering &&
        (!this.matchId || packet.matchId !== this.matchId)
      ) {
        this.recovering = false;
        this.matchId = null;
        this.presentedMatch = null;
        this.sim = null;
        this.admitted = false;
      }
      this.change();
      return;
    }
    if (packet.t === 'server-owner') {
      this.ownerId = packet.ownerId;
      this.change();
      return;
    }
    this.receiveGuest(packet);
  }
  relocate(packet) {
    try {
      if (
        packet.build !== NET_BUILD ||
        !['server-resume', 'server-join'].includes(packet.request?.t)
      )
        throw Error('Invalid regional transfer.');
      const next = serverEndpoint(packet.address),
        old = new URL(this.address),
        url = new URL(next);
      if (
        url.origin !== old.origin ||
        !(
          url.pathname === '/multiplayer' ||
          /^\/matches\/(oceania|asia|europe|uswest|useast)\/[a-f0-9-]{36}\/multiplayer$/.test(
            url.pathname
          )
        )
      )
        throw Error('The regional transfer left the secure game server.');
      const code = serverCode(packet.request.code);
      this.credentials.adopt(next, packet.session);
      this.dialGeneration = (this.dialGeneration || 0) + 1;
      this.link?.close();
      this.link = null;
      this.address = next;
      this.loadGeneration = (this.loadGeneration || 0) + 1;
      this.matchId =
        this.pendingMatch =
        this.presentedMatch =
        this.loadingArenaMatch =
          null;
      this.replica = this.sim = null;
      this.admitted = false;
      this.recovering = false;
      this.preparing = false;
      this.members = [];
      this.chat.clear();
      this.quality = new ConnectionQuality();
      this.relocating = true;
      this.code = code;
      this.onQueue({
        phase: 'preparing',
        reason: 'Connecting everyone to the regional match…',
      });
      this.change('transferring');
      this.dial({...packet.request, code});
      this.later(() => {
        if (this.relocating && !this.closed)
          this.fail(
            'The regional match connection timed out. Please search again.'
          );
      }, 45000);
    } catch (error) {
      this.fail(
        error.message || 'The regional transfer could not be verified.'
      );
    }
  }
  queueParty(options, network) {
    return this.link?.send({
      t: 'squad-search',
      options: serverOptions(options),
      network: networkPreferences({
        ...this.preferences,
        ...network,
        routes: network?.routes || this.preferences.routes,
      }),
    });
  }
  cancelPartyQueue() {
    return this.link?.send({t: 'squad-cancel'});
  }
  nextPartyMatch() {
    return this.link?.send({t: 'squad-next'});
  }
  returnParty() {
    return this.link?.send({t: 'squad-return'});
  }
  configure(options) {
    return this.canManage && this.connected
      ? this.link.send({t: 'server-configure', options: serverOptions(options)})
      : false;
  }
  practice(action) {
    return this.active && ['reset', 'next'].includes(action)
      ? this.link.send({t: 'practice', action, matchId: this.matchId})
      : false;
  }
  startMatch() {
    return this.canManage && this.connected
      ? this.link.send({t: 'server-start'})
      : false;
  }
  lostHost() {
    if (this.closed) return;
    if (!this.admitted) {
      this.fail(
        'The server connection was interrupted. Please search or join again.'
      );
      return;
    }
    const old = this.link;
    this.link = null;
    old?.close();
    if (!this.recovering) {
      this.recovering = true;
      this.recoveryDeadline = this.clock() + 20000;
      if (this.replica) {
        this.replica.pending.length = 0;
        this.replica.paused = true;
      }
    }
    this.change('reconnecting');
    this.recoverLink();
  }
  recoverLink() {
    if (this.closed || !this.recovering || this.retryScheduled) return;
    if (this.clock() >= this.recoveryDeadline) {
      this.fail('The dedicated server could not reconnect within 20 seconds.');
      return;
    }
    this.retryScheduled = true;
    this.later(() => {
      this.retryScheduled = false;
      if (!this.closed && this.recovering)
        this.dial({t: 'server-resume', code: this.code});
    }, 500);
  }
  retryRecovery() {
    const old = this.link;
    this.link = null;
    old?.close();
    this.resumeReady = false;
    this.recoverLink();
  }
}
