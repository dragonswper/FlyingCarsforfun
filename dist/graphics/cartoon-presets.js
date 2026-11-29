// Era-inspired palettes, not replicas of a particular programme or studio.
export const CARTOON_PRESETS = Object.freeze({
  '1960s': Object.freeze({
    bands: 3,
    saturation: 0.78,
    warmth: 0.065,
    contrast: 0.96,
    grain: 0.018,
    ink: '#42352f',
    shadow: '#7f879b',
    light: '#fff1d2',
  }),
  '1970s': Object.freeze({
    bands: 3,
    saturation: 0.87,
    warmth: 0.095,
    contrast: 1.04,
    grain: 0.024,
    ink: '#392d24',
    shadow: '#8c856b',
    light: '#fff0ba',
  }),
  '1980s': Object.freeze({
    bands: 4,
    saturation: 1.22,
    warmth: -0.025,
    contrast: 1.12,
    grain: 0.006,
    ink: '#242139',
    shadow: '#7c81b2',
    light: '#eff7ff',
  }),
  '1990s': Object.freeze({
    bands: 4,
    saturation: 1.1,
    warmth: 0.012,
    contrast: 1.07,
    grain: 0,
    ink: '#182836',
    shadow: '#8294ad',
    light: '#fff9e9',
  }),
});

export function cartoonPreferences(value = {}) {
  const strength = Number(value?.cartoonStrength);
  return {
    cartoon: Object.hasOwn(CARTOON_PRESETS, value?.cartoon)
      ? value.cartoon
      : 'off',
    cartoonQuality: ['auto', 'light', 'full'].includes(value?.cartoonQuality)
      ? value.cartoonQuality
      : 'auto',
    cartoonStrength: Number.isFinite(strength)
      ? Math.max(0, Math.min(100, strength))
      : 100,
  };
}

export function resolveCartoon(value, profile = {}) {
  const prefs = cartoonPreferences(value);
  return {
    ...prefs,
    active: prefs.cartoon !== 'off' && prefs.cartoonStrength > 0,
    detail:
      prefs.cartoonQuality === 'auto'
        ? profile.mobile || profile.tier === 'low'
          ? 'light'
          : 'full'
        : prefs.cartoonQuality,
  };
}

export const CARTOON_FIELDS = Object.freeze([
  {
    key: 'cartoonStrength',
    label: 'Cartoon Intensity',
    min: 0,
    max: 100,
    step: 5,
    unit: '%',
  },
]);
