/**
 * Convierte lecturas sueltas en una nota estable: exige varias lecturas seguidas
 * para fijar o cambiar de nota (descarta ruidos y saltos de octava) y mantiene
 * la última unos segundos cuando el sonido se apaga, para ver el resultado.
 */
export type TrackState = 'idle' | 'live' | 'held';

const SAME = 70 / 1200; // en octavas: dentro de esto es la misma nota
const NEED_START = 2;
const NEED_CHANGE = 3;
const NEED_OCTAVE = 7;
const LIVE_GAP_MS = 250;

export class PitchTracker {
  private recent: number[] = [];
  private cand: number[] = [];
  private lastGood = -1e9;
  private shown: number | null = null;

  constructor(private readonly holdMs = 5000) {}

  reset(): void {
    this.recent = [];
    this.cand = [];
    this.shown = null;
    this.lastGood = -1e9;
  }

  /** Nueva lectura (Hz) o null si no se oye nada claro. */
  push(freq: number | null, now: number): { state: TrackState; freq: number | null; onset: boolean } {
    let onset = false;
    if (freq !== null) {
      const v = Math.log2(freq);
      const sounding = this.recent.length > 0 && now - this.lastGood < LIVE_GAP_MS * 2;
      const ref = this.recent.length ? median(this.recent) : null;
      if (sounding && ref !== null && Math.abs(v - ref) < SAME) {
        this.recent.push(v);
        if (this.recent.length > 7) this.recent.shift();
        this.cand = [];
        this.lastGood = now;
      } else {
        if (this.cand.length && Math.abs(v - median(this.cand)) > SAME) this.cand = [];
        this.cand.push(v);
        const jump = ref === null ? 0 : Math.abs(v - ref);
        const octave = sounding && Math.abs(jump - Math.round(jump)) < SAME && Math.round(jump) >= 1;
        const need = !sounding ? NEED_START : octave ? NEED_OCTAVE : NEED_CHANGE;
        if (this.cand.length >= need) {
          this.recent = this.cand.slice(-7);
          this.cand = [];
          this.lastGood = now;
          this.shown = null;
          onset = true;
        }
      }
      if (this.recent.length && this.lastGood === now) {
        const m = median(this.recent);
        this.shown = this.shown === null ? m : this.shown + (m - this.shown) * 0.45;
      }
    }
    const age = now - this.lastGood;
    if (this.shown === null || age > this.holdMs) {
      if (this.shown !== null) this.reset();
      return { state: 'idle', freq: null, onset: false };
    }
    return { state: age < LIVE_GAP_MS ? 'live' : 'held', freq: 2 ** this.shown, onset };
  }
}

function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
