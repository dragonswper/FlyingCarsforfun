import {deviceSecret} from '../friends-client.js';

export function competitionAddress(value) {
  const url = new URL(value);
  if (url.protocol === 'wss:') url.protocol = 'https:';
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error('Competition requires an HTTPS game server.');
  return url.origin;
}
export function createCompetitionClient({
  address,
  settings = {},
  onChange = () => {},
  fetcher = globalThis.fetch,
  secret,
  storage,
  random = globalThis.crypto,
} = {}) {
  const origin = competitionAddress(address),
    token = secret || deviceSecret(storage, random, origin),
    send = fetcher.bind(globalThis),
    tab = random.randomUUID();
  let ready = null,
    sequence = 0,
    applied = 0,
    closed = false;
  const client = {
    address: origin,
    settings,
    state: null,
    foundCup: null,
    error: '',
    mode: 'duel',
    onChange,
    async post(path, body) {
      const response = await send(origin + path, {
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
      const data = await response.json();
      if (!response.ok)
        throw Error(data.error || 'The competition server is unavailable.');
      return data;
    },
    async ensureProfile() {
      if (!ready)
        ready = client
          .post('/api/social', {
            op: 'sync',
            name: settings.username,
            tab,
            status: 'menu',
          })
          .catch((error) => {
            ready = null;
            throw error;
          });
      return ready;
    },
    async request(op, body = {}) {
      if (closed) throw Error('Competition is closed.');
      await client.ensureProfile();
      const n = ++sequence;
      try {
        const data = await client.post('/api/competition', {
          op,
          ...body,
          mode: body.mode || client.mode,
        });
        if (n >= applied) {
          applied = n;
          client.error = '';
          if (data.ratings) client.state = data;
          if (data.cup) client.foundCup = data.cup;
          client.onChange(client);
        }
        return data;
      } catch (error) {
        client.error = error.message;
        client.onChange(client);
        throw error;
      }
    },
    sync() {
      return client.request('snapshot');
    },
    bindSession(sessionToken) {
      return client.request('bind-session', {token: sessionToken});
    },
    dispose() {
      closed = true;
      client.onChange = () => {};
    },
  };
  return client;
}
