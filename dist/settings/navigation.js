const CATEGORIES = {
  camera: ['Camera', 'View, distance and ball cam.'],
  controls: ['Controls', 'Keyboard, controller and touch.'],
  interface: ['Interface', 'HUD, name and quick chat.'],
  display: ['Video', 'Performance, rendering and cartoon looks.'],
  audio: ['Audio', 'Engine, effects and music.'],
  network: ['Network', 'Region, ping and connection preferences.'],
};
const normalise = (value) =>
  String(value)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const ALIASES = {
  'camera-fov': 'fov field of view',
  'rendering-resolutionScale': 'resolution pixels sharpness',
  'render-cartoon':
    'cartoon cel toon shading 1960s 1970s 1980s 1990s 60s 70s 80s 90s filter',
  quality: 'graphics fps performance',
  'render-frameLimit': 'fps framerate frame rate limit',
  'master-volume': 'sound audio volume',
  'mobile-tuning-button':
    'mobile battery saver thumb touch steering controller prompts',
};

export function setupSettingsNavigation(
  {onSelect = () => {}},
  root = document
) {
  const dialog = root.getElementById('settings-dialog'),
    tabs = [...dialog.querySelectorAll('[data-settings-tab]')];
  const category = root.getElementById('settings-category'),
    input = root.getElementById('settings-search');
  const results = root.getElementById('settings-search-results'),
    count = root.getElementById('settings-search-count');
  const panels = tabs.map((tab) =>
    root.getElementById('panel-' + tab.dataset.settingsTab)
  );
  function clearSearch() {
    input.value = '';
    results.replaceChildren();
    results.hidden = true;
    count.textContent = '';
  }
  function selectTab(tab, focus = false) {
    tab ||= tabs[0];
    for (const button of tabs) {
      const selected = button === tab;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      root.getElementById('panel-' + button.dataset.settingsTab).hidden =
        !selected;
    }
    category.value = tab.dataset.settingsTab;
    onSelect();
    if (focus) tab.focus();
  }
  for (const tab of tabs) {
    const id = tab.dataset.settingsTab,
      [title, description] = CATEGORIES[id];
    const option = root.createElement('option');
    option.value = id;
    option.textContent = title;
    category.append(option);
    tab.title = description;
    const panel = root.getElementById('panel-' + id),
      header = root.createElement('header');
    header.className = 'settings-category-heading';
    const heading = root.createElement('h3'),
      intro = root.createElement('p');
    heading.textContent = title;
    intro.textContent = description;
    header.append(heading, intro);
    panel.prepend(header);
    tab.addEventListener('click', () => {
      clearSearch();
      selectTab(tab);
    });
    tab.addEventListener('keydown', (event) => {
      if (
        ![
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
          'Home',
          'End',
        ].includes(event.code)
      )
        return;
      event.preventDefault();
      const index = tabs.indexOf(tab);
      const next =
        event.code === 'Home'
          ? 0
          : event.code === 'End'
            ? tabs.length - 1
            : (index +
                (['ArrowRight', 'ArrowDown'].includes(event.code) ? 1 : -1) +
                tabs.length) %
              tabs.length;
      clearSearch();
      selectTab(tabs[next], true);
    });
  }
  category.addEventListener('change', () => {
    clearSearch();
    selectTab(tabs.find((tab) => tab.dataset.settingsTab === category.value));
  });
  function labelFor(control) {
    const label = control.labels?.[0] || control.closest('label');
    const named = label?.querySelector('strong,span');
    const title =
      control.getAttribute('aria-label') ||
      named?.textContent ||
      (label
        ? [...label.childNodes]
            .filter((n) => n.nodeType === 3)
            .map((n) => n.textContent)
            .join(' ')
        : control.textContent);
    return (title || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  }
  function search() {
    const query = normalise(input.value.slice(0, 120)),
      matches = [];
    if (!query) {
      clearSearch();
      return;
    }
    for (const panel of panels)
      for (const control of panel.querySelectorAll(
        'input,select,textarea,button'
      )) {
        if (
          control.disabled ||
          control.type === 'hidden' ||
          control.closest('#binding-capture')
        )
          continue;
        // A hidden category is searchable; a conditionally hidden control is not.
        let hidden = false;
        for (
          let parent = control;
          parent && parent !== panel;
          parent = parent.parentElement
        )
          if (parent.hidden) {
            hidden = true;
            break;
          }
        if (hidden) continue;
        const label = labelFor(control);
        if (!label) continue;
        const id = panel.id.slice(6),
          title = CATEGORIES[id][0];
        const haystack = normalise(
          control.id +
            ' ' +
            label +
            ' ' +
            title +
            ' ' +
            (ALIASES[control.id] || '') +
            (control.classList.contains('bind-button')
              ? ' keyboard keybind bindings'
              : '')
        );
        if (query.split(' ').every((word) => haystack.includes(word)))
          matches.push({
            control,
            label,
            id,
            title,
            rank: normalise(label).startsWith(query) ? 0 : 1,
          });
      }
    matches.sort((a, b) => a.rank - b.rank);
    results.replaceChildren();
    results.hidden = matches.length === 0;
    count.textContent = matches.length
      ? `${matches.length} setting${matches.length === 1 ? '' : 's'} found${matches.length > 8 ? '; showing first 8' : ''}.`
      : 'No settings found. Try camera, boost, graphics or volume.';
    for (const match of matches.slice(0, 8)) {
      const item = root.createElement('li'),
        button = root.createElement('button'),
        title = root.createElement('span'),
        group = root.createElement('small');
      button.type = 'button';
      title.textContent = match.label;
      group.textContent = match.title;
      button.append(title, group);
      item.append(button);
      results.append(item);
      button.addEventListener('click', () => {
        selectTab(tabs.find((tab) => tab.dataset.settingsTab === match.id));
        for (
          let parent = match.control.parentElement;
          parent && parent !== dialog;
          parent = parent.parentElement
        )
          if (parent.tagName === 'DETAILS') parent.open = true;
        clearSearch();
        match.control.scrollIntoView({block: 'center', behavior: 'auto'});
        match.control.focus({preventScroll: true});
      });
    }
  }
  input.addEventListener('input', search);
  input.addEventListener('keydown', (event) => {
    if (event.code === 'ArrowDown' && !results.hidden) {
      event.preventDefault();
      results.querySelector('button')?.focus();
    }
    if (event.code === 'Escape' && input.value) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
    }
  });
  dialog.addEventListener('close', clearSearch);
  selectTab(
    tabs.find((tab) => tab.getAttribute('aria-selected') === 'true') || tabs[0]
  );
  return {selectTab, clearSearch};
}
