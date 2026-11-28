// Placement is a best-effort request to the provider, not a measured location.
export const REGIONS = Object.freeze({
  oceania: {hint: 'oc', label: 'Oceania'},
  asia: {hint: 'apac', label: 'Asia Pacific'},
  europe: {hint: 'weur', label: 'Europe'},
  uswest: {hint: 'wnam', label: 'Western North America'},
  useast: {hint: 'enam', label: 'Eastern North America'},
});
export function regionSamples(value) {
  return Object.fromEntries(
    Object.keys(REGIONS)
      .filter(
        (key) =>
          Number.isFinite(value?.[key]) && value[key] >= 0 && value[key] <= 5000
      )
      .map((key) => [key, Math.round(value[key])])
  );
}
export function chooseRegion(players, fallback = 'oceania') {
  const preferences = players.map(
      (player) => player.network || player.packet?.network || {}
    ),
    explicit = [
      ...new Set(
        preferences
          .map((p) => p.region)
          .filter((region) => Object.hasOwn(REGIONS, region))
      ),
    ];
  if (explicit.length === 1) return explicit[0];
  const samples = preferences.map((p) => regionSamples(p.routes));
  const candidates = Object.keys(REGIONS).filter(
    (region) =>
      samples.length &&
      samples.every((sample) => Number.isFinite(sample[region]))
  );
  if (!candidates.length)
    return Object.hasOwn(REGIONS, fallback) ? fallback : 'oceania';
  return candidates.sort(
    (a, b) =>
      Math.max(...samples.map((s) => s[a])) -
        Math.max(...samples.map((s) => s[b])) ||
      samples.reduce((n, s) => n + s[a] - s[b], 0)
  )[0];
}
export const matchPath = (region, id) => `/matches/${region}/${id}`;
export function parseMatchPath(path) {
  const match =
    /^\/matches\/(oceania|asia|europe|uswest|useast)\/([a-f0-9-]{36})(\/(?:multiplayer|health|server-config\.json|api\/(?:session|ticket|competition)))$/.exec(
      path
    );
  return match ? {region: match[1], id: match[2], path: match[3]} : null;
}
