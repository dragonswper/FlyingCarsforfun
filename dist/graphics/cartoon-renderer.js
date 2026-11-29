import * as T from '../vendor/three.module.js';
import {CARTOON_PRESETS, resolveCartoon} from './cartoon-presets.js';
import {CelMaterials} from './cel-materials.js';

const fragmentShader = `
uniform sampler2D worldColor;
uniform sampler2D worldDepth;
uniform vec2 texel;
uniform vec2 cameraRange;
uniform vec3 ink;
uniform float strength;
uniform float saturation;
uniform float warmth;
uniform float contrast;
uniform float grain;
uniform float outlines;
varying vec2 vUv;
float viewDepth(vec2 uv) {
  float d = texture2D(worldDepth, uv).x;
  return cameraRange.x * cameraRange.y / (cameraRange.y - d * (cameraRange.y - cameraRange.x));
}
void main() {
  gl_FragColor = texture2D(worldColor, vUv);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  vec3 original = gl_FragColor.rgb;
  float luminance = dot(original, vec3(0.2126, 0.7152, 0.0722));
  vec3 color = mix(vec3(luminance), original, saturation);
  color += vec3(warmth, warmth * 0.25, -warmth * 0.6);
  color = (color - 0.5) * contrast + 0.5;
  // Static paper texture: no flicker, scanlines, blur or camera movement.
  if (grain > 0.0) {
    float paper = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    color += paper * grain;
  }
  if (outlines > 0.5) {
    float center = viewDepth(vUv);
    float edge = 0.0;
    edge = max(edge, abs(center - viewDepth(vUv + vec2(texel.x, 0.0))));
    edge = max(edge, abs(center - viewDepth(vUv - vec2(texel.x, 0.0))));
    edge = max(edge, abs(center - viewDepth(vUv + vec2(0.0, texel.y))));
    edge = max(edge, abs(center - viewDepth(vUv - vec2(0.0, texel.y))));
    float line = smoothstep(0.025, 0.07, edge / max(center, 1.0));
    // Don't draw a line over the far sky. Silhouettes stay on geometry.
    line *= 1.0 - step(cameraRange.y * 0.97, center);
    color = mix(color, ink, line * 0.82);
  }
  gl_FragColor = vec4(mix(original, clamp(color, 0.0, 1.0), strength), gl_FragColor.a);
}`;

// One bounded world buffer and one fullscreen pass. Off has neither; Fast
// retains real cel lighting and palette grading but skips depth-based ink.
export class CartoonRenderer {
  constructor(renderer) {
    this.renderer = renderer;
    this.materials = new CelMaterials();
    this.size = new T.Vector2();
    this.state = resolveCartoon({});
    this.stats = null;
  }
  configure(preferences, profile, scene) {
    const state = resolveCartoon(preferences, profile);
    if (this.state.detail !== state.detail) this.releaseTarget();
    this.state = state;
    if (!state.active) {
      this.materials.suspend();
      this.releaseTarget();
      return;
    }
    this.preset = CARTOON_PRESETS[state.cartoon];
    this.materials.configure(this.preset, state.cartoonStrength);
    if (scene) this.materials.attach(scene);
  }
  attach(scene) {
    if (this.state.active) this.materials.attach(scene);
  }
  releaseTarget() {
    this.target?.dispose();
    this.target = null;
    this.quad?.geometry.dispose();
    this.quad?.material.dispose();
    this.quad = this.screen = this.screenCamera = null;
    this.stats = null;
  }
  prepareTarget(camera) {
    const renderer = this.renderer;
    renderer.getDrawingBufferSize(this.size);
    if (!this.target) {
      this.target = new T.WebGLRenderTarget(this.size.x, this.size.y, {
        type: renderer.extensions.has('EXT_color_buffer_float')
          ? T.HalfFloatType
          : T.UnsignedByteType,
        minFilter: T.LinearFilter,
        magFilter: T.LinearFilter,
        depthBuffer: true,
        // Offscreen MSAA is bounded, even when Cinematic uses a high DPR.
        samples:
          this.state.detail === 'full'
            ? Math.min(2, renderer.capabilities.maxSamples)
            : 0,
      });
      if (this.state.detail === 'full')
        this.target.depthTexture = new T.DepthTexture(
          this.size.x,
          this.size.y,
          T.UnsignedIntType
        );
      const uniforms = {
        worldColor: {value: this.target.texture},
        worldDepth: {value: this.target.depthTexture || this.target.texture},
        texel: {value: new T.Vector2()},
        cameraRange: {value: new T.Vector2()},
        ink: {value: new T.Color()},
        strength: {value: 1},
        saturation: {value: 1},
        warmth: {value: 0},
        contrast: {value: 1},
        grain: {value: 0},
        outlines: {value: 0},
      };
      const material = new T.ShaderMaterial({
        uniforms,
        vertexShader:
          'varying vec2 vUv; void main(){vUv=position.xy*0.5+0.5;gl_Position=vec4(position.xy,0.0,1.0);}',
        fragmentShader,
        depthTest: false,
        depthWrite: false,
      });
      const geometry = new T.BufferGeometry();
      geometry.setAttribute(
        'position',
        new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)
      );
      this.quad = new T.Mesh(geometry, material);
      this.quad.frustumCulled = false;
      this.screen = new T.Scene();
      this.screen.add(this.quad);
      this.screenCamera = new T.Camera();
    }
    if (this.target.width !== this.size.x || this.target.height !== this.size.y)
      this.target.setSize(this.size.x, this.size.y);
    const u = this.quad.material.uniforms;
    u.texel.value.set(1 / this.size.x, 1 / this.size.y);
    u.cameraRange.value.set(camera.near, camera.far);
    // These are display-space colours, after the usual game tone mapping.
    u.ink.value.set(this.preset.ink).convertLinearToSRGB();
    u.strength.value = this.state.cartoonStrength / 100;
    for (const name of ['saturation', 'warmth', 'contrast'])
      u[name].value = this.preset[name];
    u.grain.value = this.state.detail === 'full' ? this.preset.grain : 0;
    u.outlines.value = this.state.detail === 'full' ? 1 : 0;
  }
  render(scene, camera, sun) {
    if (!this.state.active) {
      this.renderer.render(scene, camera);
      this.stats = null;
      return;
    }
    const renderer = this.renderer,
      previous = renderer.getRenderTarget();
    this.materials.light(camera, sun);
    this.prepareTarget(camera);
    try {
      renderer.setRenderTarget(this.target);
      renderer.render(scene, camera);
      const {calls, triangles} = renderer.info.render;
      renderer.setRenderTarget(previous);
      renderer.render(this.screen, this.screenCamera);
      this.stats = {
        calls: calls + renderer.info.render.calls,
        triangles: triangles + renderer.info.render.triangles,
      };
    } finally {
      renderer.setRenderTarget(previous);
    }
  }
  diagnostics() {
    return {
      preset: this.state.cartoon,
      active: this.state.active,
      detail: this.state.detail,
      strength: this.state.cartoonStrength,
      materials: this.materials.records.size,
      buffers: this.target ? 1 : 0,
      width: this.target?.width || 0,
      height: this.target?.height || 0,
    };
  }
  dispose() {
    this.materials.dispose();
    this.releaseTarget();
  }
}
