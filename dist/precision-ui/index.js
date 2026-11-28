import {CAMERA_FIELDS, normalizeCamera} from '../preferences.js';
import {HITBOX_FAMILIES, normalizeHitboxFamily} from '../hitboxes.js';
import {CameraPreview} from './camera-preview.js';
import {GarageHitboxPreview} from './garage-preview.js';
import {HitboxOverlay, hitboxMetrics} from './hitbox-view.js';
import {
  CAMERA_PRESETS,
  createPrecisionProfiles,
  controlSnapshot,
} from './profiles.js';
export {TeammateBoostLayer} from './teammate-boost.js';
export {HitboxOverlay} from './hitbox-view.js';

const clone = (value) => structuredClone(value);
const element = (root, tag, text, className) => {
  const node = root.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const option = (root, value, text) => {
  const node = element(root, 'option', text);
  node.value = value;
  return node;
};
const persistence = (saved) =>
  saved === false
    ? ' Kept for this visit; browser storage is unavailable.'
    : ' Saved in this browser.';

export function mountPrecisionUI(
  {
    cameraContainer,
    controlsContainer,
    garageContainer,
    settings,
    save = () => true,
    applyCamera = () => {},
    applyControls = () => {},
    applyHitbox = () => {},
    scene,
    storage,
  },
  root = document
) {
  if (!cameraContainer || !controlsContainer || !garageContainer || !settings)
    throw Error('Camera, controls and garage containers are required.');
  const profiles = createPrecisionProfiles(storage),
    mounted = [],
    listeners = [];
  const listen = (node, type, fn) => {
    node.addEventListener(type, fn);
    listeners.push([node, type, fn]);
  };
  function card(container, id, title, description, html) {
    const section = element(root, 'section', undefined, 'precision-card');
    section.id = id;
    section.append(
      element(root, 'h3', title),
      element(root, 'p', description, 'precision-description')
    );
    const body = element(root, 'div');
    body.innerHTML = html;
    section.append(body);
    container.append(section);
    mounted.push(section);
    return section;
  }
  const cameraCard = card(
    cameraContainer,
    'precision-camera',
    'CAMERA PRESETS & PREVIEW',
    'Compare a preset without changing your live camera. Apply it when the view suits you.',
    `
    <label class="precision-field">Preset<select id="precision-camera-preset" aria-label="Camera preset"></select></label>
    <canvas id="precision-camera-canvas" class="precision-preview" width="480" height="240" aria-label="Camera preview using the gameplay camera"></canvas>
    <label class="precision-check"><input id="precision-preview-ballcam" type="checkbox">Preview ball camera</label>
    <div id="precision-camera-values" class="precision-measurements"></div>
    <div class="precision-actions"><button id="precision-camera-apply" type="button">APPLY PREVIEW</button><button id="precision-camera-current" type="button">PREVIEW CURRENT</button></div>
    <div class="precision-profile-grid"><label class="precision-field">Save slot<select id="precision-camera-slot"></select></label><label class="precision-field">Profile name<input id="precision-camera-name" maxlength="28" autocomplete="off"></label></div>
    <div class="precision-actions"><button id="precision-camera-save" type="button">SAVE PREVIEW</button><button id="precision-camera-load" type="button">PREVIEW SAVED</button><button id="precision-camera-delete" type="button">DELETE SLOT</button></div>
    <details class="precision-transfer"><summary>Import or share a camera profile</summary><label class="precision-field">Profile code<textarea id="precision-camera-code" rows="3" maxlength="20000" spellcheck="false"></textarea></label><div class="precision-actions"><button id="precision-camera-export" type="button">EXPORT SLOT</button><button id="precision-camera-import" type="button">IMPORT TO SLOT</button><button id="precision-camera-copy" type="button">COPY CODE</button></div></details>
    <p id="precision-camera-status" class="precision-status" role="status"></p>`
  );
  const controlCard = card(
    controlsContainer,
    'precision-controls',
    'INPUT PROFILES',
    'Keep five setups for each input device. Saving captures its bindings and applicable preferences. Keyboard and controller profiles also restore shared steering and aerial sensitivity.',
    `
    <div class="precision-profile-grid"><label class="precision-field">Input device<select id="precision-control-device"><option value="keyboard">Keyboard & mouse</option><option value="controller">Controller</option><option value="mobile">Touch</option></select></label><label class="precision-field">Save slot<select id="precision-control-slot"></select></label></div>
    <label class="precision-field">Profile name<input id="precision-control-name" maxlength="28" autocomplete="off"></label>
    <p id="precision-control-summary" class="precision-description"></p>
    <div class="precision-actions"><button id="precision-control-save" type="button">SAVE CURRENT</button><button id="precision-control-apply" type="button">APPLY SLOT</button><button id="precision-control-delete" type="button">DELETE SLOT</button></div>
    <details class="precision-transfer"><summary>Import or share an input profile</summary><label class="precision-field">Profile code<textarea id="precision-control-code" rows="3" maxlength="20000" spellcheck="false"></textarea></label><div class="precision-actions"><button id="precision-control-export" type="button">EXPORT SLOT</button><button id="precision-control-import" type="button">IMPORT TO SLOT</button><button id="precision-control-copy" type="button">COPY CODE</button></div></details>
    <p id="precision-control-status" class="precision-status" role="status"></p>`
  );
  const hitboxCard = card(
    garageContainer,
    'precision-hitbox',
    'COLLISION HITBOX',
    'The wireframe shows the physical box used for ball and arena contacts. The model artwork can extend beyond it. Family changes apply to your next match.',
    `
    <label class="precision-field">Hitbox family<select id="precision-hitbox-family"></select></label>
    <canvas id="precision-hitbox-canvas" class="precision-preview" width="480" height="240" aria-label="Measured collision hitbox and origin"></canvas>
    <div class="precision-views" role="group" aria-label="Hitbox preview angle"><button type="button" data-hitbox-angle="isometric" aria-pressed="true">3D</button><button type="button" data-hitbox-angle="front" aria-pressed="false">FRONT</button><button type="button" data-hitbox-angle="side" aria-pressed="false">SIDE</button><button type="button" data-hitbox-angle="top" aria-pressed="false">TOP</button></div>
    <div id="precision-hitbox-values" class="precision-measurements"></div>
    <div class="precision-actions"><button id="precision-hitbox-apply" type="button">USE THIS FAMILY</button></div>
    <label class="precision-check"><input id="precision-hitbox-overlay" type="checkbox">Show my hitbox in the garage and solo practice</label>
    <p id="precision-hitbox-status" class="precision-status" role="status"></p>`
  );
  const $ = (id) => root.getElementById(id),
    status = (kind, message) => {
      $(`precision-${kind}-status`).textContent = message;
    };
  const cameraView = new CameraPreview($('precision-camera-canvas')),
    garageView = new GarageHitboxPreview($('precision-hitbox-canvas'));
  const hitboxView = scene ? new HitboxOverlay(scene) : null;
  let preview = normalizeCamera(settings.camera),
    busy = false,
    disposed = false;
  function operation(kind, fn) {
    return async () => {
      if (busy || disposed) return;
      busy = true;
      try {
        await fn();
      } catch (error) {
        status(
          kind,
          error?.message || 'This action could not finish. Try again.'
        );
      } finally {
        busy = false;
      }
    };
  }
  function cameraValues() {
    const output = $('precision-camera-values');
    output.replaceChildren();
    for (const field of CAMERA_FIELDS) {
      const item = element(root, 'span');
      item.append(
        element(root, 'small', field.label),
        element(
          root,
          'strong',
          `${Number(preview[field.key].toFixed(2))}${field.unit ? ' ' + field.unit : ''}`
        )
      );
      output.append(item);
    }
    cameraView.set(preview, $('precision-preview-ballcam').checked);
    cameraView.draw();
  }
  function selectPreview(value, message) {
    preview = normalizeCamera(value);
    cameraValues();
    if (message) status('camera', message);
  }
  function cameraSlots() {
    const slots = profiles.cameras(),
      select = $('precision-camera-slot'),
      chosen = select.value || '0';
    select.replaceChildren(
      ...slots.map((slot, i) =>
        option(root, String(i), `${i + 1} · ${slot?.name || 'Empty'}`)
      )
    );
    select.value = chosen;
    const selected = slots[Number(select.value)];
    $('precision-camera-name').value = selected?.name || '';
  }
  function controlSlots() {
    const device = $('precision-control-device').value,
      slots = profiles.controls(device),
      select = $('precision-control-slot'),
      chosen = select.value || '0';
    select.replaceChildren(
      ...slots.map((slot, i) =>
        option(root, String(i), `${i + 1} · ${slot?.name || 'Empty'}`)
      )
    );
    select.value = chosen;
    const selected = slots[Number(select.value)];
    $('precision-control-name').value = selected?.name || '';
    $('precision-control-summary').textContent =
      device === 'keyboard'
        ? 'Includes keyboard/mouse bindings, steering, aerial sensitivity and deadzones.'
        : device === 'controller'
          ? 'Includes controller buttons, axes, inversion, sensitivity and deadzones.'
          : 'Includes touch size, mode, steering sensitivity, deadzone and floating-stick preference.';
  }
  async function applyPatch(patch, callback, kind) {
    const previous = Object.fromEntries(
      Object.keys(patch).map((key) => [key, settings[key]])
    );
    Object.assign(settings, clone(patch));
    try {
      if ((await callback(clone(patch))) === false)
        throw Error('Leave the current match before changing this setting.');
    } catch (error) {
      Object.assign(settings, previous);
      throw error;
    }
    const stored = save();
    status(kind, 'Profile applied.' + persistence(stored));
  }
  function hitboxValues() {
    const m = hitboxMetrics($('precision-hitbox-family').value),
      output = $('precision-hitbox-values');
    output.replaceChildren();
    for (const [label, value] of [
      ['Length', m.lengthCm],
      ['Width', m.widthCm],
      ['Height', m.heightCm],
      ['Centre up', m.offsetUpCm],
      ['Centre forward', m.offsetForwardCm],
    ]) {
      const item = element(root, 'span');
      item.append(
        element(root, 'small', label),
        element(root, 'strong', value + ' cm')
      );
      output.append(item);
    }
    garageView.set(m.id);
    garageView.draw();
  }
  async function copyCode(kind) {
    const textarea = $(`precision-${kind}-code`);
    if (!textarea.value) throw Error('Export or paste a profile code first.');
    try {
      await (
        root.defaultView?.navigator || globalThis.navigator
      ).clipboard.writeText(textarea.value);
      status(kind, 'Profile code copied.');
    } catch {
      textarea.focus();
      textarea.select();
      status(kind, 'Code selected. Use your browser’s Copy action.');
    }
  }
  $('precision-camera-preset').append(
    option(root, 'current', 'Current camera'),
    ...CAMERA_PRESETS.map((p) => option(root, p.id, p.name))
  );
  $('precision-hitbox-family').append(
    ...Object.values(HITBOX_FAMILIES).map((f) => option(root, f.id, f.label))
  );
  listen($('precision-camera-preset'), 'change', () => {
    const preset = CAMERA_PRESETS.find(
      (p) => p.id === $('precision-camera-preset').value
    );
    selectPreview(
      preset?.camera || settings.camera,
      preset
        ? `${preset.detail} Your live camera is unchanged.`
        : 'Previewing your current camera.'
    );
  });
  listen($('precision-preview-ballcam'), 'change', cameraValues);
  listen($('precision-camera-current'), 'click', () => {
    $('precision-camera-preset').value = 'current';
    selectPreview(settings.camera, 'Previewing your current camera.');
  });
  listen(
    $('precision-camera-apply'),
    'click',
    operation('camera', () =>
      applyPatch(
        {camera: preview},
        (patch) => applyCamera(patch.camera),
        'camera'
      )
    )
  );
  listen($('precision-camera-slot'), 'change', cameraSlots);
  listen(
    $('precision-camera-save'),
    'click',
    operation('camera', () => {
      const stored = profiles.saveCamera(
        Number($('precision-camera-slot').value),
        $('precision-camera-name').value,
        preview
      );
      cameraSlots();
      status('camera', 'Camera profile stored.' + persistence(stored));
    })
  );
  listen(
    $('precision-camera-load'),
    'click',
    operation('camera', () => {
      const slot = profiles.cameras()[Number($('precision-camera-slot').value)];
      if (!slot) throw Error('This camera slot is empty.');
      selectPreview(
        slot.camera,
        'Saved camera previewed. Apply it to use it in play.'
      );
    })
  );
  listen(
    $('precision-camera-delete'),
    'click',
    operation('camera', () => {
      const stored = profiles.deleteCamera(
        Number($('precision-camera-slot').value)
      );
      cameraSlots();
      status('camera', 'Camera slot cleared.' + persistence(stored));
    })
  );
  listen(
    $('precision-camera-export'),
    'click',
    operation('camera', () => {
      $('precision-camera-code').value = profiles.exportCamera(
        Number($('precision-camera-slot').value)
      );
      status('camera', 'Camera code ready to copy.');
    })
  );
  listen(
    $('precision-camera-import'),
    'click',
    operation('camera', () => {
      const stored = profiles.importCamera(
        Number($('precision-camera-slot').value),
        $('precision-camera-code').value
      );
      cameraSlots();
      status(
        'camera',
        'Camera imported to the selected slot; preview it before applying.' +
          persistence(stored)
      );
    })
  );
  listen(
    $('precision-camera-copy'),
    'click',
    operation('camera', () => copyCode('camera'))
  );
  listen($('precision-control-device'), 'change', controlSlots);
  listen($('precision-control-slot'), 'change', controlSlots);
  listen(
    $('precision-control-save'),
    'click',
    operation('control', () => {
      const device = $('precision-control-device').value,
        stored = profiles.saveControls(
          device,
          Number($('precision-control-slot').value),
          $('precision-control-name').value,
          controlSnapshot(settings, device)
        );
      controlSlots();
      status('control', 'Input profile stored.' + persistence(stored));
    })
  );
  listen(
    $('precision-control-apply'),
    'click',
    operation('control', () => {
      const slot = profiles.controls($('precision-control-device').value)[
        Number($('precision-control-slot').value)
      ];
      if (!slot) throw Error('This input slot is empty.');
      return applyPatch(slot.profile, applyControls, 'control');
    })
  );
  listen(
    $('precision-control-delete'),
    'click',
    operation('control', () => {
      const stored = profiles.deleteControls(
        $('precision-control-device').value,
        Number($('precision-control-slot').value)
      );
      controlSlots();
      status('control', 'Input slot cleared.' + persistence(stored));
    })
  );
  listen(
    $('precision-control-export'),
    'click',
    operation('control', () => {
      $('precision-control-code').value = profiles.exportControls(
        $('precision-control-device').value,
        Number($('precision-control-slot').value)
      );
      status('control', 'Input code ready to copy.');
    })
  );
  listen(
    $('precision-control-import'),
    'click',
    operation('control', () => {
      const stored = profiles.importControls(
        $('precision-control-device').value,
        Number($('precision-control-slot').value),
        $('precision-control-code').value
      );
      controlSlots();
      status(
        'control',
        'Input profile imported; Apply Slot activates it.' + persistence(stored)
      );
    })
  );
  listen(
    $('precision-control-copy'),
    'click',
    operation('control', () => copyCode('control'))
  );
  listen($('precision-hitbox-family'), 'change', hitboxValues);
  for (const button of hitboxCard.querySelectorAll('[data-hitbox-angle]'))
    listen(button, 'click', () => {
      for (const other of hitboxCard.querySelectorAll('[data-hitbox-angle]'))
        other.setAttribute('aria-pressed', String(button === other));
      garageView.set(
        $('precision-hitbox-family').value,
        button.dataset.hitboxAngle
      );
      garageView.draw();
    });
  listen(
    $('precision-hitbox-apply'),
    'click',
    operation('hitbox', () =>
      applyPatch(
        {
          hitboxFamily: normalizeHitboxFamily(
            $('precision-hitbox-family').value
          ),
        },
        (patch) => applyHitbox(patch.hitboxFamily),
        'hitbox'
      )
    )
  );
  listen($('precision-hitbox-overlay'), 'change', () => {
    settings.hitboxOverlay = $('precision-hitbox-overlay').checked;
    status(
      'hitbox',
      (settings.hitboxOverlay
        ? 'Solo hitbox overlay enabled.'
        : 'Hitbox overlay hidden.') + persistence(save())
    );
  });
  function sync() {
    if (disposed) return;
    cameraSlots();
    controlSlots();
    $('precision-hitbox-family').value = normalizeHitboxFamily(
      settings.hitboxFamily
    );
    $('precision-hitbox-overlay').checked = settings.hitboxOverlay === true;
    hitboxValues();
  }
  sync();
  cameraValues();
  return {
    profiles,
    cameraView,
    garageView,
    hitboxView,
    get showHitbox() {
      return settings.hitboxOverlay === true;
    },
    draw() {
      if (disposed) return;
      cameraView.draw();
      garageView.draw();
    },
    sync,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const [node, type, fn] of listeners)
        node.removeEventListener(type, fn);
      for (const node of mounted) node.remove();
      cameraView.dispose();
      garageView.dispose();
      hitboxView?.dispose();
    },
  };
}
