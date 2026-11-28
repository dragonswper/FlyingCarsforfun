import {Simulation} from '../physics.js';
import {Euler, Quaternion} from '../vendor/three.module.js';
import {C} from '../constants.js';
import {applyBallControl, canPractice} from './ball-controls.js';
import {CustomTrainingDirector} from './director.js';
import {PracticeRewind} from './state.js';
import {
  PACK_LIMITS,
  validatePack,
  validateShot,
  captureShot,
  encodePack,
  decodePack,
  readPacks,
  writePacks,
} from './packs.js';

const node = (tag, text, className) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (className) e.className = className;
  return e;
};
const defaultShot = () =>
  validateShot({
    name: 'Straight finish',
    objective: 'goal',
    limit: 18,
    car: {
      p: [0, C.carHeight, -24],
      q: [0, 0, 0, 1],
      v: [0, 0, 0],
      boost: 100,
    },
    ball: {p: [0, C.ballRestHeight, -7], v: [0, 0, 0], spin: [0, 0, 0]},
  });
const field = (id, label, min, max, step = '.1') =>
  `<label>${label}<input id="${id}" type="number" min="${min}" max="${max}" step="${step}" required></label>`;
const vectors = (prefix, label, limit) =>
  `<fieldset><legend>${label}</legend><div class="precision-vector">${['x', 'y', 'z'].map((axis) => field(prefix + '-' + axis, axis.toUpperCase(), -limit, limit)).join('')}</div></fieldset>`;
function panel(id, title, body, footer) {
  const d = node(
    'dialog',
    undefined,
    'expansion-dialog precision-training-dialog'
  );
  d.id = id;
  d.setAttribute('aria-labelledby', id + '-title');
  d.innerHTML = `<header class="expansion-heading"><div><span class="expansion-kicker">CIRCUIT ACADEMY · LOCAL PRACTICE</span><h2 id="${id}-title">${title}</h2></div><button class="expansion-close" type="button" aria-label="Close">×</button></header><div class="expansion-body">${body}</div><footer class="expansion-footer">${footer}</footer>`;
  d.querySelector('.expansion-close').onclick = () => d.close();
  document.body.append(d);
  return d;
}

