import * as T from './vendor/three.module.js';
import {StadiumReflectionProbe} from './graphics/environment-probe.js';
import {cartoonPreferences} from './graphics/cartoon-presets.js';
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
export function renderingPreferences(value = {}) {
  value ||= {};
  const number = (key, fallback, min, max) =>
    Number.isFinite(Number(value[key]))
      ? clamp(Number(value[key]), min, max)
      : fallback;
  return {
    ...cartoonPreferences(value),
    resolutionScale: number('resolutionScale', 100, 50, 150),
    exposure: number('exposure', 1.18, 0.7, 1.6),
    frameLimit:
      value.frameLimit != null &&
      [0, 30, 60, 90, 120, 144].includes(Number(value.frameLimit))
        ? Number(value.frameLimit)
        : 60,
    shadows: ['preset', 'off', 'soft', 'ultra'].includes(value.shadows)
      ? value.shadows
      : 'preset',
    motion: ['system', 'full', 'reduced'].includes(value.motion)
      ? value.motion
      : 'system',
    lighting: ['preset', 'basic', 'enhanced'].includes(value.lighting)
      ? value.lighting
      : 'preset',
    grass: ['preset', 'off', 'low', 'high'].includes(value.grass)
      ? value.grass
      : 'preset',
  };
}
export const RENDER_FIELDS = Object.freeze([
  {
    key: 'resolutionScale',
    label: 'Render Scale',
    min: 50,
    max: 150,
    step: 5,
    unit: '%',
  },
  {
    key: 'exposure',
    label: 'Exposure',
    min: 0.7,
    max: 1.6,
    step: 0.01,
    unit: '',
  },
]);
export function resolveRendering(profile, preferences) {
  const prefs = renderingPreferences(preferences),
    cinematic = profile.tier === 'ultra';
  return {
    shadowSize:
      prefs.shadows === 'off'
        ? 0
        : prefs.shadows === 'ultra'
          ? 4096
          : prefs.shadows === 'soft'
            ? 2048
            : cinematic
              ? 4096
              : profile.shadows
                ? 2048
                : 0,
    enhanced:
      prefs.lighting === 'enhanced' ||
      (prefs.lighting === 'preset' && profile.tier !== 'low'),
    grassCount:
      prefs.grass === 'high'
        ? 48000
        : prefs.grass === 'low'
          ? 12000
          : prefs.grass === 'off'
            ? 0
            : cinematic
              ? 48000
              : profile.tier === 'high'
                ? 18000
                : profile.tier === 'balanced'
                  ? 8000
                  : 0,
    scale: (profile.scale * prefs.resolutionScale) / 100,
    exposure: prefs.exposure,
    frameLimit: prefs.frameLimit,
  };
}
// A small generated HDR lighting environment gives painted metal, windows,
// ornaments and other PBR surfaces real reflections without an external HDRI.
export class EnvironmentLighting {
  constructor(renderer) {
    this.renderer = renderer;
    this.cache = new Map();
    this.probe = new StadiumReflectionProbe(renderer);
  }
  prepare() {
    return this.probe.prepare();
  }
  get(id, theme) {
    if (this.probe.target) {
      for (const target of this.cache.values()) target.dispose();
      this.cache.clear();
      return this.probe.target.texture;
    }
    if (!this.probe.failed) return null;
    if (this.cache.has(id)) {
      const target = this.cache.get(id);
      this.cache.delete(id);
      this.cache.set(id, target);
      return target.texture;
    }
    const scene = new T.Scene(),
      geometry = new T.SphereGeometry(80, 24, 12),
      positions = geometry.attributes.position,
      colors = new Float32Array(positions.count * 3),
      sky = new T.Color(theme.ambient),
      ground = new T.Color(theme.ground),
      color = new T.Color();
    for (let i = 0; i < positions.count; i++) {
      const t = clamp((positions.getY(i) / 80 + 0.35) / 1.35, 0, 1);
      color.copy(ground).lerp(sky, t).multiplyScalar(1.2);
      color.toArray(colors, i * 3);
    }
    geometry.setAttribute('color', new T.BufferAttribute(colors, 3));
    const material = new T.MeshBasicMaterial({
        vertexColors: true,
        side: T.BackSide,
      }),
      sphere = new T.Mesh(geometry, material);
    scene.add(sphere);
    const panel = new T.Mesh(
      new T.PlaneGeometry(16, 24),
      new T.MeshBasicMaterial({
        color: new T.Color(theme.sun).multiplyScalar(4),
        side: T.DoubleSide,
      })
    );
    panel.position.set(-25, 38, -18);
    panel.lookAt(0, 0, 0);
    scene.add(panel);
    this.generator ||= new T.PMREMGenerator(this.renderer);
    const target = this.generator.fromScene(scene, 0.04, 0.1, 200);
    this.cache.set(id, target);
    if (this.cache.size > 2) {
      const oldest = this.cache.keys().next().value;
      this.cache.get(oldest).dispose();
      this.cache.delete(oldest);
    }
    geometry.dispose();
    material.dispose();
    panel.geometry.dispose();
    panel.material.dispose();
    return target.texture;
  }
  dispose() {
    this.probe.dispose();
    for (const target of this.cache.values()) target.dispose();
    this.cache.clear();
    this.generator?.dispose();
  }
}
