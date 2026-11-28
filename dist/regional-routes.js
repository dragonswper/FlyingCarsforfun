export const REGIONAL_ROUTES = Object.freeze([
  'oceania',
  'asia',
  'europe',
  'uswest',
  'useast',
]);
export function regionalSamples(value) {
  return Object.fromEntries(
    REGIONAL_ROUTES.filter(
      (region) =>
        Number.isFinite(value?.[region]) &&
        value[region] >= 0 &&
        value[region] <= 5000
    ).map((region) => [region, Math.round(value[region])])
  );
}
// These are RTTs to regional placement probes, not promises about the location
// of a future match. No profile, IP address or location permission is collected.
export async function measureRegionalRoutes(
  address,
  {fetcher = globalThis.fetch, now = () => performance.now(), signal} = {}
) {
  const base = new URL(address);
  if (base.protocol === 'wss:') base.protocol = 'https:';
  if (base.protocol !== 'https:' || base.username || base.password)
    throw Error('Regional tests require HTTPS.');
  const fetchBound = fetcher.bind(globalThis),
    results = await Promise.allSettled(
      REGIONAL_ROUTES.map(async (region) => {
        const samples = [];
        for (let index = 0; index < 3; index++) {
          if (signal?.aborted) throw Error('Regional test cancelled.');
          const controller = new AbortController(),
            cancel = () => controller.abort(),
            timer = setTimeout(cancel, 2500);
          signal?.addEventListener('abort', cancel, {once: true});
          try {
            const at = now(),
              r = await fetchBound(base.origin + '/regional-ping/' + region, {
                cache: 'no-store',
                credentials: 'omit',
                redirect: 'error',
                signal: controller.signal,
              });
            if (!r.ok) throw Error('Regional probe unavailable.');
            const data = await r.json();
            if (data.scope !== 'regional' || data.requestedRegion !== region)
              throw Error('Invalid regional probe.');
            if (index) samples.push(Math.max(0, now() - at));
          } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', cancel);
          }
        }
        return [region, Math.round((samples[0] + samples[1]) / 2)];
      })
    );
  return regionalSamples(
    Object.fromEntries(
      results.filter((r) => r.status === 'fulfilled').map((r) => r.value)
    )
  );
}
