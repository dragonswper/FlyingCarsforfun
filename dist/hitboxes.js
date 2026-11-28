// Raw published game-file collider sizes, in metres (+Y up, +Z forward).
// Source: https://rl.source.gs/hitboxes/ build 26349479 (26 November 2026).
// These are analytic boxes; RocketSim's Bullet-margin sizes are deliberately
// not mixed with the existing browser solver's Octane calibration.
const dimensions = [
  ['octane', 'Octane', 118.01, 84.2, 36.16, 13.88, 20.75],
  ['dominus', 'Dominus', 127.93, 83.28, 31.3, 9, 15.75],
  ['plank', 'Plank / Paladin', 128.82, 84.67, 29.39, 9.01, 12.09],
  ['breakout', 'Breakout', 131.49, 80.52, 30.3, 12.5, 11.75],
  ['hybrid', 'Hybrid / X-Devil', 127.02, 82.19, 34.16, 13.88, 20.75],
  ['merc', 'Merc', 120.72, 76.71, 41.66, 11.38, 21.5],
];
export const HITBOX_FAMILIES = Object.freeze(
  Object.fromEntries(
    dimensions.map(([id, label, l, w, h, f, u], index) => [
      id,
      Object.freeze({
        id,
        label,
        index,
        length: l / 100,
        width: w / 100,
        height: h / 100,
        halfLength: l / 200,
        halfWidth: w / 200,
        halfHeight: h / 200,
        offsetUp: u / 100,
        offsetForward: f / 100,
        boundingRadius:
          Math.hypot(l / 200, w / 200, h / 200) + Math.hypot(u / 100, f / 100),
        offset: Object.freeze({x: 0, y: u / 100, z: f / 100}),
      }),
    ])
  )
);
export const HITBOX_IDS = Object.freeze(Object.keys(HITBOX_FAMILIES));
const HITBOX_LIST = Object.freeze(Object.values(HITBOX_FAMILIES));
export function normalizeHitboxFamily(value) {
  if (value && typeof value === 'object')
    value = value.hitbox ?? value.hitboxFamily ?? value.id;
  if (Number.isInteger(value)) return HITBOX_IDS[value] || 'octane';
  return typeof value === 'string' && Object.hasOwn(HITBOX_FAMILIES, value)
    ? value
    : 'octane';
}
export function hitboxGeometry(value) {
  const index = typeof value === 'number' ? value : value?.hitbox;
  if (Number.isInteger(index) && HITBOX_LIST[index]) return HITBOX_LIST[index];
  return HITBOX_FAMILIES[normalizeHitboxFamily(value)];
}
export const carHitbox = hitboxGeometry;
export function setCarHitbox(car, value) {
  car.hitbox = hitboxGeometry(value).index;
  return car;
}
