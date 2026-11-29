// A fixed-size history of actual intervals between draws, not simulation dt.
// Reporting a clipped animation dt would hide the very stalls being measured.
export class FrameTimings {
  constructor(capacity = 120) {
    this.values = new Float64Array(capacity);
    this.reset();
  }
  reset() {
    this.count = 0;
    this.cursor = 0;
  }
  observe(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    this.values[this.cursor] = seconds * 1000;
    this.cursor = (this.cursor + 1) % this.values.length;
    this.count = Math.min(this.count + 1, this.values.length);
  }
  snapshot() {
    if (!this.count) return {samples: 0, meanMs: null, p95Ms: null};
    const sorted = this.values.slice(0, this.count).sort();
    let total = 0;
    for (const value of sorted) total += value;
    return {
      samples: this.count,
      meanMs: total / this.count,
      p95Ms: sorted[Math.max(0, Math.ceil(this.count * 0.95) - 1)],
    };
  }
}
