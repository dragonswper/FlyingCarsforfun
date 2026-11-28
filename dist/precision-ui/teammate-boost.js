import {Vector3} from '../vendor/three.module.js';

export function teammateBoostStates(sim, localId) {
  if (localId === null || localId === undefined) return [];
  const self = sim?.cars?.find((car) => car.id === localId);
  if (!self || ![0, 1].includes(self.team)) return [];
  return sim.cars
    .filter(
      (car) =>
        car.id !== localId &&
        car.team === self.team &&
        !(car.demoTime > 0) &&
        !car.disconnected
    )
    .slice(0, 3)
    .map((car) => ({
      id: car.id,
      team: car.team,
      boost: Math.max(
        0,
        Math.min(100, Number.isFinite(car.boost) ? car.boost : 0)
      ),
    }));
}
// Opponent and neutral-spectator boost never reaches a label, including replays.
export class TeammateBoostLayer {
  constructor(container) {
    this.container = container;
    this.point = new Vector3();
    this.labels = new Map();
  }
  update(view, sim, {enabled = true, replay = false} = {}) {
    const self =
        view.localPlayerId === null || sim.localPlayerId === null
          ? null
          : (view.localPlayerId ?? sim.localPlayerId ?? 0),
      states = enabled && !replay ? teammateBoostStates(sim, self) : [];
    const shown = new Set();
    const {width, height} = view.viewport;
    for (const state of states) {
      const model = view.cars.get(state.id);
      if (!model?.root.visible) continue;
      this.point.copy(model.root.position);
      this.point.y += 1.45;
      this.point.project(view.camera);
      if (
        this.point.z < -1 ||
        this.point.z > 1 ||
        Math.abs(this.point.x) > 0.96 ||
        Math.abs(this.point.y) > 0.96
      )
        continue;
      let label = this.labels.get(state.id);
      if (!label) {
        label = this.container.ownerDocument.createElement('div');
        label.className = 'teammate-boost';
        label.setAttribute('role', 'img');
        label.innerHTML =
          '<span class="teammate-boost-track"><i></i></span><b></b>';
        this.labels.set(state.id, label);
        this.container.append(label);
      }
      shown.add(state.id);
      label.hidden = false;
      const rounded = Math.round(state.boost);
      label.querySelector('i').style.transform = `scaleX(${state.boost / 100})`;
      label.querySelector('b').textContent = String(rounded);
      label.setAttribute('aria-label', `Teammate boost ${rounded} percent`);
      label.style.transform = `translate3d(${(this.point.x * 0.5 + 0.5) * width}px,${(-this.point.y * 0.5 + 0.5) * height}px,0) translate(-50%,-100%)`;
    }
    for (const [id, label] of this.labels)
      if (!shown.has(id)) label.hidden = true;
  }
  hide() {
    for (const label of this.labels.values()) label.hidden = true;
  }
  dispose() {
    for (const label of this.labels.values()) label.remove();
    this.labels.clear();
  }
}
