import {configureArtDirection, SceneryArt} from './art-direction.js';
import {
  stadiumLighting,
  focusStadiumShadow,
  createSoftShadowTexture,
  addShadowFade,
  contactShadowFade,
} from './graphics/stadium-look.js';
import {SportView} from './overdrive/sport-view.js';
import {SnowDayView} from './snowday/view.js';
import {styleVehicle} from './garage-style.js';
import {AnimationSystem} from './animation/system.js';
import {
  ArenaFlags,
  loadAnimationProps,
  disposeAnimationProps,
} from './animation/flags.js';
/* Champions Field architecture with a collision-aligned pitch and animated Fennec vehicles. */
import {loadHarbour} from './harbour-assets.js';
import {loadOriginalArena} from './original-arena-assets.js';
import * as T from './vendor/three.module.js';
import {createPads} from './physics.js';
import {C, clamp, arenaOutline} from './constants.js';
import {normalizeCamera, verticalFov} from './preferences.js';
import {
  loadChampionsField,
  loadChampionsInner,
  setStadiumQuality,
  disposeStadium,
} from './stadium.js';
import {
  batchStaticPitch,
  freezeStaticTransforms,
  BoostPadView,
  ParticlePool,
} from './rendering.js';
import {AdaptiveGraphics} from './performance.js';
import {ChaseCamera} from './camera.js';
import {VehicleCameraGuard} from './camera-vehicle.js';
import {VehicleSurfaceGuard} from './vehicle-surfaces.js';
import {ArenaSkyDome, loadArenaSky, disposeSkyAssets} from './sky-dome.js';
import {ARENAS, normalizeArena} from './arenas.js';
import {createArenaEnvironment} from './arena-environments.js';
import {loadFestivalAssets} from './festival-assets.js';
import {
  renderingPreferences,
  resolveRendering,
  EnvironmentLighting,
} from './render-settings.js';
import {ShortGrass} from './grass.js';
import {CartoonRenderer} from './graphics/cartoon-renderer.js';
import {resolveCartoon} from './graphics/cartoon-presets.js';
import {configureTurfSurface, disposeTurfDetail} from './turf-texture.js';
import {buildDriveSurfaces} from './drive-surfaces.js';
import {CUSTOM_BODY_FILES} from './bodies.js';
import {
  isNoveltyABody,
  loadNoveltyABody,
  makeNoveltyAModel,
  disposeNoveltyAModel,
  disposeNoveltyATemplates,
} from './novelty-assets-a.js';
const disposeModel = (model) => {
  if (!disposeNoveltyAModel(model)) disposeVehicle(model);
};
import {loadRocketBall, makeRocketBall} from './ball-model.js';
import {
  loadFennec,
  makeFennecModel,
  loadBottled,
  makeBottledModel,
  disposeVehicle,
  disposeFennecTemplate,
  disposeBottledTemplate,
  loadCustomBody,
  makeCustomModel,
  disposeCustomTemplates,
} from './vehicles.js';
const v = (x, y, z) => new T.Vector3(x, y, z);
const material = (color, extra = {}) =>
  new T.MeshStandardMaterial({
    color,
    roughness: 0.55,
    metalness: 0.18,
    ...extra,
  });