// The editor only stores validated setup data. It never evaluates imported code
// and never mutates a network-owned world or a ranked result.
export class PrecisionTrainingUI {
  constructor(
    view,
    hooks,
    {clearAcademy = () => {}, canRecord = () => true, openTools = () => {}} = {}
  ) {
    this.view = view;
    this.hooks = hooks;
    this.clearAcademy = clearAcademy;
    this.canRecord = canRecord;
    this.openTools = openTools;
    this.packs = readPacks();
    this.director = null;
    this.film = new PracticeRewind();
    this.generation = 0;
    this.draft = null;
    this.editIndex = null;
    this.shotIndex = 0;
    this.launching = false;
    if (!document.getElementById('precision-training-css')) {
      const css = node('link');
      css.id = 'precision-training-css';
      css.rel = 'stylesheet';
      css.href = new URL('./training.css', import.meta.url).href;
      document.head.append(css);
    }
    this.library = panel(
      'training-packs-dialog',
      'Your custom training',
      `<p class="expansion-description">Create up to 24 shots per pack. Capture a setup from free play, edit positions and velocities, then share a BCT1 code. These practice results do not award ranked points or Academy medals.</p><div class="precision-pack-list"></div><label class="precision-code-label">Training code<textarea id="training-pack-code" rows="3" maxlength="${PACK_LIMITS.code}" spellcheck="false" autocomplete="off"></textarea></label><div class="precision-inline-actions"><button type="button" id="training-import">IMPORT CODE</button><button type="button" id="training-copy">COPY CODE</button></div><p id="training-library-status" class="expansion-status" role="status"></p>`,
      `<button id="training-new" type="button">NEW PACK</button><button id="training-library-close" type="button">BACK</button>`
    );
    this.editor = panel(
      'training-editor-dialog',
      'Build a training pack',
      `<div class="precision-two"><label>Pack name<input id="training-pack-name" maxlength="48"></label><label>Description<input id="training-pack-description" maxlength="160"></label></div><div class="precision-shot-picker"><label>Shot<select id="training-shot-list"></select></label><button id="training-add-shot" type="button">ADD SHOT</button><button id="training-capture" type="button">CAPTURE FROM FIELD</button><button id="training-remove-shot" type="button">REMOVE</button></div><div class="precision-two"><label>Shot name<input id="training-shot-name" maxlength="40"></label><label>Objective<select id="training-objective"><option value="goal">Score a goal</option><option value="touch">Touch the ball</option><option value="aerial">Aerial touch</option><option value="save">Clear toward the orange half</option></select></label></div><div class="precision-three">${field('training-limit', 'Time limit (s)', 5, 60, 1)}${field('training-height', 'Aerial minimum (m)', 1, 15)}${field('training-boost', 'Starting boost', 0, 100, 1)}</div><p class="precision-hint">Metres and metres per second. +Z points toward the orange goal. X mirrors left/right. Capture preserves the car’s current angle and the ball’s spin.</p><div class="precision-two">${vectors('training-car-p', 'Car position (m)', 100)}${vectors('training-ball-p', 'Ball position (m)', 100)}${vectors('training-car-v', 'Car velocity (m/s)', C.maxSpeed)}${vectors('training-ball-v', 'Ball velocity (m/s)', C.ballMaxSpeed)}<fieldset><legend>Car angle (degrees)</legend><div class="precision-vector">${field('training-yaw', 'Yaw', -180, 180, 1)}${field('training-pitch', 'Pitch', -180, 180, 1)}${field('training-roll', 'Roll', -180, 180, 1)}</div></fieldset>${vectors('training-ball-spin', 'Ball spin (rad/s)', C.ballMaxSpin)}</div><p id="training-editor-status" class="expansion-status" role="status"></p>`,
      `<button id="training-save" class="primary" type="button">SAVE PACK</button><button id="training-test" type="button">PLAY THIS SHOT</button><button id="training-editor-back" type="button">BACK TO PACKS</button>`
    );
    this.result = panel(
      'custom-training-result',
      'Attempt complete',
      '<p id="custom-training-result-copy"></p><p class="precision-hint">Retry instantly, return to the moment before the miss, or continue through your pack.</p>',
      '<button id="custom-training-retry" class="primary" type="button">RETRY SHOT</button><button data-rewind="2" type="button">REWIND 2s</button><button id="custom-training-next" type="button">NEXT SHOT</button><button id="custom-training-packs" type="button">PACK LIBRARY</button>'
    );
    this.controls = panel(
      'custom-training-controls',
      'Practice your setup',
      `<p id="custom-training-summary"></p><div class="precision-two"><label class="academy-toggle"><input id="training-mirror" type="checkbox"> MIRROR LEFT / RIGHT</label><label>Ball variation (m)<input id="training-variation" type="range" min="0" max="3" step=".25" value="0"><output id="training-variation-value">0 m</output></label></div><p class="precision-hint">Changes apply on the next retry. Variation uses a new deterministic setup for each attempt.</p><div class="precision-inline-actions"><button id="training-previous" type="button">PREVIOUS SHOT</button><button id="training-next" type="button">NEXT SHOT</button><button data-rewind="2" type="button">REWIND 2s</button><button data-rewind="5" type="button">REWIND 5s</button></div><p class="precision-custom-status expansion-status" role="status"></p>`,
      `<button id="training-retry" class="primary" type="button">RETRY SHOT</button><button id="training-controls-resume" type="button">RESUME</button><button id="training-controls-packs" type="button">PACK LIBRARY</button>`
    );
    this.hud = node('div', undefined, 'academy-hud precision-training-hud');
    this.hud.id = 'custom-training-hud';
    this.hud.hidden = true;
    this.hud.innerHTML = '<strong></strong><span></span><small></small>';
    document.getElementById('hud').append(this.hud);
    const $ = (id) => document.getElementById(id);
    this.$ = $;
    $('training-new').onclick = () =>
      this.edit({
        version: 1,
        name: 'My training pack',
        description: '',
        shots: [defaultShot()],
      });
    $('training-import').onclick = () =>
      this.run(() => {
        const pack = decodePack($('training-pack-code').value);
        if (this.packs.length >= PACK_LIMITS.packs)
          throw Error('Delete a saved pack before importing another.');
        this.packs.push(pack);
        const saved = this.persist();
        this.renderLibrary();
        this.status(
          saved
            ? 'Pack imported. Select Play to practise it.'
            : 'Imported for this visit. Copy the code to keep it because browser storage is unavailable.'
        );
      });
    $('training-copy').onclick = async () => {
      const code = $('training-pack-code').value;
      if (!code) {
        this.status('Choose Share on a pack first.');
        return;
      }
      try {
        await navigator.clipboard.writeText(code);
        this.status('Training code copied.');
      } catch {
        $('training-pack-code').select();
        this.status('Code selected. Use your browser’s Copy command.');
      }
    };
    $('training-capture').onclick = () =>
      this.run(() => {
        if (!this.eligible())
          throw Error('Capture a shot in local solo free play.');
        this.draft.shots[this.shotIndex] = captureShot(
          this.hooks.getSim(),
          $('training-shot-name').value || 'Captured shot'
        );
        this.renderEditor();
        $('training-editor-status').textContent =
          'Car, ball, velocity and spin captured from the field.';
      }, true);
    $('training-library-close').onclick = () => this.library.close();
    $('training-shot-list').onchange = () => {
      const next = Number($('training-shot-list').value);
      if (!this.commit()) {
        $('training-shot-list').value = String(this.shotIndex);
        return;
      }
      this.shotIndex = next;
      this.renderEditor();
    };
    $('training-add-shot').onclick = () =>
      this.run(() => {
        if (!this.commit()) return;
        if (this.draft.shots.length >= PACK_LIMITS.shots)
          throw Error('A pack can hold up to 24 shots.');
        this.draft.shots.push(defaultShot());
        this.shotIndex = this.draft.shots.length - 1;
        this.renderEditor();
      }, true);
    $('training-remove-shot').onclick = () =>
      this.run(() => {
        if (this.draft.shots.length === 1)
          throw Error('Keep at least one shot.');
        this.draft.shots.splice(this.shotIndex, 1);
        this.shotIndex = Math.min(this.shotIndex, this.draft.shots.length - 1);
        this.renderEditor();
      }, true);
    $('training-save').onclick = () =>
      this.run(() => {
        if (!this.commit()) return;
        const pack = validatePack(this.draft);
        if (this.editIndex === null) {
          if (this.packs.length >= PACK_LIMITS.packs)
            throw Error('Keep up to 16 packs.');
          this.packs.push(pack);
          this.editIndex = this.packs.length - 1;
        } else this.packs[this.editIndex] = pack;
        const saved = this.persist();
        this.renderLibrary();
        this.editor.close();
        this.library.showModal();
        this.status(
          saved
            ? 'Pack saved on this browser.'
            : 'Storage is unavailable. The pack is available for this visit; copy its share code to keep it.'
        );
      });
    $('training-test').onclick = () => {
      if (this.commit()) this.launch(this.draft, this.shotIndex);
    };
    $('training-editor-back').onclick = () => {
      this.editor.close();
      this.renderLibrary();
      this.library.showModal();
    };
    for (const id of ['training-retry', 'custom-training-retry'])
      $(id).onclick = () => this.retry();
    for (const id of ['training-next', 'custom-training-next'])
      $(id).onclick = () => this.next();
    $('training-previous').onclick = () => this.previous();
    $('training-controls-resume').onclick = () => {
      this.controls.close();
      hooks.resume();
    };
    for (const id of ['training-controls-packs', 'custom-training-packs'])
      $(id).onclick = () => this.exit();
    $('training-mirror').onchange = (e) => {
      if (this.director) this.director.mirror = e.target.checked;
    };
    $('training-variation').oninput = (e) => {
      if (this.director) this.director.randomization = Number(e.target.value);
      $('training-variation-value').textContent = e.target.value + ' m';
    };
    for (const d of [this.controls, this.result])
      for (const b of d.querySelectorAll('[data-rewind]'))
        b.onclick = () => this.rewind(Number(b.dataset.rewind));
    for (const dialog of [this.library, this.editor, this.controls])
      dialog.addEventListener('close', () =>
        queueMicrotask(() => {
          if (
            !this.openDialog &&
            this.hooks.isPlaying() &&
            !this.hooks.isOnline() &&
            (!this.active || this.director.status === 'running')
          )
            this.hooks.resume();
        })
      );
    this.result.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.exit();
    });
    this.result.querySelector('.expansion-close').onclick = () => this.exit();
    this.renderLibrary();
  }
  get active() {
    return !!this.director;
  }
  get openDialog() {
    return [this.library, this.editor, this.controls, this.result].some(
      (d) => d.open
    );
  }
  eligible() {
    return (
      !this.hooks.isOnline() &&
      canPractice(this.hooks.getSim()) &&
      this.canRecord()
    );
  }
  status(message) {
    this.$('training-library-status').textContent = message;
  }
  run(fn, editor = false) {
    try {
      return fn();
    } catch (error) {
      (editor
        ? this.$('training-editor-status')
        : this.$('training-library-status')
      ).textContent = error.message;
      return false;
    }
  }
  persist() {
    return writePacks(this.packs);
  }
  open() {
    if (this.active) {
      this.hooks.pause();
      this.renderHUD();
      this.controls.showModal();
    } else this.openTools();
  }
  openPacks() {
    if (this.hooks.isOnline()) return false;
    this.hooks.pause();
    this.renderLibrary();
    for (const d of [this.editor, this.controls, this.result]) d.close();
    if (!this.library.open) this.library.showModal();
    return true;
  }
  renderLibrary() {
    const list = this.library.querySelector('.precision-pack-list');
    list.replaceChildren();
    if (!this.packs.length)
      list.append(
        node(
          'p',
          'No saved packs yet. Create a setup or import a friend’s code.',
          'precision-hint'
        )
      );
    for (const [index, pack] of this.packs.entries()) {
      const card = node('section', undefined, 'precision-pack-card');
      card.append(
        node('h3', pack.name),
        node('p', pack.description || `${pack.shots.length} shots`)
      );
      const actions = node('div', undefined, 'precision-inline-actions');
      for (const [label, action] of [
        ['PLAY', () => this.launch(pack)],
        ['EDIT', () => this.edit(pack, index)],
        [
          'SHARE',
          () => {
            this.$('training-pack-code').value = encodePack(pack);
            this.status('Share this complete BCT1 code with a friend.');
          },
        ],
        [
          'DELETE',
          () => {
            this.packs.splice(index, 1);
            const saved = this.persist();
            this.renderLibrary();
            this.status(
              saved
                ? 'Pack removed.'
                : 'Removed for this visit; browser storage is unavailable.'
            );
          },
        ],
      ]) {
        const b = node('button', label);
        b.type = 'button';
        b.onclick = action;
        actions.append(b);
      }
      card.append(actions);
      list.append(card);
    }
  }
  edit(pack, index = null) {
    this.draft = structuredClone(validatePack(pack));
    this.editIndex = index;
    this.shotIndex = 0;
    this.library.close();
    this.renderEditor();
    if (!this.editor.open) this.editor.showModal();
  }
  renderEditor() {
    const $ = this.$,
      shot = this.draft.shots[this.shotIndex];
    $('training-pack-name').value = this.draft.name;
    $('training-pack-description').value = this.draft.description;
    const select = $('training-shot-list');
    select.replaceChildren();
    this.draft.shots.forEach((s, i) =>
      select.add(new Option(`${i + 1}. ${s.name}`, String(i)))
    );
    select.value = String(this.shotIndex);
    $('training-shot-name').value = shot.name;
    $('training-objective').value = shot.objective;
    $('training-limit').value = shot.limit;
    $('training-height').value = shot.minHeight;
    $('training-boost').value = shot.car.boost;
    for (const [prefix, value] of [
      ['training-car-p', shot.car.p],
      ['training-car-v', shot.car.v],
      ['training-ball-p', shot.ball.p],
      ['training-ball-v', shot.ball.v],
      ['training-ball-spin', shot.ball.spin],
    ])
      ['x', 'y', 'z'].forEach(
        (axis, i) =>
          ($(prefix + '-' + axis).value = Number(value[i].toFixed(5)))
      );
    const e = new Euler().setFromQuaternion(
      new Quaternion().fromArray(shot.car.q),
      'YXZ'
    );
    for (const [id, value] of [
      ['training-yaw', e.y],
      ['training-pitch', e.x],
      ['training-roll', e.z],
    ])
      $(id).value = Number(((value * 180) / Math.PI).toFixed(4));
    $('training-editor-status').textContent = '';
    $('training-capture').disabled = !this.eligible();
    $('training-remove-shot').disabled = this.draft.shots.length === 1;
  }
  commit() {
    if (!this.draft) return false;
    return (
      this.run(() => {
        const $ = this.$,
          vec = (prefix) =>
            ['x', 'y', 'z'].map((axis) => Number($(prefix + '-' + axis).value)),
          angle = (id) => (Number($(id).value) * Math.PI) / 180;
        const q = new Quaternion().setFromEuler(
          new Euler(
            angle('training-pitch'),
            angle('training-yaw'),
            angle('training-roll'),
            'YXZ'
          )
        );
        const shot = validateShot({
          name: $('training-shot-name').value,
          objective: $('training-objective').value,
          limit: Number($('training-limit').value),
          minHeight: Number($('training-height').value),
          car: {
            p: vec('training-car-p'),
            v: vec('training-car-v'),
            q: q.toArray(),
            boost: Number($('training-boost').value),
          },
          ball: {
            p: vec('training-ball-p'),
            v: vec('training-ball-v'),
            spin: vec('training-ball-spin'),
          },
        });
        this.draft.shots[this.shotIndex] = shot;
        this.draft.name = $('training-pack-name').value;
        this.draft.description = $('training-pack-description').value;
        return true;
      }, true) === true
    );
  }
  async launch(pack, index = 0) {
    if (this.launching || this.hooks.isOnline()) return false;
    this.launching = true;
    const generation = ++this.generation;
    this.status('Preparing your training field…');
    try {
      const clean = validatePack(pack),
        world = new Simulation({mode: 'free', arena: this.hooks.arena()});
      const current = () =>
        generation === this.generation && !this.hooks.isOnline();
      if (!(await this.hooks.launch(world, current)) || !current())
        return false;
      this.clearAcademy();
      this.director = new CustomTrainingDirector(world, clean, {index});
      this.film.clear();
      this.hooks.resetView();
      for (const d of [this.library, this.editor, this.controls, this.result])
        d.close();
      this.hooks.resume();
      this.renderHUD();
      return true;
    } catch (error) {
      this.status(
        error.message || 'The training field could not load. Try again.'
      );
      return false;
    } finally {
      this.launching = false;
    }
  }
  ball(action) {
    if (!this.eligible() || this.active) return false;
    this.film.clear();
    const changed = applyBallControl(this.hooks.getSim(), action);
    if (changed) {
      this.film.clear();
      this.hooks.resetView();
    }
    return changed;
  }
  retry() {
    if (!this.active) return false;
    this.director.reset();
    this.film.clear();
    this.result.close();
    this.controls.close();
    this.hooks.resetView();
    this.hooks.resume();
    this.renderHUD();
    return true;
  }
  next() {
    if (!this.active) return false;
    if (!this.director.next()) {
      this.exit();
      return true;
    }
    this.film.clear();
    this.result.close();
    this.controls.close();
    this.hooks.resetView();
    this.hooks.resume();
    this.renderHUD();
    return true;
  }
  previous() {
    if (!this.active || !this.director.previous()) return false;
    this.film.clear();
    this.controls.close();
    this.hooks.resetView();
    this.hooks.resume();
    this.renderHUD();
    return true;
  }
  rewind(seconds = 3) {
    if (!this.eligible()) return false;
    const restored = this.film.rewind(this.hooks.getSim(), seconds);
    if (!restored) {
      this.status('Play for a moment before rewinding.');
      return false;
    }
    if (this.active && !this.director.rewind(restored.metadata)) return false;
    this.result.close();
    this.controls.close();
    this.hooks.resetView();
    this.hooks.resume();
    this.renderHUD();
    return true;
  }
  action(name) {
    if (!this.active) return false;
    if (name === 'reset') return this.retry();
    if (name === 'next') return this.next();
    return false;
  }
  canStep() {
    return !this.active || this.director.status === 'running';
  }
  step(dt) {
    if (!this.eligible()) {
      if (!this.active) this.film.clear();
      return;
    }
    if (this.active) {
      this.director.step(dt);
      if (this.director.status === 'result' && !this.result.open) {
        this.hooks.clearInput();
        this.result.querySelector('h2').textContent = this.director.outcome
          .success
          ? 'Shot complete'
          : 'Try that touch again';
        this.$('custom-training-result-copy').textContent =
          `${this.director.currentShot.name} · ${this.director.outcome.success ? this.director.time.toFixed(2) + ' seconds' : 'Attempt ended'}`;
        this.$('custom-training-next').textContent =
          this.director.index === this.director.pack.shots.length - 1
            ? 'PACK LIBRARY'
            : 'NEXT SHOT';
        this.result.showModal();
      }
    }
    this.film.record(this.hooks.getSim(), this.director?.metadata() || null);
  }
  renderHUD() {
    this.hud.hidden = !this.active;
    if (!this.active) return;
    const d = this.director,
      shot = d.currentShot;
    this.hud.querySelector('strong').textContent =
      `${d.pack.name} · ${d.index + 1} / ${d.pack.shots.length}`;
    this.hud.querySelector('span').textContent =
      `${shot.name} · ${Math.max(0, Math.ceil(shot.limit - d.time))}s`;
    this.hud.querySelector('small').textContent =
      'Reset retries · Next advances · Tools opens mirror, variation and rewind';
    this.$('custom-training-summary').textContent =
      `${d.pack.shots[d.index].name} · ${d.index + 1} of ${d.pack.shots.length}`;
    this.$('training-mirror').checked = d.mirror;
    this.$('training-variation').value = d.randomization;
    this.$('training-variation-value').textContent = d.randomization + ' m';
    this.$('training-previous').disabled = d.index === 0;
  }
  worldChanged(sim) {
    if (this.director?.sim !== sim) {
      this.director = null;
      this.film.clear();
      this.hud.hidden = true;
    }
  }
  exit() {
    this.director = null;
    this.hud.hidden = true;
    this.film.clear();
    this.result.close();
    this.controls.close();
    return this.openPacks();
  }
  clear() {
    this.generation++;
    this.director = null;
    this.film.clear();
    this.hud.hidden = true;
    for (const d of [this.library, this.editor, this.controls, this.result])
      d.close();
  }
  state() {
    return this.director
      ? {...this.director.state(), rewindSeconds: this.film.available}
      : {
          custom: false,
          rewindSeconds: this.film.available,
          savedPacks: this.packs.length,
        };
  }
  dispose() {
    this.clear();
    for (const d of [
      this.library,
      this.editor,
      this.controls,
      this.result,
      this.hud,
    ])
      d.remove();
  }
}
