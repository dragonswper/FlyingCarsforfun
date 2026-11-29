import * as T from '../vendor/three.module.js';
import {HDRLoader} from '../vendor/HDRLoader.js';

export async function loadStadiumHDR(url, {fetcher = globalThis.fetch} = {}) {
  // Optional presentation assets must not hold matchmaking preparation open
  // indefinitely on a stalled connection. This aborts only this one request.
  const response = await fetcher.bind(globalThis)(url, {
    credentials: 'omit',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Error('The reflection image is unavailable.');
  const image = new HDRLoader().parse(await response.arrayBuffer());
  const texture = new T.DataTexture(
    image.data,
    image.width,
    image.height,
    T.RGBAFormat,
    image.type
  );
  texture.colorSpace = T.LinearSRGBColorSpace;
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.generateMipmaps = false;
  texture.flipY = true;
  texture.needsUpdate = true;
  return texture;
}

// Original 512x256 Blender bake. One small shared IBL target replaces a growing
// collection of full-size per-map probes. Loading is optional and failure-safe.
export class StadiumReflectionProbe {
  constructor(renderer, {load = loadStadiumHDR} = {}) {
    this.renderer = renderer;
    this.load = load;
    this.pending = null;
    this.target = null;
    this.failed = false;
    this.disposed = false;
  }
  prepare() {
    if (this.disposed) return Promise.resolve(false);
    if (!this.pending) this.pending = this.build();
    return this.pending;
  }
  async build() {
    let source;
    try {
      source = await this.load(
        new URL('../assets/lighting/stadium-reflections.hdr', import.meta.url)
          .href
      );
      if (this.disposed) return false;
      source.mapping = T.EquirectangularReflectionMapping;
      this.generator = new T.PMREMGenerator(this.renderer);
      this.target = this.generator.fromEquirectangular(source);
      this.target.texture.name = 'Original_Blender_Stadium_Reflections';
      // The output is reusable; filtering shaders and staging buffers are not.
      this.generator.dispose();
      this.generator = null;
      return true;
    } catch {
      this.failed = true;
      this.generator?.dispose();
      this.generator = null;
      return false;
    } finally {
      source?.dispose();
    }
  }
  dispose() {
    this.disposed = true;
    this.target?.dispose();
    this.target = null;
    this.generator?.dispose();
  }
}
