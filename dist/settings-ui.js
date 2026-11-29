import {setupSettingsNavigation} from './settings/navigation.js';
import {
  GRAPHICS_PRESETS,
  graphicsPreset,
  currentGraphicsPreset,
} from './settings/graphics-presets.js';
import {CARTOON_FIELDS} from './graphics/cartoon-presets.js';
import {renderingPreferences, RENDER_FIELDS} from './render-settings.js';
import {
  CAMERA_FIELDS,
  CONTROL_FIELDS,
  CAMERA_DEFAULTS,
  CONTROL_DEFAULTS,
  DEFAULT_BINDINGS,
  BINDING_LABELS,
  normalizeCamera,
  normalizeControls,
  normalizeBindings,
  bindingCodes,
  bindingName,
  bindingConflict,
  validBinding,
} from './preferences.js';
const node = (id) => document.getElementById(id);
export function setupSettings(
  settings,
  {save, apply, mobile = false, readPerformance = () => null}
) {
  const ranges = [],
    buttons = new Map();
  let capture = null;
  const status = (message) => {
    node('settings-status').textContent = message;
  };
  function persist(message) {
    status(
      save() === false
        ? 'Applied for this visit. Browser storage is unavailable.'
        : message
    );
  }
  const presetButtons = [
    ...document.querySelectorAll('[data-graphics-preset]'),
  ];
  function syncGraphics() {
    const selected = currentGraphicsPreset(settings, {mobile});
    for (const button of presetButtons) {
      const active = button.dataset.graphicsPreset === selected;
      button.setAttribute('aria-pressed', String(active));
    }
    node('graphics-preset-status').textContent =
      selected !== 'custom'
        ? GRAPHICS_PRESETS[selected].label +
          ' setup · individual controls below'
        : 'Custom setup · your individual graphics choices';
  }
  for (const button of presetButtons)
    button.addEventListener('click', () => {
      const preset = graphicsPreset(button.dataset.graphicsPreset, settings, {
        mobile,
      });
      settings.quality = preset.quality;
      settings.rendering = preset.rendering;
      node('quality').value = settings.quality;
      apply('graphics');
      sync();
      persist(
        GRAPHICS_PRESETS[button.dataset.graphicsPreset].label +
          ' graphics applied and saved.'
      );
      updatePerformance();
    });
  node('settings-dialog').addEventListener('change', syncGraphics);
  node('settings-dialog').addEventListener('input', syncGraphics);
  function updatePerformance() {
    if (!node('settings-dialog').open || node('panel-display').hidden) return;
    const info = readPerformance();
    if (!info) return;
    const history = info.framePacing,
      recent = history?.samples > 0;
    const set = (id, value) => {
      if (node(id).textContent !== value) node(id).textContent = value;
    };
    set(
      'video-perf-fps',
      String(
        recent ? Math.round(1000 / history.meanMs) : Math.round(info.fps || 0)
      )
    );
    set('video-perf-frame', recent ? history.meanMs.toFixed(1) + ' ms' : '—');
    set('video-perf-p95', recent ? history.p95Ms.toFixed(1) + ' ms' : '—');
    set(
      'video-perf-resolution',
      info.resolution
        ? info.resolution.width + ' × ' + info.resolution.height
        : '—'
    );
    set('video-perf-calls', String(info.drawCalls ?? '—'));
    set('video-perf-detail', (info.tier || 'auto').toUpperCase());
    set(
      'video-performance-note',
      recent
        ? 'Recent gameplay timings. Menus are capped at 30 FPS to leave your device some headroom.'
        : 'Menu preview · capped at 30 FPS. Play a few seconds to record gameplay frame times.'
    );
  }
  function buildRanges(container, fields, group) {
    for (const field of fields) {
      const label = document.createElement('label'),
        title = document.createElement('span'),
        output = document.createElement('output'),
        input = document.createElement('input');
      label.className = 'range-setting';
      title.textContent = field.label;
      input.type = 'range';
      input.id = group + '-' + field.key;
      input.min = field.min;
      input.max = field.max;
      input.step = field.step;
      output.setAttribute('for', input.id);
      label.htmlFor = input.id;
      label.append(title, output, input);
      container.append(label);
      ranges.push({input, output, field, group});
      input.addEventListener('input', () => {
        settings[group][field.key] = Number(input.value);
        apply(group);
        refreshRanges();
      });
      input.addEventListener('change', () => {
        persist('Settings saved.');
      });
    }
  }
  buildRanges(node('camera-ranges'), CAMERA_FIELDS, 'camera');
  buildRanges(node('control-ranges'), CONTROL_FIELDS, 'controls');
  buildRanges(node('rendering-ranges'), RENDER_FIELDS, 'rendering');
  buildRanges(node('cartoon-ranges'), CARTOON_FIELDS, 'rendering');
  const lookStyle = node('camera-look-style');
  lookStyle.addEventListener('change', () => {
    settings.camera = normalizeCamera({
      ...settings.camera,
      lookStyle: lookStyle.value,
    });
    apply('camera');
    persist('Camera look mode saved.');
  });
  function refreshRanges() {
    for (const {input, output, field, group} of ranges) {
      input.value = settings[group][field.key];
      output.value =
        (field.step < 1 ? Number(input.value).toFixed(2) : input.value) +
        (field.unit ? ' ' + field.unit : '');
      input.setAttribute('aria-valuetext', output.value);
    }
  }
  function refreshBindings() {
    node('camera-recenter-key').textContent = bindingName(
      settings.bindings.recenter
    );
    for (const [action, button] of buttons) {
      button.textContent = bindingName(settings.bindings[action]);
      button.setAttribute(
        'aria-label',
        BINDING_LABELS[action] +
          ': ' +
          bindingName(settings.bindings[action]) +
          '. Change binding.'
      );
    }
    const list = node('controls-bindings');
    list.replaceChildren();
    for (const [action, label] of Object.entries(BINDING_LABELS)) {
      const row = document.createElement('div'),
        key = document.createElement('kbd'),
        description = document.createElement('span');
      key.textContent = bindingCodes(settings.bindings, action)
        .map(bindingName)
        .join(' / ');
      description.textContent = label;
      row.append(key, description);
      list.append(row);
    }
    const hint = document.querySelector('.controls-hint');
    if (hint)
      hint.textContent = `${bindingName(settings.bindings.jump)} JUMP  ·  ${bindingName(settings.bindings.boost)} BOOST  ·  ${bindingName(settings.bindings.drift)} SLIDE`;
    for (const [id, action] of [
      ['reset-key', 'reset'],
      ['next-key', 'next'],
      ['scoreboard-key', 'scoreboard'],
    ])
      node(id).textContent = bindingName(settings.bindings[action]);
  }
  function cancelCapture() {
    capture = null;
    node('binding-capture').hidden = true;
  }
  function commitBinding(code) {
    if (!capture) return;
    if (!validBinding(code)) {
      node('binding-capture-message').textContent =
        'That key is reserved. Choose a different key, or Escape to cancel.';
      return;
    }
    const conflict = bindingConflict(settings.bindings, capture, code);
    if (conflict) {
      node('binding-capture-message').textContent =
        `Already used for ${BINDING_LABELS[conflict].toLowerCase()}. Choose another input.`;
      return;
    }
    const action = capture;
    settings.bindings = {...settings.bindings, [action]: code};
    cancelCapture();
    apply('controls');
    refreshBindings();
    buttons.get(action).focus();
    persist(BINDING_LABELS[action] + ' set to ' + bindingName(code) + '.');
  }
  for (const [action, label] of Object.entries(BINDING_LABELS)) {
    const row = document.createElement('div'),
      text = document.createElement('span'),
      button = document.createElement('button');
    row.className = 'keybind-row';
    text.textContent = label;
    button.type = 'button';
    button.className = 'bind-button';
    buttons.set(action, button);
    row.append(text, button);
    node('keybind-list').append(row);
    button.addEventListener('click', () => {
      capture = action;
      node('binding-capture').hidden = false;
      node('binding-capture-label').textContent = label;
      node('binding-capture-message').textContent =
        'Press a key or mouse button. Escape cancels.';
      node('cancel-binding').focus();
      node('binding-capture-label').scrollIntoView?.({block: 'center'});
    });
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (!capture) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (
        e.code === 'Escape' ||
        (e.code === 'Enter' && e.target === node('cancel-binding'))
      )
        cancelCapture();
      else if (!e.repeat) commitBinding(e.code);
    },
    true
  );
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (!capture || e.target === node('cancel-binding')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      commitBinding('Mouse' + e.button);
    },
    true
  );
  node('binding-capture').addEventListener('contextmenu', (e) =>
    e.preventDefault()
  );
  node('cancel-binding').addEventListener('click', cancelCapture);
  node('settings-dialog').addEventListener('close', cancelCapture);
  setupSettingsNavigation({
    onSelect: () => {
      cancelCapture();
      updatePerformance();
    },
  });
  node('reset-camera').addEventListener('click', () => {
    settings.camera = normalizeCamera(CAMERA_DEFAULTS);
    lookStyle.value = settings.camera.lookStyle;
    apply('camera');
    refreshRanges();
    persist('Camera defaults restored.');
  });
  node('reset-controls').addEventListener('click', () => {
    settings.controls = normalizeControls(CONTROL_DEFAULTS);
    settings.bindings = normalizeBindings(DEFAULT_BINDINGS);
    node('invert-pitch').checked = false;
    apply('controls');
    refreshRanges();
    refreshBindings();
    persist('Controls restored.');
  });
  node('invert-pitch').addEventListener('change', () => {
    settings.controls.invertPitch = node('invert-pitch').checked;
    apply('controls');
    persist('Controls saved.');
  });
  for (const key of [
    'shadows',
    'lighting',
    'grass',
    'frameLimit',
    'motion',
    'cartoon',
    'cartoonQuality',
  ])
    node('render-' + key).addEventListener('change', () => {
      settings.rendering = renderingPreferences({
        ...settings.rendering,
        [key]: node('render-' + key).value,
      });
      apply('rendering');
      persist('Rendering details saved.');
    });
  node('reset-rendering').addEventListener('click', () => {
    settings.rendering = renderingPreferences();
    apply('rendering');
    sync();
    persist('Rendering details restored.');
  });
  const volume = node('master-volume');
  volume.addEventListener('input', () => {
    settings.volume = Number(volume.value);
    node('volume-value').value = volume.value + '%';
    apply('audio');
  });
  volume.addEventListener('change', () => {
    persist('Volume saved.');
  });
  const audioRanges = [
    ['engine', 'engineVolume'],
    ['effects', 'effectsVolume'],
  ];
  for (const [id, field] of audioRanges) {
    const input = node(id + '-volume');
    input.addEventListener('input', () => {
      settings[field] = Number(input.value);
      node(id + '-volume-value').value = input.value + '%';
      apply('audio');
    });
    input.addEventListener('change', () => {
      persist('Audio balance saved.');
    });
  }
  node('engine-style').addEventListener('change', () => {
    settings.engineStyle = node('engine-style').value;
    apply('audio');
    persist('Engine sound saved.');
  });
  node('audio-preview').addEventListener('click', () => {
    if (!settings.sound) {
      status('Enable Sound Effects to preview the engine.');
      return;
    }
    apply('audio-preview');
    status('Previewing engine…');
  });
  const scale = node('hud-scale');
  scale.addEventListener('input', () => {
    settings.interface.scale = Number(scale.value);
    node('hud-scale-value').value = scale.value + '%';
    apply('interface');
  });
  scale.addEventListener('change', () => {
    persist('Interface scale saved.');
  });
  for (const [id, field] of [
    ['nameplates-toggle', 'nameplates'],
    ['speed-toggle', 'speed'],
  ])
    node(id).addEventListener('change', () => {
      settings.interface[field] = node(id).checked;
      apply('interface');
      persist('Interface settings saved.');
    });
  function sync() {
    syncGraphics();
    for (const key of [
      'shadows',
      'lighting',
      'grass',
      'frameLimit',
      'motion',
      'cartoon',
      'cartoonQuality',
    ])
      node('render-' + key).value = settings.rendering[key];
    refreshRanges();
    refreshBindings();
    lookStyle.value = settings.camera.lookStyle;
    node('invert-pitch').checked = settings.controls.invertPitch;
    volume.value = settings.volume;
    node('volume-value').value = settings.volume + '%';
    for (const [id, field] of audioRanges) {
      node(id + '-volume').value = settings[field];
      node(id + '-volume-value').value = settings[field] + '%';
    }
    node('engine-style').value = settings.engineStyle;
    scale.value = settings.interface.scale;
    node('hud-scale-value').value = scale.value + '%';
    node('nameplates-toggle').checked = settings.interface.nameplates;
    node('speed-toggle').checked = settings.interface.speed;
  }
  sync();
  return {sync, cancelCapture, syncGraphics, updatePerformance};
}
