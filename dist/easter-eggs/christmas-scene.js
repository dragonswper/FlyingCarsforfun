import {ChristmasCue} from './christmas-cue.js';
const CHANNEL = 'boost-circuit.christmas.v1';

export class ChristmasScene {
  constructor({
    volume = () => 0.25,
    onOpen = () => {},
    onClose = () => {},
    root = document,
    keys = window,
    clock,
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (id) => clearTimeout(id),
  } = {}) {
    Object.assign(this, {
      root,
      keys,
      onOpen,
      onClose,
      setTimer,
      clearTimer,
      volume,
    });
    const make = (tag, text) => {
      const el = root.createElement(tag);
      if (text) el.textContent = text;
      return el;
    };
    this.dialog = make('dialog');
    this.dialog.id = 'christmas-scene';
    this.dialog.setAttribute('aria-labelledby', 'christmas-scene-title');
    const header = make('header'),
      title = make('strong', 'Christmas break');
    title.id = 'christmas-scene-title';
    this.countdown = make('span');
    this.countdown.className = 'christmas-countdown';
    this.exit = make('button', 'Exit ×');
    this.exit.type = 'button';
    this.exit.className = 'christmas-exit';
    this.exit.setAttribute(
      'aria-label',
      'Close Christmas scene and return to game'
    );
    header.append(title, this.countdown, this.exit);
    this.dialog.append(header);
    root.body.append(this.dialog);
    this.cue = new ChristmasCue({
      clock,
      setTimer,
      clearTimer,
      onOpen: () => this.open(),
      onClose: (reason) => this.hide(reason),
    });
    this.exit.onclick = () => this.close('exit');
    this.dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.close('exit');
    });
    this.dialog.addEventListener('close', () => {
      // Native close events are queued. A stale one must not dismiss a new run.
      if (!this.dialog.open) this.close('context');
    });
    this.message = (event) => {
      // The sandbox makes the child origin opaque. Validate the actual Window
      // and this run's ID, rather than accepting arbitrary cross-window events.
      if (
        !this.active ||
        !this.frame ||
        event.source !== this.frame.contentWindow ||
        event.data?.channel !== CHANNEL
      )
        return;
      if (event.data.type === 'ready') {
        this.clearTimer(this.loadTimer);
        this.loadTimer = null;
        this.startFrame();
      } else if (
        event.data.id === this.cue.id &&
        event.data.type === 'finished'
      )
        this.close('finished');
      else if (event.data.id === this.cue.id && event.data.type === 'exit')
        this.close('exit');
    };
    this.visibility = () => this.cue.check();
    this.escape = (event) => {
      if (this.active && event.code === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.close('exit');
      }
    };
    keys.addEventListener('message', this.message);
    root.addEventListener('visibilitychange', this.visibility);
    keys.addEventListener('keydown', this.escape, true);
  }
  get active() {
    return this.cue.active;
  }
  receive(message) {
    return this.cue.receive(message);
  }
  startFrame() {
    this.frame?.contentWindow?.postMessage(
      {
        channel: CHANNEL,
        type: 'start',
        id: this.cue.id,
        volume: Math.min(1, Math.max(0, Number(this.volume()) || 0)),
      },
      '*'
    );
  }
  open() {
    this.previousFocus = this.root.activeElement;
    this.frame = this.root.createElement('iframe');
    this.frame.title = 'Animated Christmas tree';
    this.frame.setAttribute('sandbox', 'allow-scripts');
    this.frame.setAttribute('allow', 'autoplay');
    this.frame.referrerPolicy = 'no-referrer';
    this.frame.src = '/easter-eggs/christmas/';
    this.frame.onload = () => this.startFrame();
    this.dialog.append(this.frame);
    try {
      this.dialog.showModal();
    } catch {
      this.close('unavailable');
      return;
    }
    this.exit.focus();
    this.onOpen();
    this.loadTimer = this.setTimer(() => this.close('unavailable'), 10000);
    this.refresh();
  }
  refresh() {
    this.cue.check();
    if (!this.active) return;
    const seconds = Math.ceil(this.cue.remaining / 1000);
    this.countdown.textContent = `Returns within ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    this.labelTimer = this.setTimer(
      () => this.refresh(),
      Math.min(1000, this.cue.remaining)
    );
  }
  close(reason = 'exit') {
    return this.cue.close(reason);
  }
  hide(reason) {
    this.clearTimer(this.labelTimer);
    this.clearTimer(this.loadTimer);
    this.labelTimer = this.loadTimer = null;
    this.frame?.contentWindow?.postMessage(
      {channel: CHANNEL, type: 'stop', id: this.cue.id},
      '*'
    );
    this.frame?.remove();
    this.frame = null;
    if (this.dialog.open) this.dialog.close();
    this.onClose(reason);
    if (
      !['context', 'dispose'].includes(reason) &&
      !this.root.querySelector('dialog[open]')
    ) {
      const target =
        this.previousFocus?.isConnected &&
        this.previousFocus.getClientRects().length
          ? this.previousFocus
          : this.root.getElementById('arena');
      target?.focus();
    }
  }
  dispose() {
    this.cue.dispose();
    this.keys.removeEventListener('message', this.message);
    this.root.removeEventListener('visibilitychange', this.visibility);
    this.keys.removeEventListener('keydown', this.escape, true);
    this.dialog.remove();
  }
}
