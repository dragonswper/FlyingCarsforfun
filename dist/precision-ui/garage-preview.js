import * as T from '../vendor/three.module.js';
import {hitboxGeometry} from '../hitboxes.js';

// This miniature uses the same dimensions and origin as collision. It is a
// measuring aid, not a second model whose outline could imply another hitbox.
export class GarageHitboxPreview {
  constructor(canvas) {
    this.canvas = canvas;
    this.family = 'octane';
    this.angle = 'isometric';
    this.renderer = null;
    this.failed = false;
    this.lastKey = '';
  }
  set(family, angle = this.angle) {
    this.family = hitboxGeometry(family).id;
    this.angle = ['isometric', 'front', 'side', 'top'].includes(angle)
      ? angle
      : 'isometric';
    this.lastKey = '';
  }
  prepare() {
    if (this.renderer || this.failed) return;
    try {
      this.renderer = new T.WebGLRenderer({
        canvas: this.canvas,
        antialias: false,
        alpha: false,
        powerPreference: 'low-power',
      });
      this.renderer.setPixelRatio(
        Math.min(globalThis.devicePixelRatio || 1, 1.5)
      );
      this.scene = new T.Scene();
      this.scene.background = new T.Color('#142733');
      this.camera = new T.PerspectiveCamera(35, 1, 0.01, 30);
      this.volume = new T.Group();
      this.scene.add(this.volume);
      const grid = new T.GridHelper(3, 12, '#5e8790', '#29424d');
      grid.position.y = -0.015;
      this.scene.add(grid);
      const origin = new T.AxesHelper(0.35);
      this.scene.add(origin);
    } catch {
      this.failed = true;
      this.canvas.setAttribute(
        'aria-label',
        '3D hitbox preview unavailable. The collision measurements remain available below.'
      );
    }
  }
  draw() {
    if (
      this.failed ||
      !this.canvas.isConnected ||
      !this.canvas.getClientRects().length ||
      globalThis.document?.hidden
    )
      return false;
    this.prepare();
    if (!this.renderer) return false;
    const width = Math.max(1, Math.round(this.canvas.clientWidth)),
      height = Math.max(1, Math.round(this.canvas.clientHeight));
    const key = [width, height, this.family, this.angle].join(':');
    if (key === this.lastKey) return false;
    const s = hitboxGeometry(this.family);
    for (const part of [...this.volume.children]) {
      part.removeFromParent();
      part.geometry.dispose();
      part.material.dispose();
    }
    const geometry = new T.BoxGeometry(s.width, s.height, s.length);
    const fill = new T.Mesh(
      geometry,
      new T.MeshBasicMaterial({
        color: '#8ee6d1',
        transparent: true,
        opacity: 0.13,
        depthWrite: false,
      })
    );
    const wire = new T.LineSegments(
      new T.EdgesGeometry(geometry),
      new T.LineBasicMaterial({color: '#b7ffe8'})
    );
    fill.position.set(s.offset.x, s.offset.y, s.offset.z);
    wire.position.copy(fill.position);
    this.volume.add(fill, wire);
    const centre = new T.Vector3(s.offset.x, s.offset.y, s.offset.z);
    const position = {
      isometric: [2, 1.4, 2.5],
      front: [0, 0.15, 3],
      side: [3, 0.15, 0],
      top: [0, 3, 0.001],
    }[this.angle];
    this.camera.position.fromArray(position).add(centre);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(centre);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.renderer.render(this.scene, this.camera);
    this.lastKey = key;
    return true;
  }
  dispose() {
    if (this.scene) {
      const geometries = new Set(),
        materials = new Set();
      this.scene.traverse((part) => {
        if (part.geometry) geometries.add(part.geometry);
        if (part.material) materials.add(part.material);
      });
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    }
    this.renderer?.dispose();
    this.renderer = null;
  }
}
