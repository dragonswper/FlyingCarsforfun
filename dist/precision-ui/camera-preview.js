import * as T from '../vendor/three.module.js';
import {ChaseCamera} from '../camera.js';
import {normalizeCamera, verticalFov} from '../preferences.js';

// The settings preview samples the production chase solver in an isolated scene.
// It never changes the live view, saved settings, or simulation.
export function cameraPreviewPose(
  value,
  {aspect = 16 / 9, ballCam = false} = {}
) {
  const settings = normalizeCamera(value),
    rig = new ChaseCamera(),
    p = new T.Vector3(0, 0.3, 0),
    q = new T.Quaternion(),
    ball = new T.Vector3(2, 0.92, 6);
  for (let frame = 0; frame < 90; frame++)
    rig.sample(p, q, ball, settings, ballCam, 1 / 60, {
      speed: 0,
      grounded: true,
      cameraRadius: 0.9,
    });
  return {
    position: rig.position.toArray(),
    look: rig.look.toArray(),
    horizontalFov: rig.fov,
    verticalFov: verticalFov(rig.fov, aspect),
    settings,
  };
}
export class CameraPreview {
  constructor(canvas) {
    this.canvas = canvas;
    this.settings = normalizeCamera();
    this.ballCam = false;
    this.renderer = null;
    this.failed = false;
    this.lastKey = '';
  }
  set(value, ballCam = false) {
    this.settings = normalizeCamera(value);
    this.ballCam = ballCam;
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
      this.scene.background = new T.Color('#152835');
      this.camera = new T.PerspectiveCamera(60, 1, 0.05, 120);
      this.scene.add(new T.HemisphereLight('#d6f2ff', '#2d3c29', 2));
      const ground = new T.Mesh(
        new T.PlaneGeometry(42, 50),
        new T.MeshLambertMaterial({color: '#347f66'})
      );
      ground.rotation.x = -Math.PI / 2;
      this.scene.add(ground);
      const lineMaterial = new T.LineBasicMaterial({color: '#c5eee5'});
      for (const z of [0, 8, 16]) {
        const g = new T.BufferGeometry().setFromPoints([
          new T.Vector3(-15, 0.015, z),
          new T.Vector3(15, 0.015, z),
        ]);
        this.scene.add(new T.Line(g, lineMaterial));
      }
      const car = new T.Mesh(
        new T.BoxGeometry(0.84, 0.35, 1.8),
        new T.MeshLambertMaterial({color: '#37aef4'})
      );
      car.position.y = 0.3;
      this.scene.add(car);
      const cabin = new T.Mesh(
        new T.BoxGeometry(0.66, 0.24, 0.75),
        new T.MeshLambertMaterial({color: '#142839'})
      );
      cabin.position.set(0, 0.56, -0.16);
      this.scene.add(cabin);
      const ball = new T.Mesh(
        new T.IcosahedronGeometry(0.92, 1),
        new T.MeshLambertMaterial({color: '#e9dec5', flatShading: true})
      );
      ball.position.set(2, 0.92, 6);
      this.scene.add(ball);
    } catch {
      this.failed = true;
      this.canvas.setAttribute(
        'aria-label',
        '3D preview unavailable; the numeric camera values remain available.'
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
    const width = Math.max(1, Math.round(this.canvas.clientWidth)),
      height = Math.max(1, Math.round(this.canvas.clientHeight));
    const key = JSON.stringify([width, height, this.settings, this.ballCam]);
    if (this.lastKey === key) return false;
    this.prepare();
    if (!this.renderer) return false;
    const pose = cameraPreviewPose(this.settings, {
      aspect: width / height,
      ballCam: this.ballCam,
    });
    this.renderer.setSize(width, height, false);
    this.camera.position.fromArray(pose.position);
    this.camera.lookAt(new T.Vector3().fromArray(pose.look));
    this.camera.fov = pose.verticalFov;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
    this.lastKey = key;
    return true;
  }
  dispose() {
    if (this.scene) {
      const materials = new Set();
      this.scene.traverse((part) => {
        part.geometry?.dispose();
        if (part.material) materials.add(part.material);
      });
      for (const material of materials) material.dispose();
    }
    this.renderer?.dispose();
    this.renderer = null;
  }
}
