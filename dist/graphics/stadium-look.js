import * as T from '../vendor/three.module.js';

const NIGHT = new Set(['city', 'halloween', 'festival', 'orbital', 'skyline']);
export function stadiumLighting(id, enhanced) {
  const night = NIGHT.has(id);
  return {
    key: enhanced ? (night ? 2.25 : 2.7) : 2.1,
    sky: enhanced ? (night ? 1.05 : 1.25) : 1.8,
    rim: enhanced ? (night ? 0.6 : 0.4) : 0.55,
    reflections: enhanced ? (night ? 0.48 : 0.6) : 0,
    offset:
      id === 'coast'
        ? [-52, 38, 32]
        : id === 'woods'
          ? [-42, 54, -26]
          : [-35, 65, -20],
    fogNear: id === 'champions' ? 150 : night ? 105 : 120,
    fogFar: id === 'orbital' ? 335 : 320,
  };
}

// Use the existing single sun map. A nearby frustum spends texels on cars and
// the playing surface instead of empty scenery far outside the stadium.
export function focusStadiumShadow(light, focus, offset, size) {
  const span = size >= 4096 ? 44 : 36;
  const x = Number.isFinite(focus?.x) ? focus.x : 0;
  const z = Number.isFinite(focus?.z) ? focus.z : 0;
  light.position.set(x + offset[0], offset[1], z + offset[2]);
  light.target.position.set(x, 0, z);
  light.target.updateMatrixWorld();
  const camera = light.shadow.camera;
  if (camera.left !== -span) {
    Object.assign(camera, {left: -span, right: span, top: span, bottom: -span});
    camera.updateProjectionMatrix();
  }
}

export function contactShadowFade(height) {
  const t = Math.min(1, Math.max(0, (height - 0.17) / 7));
  return (1 - t) ** 2;
}
export function createSoftShadowTexture(root = document) {
  const canvas = root.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 7, 64, 64, 63);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.3, 'rgba(255,255,255,.85)');
  gradient.addColorStop(0.65, 'rgba(255,255,255,.28)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const map = new T.CanvasTexture(canvas);
  map.name = 'Soft_Contact_Shadow';
  return map;
}
export function addShadowFade(material, count = 8) {
  const attribute = new T.InstancedBufferAttribute(
    new Float32Array(count).fill(1),
    1
  );
  attribute.setUsage(T.DynamicDrawUsage);
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute float contactFade;\nvarying float vContactFade;\n' +
      shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvContactFade=contactFade;'
    );
    shader.fragmentShader =
      'varying float vContactFade;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      '#include <color_fragment>\ndiffuseColor.a*=vContactFade;'
    );
  };
  material.customProgramCacheKey = () => 'soft-contact-shadow-v1';
  return attribute;
}
