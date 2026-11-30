export const CHRISTMAS_LIMIT_MS = 120000;
export const isChristmasMessage = (value) =>
  typeof value === 'string' && value.trim().toLowerCase() === 'christmas';

// Live chat cues only. Chat snapshots/history must never call receive().
export class ChristmasCue {
  constructor({
    clock = () => performance.now(),
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (id) => clearTimeout(id),
    onOpen = () => {},
    onClose = () => {},
    makeId = () => crypto.randomUUID(),
  } = {}) {
    Object.assign(this, {clock, setTimer, clearTimer, onOpen, onClose, makeId});
    this.active = false;
    this.cooldownUntil = 0;
    this.deadline = 0;
    this.id = '';
    this.timer = null;
  }
  receive(message) {
    const now = this.clock();
    if (
      !isChristmasMessage(message?.text) ||
      this.active ||
      this.disposed ||
      now < this.cooldownUntil
    )
      return false;
    this.id = this.makeId();
    this.active = true;
    this.deadline = now + CHRISTMAS_LIMIT_MS;
    // Closing early is a local opt-out for this window. Repeat messages don't
    // reset the deadline or immediately force the scene back onto that player.
    this.cooldownUntil = this.deadline;
    this.timer = this.setTimer(() => this.check(), CHRISTMAS_LIMIT_MS);
    this.timer?.unref?.();
    this.onOpen();
    return true;
  }
  check() {
    if (this.active && this.clock() >= this.deadline) this.close('timeout');
  }
  close(reason = 'exit') {
    if (!this.active) return false;
    this.clearTimer(this.timer);
    this.timer = null;
    this.active = false;
    this.deadline = 0;
    this.onClose(reason);
    return true;
  }
  get remaining() {
    return this.active ? Math.max(0, this.deadline - this.clock()) : 0;
  }
  dispose() {
    this.disposed = true;
    this.close('dispose');
  }
}
