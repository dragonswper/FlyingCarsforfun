const ACTIVE = new Set([
  'searching',
  'connecting',
  'checking',
  'preparing',
  'starting',
]);
// Search keeps its own authenticated session; this panel only presents local
// practice and asks the application to change views, cancel, or show details.
export class QueuePracticeUI {
  constructor({enter, cancel, details}, root = document) {
    this.root = root;
    this.enter = enter;
    this.onField = false;
    this.state = {phase: 'idle'};
    this.button = root.createElement('button');
    this.button.type = 'button';
    this.button.id = 'queue-warmup';
    this.button.className = 'secondary';
    this.button.textContent = 'FREE PLAY WHILE SEARCHING';
    this.button.hidden = true;
    root
      .getElementById('matchmaking-dialog')
      .querySelector('.dialog-actions')
      .prepend(this.button);
    this.button.addEventListener('click', () => {
      if (ACTIVE.has(this.state.phase) && !this.button.disabled) enter();
    });
    this.panel = root.createElement('section');
    this.panel.id = 'queue-practice-banner';
    this.panel.className = 'queue-practice-banner';
    this.panel.hidden = true;
    const status = root.createElement('span');
    status.id = 'queue-practice-status';
    status.setAttribute('role', 'status');
    const controls = root.createElement('div');
    for (const [text, id, action] of [
      ['SEARCH DETAILS', 'queue-practice-details', details],
      ['CANCEL SEARCH', 'queue-practice-cancel', cancel],
    ]) {
      const button = root.createElement('button');
      button.type = 'button';
      button.id = id;
      button.textContent = text;
      button.addEventListener('click', action);
      controls.append(button);
    }
    this.panel.append(status, controls);
    root.getElementById('hud').append(this.panel);
    this.label = status;
  }
  render(state = this.state, onField = this.onField) {
    this.state = state;
    this.onField = onField;
    const active = ACTIVE.has(state.phase),
      finding = ['searching', 'connecting', 'checking'].includes(state.phase);
    this.button.hidden = !active || onField;
    this.button.disabled = !finding;
    this.panel.hidden = !onField || !active;
    this.label.textContent = finding
      ? `LOCAL FREE PLAY · SEARCHING${Number.isFinite(state.remaining) ? ' · ' + state.remaining + 's' : ''}`
      : 'MATCH FOUND · PREPARING YOUR FIELD…';
  }
  hide() {
    this.render({phase: 'idle'}, false);
  }
  dispose() {
    this.button.remove();
    this.panel.remove();
  }
}
