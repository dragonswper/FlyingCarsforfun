import * as T from '../vendor/three.module.js';
import {GLTFLoader} from '../vendor/GLTFLoader.js';
import {C} from '../constants.js';
import {PUCK} from './puck-physics.js';

// One lazily loaded original Blender puck. Its cylinder dimensions are shared
// with the authority; the tiny emblem geometry is decorative only.
export class SnowDayView {
  constructor(scene) {
    this.root = new T.Group();
    this.root.name = 'Snow_Day_Puck';
    this.root.visible = false;
    scene.add(this.root);
    this.mode = null;
    this.floorMaterials = new Map();
    const fallback = new T.Mesh(
      new T.CylinderGeometry(
        PUCK.radius,
        PUCK.radius,
        PUCK.halfThickness * 2,
        48
      ),
      new T.MeshStandardMaterial({
        color: '#101d29',
        roughness: 0.68,
        metalness: 0.02,
      })
    );
    fallback.name = 'Puck_Loading_Cylinder';
    fallback.castShadow = fallback.receiveShadow = true;
    this.root.add(fallback);
    this.fallback = fallback;
  }
  async prepare(mode) {
    if (mode !== 'snowday') return;
    if (!this.pending)
      this.pending = new GLTFLoader()
        .loadAsync('./assets/snowday/puck.glb')
        .then(({scene}) => {
          scene.name = 'Original_Blender_Hockey_Puck';
          scene.traverse((part) => {
            if (part.isMesh) {
              part.castShadow = part.receiveShadow = true;
            }
          });
          this.fallback.removeFromParent();
          this.fallback.geometry.dispose();
          this.fallback.material.dispose();
          this.fallback = null;
          this.model = scene;
          this.root.add(scene);
        })
        .catch((error) => {
          this.pending = null;
          throw error;
        });
    await this.pending;
  }
  setMode(mode, arena) {
    this.mode = mode;
    this.root.visible = mode === 'snowday';
    if (mode === 'snowday' && !this.model) this.prepare(mode).catch(() => {});
    if (!arena?.field) return;
    if (!this.floorMaterials.has(arena))
      this.floorMaterials.set(arena, arena.field.material);
    if (mode === 'snowday') {
      if (!this.iceMaterial) {
        this.texture = iceRinkTexture();
        this.iceMaterial = new T.MeshStandardMaterial({
          color: '#d8f3fa',
          map: this.texture,
          roughness: 0.3,
          metalness: 0.08,
          envMapIntensity: 0.55,
        });
      }
      arena.field.material = this.iceMaterial;
    } else if (arena.field.material === this.iceMaterial)
      arena.field.material = this.floorMaterials.get(arena);
  }
  update(position, quaternion, visible = true) {
    this.root.visible = this.mode === 'snowday' && visible;
    if (!this.root.visible) return;
    this.root.position.copy(position);
    this.root.quaternion.copy(quaternion);
  }
  dispose() {
    for (const [arena, material] of this.floorMaterials)
      if (arena.field?.material === this.iceMaterial)
        arena.field.material = material;
    this.root.removeFromParent();
    this.root.traverse((part) => {
      if (part.isMesh) {
        part.geometry.dispose();
        for (const m of Array.isArray(part.material)
          ? part.material
          : [part.material])
          m.dispose();
      }
    });
    this.iceMaterial?.dispose();
    this.texture?.dispose();
  }
}

function iceRinkTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1280;
  const ctx = canvas.getContext('2d'),
    w = canvas.width,
    h = canvas.height;
  ctx.fillStyle = '#b4d8e5';
  ctx.fillRect(0, 0, w, h);
  // Original painted ice marks, kept in one static texture rather than dozens
  // of overlay meshes. No live reflections or grass are required on phones.
  let seed = 4137;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = '#e9f8fb50';
  ctx.beginPath();
  for (let i = 0; i < 550; i++) {
    const x = random() * w,
      y = random() * h;
    ctx.moveTo(x, y);
    ctx.lineTo(x + (random() - 0.5) * 90, y + (random() - 0.5) * 40);
  }
  ctx.stroke();
  const scale = w / (C.halfWidth * 2),
    x = (n) => w / 2 + n * scale,
    y = (n) => h / 2 + n * scale;
  function stripe(z, color, width) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * scale;
    ctx.beginPath();
    ctx.moveTo(0, y(z));
    ctx.lineTo(w, y(z));
    ctx.stroke();
  }
  stripe(0, '#b7576d', 0.22);
  stripe(-17, '#387cb3', 0.3);
  stripe(17, '#387cb3', 0.3);
  function circle(cx, cz, r, color, width = 0.18) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * scale;
    ctx.beginPath();
    ctx.arc(x(cx), y(cz), r * scale, 0, Math.PI * 2);
    ctx.stroke();
  }
  circle(0, 0, 8.5, '#477c98');
  for (const sign of [-1, 1])
    for (const side of [-1, 1]) {
      circle(side * 22, sign * 32, 5.4, '#b7576d');
      circle(side * 22, sign * 32, 0.25, '#b7576d', 0.4);
    }
  for (const sign of [-1, 1]) {
    ctx.fillStyle = sign < 0 ? '#399cec35' : '#ee954c35';
    ctx.beginPath();
    ctx.arc(
      x(0),
      y(sign * (C.halfLength - 1)),
      C.goalWidth * scale,
      sign < 0 ? 0 : Math.PI,
      sign < 0 ? Math.PI : Math.PI * 2
    );
    ctx.fill();
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 1;
  return texture;
}