const teamColors = ['#299bff', '#ff9345'];
function mesh(scene, geometry, mat, pos = [0, 0, 0], rotation) {
  const o = new T.Mesh(geometry, mat);
  o.position.set(...pos);
  if (rotation) o.rotation.set(...rotation);
  o.castShadow = true;
  o.receiveShadow = true;
  scene.add(o);
  return o;
}
function box(scene, w, h, l, pos, mat) {
  return mesh(scene, new T.BoxGeometry(w, h, l), mat, pos);
}
function line(scene, points, color, opacity = 1) {
  const o = new T.Line(
    new T.BufferGeometry().setFromPoints(points),
    new T.LineBasicMaterial({color, transparent: opacity < 1, opacity})
  );
  scene.add(o);
  return o;
}
function tube(scene, a, b, r, mat, sides = 8) {
  const d = b.clone().sub(a),
    o = mesh(
      scene,
      new T.CylinderGeometry(r, r, d.length(), sides),
      mat,
      a.clone().add(b).multiplyScalar(0.5).toArray()
    );
  o.quaternion.setFromUnitVectors(v(0, 1, 0), d.normalize());
  return o;
}
function roundedShape(w, l, r) {
  const s = new T.Shape(),
    x = -w / 2,
    z = -l / 2;
  s.moveTo(x + r, z);
  s.lineTo(x + w - r, z);
  s.quadraticCurveTo(x + w, z, x + w, z + r);
  s.lineTo(x + w, z + l - r);
  s.quadraticCurveTo(x + w, z + l, x + w - r, z + l);
  s.lineTo(x + r, z + l);
  s.quadraticCurveTo(x, z + l, x, z + l - r);
  s.lineTo(x, z + r);
  s.quadraticCurveTo(x, z, x + r, z);
  return s;
}
function bevelBox(root, w, h, l, pos, mat, r = 0.08) {
  const g = new T.ExtrudeGeometry(roundedShape(w - 0.06, l - 0.06, r), {
    depth: Math.max(0.01, h - 0.06),
    steps: 1,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.03,
    bevelThickness: 0.03,
    curveSegments: 3,
  });
  g.rotateX(-Math.PI / 2);
  return mesh(root, g, mat, [pos[0], pos[1] - h / 2 + 0.03, pos[2]]);
}
export function makeCarModel(color = '#299bff', body = 'striker') {
  const root = new T.Group(),
    paint = material(color, {metalness: 0.6, roughness: 0.28}),
    dark = material('#0d1726', {roughness: 0.45}),
    glass = material('#183345', {metalness: 0.65, roughness: 0.16}),
    chrome = material('#7b95a1', {metalness: 0.85, roughness: 0.2}),
    rubber = material('#121820', {roughness: 0.95}),
    stripe = material('#dbf0f2', {metalness: 0.35}),
    led = material('#97e6ff', {emissive: '#55beff', emissiveIntensity: 1.8}),
    tail = material('#fc4e42', {emissive: '#ff281c', emissiveIntensity: 1.5});
  const parts = [];
  box(root, 0.78, 0.14, 1.65, [0, 0, 0], dark);
  parts.push(
    bevelBox(
      root,
      1.02,
      0.28,
      body === 'striker' ? 1.75 : 1.55,
      [0, 0.17, 0],
      paint
    )
  );
  const cabin = bevelBox(
    root,
    0.75,
    body === 'striker' ? 0.29 : 0.4,
    0.72,
    [0, body === 'striker' ? 0.4 : 0.44, -0.12],
    glass,
    0.09
  );
  cabin.rotation.x = body === 'striker' ? -0.07 : 0;
  parts.push(
    bevelBox(
      root,
      0.66,
      0.045,
      0.57,
      [0, body === 'striker' ? 0.55 : 0.64, -0.18],
      paint,
      0.05
    )
  );
  for (const x of [-0.16, 0.16]) {
    box(root, 0.09, 0.012, 0.56, [x, 0.315, 0.5], stripe);
    box(
      root,
      0.09,
      0.012,
      0.5,
      [x, body === 'striker' ? 0.578 : 0.67, -0.18],
      stripe
    );
  }
  for (const x of [-0.34, 0.34]) {
    box(root, 0.24, 0.048, 0.028, [x, 0.22, 0.88], led);
    box(root, 0.24, 0.045, 0.03, [x, 0.22, -0.88], tail);
  }
  box(root, 0.55, 0.11, 0.035, [0, 0.05, 0.9], dark);
  for (let i = 0; i < 5; i++)
    box(root, 0.025, 0.075, 0.04, [(i - 2) * 0.1, 0.05, 0.922], chrome);
  for (const x of [-0.35, 0.35]) {
    box(root, 0.055, 0.22, 0.07, [x, 0.29, -0.71], dark);
  }
  parts.push(bevelBox(root, 1.08, 0.07, 0.23, [0, 0.43, -0.73], paint, 0.03));
  const wheels = [];
  for (const x of [-0.5, 0.5])
    for (const z of [-0.54, 0.55]) {
      const pivot = new T.Group();
      pivot.position.set(x, 0, z);
      root.add(pivot);
      const rolling = new T.Group();
      pivot.add(rolling);
      const tyre = mesh(
        rolling,
        new T.CylinderGeometry(0.235, 0.235, 0.17, 20),
        rubber
      );
      tyre.rotation.z = Math.PI / 2;
      const hub = mesh(
        rolling,
        new T.CylinderGeometry(0.143, 0.143, 0.177, 12),
        chrome
      );
      hub.rotation.z = Math.PI / 2;
      const inner = mesh(
        rolling,
        new T.CylinderGeometry(0.092, 0.092, 0.18, 10),
        dark
      );
      inner.rotation.z = Math.PI / 2;
      for (let i = 0; i < 5; i++) {
        const spoke = box(rolling, 0.183, 0.032, 0.26, [0, 0, 0], stripe);
        spoke.rotation.x = (i * Math.PI) / 5;
      }
      const fender = mesh(
        root,
        new T.TorusGeometry(0.275, 0.037, 5, 18, Math.PI),
        paint,
        [x, 0.03, z]
      );
      fender.rotation.y = Math.PI / 2;
      fender.rotation.z = 0;
      wheels.push({pivot, rolling, front: z > 0});
    }
  const flame = new T.Group();
  root.add(flame);
  for (const x of [-0.24, 0.24]) {
    const exhaust = mesh(
      root,
      new T.CylinderGeometry(0.085, 0.095, 0.18, 12),
      chrome,
      [x, 0.06, -0.92]
    );
    exhaust.rotation.x = Math.PI / 2;
    const f = mesh(
      flame,
      new T.ConeGeometry(0.105, 1, 8),
      new T.MeshBasicMaterial({
        color: '#4cc7ff',
        transparent: true,
        opacity: 0.75,
      }),
      [x, 0.06, -1.45]
    );
    f.rotation.x = -Math.PI / 2;
    const core = mesh(
      flame,
      new T.ConeGeometry(0.065, 0.65, 8),
      new T.MeshBasicMaterial({color: '#e5faff'}),
      [x, 0.06, -1.26]
    );
    core.rotation.x = -Math.PI / 2;
  }
  flame.visible = false;
  for (const child of root.children) child.position.y += 0.24 - C.carHeight;
  const chassis = new T.Group();
  chassis.name = 'Procedural_Car_Suspension';
  for (const child of [...root.children])
    if (child !== flame && !wheels.some((w) => w.pivot === child)) {
      root.remove(child);
      chassis.add(child);
    }
  root.add(chassis);
  return {
    root,
    paint,
    chassis,
    wheels,
    flame,
    parts,
    setColor(color) {
      paint.color.set(color);
    },
  };
}
function fieldTexture(theme = ARENAS.champions) {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 2048;
  const c = canvas.getContext('2d'),
    w = canvas.width,
    h = canvas.height;
  for (let i = 0; i < 20; i++) {
    c.fillStyle = theme.stripes[i % 2];
    c.fillRect(0, (i * h) / 20, w, h / 20 + 1);
  }
  // A second, very light mowing direction gives broad turf variation while
  // leaving the calibrated lines readable. It adds no geometry or draw calls.
  if (theme.grass) {
    for (let i = 0; i < 12; i++) {
      c.fillStyle = i % 2 ? '#15312609' : '#d7efbd06';
      c.fillRect((i * w) / 12, 0, w / 12 + 1, h);
    }
  }
  // Subtle turf grain is deterministic and generated locally.
  let seed = 41;
  for (let i = 0; i < 18000; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const x = seed % w;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const y = seed % h;
    c.fillStyle = i % 2 ? '#ffffff07' : '#00000009';
    c.fillRect(x, y, 1, 3);
  }
  const sx = w / (2 * C.halfWidth),
    sz = h / (2 * C.halfLength),
    x = (n) => w / 2 + n * sx,
    z = (n) => h / 2 + n * sz;
  c.lineWidth = theme === ARENAS.champions ? 4 : 8;
  c.strokeStyle = theme.ink;
  c.beginPath();
  polygon.forEach(([px, pz], i) =>
    i
      ? c.lineTo(x(px * 0.98), z(pz * 0.98))
      : c.moveTo(x(px * 0.98), z(pz * 0.98))
  );
  c.closePath();
  c.stroke();
  c.beginPath();
  c.moveTo(0, h / 2);
  c.lineTo(w, h / 2);
  c.stroke();
  c.beginPath();
  c.ellipse(w / 2, h / 2, 9.15 * sx, 9.15 * sz, 0, 0, Math.PI * 2);
  c.stroke();
  for (const sign of [-1, 1]) {
    c.fillStyle = sign < 0 ? '#258aff15' : '#ff9a3c15';
    c.fillRect(0, sign < 0 ? 0 : h / 2, w, h / 2);
    c.strokeStyle = sign < 0 ? '#47b4ffbb' : '#ffad5fbb';
    const zz = sign < 0 ? -C.halfLength : C.halfLength - 14;
    c.strokeRect(x(-17), z(zz), 34 * sx, 14 * sz);
    const small = sign < 0 ? -C.halfLength : C.halfLength - 5;
    c.strokeRect(x(-C.goalWidth), z(small), C.goalWidth * 2 * sx, 5 * sz);
  }
  c.fillStyle = '#e0f4e6';
  c.beginPath();
  c.arc(w / 2, h / 2, 5, 0, Math.PI * 2);
  c.fill();
  c.save();
  c.translate(w / 2, h / 2 + 160);
  c.fillStyle = theme.ink;
  c.globalAlpha = 0.2;
  c.textAlign = 'center';
  c.font = '900 60px Arial';
  c.fillText(theme.caption, 0, 0);
  c.restore();
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
const polygon = arenaOutline();
function panel(scene, a, b, low, high, mat) {
  const length = a.distanceTo(b),
    o = box(
      scene,
      length,
      high - low,
      0.05,
      a
        .clone()
        .add(b)
        .multiplyScalar(0.5)
        .setY((low + high) / 2)
        .toArray(),
      mat
    );
  o.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
  o.castShadow = false;
  return o;
}
function roundedRamp(scene, a, b, mat) {
  const tangent = b.clone().sub(a).normalize(),
    normal = v(-tangent.z, 0, tangent.x);
  if (normal.dot(a.clone().negate()) < 0) normal.negate();
  const vertices = [],
    indices = [];
  for (let i = 0; i <= 12; i++) {
    const t = ((i / 12) * Math.PI) / 2,
      d = C.ramp * (1 - Math.sin(t)),
      height = C.ramp * (1 - Math.cos(t));
    for (const p of [a, b])
      vertices.push(p.x + normal.x * d, height, p.z + normal.z * d);
    if (i < 12) {
      const n = i * 2;
      indices.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  const o = mesh(scene, g, mat);
  o.castShadow = false;
  return o;
}
export function buildArena(
  parent,
  {native = false, theme = ARENAS.champions} = {}
) {
  const scene = new T.Group();
  scene.name = 'Calibrated_Pitch';
  parent.add(scene);
  if (native) {
    scene.name = 'Native_Field_Pads_And_Glass';
    const glass = new T.MeshBasicMaterial({
      color: '#b5d9ee',
      transparent: true,
      opacity: 0.045,
      side: T.DoubleSide,
      depthWrite: false,
      forceSinglePass: true,
    });
    for (let i = 0; i < polygon.length; i++) {
      const a = v(polygon[i][0], 0, polygon[i][1]),
        b = v(
          polygon[(i + 1) % polygon.length][0],
          0,
          polygon[(i + 1) % polygon.length][1]
        );
      if (
        Math.abs(a.z - b.z) < 1e-5 &&
        Math.abs(Math.abs(a.z) - C.halfLength) < 1e-5
      ) {
        panel(
          scene,
          v(Math.min(a.x, b.x), 0, a.z),
          v(-C.goalWidth, 0, a.z),
          C.ramp,
          C.height,
          glass
        );
        panel(
          scene,
          v(C.goalWidth, 0, a.z),
          v(Math.max(a.x, b.x), 0, a.z),
          C.ramp,
          C.height,
          glass
        );
        panel(
          scene,
          v(-C.goalWidth, 0, a.z),
          v(C.goalWidth, 0, a.z),
          C.goalHeight,
          C.height,
          glass
        );
      } else panel(scene, a, b, C.ramp, C.height, glass);
    }
    const pads = createPads(),
      padView = new BoostPadView(scene, pads);
    freezeStaticTransforms(scene);
    return {pads, root: scene, field: null, padView, native: true};
  }
  const floorMat = material('#ffffff', {
      map: fieldTexture(theme),
      roughness: 0.95,
      metalness: 0,
    }),
    shape = new T.Shape();
  polygon.forEach(([x, z], i) => (i ? shape.lineTo(x, z) : shape.moveTo(x, z)));
  shape.closePath();
  const g = new T.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position,
    uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++)
    uv.setXY(
      i,
      (pos.getX(i) + C.halfWidth) / (2 * C.halfWidth),
      (C.halfLength - pos.getZ(i)) / (2 * C.halfLength)
    );
  uv.needsUpdate = true;
  const floor = mesh(scene, g, floorMat);
  floor.castShadow = false;
  const dark = material(theme.trim, {roughness: 0.7}),
    glass = new T.MeshBasicMaterial({
      color: '#b5d9ee',
      transparent: true,
      opacity: 0.065,
      side: T.DoubleSide,
      depthWrite: false,
      forceSinglePass: true,
    }),
    rampMat = material(theme.ramp, {roughness: 0.6, side: T.DoubleSide});
  box(
    scene,
    142,
    1,
    157,
    [0, -0.65, 0],
    theme.surround
      ? material(theme.surround, {roughness: 1, metalness: 0})
      : dark
  );
  const wallSegments = [];
  for (let i = 0; i < polygon.length; i++) {
    let a = v(polygon[i][0], 0, polygon[i][1]),
      b = v(
        polygon[(i + 1) % polygon.length][0],
        0,
        polygon[(i + 1) % polygon.length][1]
      );
    if (
      Math.abs(a.z - b.z) < 1e-5 &&
      Math.abs(Math.abs(a.z) - C.halfLength) < 1e-5
    ) {
      const left = Math.min(a.x, b.x),
        right = Math.max(a.x, b.x);
      wallSegments.push(
        [v(left, 0, a.z), v(-C.goalWidth, 0, a.z)],
        [v(C.goalWidth, 0, a.z), v(right, 0, a.z)]
      );
      panel(
        scene,
        v(-C.goalWidth, 0, a.z),
        v(C.goalWidth, 0, a.z),
        C.goalHeight,
        C.height,
        glass
      );
    } else wallSegments.push([a, b]);
  }
  for (const [a, b] of wallSegments) {
    roundedRamp(scene, a, b, rampMat);
    panel(scene, a, b, C.ramp, C.height, glass);
    tube(
      scene,
      a.clone().setY(C.ramp),
      b.clone().setY(C.ramp),
      0.035,
      material('#6cd4df', {emissive: '#438baf', emissiveIntensity: 0.5})
    );
    const steps =
      theme === ARENAS.champions ? Math.ceil(a.distanceTo(b) / 5) : 0;
    for (let i = 0; i <= (steps || -1); i++) {
      const p = a.clone().lerp(b, i / steps);
      tube(
        scene,
        p.clone().setY(C.ramp),
        p.clone().setY(C.height),
        0.045,
        dark
      );
    }
    const wire = [];
    for (let y = 3; y <= 20; y += 1.3) {
      wire.push(a.clone().setY(y), b.clone().setY(y));
    }
    const geom = new T.BufferGeometry().setFromPoints(wire);
    scene.add(
      new T.LineSegments(
        geom,
        new T.LineBasicMaterial({
          color: '#91c2ce',
          transparent: true,
          opacity: theme === ARENAS.champions ? 0.12 : 0.035,
        })
      )
    );
  }
  const football = new T.Group();
  football.name = 'Regulation_Football_Goals';
  scene.add(football);
  for (const sign of [-1, 1]) {
    const color = sign < 0 ? teamColors[0] : teamColors[1],
      emissive = material(color, {emissive: color, emissiveIntensity: 1.35}),
      netMat = new T.LineBasicMaterial({
        color,
        transparent: true,
        opacity: 0.35,
      }),
      z = sign * C.halfLength,
      back = sign * (C.halfLength + C.goalDepth);
    for (const x of [-C.goalWidth, C.goalWidth])
      tube(football, v(x, 0, z), v(x, C.goalHeight, z), 0.14, emissive, 12);
    tube(
      football,
      v(-C.goalWidth, C.goalHeight, z),
      v(C.goalWidth, C.goalHeight, z),
      0.14,
      emissive,
      12
    );
    tube(
      football,
      v(-C.goalWidth, 0.06, z),
      v(C.goalWidth, 0.06, z),
      0.04,
      emissive
    );
    box(
      football,
      C.goalWidth * 2,
      0.08,
      C.goalDepth,
      [0, -0.03, (z + back) / 2],
      material(sign < 0 ? '#174a78' : '#70442d', {roughness: 0.8})
    );
    const points = [];
    for (let x = -C.goalWidth; x <= C.goalWidth; x += 0.6) {
      points.push(v(x, 0, back), v(x, C.goalHeight, back));
      points.push(v(x, C.goalHeight, z), v(x, C.goalHeight, back));
    }
    for (let y = 0; y <= C.goalHeight; y += 0.6) {
      points.push(v(-C.goalWidth, y, back), v(C.goalWidth, y, back));
      for (const x of [-C.goalWidth, C.goalWidth])
        points.push(v(x, y, z), v(x, y, back));
    }
    for (let zz = Math.min(z, back); zz <= Math.max(z, back); zz += 0.6) {
      points.push(
        v(-C.goalWidth, C.goalHeight, zz),
        v(C.goalWidth, C.goalHeight, zz)
      );
      for (const x of [-C.goalWidth, C.goalWidth])
        points.push(v(x, 0, zz), v(x, C.goalHeight, zz));
    }
    football.add(
      new T.LineSegments(new T.BufferGeometry().setFromPoints(points), netMat)
    );
    box(football, 16, 0.14, 0.35, [0, C.goalHeight + 0.25, z], dark);
  }
  const pads = createPads(),
    padView = new BoostPadView(scene, pads);
  batchStaticPitch(football, null);
  batchStaticPitch(scene, floor);
  freezeStaticTransforms(scene);
  return {pads, root: scene, field: floor, padView};
}
export class GameView {
  constructor(canvas, {mobile = false} = {}) {
    this.chase = new ChaseCamera();
    this.cameraAnchor = new T.Vector3();
    this.cameraVelocity = new T.Vector3();
    this.cameraPhase = null;
    this.cameraWasDemo = false;
    this.cameraHasAnchor = false;
    this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: !mobile,
      powerPreference: 'high-performance',
    });
    this.graphics = new AdaptiveGraphics('auto', {mobile});
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = false;
    this.renderer.shadowMap.type = T.PCFSoftShadowMap;
    configureArtDirection(this.renderer);
    this.sceneryArt = new SceneryArt();
    this.renderer.toneMappingExposure = 1.18;
    this.scene = new T.Scene();
    this.sports = new SportView(this.scene);
    this.snowday = new SnowDayView(this.scene);
    this.scene.background = new T.Color('#192e49');
    this.scene.fog = new T.Fog('#293e56', 140, 310);
    this.sky = new ArenaSkyDome(this.scene);
    this.animations = new AnimationSystem();
    this.flags = new ArenaFlags(this.scene);
    this.cameraSettings = normalizeCamera();
    this.camera = new T.PerspectiveCamera(85, 1, 0.08, 360);
    this.camera.position.set(4, 4, -12);
    this.hemisphere = new T.HemisphereLight('#c2e9ff', '#192c35', 2.0);
    this.scene.add(this.hemisphere);
    const sun = new T.DirectionalLight('#dcecff', 2.1);
    sun.position.set(-35, 65, -20);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, {
      left: -64,
      right: 64,
      top: 70,
      bottom: -70,
      near: 1,
      far: 155,
    });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.035;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sun = sun;
    const warm = new T.DirectionalLight('#ffb778', 0.65);
    warm.position.set(30, 18, 65);
    this.scene.add(warm);
    this.warm = warm;
    this.arena = buildArena(this.scene, {native: true});
    this.arenaId = 'champions';
    this.arenaCache = new Map([['champions', this.arena]]);
    this.environments = new Map();
    this.ball = new T.Group();
    this.scene.add(this.ball);
    this.contactShadowMap = createSoftShadowTexture();
    this.ballShadow = mesh(
      this.scene,
      new T.CircleGeometry(C.ballVisualRadius, 24),
      new T.MeshBasicMaterial({
        color: '#07131c',
        map: this.contactShadowMap,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
      }),
      [0, 0.02, 0],
      [-Math.PI / 2, 0, 0]
    );
    this.ballShadow.castShadow = false;
    this.ballIndicator = mesh(
      this.scene,
      new T.RingGeometry(1.25, 1.3, 40),
      new T.MeshBasicMaterial({
        color: '#cceeff',
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
      [0, 0.028, 0],
      [-Math.PI / 2, 0, 0]
    );
    this.ballIndicator.castShadow = false;
    this.cars = new Map();
    this.particles = new ParticlePool(this.scene);
    this.carShadows = new T.InstancedMesh(
      new T.CircleGeometry(1, 16),
      new T.MeshBasicMaterial({
        color: '#07131c',
        map: this.contactShadowMap,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
      }),
      8
    );
    this.carShadows.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.contactFade = addShadowFade(this.carShadows.material);
    this.carShadows.geometry.setAttribute('contactFade', this.contactFade);
    this.carShadows.name = 'Car_Contact_Shadows';
    this.carShadows.count = 0;
    this.carShadows.frustumCulled = false;
    this.scene.add(this.carShadows);
    this.shadowMatrix = new T.Matrix4();
    this.shadowRotation = new T.Quaternion().setFromAxisAngle(
      v(1, 0, 0),
      -Math.PI / 2
    );
    this.shadowScale = v(0.65, 1.1, 1);
    this.shadowPosition = v();
    this.forward = v();
    this.behind = v();
    this.toward = v();
    this.desired = v();
    this.target = v();
    this.stadiumRequest = 0;
    this.cameraMode = true;
    this.look = new T.Vector3();
    this.menuTime = 0;
    this.spin = 0;
    this.renderSettings = renderingPreferences();
    this.environmentLighting = new EnvironmentLighting(this.renderer);
    this.grass = new ShortGrass(this.scene);
    this.cartoon = new CartoonRenderer(this.renderer);
    this.resize();
  }
  resize() {
    const w = Math.max(1, window.innerWidth),
      h = Math.max(1, window.innerHeight),
      ratio = this.pixelRatio ?? this.renderer.getPixelRatio(),
      canvas = this.renderer.domElement,
      sizeChanged =
        !this.viewport ||
        this.viewport.width !== w ||
        this.viewport.height !== h;
    this.viewport ||= {width: w, height: h};
    this.viewport.width = w;
    this.viewport.height = h;
    // Assigning canvas.width/height resets its drawing buffer, even when the
    // value is unchanged. A colour/intensity tweak must not reallocate it.
    if (
      sizeChanged ||
      canvas.width !== Math.floor(w * ratio) ||
      canvas.height !== Math.floor(h * ratio) ||
      this.renderer.getPixelRatio() !== ratio
    )
      this.renderer.setDrawingBufferSize(w, h, ratio);
    if (this.camera.aspect !== w / h) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
  }
  setCamera(settings) {
    this.cameraSettings = normalizeCamera(settings);
  }
  setRendering(settings) {
    const previous = this.renderSettings;
    this.renderSettings = renderingPreferences(settings);
    const profile = this.graphics.profile,
      activeChanged =
        resolveCartoon(previous, profile).active !==
        resolveCartoon(this.renderSettings, profile).active;
    if (
      !this.resolvedRendering ||
      activeChanged ||
      ['resolutionScale', 'shadows', 'lighting', 'grass'].some(
        (key) => previous[key] !== this.renderSettings[key]
      )
    ) {
      this.applyGraphics();
      return;
    }
    // These are uniforms or presentation preferences. They don't need a scene
    // traversal, fresh shader variants, canvas reset or shadow-map work.
    this.resolvedRendering = resolveRendering(profile, this.renderSettings);
    this.renderer.toneMappingExposure = this.renderSettings.exposure;
    this.animations.configure(this.renderSettings.motion);
    this.cartoon.configure(this.renderSettings, profile);
  }
  configureGraphics(quality, settings) {
    this.qualityLevel = quality;
    this.graphics.setMode(quality);
    this.renderSettings = renderingPreferences(settings);
    this.applyGraphics();
  }
  nativeDetail() {
    return this.graphics.profile.mobile
      ? 'mobile'
      : ['high', 'ultra'].includes(this.qualityLevel)
        ? 'high'
        : 'balanced';
  }
  async ensureArena(value, onProgress) {
    const id = normalizeArena(value);
    await Promise.all([
      this.resolvedRendering?.enhanced && !this.cartoon.state.active
        ? this.environmentLighting.prepare()
        : Promise.resolve(),
      loadAnimationProps().then((geometry) => this.flags.prepare(geometry)),
      loadArenaSky(id, (event) =>
        onProgress?.({asset: 'sky', loaded: event.loaded, total: event.total})
      ),
      (async () => {
        if (ARENAS[id].model)
          await loadOriginalArena(id, (event) =>
            onProgress?.({asset: id, loaded: event.loaded, total: event.total})
          );
        if (id === 'harbour')
          await loadHarbour((event) =>
            onProgress?.({
              asset: 'harbour',
              loaded: event.loaded,
              total: event.total,
            })
          );
        if (id === 'festival') await loadFestivalAssets(onProgress);
        if (id === 'champions') {
          await this.loadNativeArena(onProgress);
          await this.ensureStadiumDetail(this.nativeDetail());
        }
      })(),
    ]);
  }
  orbitCamera(yaw, pitch) {
    return this.chase.orbit(yaw, pitch, this.cameraMode);
  }
  stickCamera(x, y) {
    this.chase.stick(x, y, this.cameraMode);
  }
  dragCamera(active) {
    this.chase.drag(active, this.cameraMode);
  }
  recenterCamera() {
    return this.chase.recenter(this.cameraMode);
  }
  resetCamera() {
    this.chase.reset();
    this.cameraHasAnchor = false;
  }
  setArena(value) {
    const id = normalizeArena(value),
      theme = ARENAS[id];
    if (!this.arenaCache.has(id)) {
      this.arenaCache.set(id, buildArena(this.scene, {theme}));
      const environment = createArenaEnvironment(id);
      this.sceneryArt.apply(environment.root);
      this.environments.set(id, environment);
      this.scene.add(environment.root);
    }
    this.arenaId = id;
    this.arena = this.arenaCache.get(id);
    this.sky.select(id);
    if (!this.arena.root.getObjectByName('Driveable_Roof_And_Goal_Transitions'))
      buildDriveSurfaces(this.arena.root);
    for (const [key, arena] of this.arenaCache) arena.root.visible = key === id;
    for (const [key, environment] of this.environments) {
      environment.root.visible = key === id;
      environment.setQuality(this.graphics.profile.tier);
    }
    if (this.stadium) this.stadium.visible = id === 'champions';
    if (this.innerField) this.innerField.visible = id === 'champions';
    if (id === 'champions' && this.stadium)
      this.ensureStadiumDetail(this.nativeDetail());
    this.scene.background.set(theme.sky);
    this.scene.fog.color.set(theme.fog);
    this.sun.color.set(theme.sun);
    this.hemisphere.color.set(theme.ambient);
    this.hemisphere.groundColor.set(theme.ground);
    this.scene.fog.near = id === 'champions' ? 140 : 95;
    this.scene.fog.far = id === 'champions' ? 310 : 300;
    this.applyGraphics();
  }
  async ensureBody(body, onProgress) {
    if (
      body !== 'bottled' &&
      !Object.hasOwn(CUSTOM_BODY_FILES, body) &&
      !isNoveltyABody(body)
    )
      return;
    const template = await (body === 'bottled'
      ? loadBottled(onProgress)
      : isNoveltyABody(body)
        ? loadNoveltyABody(body, onProgress)
        : loadCustomBody(body, onProgress));
    this.bodyWarmups ||= new Map();
    if (!this.bodyWarmups.has(body))
      this.bodyWarmups.set(
        body,
        (async () => {
          const model =
            body === 'bottled'
              ? makeBottledModel('#299bff', template)
              : isNoveltyABody(body)
                ? makeNoveltyAModel(body, '#299bff', template)
                : makeCustomModel(body, '#299bff', template);
          try {
            if (body === 'c17') new VehicleSurfaceGuard(model);
            const textures = new Set();
            model.visual.traverse((object) => {
              for (const material of Array.isArray(object.material)
                ? object.material
                : [object.material])
                if (material)
                  for (const value of Object.values(material))
                    if (value?.isTexture) textures.add(value);
            });
            for (const texture of textures) this.renderer.initTexture(texture);
            await this.warmCameraMaterials(model.root, [
              new VehicleCameraGuard(model),
            ]);
          } finally {
            disposeModel(model);
          }
        })().catch((error) => {
          this.bodyWarmups.delete(body);
          throw error;
        })
      );
    return this.bodyWarmups.get(body);
  }
  quality(level) {
    this.qualityLevel = level;
    this.graphics.setMode(level);
    this.applyGraphics();
    if (this.stadium && this.arenaId === 'champions')
      this.ensureStadiumDetail(this.nativeDetail());
  }
  applyGraphics() {
    const profile = this.graphics.profile,
      render = resolveRendering(profile, this.renderSettings || {}),
      cartoon = resolveCartoon(this.renderSettings, profile);
    // Restore callbacks before turf/decals can install their own shader hooks.
    // Reattach once below, preserving those hooks when a look changes.
    this.cartoon.materials.suspend();
    this.resolvedRendering = render;
    this.animations.configure(this.renderSettings?.motion);
    setStadiumQuality(this.stadium, profile.seats ? 'high' : 'low');
    for (const environment of this.environments.values())
      environment.setQuality(profile.tier);
    const ratio = clamp(
      (Math.min(window.devicePixelRatio || 1, profile.scale) *
        (this.renderSettings?.resolutionScale ?? 100)) /
        100,
      0.5,
      2
    );
    this.pixelRatio = ratio;
    const size = Math.min(
      render.shadowSize,
      this.renderer.capabilities.maxTextureSize
    );
    if (this.shadowSize !== size) {
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.sun.shadow.mapSize.set(size || 1024, size || 1024);
      this.shadowSize = size;
    }
    this.renderer.shadowMap.enabled = size > 0;
    this.sun.shadow.normalBias = size >= 2048 ? 0.018 : 0.035;
    this.sun.shadow.radius = 3;
    this.lightStyle = stadiumLighting(this.arenaId, render.enhanced);
    this.sun.intensity = this.lightStyle.key;
    this.sun.color.set(
      ['city', 'skyline'].includes(this.arenaId)
        ? '#e1edff'
        : ARENAS[this.arenaId].sun
    );
    this.hemisphere.intensity = this.lightStyle.sky;
    this.warm.intensity = this.lightStyle.rim;
    this.warm.color.set(
      ['city', 'orbital', 'skyline'].includes(this.arenaId)
        ? '#b7d6ff'
        : '#ffcb98'
    );
    this.scene.fog.near = this.lightStyle.fogNear;
    this.scene.fog.far = this.lightStyle.fogFar;
    this.renderer.toneMappingExposure = render.exposure;
    this.scene.environment =
      render.enhanced && !cartoon.active
        ? this.environmentLighting.get(this.arenaId, ARENAS[this.arenaId])
        : null;
    this.scene.environmentIntensity = this.lightStyle.reflections;
    if (
      render.enhanced &&
      !cartoon.active &&
      !this.environmentLighting.probe.target &&
      !this.environmentLighting.probe.failed &&
      !this.lightingRequest
    ) {
      this.lightingRequest = this.environmentLighting.prepare().then(() => {
        this.lightingRequest = null;
        if (!this.disposed) this.applyGraphics();
      });
    }
    for (const group of [...this.arenaCache.values()]
      .map((arena) => arena.root)
      .concat(
        [...this.environments.values()].map((env) => env.root),
        [this.stadium, this.innerField]
      )) {
      group?.traverse((node) => {
        if (!node.isMesh) return;
        const materials = Array.isArray(node.material)
          ? node.material
          : [node.material];
        node.castShadow =
          size > 0 &&
          materials.every((mat) => !mat.transparent) &&
          node.name !== 'Scenery_Ground' &&
          !node.name.includes('turf') &&
          !node.name.startsWith('Boost_Pad_');
        node.receiveShadow = true;
      });
    }
    this.grass?.configure(
      ARENAS[this.arenaId].grass &&
        !cartoon.active &&
        !['hoops', 'snowday'].includes(this.sports.mode)
        ? render.grassCount
        : 0,
      this.arena.field
    );
    configureTurfSurface(
      this.arena.field,
      !['hoops', 'snowday'].includes(this.sports.mode) &&
        !cartoon.active &&
        !!ARENAS[this.arenaId].grass &&
        profile.tier !== 'low' &&
        render.grassCount > 0
    );
    this.cartoon.configure(this.renderSettings, profile, this.scene);
    this.resize();
  }

  monitorFrame(dt, targetFPS = 60) {
    if (this.graphics.observe(dt, targetFPS)) this.applyGraphics();
  }
  async loadAssets(onProgress, arena = 'champions') {
    const progress = (asset) => (event) =>
      onProgress?.({asset, loaded: event.loaded, total: event.total});
    await Promise.all([
      loadFennec(
        progress('vehicle'),
        this.graphics.profile.mobile ? 'mobile' : 'standard'
      ),
      loadRocketBall(progress('ball')),
      this.ensureArena(arena, onProgress),
    ]);
    this.scene.remove(this.ball);
    this.ball = makeRocketBall();
    this.scene.add(this.ball);
    this.applyGraphics();
  }
  async loadNativeArena(onProgress) {
    if (this.nativePromise) return this.nativePromise;
    const progress = (asset) => (event) =>
        onProgress?.({asset, loaded: event.loaded, total: event.total}),
      detail = this.nativeDetail();
    this.nativePromise = (async () => {
      const results = await Promise.allSettled([
        loadChampionsField(progress('stadium'), detail),
        loadChampionsInner(progress('inner')),
      ]);
      if (results.some((result) => result.status === 'rejected')) {
        for (const result of results)
          if (result.status === 'fulfilled') disposeStadium(result.value);
        throw results.find((result) => result.status === 'rejected').reason;
      }
      const [stadium, inner] = results.map((result) => result.value);
      this.stadium = stadium;
      this.sceneryArt.apply(stadium);
      this.stadiumDetail = detail;
      this.innerField = inner;
      this.sceneryArt.apply(inner);
      stadium.visible = inner.visible = this.arenaId === 'champions';
      this.scene.add(stadium, inner);
      const field = inner.getObjectByName('Champions_Inner_turf'),
        position = field.geometry.attributes.position,
        uv = new Float32Array(position.count * 2),
        point = new T.Vector3();
      inner.updateMatrixWorld(true);
      for (let i = 0; i < position.count; i++) {
        point.fromBufferAttribute(position, i).applyMatrix4(field.matrixWorld);
        uv[i * 2] = (point.x + C.halfWidth) / (2 * C.halfWidth);
        uv[i * 2 + 1] = (C.halfLength - point.z) / (2 * C.halfLength);
      }
      field.geometry.setAttribute('uv', new T.BufferAttribute(uv, 2));
      field.material.dispose();
      field.material = material('#ffffff', {
        map: fieldTexture(),
        roughness: 0.95,
        metalness: 0,
        side: T.DoubleSide,
      });
      this.arenaCache.get('champions').field = field;
      this.applyGraphics();
    })().catch((error) => {
      this.nativePromise = null;
      throw error;
    });
    return this.nativePromise;
  }
  async ensureStadiumDetail(detail) {
    if (this.stadiumPending?.detail === detail)
      return this.stadiumPending.promise;
    const request = ++this.stadiumRequest;
    this.stadiumPending = null;
    if (detail === this.stadiumDetail) return;
    const promise = (async () => {
      try {
        const next = await loadChampionsField(undefined, detail);
        if (request !== this.stadiumRequest) {
          disposeStadium(next);
          return;
        }
        this.scene.remove(this.stadium);
        disposeStadium(this.stadium);
        this.stadium = next;
        this.sceneryArt.apply(next);
        this.stadiumDetail = detail;
        next.visible = this.arenaId === 'champions';
        this.scene.add(next);
        this.applyGraphics();
      } catch (error) {
        console.warn('Keeping the loaded stadium detail.', error);
      } finally {
        if (this.stadiumPending?.request === request)
          this.stadiumPending = null;
      }
    })();
    this.stadiumPending = {detail, request, promise};
    return promise;
  }
  async warmCameraMaterials(root, guards) {
    await this.renderer.compileAsync(root, this.camera, this.scene);
    // Prepare the faded material variant while loading, so the first close
    // ball contact does not trigger fresh shader compilation during driving.
    try {
      for (const guard of guards) guard.setOpacity(0.18);
      await this.renderer.compileAsync(root, this.camera, this.scene);
    } finally {
      for (const guard of guards) guard.restore();
    }
  }
  async prepare() {
    await this.warmCameraMaterials(
      this.scene,
      [...this.cars.values()].map((model) => model.cameraGuard)
    );
  }
  diagnostics() {
    const guard = this.cars.get(this.localPlayerId)?.cameraGuard;
    return {
      arena: this.arenaId,
      animation: {
        ...this.animations.diagnostics(),
        vehicleRigs: this.cars.size,
        flagInstances: this.flags.cloth?.count || 0,
        flagDrawCalls: this.flags.cloth ? 2 : 0,
      },
      sky: this.sky.diagnostics(),
      mode: this.qualityLevel,
      tier: this.graphics.profile.tier,
      pixelRatio: this.renderer.getPixelRatio(),
      resolution: {
        width: this.renderer.domElement.width,
        height: this.renderer.domElement.height,
      },
      drawCalls: this.cartoon.stats?.calls ?? this.renderer.info.render.calls,
      triangles:
        this.cartoon.stats?.triangles ?? this.renderer.info.render.triangles,
      stadiumDetail: this.stadiumDetail,
      rendering: {
        ...this.resolvedRendering,
        cartoon: this.cartoon.diagnostics(),
        grassInstances: this.grass?.geometry.instanceCount || 0,
        grassBufferBytes: (this.grass?.bufferCapacity || 0) * 20,
        edgeSmoothing: this.renderer.getContext().getContextAttributes()
          ?.antialias
          ? 'hardware'
          : 'off',
        reflectionProbe: !this.scene.environment
          ? 'off'
          : this.environmentLighting.probe.target
            ? 'original-blender'
            : 'fallback',
      },
      camera: {
        ...this.chase.diagnostics(),
        vehicleOpacity: guard?.opacity ?? 1,
        vehicleClearance: guard?.radius ?? 0,
      },
    };
  }
  async ensureMode(mode) {
    await Promise.all([this.sports.prepare(mode), this.snowday.prepare(mode)]);
    if (this.sports.enclosure) this.sceneryArt.apply(this.sports.enclosure);
  }
  sync(sim, paint = '#299bff', body = 'fennec') {
    this.setArena(sim.options.arena);
    this.sports.setMode(sim.options.arcade || sim.options.mode, this.arena);
    this.snowday.setMode(sim.options.mode, this.arena);
    if (sim.options.mode === 'hoops') {
      const environment = this.environments.get(this.arenaId);
      if (environment) environment.root.visible = false;
    }
    this.applyGraphics();
    this.chase.reset();
    this.cameraHasAnchor = false;
    this.cameraPhase = null;
    for (const c of this.cars.values()) {
      this.scene.remove(c.root);
      disposeModel(c);
    }
    this.cars.clear();
    this.localPlayerId =
      sim.localPlayerId === null ? null : (sim.localPlayerId ?? 0);
    for (const car of sim.cars) {
      const chosen =
          car.appearance?.body ||
          (car.id === this.localPlayerId ? body : 'fennec'),
        color =
          car.appearance?.color ||
          (car.id === this.localPlayerId ? paint : teamColors[car.team]);
      const model =
        chosen === 'fennec'
          ? makeFennecModel(color)
          : chosen === 'bottled'
            ? makeBottledModel(color)
            : isNoveltyABody(chosen)
              ? makeNoveltyAModel(chosen, color)
              : Object.hasOwn(CUSTOM_BODY_FILES, chosen)
                ? makeCustomModel(chosen, color)
                : makeCarModel(color, chosen);
      const glow = mesh(
        model.root,
        new T.TorusGeometry(0.68, 0.022, 5, 32),
        new T.MeshBasicMaterial({color: teamColors[car.team]}),
        [0, -0.19, 0],
        [Math.PI / 2, 0, 0]
      );
      glow.castShadow = false;
      if (chosen === 'c17') model.surfaceGuard = new VehicleSurfaceGuard(model);
      styleVehicle(
        model,
        car.appearance?.style ||
          (car.id === this.localPlayerId ? this.garageStyle : undefined)
      );
      model.cameraGuard = new VehicleCameraGuard(model, glow);
      model.simCar = car;
      this.cars.set(car.id, model);
      this.scene.add(model.root);
    }
    this.carShadows.count = sim.cars.length;
    this.cartoon.attach(this.scene);
    this.update(sim, 0, true);
  }
  burst(position, color = '#ffc478', count = 25) {
    this.particles.spawn(position, color, count);
  }
  animateEvent(event) {
    if (event.type === 'goal') this.flags.goal();
  }
  update(sim, dt, menu = false, snapshot = null, replay = false) {
    this.sports.update(this.arcadeDirector);
    this.menuTime += dt;
    this.spin += dt;
    this.animations.begin(dt);
    this.animations.environment(this.environments.get(this.arenaId));
    this.flags.update(
      this.animations.ambientTime,
      this.animations.dt,
      this.animations.reduced
    );
    for (const state of snapshot?.cars || sim.cars) {
      const model = this.cars.get(state.id);
      if (!model) continue;
      const car = model.simCar;
      if (snapshot) {
        model.root.position.fromArray(state.p);
        model.root.quaternion.fromArray(state.q);
      } else {
        model.root.position.copy(state.p);
        model.root.quaternion.copy(state.q);
      }
      model.root.visible = snapshot ? !state.demo : car.demoTime <= 0;
      const speed = snapshot
        ? state.speed || 0
        : car.v.dot(this.forward.set(0, 0, 1).applyQuaternion(car.q));
      const animationState = {
        speed: menu ? 0 : speed,
        steer: menu ? 0 : snapshot ? state.steer || 0 : car.renderSteer || 0,
        dt,
        grounded: snapshot ? state.grounded !== false : car.grounded,
        throttle: menu
          ? 0
          : snapshot
            ? state.throttle || 0
            : car.renderThrottle || 0,
      };
      this.animations.vehicle(model, animationState, !!state.boosting && !menu);
      model.surfaceGuard?.update(dt, !menu);
    }
    if (snapshot) {
      this.ball.position.fromArray(snapshot.ball.p);
      this.ball.quaternion.fromArray(snapshot.ball.q);
    } else {
      this.ball.position.copy(sim.ball.p);
      this.ball.quaternion.copy(sim.ball.q);
    }
    this.ball.scale.setScalar((sim.ball.radius ?? C.ballRadius) / C.ballRadius);
    const objectVisible = this.arcadeDirector?.mode !== 'course';
    this.ball.visible = objectVisible && sim.options.mode !== 'snowday';
    this.snowday.update(
      this.ball.position,
      this.ball.quaternion,
      objectVisible
    );
    this.ballShadow.visible = objectVisible;
    this.ballShadow.position.set(
      this.ball.position.x,
      0.022,
      this.ball.position.z
    );
    this.ballIndicator.position.set(
      this.ball.position.x,
      0.028,
      this.ball.position.z
    );
    this.ballIndicator.visible = !menu && objectVisible;
    const shadowScale = 1 + this.ball.position.y * 0.13;
    this.ballShadow.scale.setScalar(shadowScale);
    this.ballShadow.material.opacity = 0.35 / (1 + this.ball.position.y * 0.35);
    this.arena.padView.update(
      sim.pads,
      this.animations.ambientTime,
      this.animations.dt,
      this.animations.reduced
    );
    this.particles.update(dt);
    const player =
        this.cars.get(this.localPlayerId) || this.cars.values().next().value,
      p = player.root.position,
      desired = this.desired,
      target = this.target;
    this.forward.set(0, 0, 1).applyQuaternion(player.root.quaternion);
    const displayed = snapshot?.cars.find(
        (car) => car.id === this.localPlayerId
      ),
      demo = displayed ? !!displayed.demo : player.simCar.demoTime > 0,
      resetCamera =
        this.cameraWasDemo !== demo ||
        (this.cameraHasAnchor && this.cameraAnchor.distanceToSquared(p) > 64) ||
        (this.cameraPhase !== null &&
          sim.phase === 'kickoff' &&
          this.cameraPhase !== 'kickoff');
    if (resetCamera) this.chase.reset();
    this.cameraPhase = sim.phase;
    this.cameraWasDemo = demo;
    let driverRig = false;
    if (menu) {
      if (this.showroom) {
        const d = Math.max(
          6,
          (this.showroom.width /
            (2 * Math.tan(Math.PI / 8) * this.camera.aspect)) *
            1.2 +
            this.showroom.depth * 0.3
        );
        desired.set(2.35, 1.2 + d * 0.14, -5 - d);
        target.set(
          this.camera.aspect > 1 ? this.showroom.width * 0.2 : 0,
          0.6,
          -5 + this.showroom.depth * 0.5
        );
      } else {
        const angle = this.menuTime * 0.07,
          wide = Math.min(1, this.camera.aspect / (16 / 9));
        desired.set(2.35 + Math.sin(angle) * 0.12, 1.18, -7.8);
        target.set(0.8 * wide, 0.86, -5 + 0.5 * wide);
        player.root.position.set(0, C.carHeight, -5);
        player.root.quaternion.setFromAxisAngle(
          T.Object3D.DEFAULT_UP,
          Math.PI * 0.68
        );
      }
      this.ball.position.set(3.8, C.ballRestHeight, -1.5);
    } else if (this.replayDirector) {
      const director = this.replayDirector,
        focus =
          director.focus === null
            ? this.ball.position
            : this.cars.get(director.focus)?.root.position ||
              this.ball.position;
      target.copy(focus);
      target.y += 0.5;
      if (director.mode === 'free') {
        desired.set(
          director.position.x,
          director.position.y,
          director.position.z
        );
        target
          .set(
            -Math.sin(director.yaw) * Math.cos(director.pitch),
            -Math.sin(director.pitch),
            Math.cos(director.yaw) * Math.cos(director.pitch)
          )
          .add(desired);
      } else if (director.mode === 'wide') {
        desired.set(32, 38, -25);
        target.set(0, 2, 0);
      } else if (director.mode === 'chase' && director.focus !== null) {
        const m = this.cars.get(director.focus);
        this.toward.set(0, 2.5, -7).applyQuaternion(m.root.quaternion);
        desired.copy(focus).add(this.toward);
      } else {
        const horizontal = Math.cos(director.pitch) * director.distance;
        desired.set(
          focus.x + Math.sin(director.yaw) * horizontal,
          focus.y + Math.sin(director.pitch) * director.distance,
          focus.z - Math.cos(director.yaw) * horizontal
        );
      }
    } else if (replay) {
      desired.copy(this.ball.position).add(this.toward.set(7, 5, -10));
      target.copy(this.ball.position);
    } else if (this.localPlayerId === null) {
      this.chase.sample(
        this.ball.position,
        new T.Quaternion(),
        this.ball.position,
        this.cameraSettings,
        false,
        dt
      );
      const yaw =
        this.cameraSettings.lookStyle === 'free'
          ? this.chase.freeYaw
          : this.chase.orbitYaw + this.chase.stickYaw;
      desired
        .copy(this.ball.position)
        .add(this.toward.set(Math.sin(yaw) * 24, 16, -Math.cos(yaw) * 24));
      target.copy(this.ball.position);
    } else {
      const state = snapshot?.cars.find((car) => car.id === this.localPlayerId),
        speed = state?.speed ?? player.simCar.v.dot(this.forward);
      this.cameraVelocity.set(0, 0, 0);
      if (this.cameraHasAnchor && !resetCamera && dt > 0) {
        this.cameraVelocity.copy(p).sub(this.cameraAnchor).divideScalar(dt);
        if (this.cameraVelocity.length() > C.maxSpeed)
          this.cameraVelocity.setLength(C.maxSpeed);
      }
      this.chase.sample(
        p,
        player.root.quaternion,
        this.ball.position,
        this.cameraSettings,
        this.cameraMode,
        dt,
        {
          speed,
          velocity: this.cameraVelocity,
          grounded: state?.grounded ?? player.simCar.grounded,
          cameraRadius: player.cameraGuard.radius,
        }
      );
      desired.copy(this.chase.position);
      target.copy(this.chase.look);
      driverRig = true;
    }
    for (const model of this.cars.values()) {
      if (driverRig && model === player)
        model.cameraGuard.update(
          desired,
          this.ball.position,
          p,
          player.root.quaternion,
          this.cameraMode,
          dt
        );
      else model.cameraGuard.restore();
    }
    this.cameraAnchor.copy(p);
    this.cameraHasAnchor = true;
    this.grass?.update(p, this.animations.ambientTime);
    let shadow = 0;
    for (const model of this.cars.values()) {
      this.shadowPosition.set(
        model.root.position.x,
        0.018,
        model.root.position.z
      );
      const visible = model.root.visible && model.root.position.y < 8;
      const spread =
        1 + Math.min(0.45, Math.max(0, model.root.position.y - 0.17) * 0.06);
      this.shadowScale.set(
        visible ? 0.95 * spread : 0,
        visible ? 1.45 * spread : 0,
        1
      );
      this.contactFade.setX(
        shadow,
        visible ? contactShadowFade(model.root.position.y) : 0
      );
      this.shadowMatrix.compose(
        this.shadowPosition,
        this.shadowRotation,
        this.shadowScale
      );
      this.carShadows.setMatrixAt(shadow++, this.shadowMatrix);
    }
    this.carShadows.instanceMatrix.needsUpdate = true;
    this.contactFade.needsUpdate = true;
    focusStadiumShadow(this.sun, p, this.lightStyle.offset, this.shadowSize);
    const smooth = dt === 0 ? 1 : 1 - Math.exp(-8 * dt);
    if (driverRig || this.replayDirector?.snap) {
      if (this.replayDirector) this.replayDirector.snap = false;
      this.camera.position.copy(desired);
      this.look.copy(target);
    } else {
      this.camera.position.lerp(desired, smooth);
      this.look.lerp(target, smooth);
    }
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.look);
    this.camera.fov = driverRig
      ? verticalFov(this.chase.fov, this.camera.aspect)
      : T.MathUtils.lerp(
          this.camera.fov,
          menu ? 45 : verticalFov(this.cameraSettings.fov, this.camera.aspect),
          dt === 0 ? 1 : Math.min(1, dt * 8)
        );
    this.camera.updateProjectionMatrix();
    this.sky.update(this.camera);
    this.cartoon.render(this.scene, this.camera, this.sun);
  }
  dispose() {
    this.disposed = true;
    this.cartoon.dispose();
    this.snowday.dispose();
    this.sports.dispose();
    this.sceneryArt.dispose();
    this.animations.dispose();
    this.flags.dispose();
    disposeAnimationProps();
    this.stadiumRequest++;
    this.sky.dispose();
    disposeSkyAssets();
    this.environmentLighting.dispose();
    disposeTurfDetail();
    this.scene.traverse((o) => {
      o.geometry?.dispose();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => {
        m?.map?.dispose();
        m?.dispose();
      });
    });
    disposeFennecTemplate();
    disposeBottledTemplate();
    for (const model of this.cars.values())
      if (model.noveltyA) disposeNoveltyAModel(model);
    disposeCustomTemplates();
    disposeNoveltyATemplates();
    this.renderer.dispose();
  }
}
