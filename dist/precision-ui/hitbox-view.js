import * as T from '../vendor/three.module.js';
import {hitboxGeometry} from '../hitboxes.js';

// One wireframe and one translucent volume. Both use the same immutable family
// dimensions and centre offset as authoritative collision, not visual model bounds.
export class HitboxOverlay {
  constructor(scene) {
    this.root = new T.Group();
    this.root.name = 'physics-hitbox-overlay';
    this.root.visible = false;
    scene.add(this.root);
    this.offset = new T.Group();
    this.root.add(this.offset);
    this.family = '';
    this.wire = null;
    this.fill = null;
  }
  setFamily(value) {
    const shape = hitboxGeometry(value);
    if (shape.id === this.family) return shape;
    this.family = shape.id;
    for (const child of [...this.offset.children]) {
      child.removeFromParent();
      child.geometry.dispose();
      child.material.dispose();
    }
    const geometry = new T.BoxGeometry(shape.width, shape.height, shape.length);
    this.fill = new T.Mesh(
      geometry,
      new T.MeshBasicMaterial({
        color: '#80f4cf',
        transparent: true,
        opacity: 0.09,
        depthWrite: false,
      })
    );
    this.wire = new T.LineSegments(
      new T.EdgesGeometry(geometry),
      new T.LineBasicMaterial({
        color: '#a0ffe2',
        transparent: true,
        opacity: 0.95,
        depthTest: false,
      })
    );
    this.offset.add(this.fill, this.wire);
    this.offset.position.set(shape.offset.x, shape.offset.y, shape.offset.z);
    this.wire.renderOrder = 20;
    return shape;
  }
  update(car, pose = null, enabled = false) {
    this.root.visible = !!(enabled && car && !(car.demoTime > 0));
    if (!this.root.visible) return;
    this.setFamily(car);
    const state = pose || car;
    if (Array.isArray(state.p)) this.root.position.fromArray(state.p);
    else this.root.position.copy(state.p);
    if (Array.isArray(state.q)) this.root.quaternion.fromArray(state.q);
    else this.root.quaternion.copy(state.q);
  }
  hide() {
    this.root.visible = false;
  }
  dispose() {
    this.root.removeFromParent();
    for (const child of this.offset.children) {
      child.geometry.dispose();
      child.material.dispose();
    }
  }
}
export function hitboxMetrics(value) {
  const s = hitboxGeometry(value);
  return {
    id: s.id,
    label: s.label,
    lengthCm: Math.round(s.length * 1000) / 10,
    widthCm: Math.round(s.width * 1000) / 10,
    heightCm: Math.round(s.height * 1000) / 10,
    offsetUpCm: Math.round(s.offsetUp * 1000) / 10,
    offsetForwardCm: Math.round(s.offsetForward * 1000) / 10,
  };
}
