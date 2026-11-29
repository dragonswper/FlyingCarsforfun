import * as T from '../vendor/three.module.js';

// Keep the original material object: decals, wind, mapped textures, emissive
// details and the close-camera transparency guard must keep working.
export class CelMaterials {
  constructor() {
    this.records = new Map();
    this.uniforms = {
      cartoonStrength: {value: 1},
      cartoonBands: {value: 3},
      cartoonShadow: {value: new T.Color()},
      cartoonLight: {value: new T.Color()},
      cartoonDirection: {value: new T.Vector3()},
    };
    this.direction = new T.Vector3();
  }
  configure(preset, strength) {
    this.uniforms.cartoonStrength.value = strength / 100;
    this.uniforms.cartoonBands.value = preset.bands;
    this.uniforms.cartoonShadow.value.set(preset.shadow);
    this.uniforms.cartoonLight.value.set(preset.light);
  }
  light(camera, sun) {
    camera.updateMatrixWorld();
    this.direction.copy(sun.position).sub(sun.target.position).normalize();
    this.uniforms.cartoonDirection.value
      .copy(this.direction)
      .transformDirection(camera.matrixWorldInverse);
  }
  attach(root) {
    root.traverse((node) => {
      const materials = Array.isArray(node.material)
        ? node.material
        : [node.material];
      for (const material of materials) {
        if (!material?.isMeshStandardMaterial || this.records.has(material))
          continue;
        const compile = material.onBeforeCompile,
          key = material.customProgramCacheKey;
        const hook = (shader, renderer) => {
          compile.call(material, shader, renderer);
          Object.assign(shader.uniforms, this.uniforms);
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <common>',
            `#include <common>
uniform float cartoonStrength;
uniform float cartoonBands;
uniform vec3 cartoonShadow;
uniform vec3 cartoonLight;
uniform vec3 cartoonDirection;`
          );
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <shadowmap_pars_fragment>',
            '#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>'
          );
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <opaque_fragment>',
            `
// Quantise surface lighting, rather than just posterising the finished image.
float celLambert = clamp(dot(normalize(normal), cartoonDirection) * 0.5 + 0.5, 0.0, 1.0);
float celBand = min(floor(celLambert * cartoonBands), cartoonBands - 1.0) / (cartoonBands - 1.0);
celBand *= mix(0.35, 1.0, step(0.5, getShadowMask()));
vec3 celLight = diffuseColor.rgb * mix(cartoonShadow, cartoonLight, celBand) * 1.35 + totalEmissiveRadiance;
outgoingLight = mix(outgoingLight, celLight, cartoonStrength);
#include <opaque_fragment>`
          );
        };
        // The default key reads onBeforeCompile.toString(); capture it BEFORE
        // replacing that callback so other shader variations keep their key.
        const baseKey = key.call(material);
        const cacheKey = () => baseKey + '|cartoon-cel-v1';
        const release = () => {
          this.restore(material);
        };
        this.records.set(material, {compile, key, hook, cacheKey, release});
        material.onBeforeCompile = hook;
        material.customProgramCacheKey = cacheKey;
        material.addEventListener('dispose', release);
        material.needsUpdate = true;
      }
    });
  }
  restore(material) {
    const record = this.records.get(material);
    if (!record) return;
    if (material.onBeforeCompile === record.hook)
      material.onBeforeCompile = record.compile;
    if (material.customProgramCacheKey === record.cacheKey)
      material.customProgramCacheKey = record.key;
    material.removeEventListener('dispose', record.release);
    material.needsUpdate = true;
    this.records.delete(material);
  }
  suspend() {
    for (const material of this.records.keys()) this.restore(material);
  }
  dispose() {
    this.suspend();
  }
}
