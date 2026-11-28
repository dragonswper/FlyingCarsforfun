// Tickets travel in an encrypted first WebSocket message, never in an invite,
// query string, localStorage, analytics or logs. A room owns this credential for
// its lifetime so brief disconnects authenticate as the same guest.
import {NET_BUILD} from './network-protocol.js';
import {versionMismatch, compatibleBuild} from './build-compatibility.js';
import {deviceSecret} from './friends-client.js';
export class ServerCredentials {
  constructor(
    endpoint,
    {fetcher = globalThis.fetch, profileName = () => 'Driver'} = {}
  ) {
    const url = new URL(endpoint);
    url.protocol = 'https:';
    const prefix =
      url.pathname.match(
        /^(\/matches\/(?:oceania|asia|europe|uswest|useast)\/[a-f0-9-]{36})\//
      )?.[1] || '';
    url.pathname = prefix + '/api/';
    url.search = '';
    this.base = url.href;
    this.prefix = prefix;
    // Window.fetch checks its receiver. Calling a stored native fetch as
    // this.fetcher() otherwise passes ServerCredentials and throws in browsers.
    this.fetcher = fetcher.bind(globalThis);
    this.profileName = profileName;
    this.session = null;
    this.build = NET_BUILD;
  }
  async post(path, token, body = {}) {
    const response = await this.fetcher(this.base + path, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? {Authorization: 'Bearer ' + token} : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(75000),
    });
    return {
      ok: response.ok,
      status: response.status,
      value: await response.json(),
    };
  }
  async checkVersion() {
    let config;
    try {
      const response = await this.fetcher(
        new URL(this.prefix + '/server-config.json', this.base).href,
        {
          credentials: 'omit',
          cache: 'no-store',
          signal: AbortSignal.timeout(5000),
        }
      );
      if (!response.ok) return;
      config = await response.json();
    } catch {
      return;
    } // Older servers may lack discovery; admission still checks.
    if (
      typeof config?.build === 'string' &&
      config.build !== NET_BUILD &&
      !compatibleBuild(config.build) &&
      !(
        Array.isArray(config.compatibleBuilds) &&
        config.compatibleBuilds.includes(NET_BUILD)
      )
    )
      throw versionMismatch(config.build);
    this.build = compatibleBuild(config?.build) ? config.build : NET_BUILD;
    this.regionalRouting = config?.regionalRouting === true;
    this.competition = config?.competition === true;
  }
  adopt(endpoint, session) {
    if (
      typeof session?.token !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(session.token) ||
      !Number.isFinite(session.expires) ||
      session.expires <= Date.now()
    )
      throw Error('The regional transfer session is invalid.');
    const url = new URL(endpoint);
    url.protocol = 'https:';
    if (url.origin !== new URL(this.base).origin)
      throw Error('A game transfer must stay on the same secure server.');
    const prefix =
      url.pathname.match(
        /^(\/matches\/(?:oceania|asia|europe|uswest|useast)\/[a-f0-9-]{36})\//
      )?.[1] || '';
    url.pathname = prefix + '/api/';
    url.search = '';
    url.hash = '';
    this.base = url.href;
    this.prefix = prefix;
    this.session = {token: session.token, expires: session.expires};
  }
  async ticket() {
    if (!this.session || this.session.expires < Date.now() + 30000) {
      const reply = await this.post('session');
      if (!reply.ok || typeof reply.value.token !== 'string')
        throw Error(
          'The server could not create a guest session. Try again shortly.'
        );
      this.session = reply.value;
      // The profile proof is scoped to this HTTPS origin. Ranked/Cup records
      // bind to that permanent device profile; anonymous casual play still works.
      if (this.competition) {
        try {
          const secret = deviceSecret(
            undefined,
            undefined,
            new URL(this.base).origin
          );
          let bound = await this.post('competition', secret, {
            op: 'bind-session',
            token: this.session.token,
          });
          if (!bound.ok && bound.status === 401) {
            await this.fetcher(new URL('/api/social', this.base), {
              method: 'POST',
              credentials: 'omit',
              cache: 'no-store',
              headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + secret,
              },
              body: JSON.stringify({
                op: 'sync',
                name: this.profileName(),
                tab: crypto.randomUUID(),
                status: 'menu',
              }),
              signal: AbortSignal.timeout(5000),
            });
            await this.post('competition', secret, {
              op: 'bind-session',
              token: this.session.token,
            });
          }
        } catch {
          /* Casual sessions may stay anonymous; ranked admission fails closed. */
        }
      }
    }
    const reply = await this.post('ticket', this.session.token);
    if (!reply.ok) {
      if (reply.status === 401) this.session = null;
      throw Error(
        'The guest session could not be authenticated. Reconnect and try again.'
      );
    }
    if (typeof reply.value.ticket !== 'string')
      throw Error('The server returned an invalid connection ticket.');
    return reply.value.ticket;
  }
}
