import {renderingPreferences} from '../render-settings.js';

export const GRAPHICS_PRESETS = Object.freeze({
  performance: {
    label: 'Performance',
    description: 'Fewer effects, more headroom.',
  },
  balanced: {
    label: 'Balanced',
    description: 'Automatic detail, richer lighting.',
  },
  quality: {label: 'Quality', description: 'Sharper shadows and materials.'},
});

export function graphicsPreset(id, current = {}, {mobile = false} = {}) {
  if (!Object.hasOwn(GRAPHICS_PRESETS, id)) return null;
  const rendering = renderingPreferences(current.rendering);
  // Retain the player's cartoon era/intensity, exposure and motion choices.
  // Only the performance-related controls belong to these quick setups.
  const controlled =
    id === 'performance'
      ? {
          resolutionScale: mobile ? 80 : 90,
          frameLimit: 60,
          shadows: 'off',
          lighting: 'basic',
          grass: 'off',
          cartoonQuality: 'light',
        }
      : id === 'quality'
        ? {
            resolutionScale: 100,
            frameLimit: 60,
            shadows: 'soft',
            lighting: 'enhanced',
            grass: 'preset',
            cartoonQuality: 'auto',
          }
        : {
            resolutionScale: 100,
            frameLimit: 60,
            shadows: 'preset',
            lighting: 'preset',
            grass: 'preset',
            cartoonQuality: 'auto',
          };
  return {
    quality: id === 'quality' ? 'high' : 'auto',
    rendering: {...rendering, ...controlled},
  };
}

export function currentGraphicsPreset(settings, device) {
  for (const id of Object.keys(GRAPHICS_PRESETS)) {
    const expected = graphicsPreset(id, settings, device);
    if (
      settings.quality === expected.quality &&
      [
        'resolutionScale',
        'frameLimit',
        'shadows',
        'lighting',
        'grass',
        'cartoonQuality',
      ].every((key) => settings.rendering?.[key] === expected.rendering[key])
    )
      return id;
  }
  return 'custom';
}
