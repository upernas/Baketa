import { describe, expect, it } from 'vitest';
import { DRUM_RANGE, analyzeHit, findOnset } from '../src/audio/drumPitch';

const SR = 48000;

/**
 * Golpe sintético de membrana: modos de una membrana circular ideal (1; 1,593;
 * 2,135; 2,295 veces la fundamental), con caída rápida y un ataque de ruido.
 */
function hit(f0: number, opts: { at?: number; len?: number; modes?: number[]; noise?: number } = {}): Float32Array {
  const len = opts.len ?? 32768;
  const at = opts.at ?? 6000;
  const out = new Float32Array(len);
  const ratios = [1, 1.593, 2.135, 2.295];
  const amps = opts.modes ?? [1, 0.55, 0.35, 0.25];
  let seed = 3;
  for (let i = at; i < len; i++) {
    const t = (i - at) / SR;
    let v = 0;
    ratios.forEach((r, k) => (v += amps[k] * Math.exp(-t * (7 + 5 * k)) * Math.sin(2 * Math.PI * f0 * r * t)));
    if (t < 0.012) {
      seed = (seed * 16807) % 2147483647;
      v += (opts.noise ?? 0.6) * (seed / 2147483647 - 0.5) * (1 - t / 0.012);
    }
    out[i] = 0.3 * v;
  }
  return out;
}

describe('afinador de percusión', () => {
  it('encuentra el instante del golpe', () => {
    const at = 9000;
    const i = findOnset(hit(150, { at }), SR);
    expect(Math.abs(i - at)).toBeLessThan(SR * 0.006);
    expect(findOnset(new Float32Array(32768), SR)).toBe(-1);
  });

  it('mide el tono dominante de bombo, toms y caja con error menor de 1 Hz', () => {
    for (const f of [52, 68, 95, 140, 196, 330, 520, 780]) {
      const buf = hit(f);
      const r = analyzeHit(buf, SR, findOnset(buf, SR));
      expect(r, `${f} Hz`).not.toBeNull();
      expect(Math.abs(r!.freq - f), `${f} Hz → ${r!.freq.toFixed(2)}`).toBeLessThan(1);
    }
  });

  it('distingue tensores que difieren 2 Hz', () => {
    const a = analyzeHit(hit(200), SR, findOnset(hit(200), SR))!;
    const b = analyzeHit(hit(202), SR, findOnset(hit(202), SR))!;
    expect(b.freq - a.freq).toBeGreaterThan(1.5);
    expect(b.freq - a.freq).toBeLessThan(2.5);
  });

  it('con referencia sigue el mismo modo aunque otro suene más fuerte', () => {
    const buf = hit(180, { modes: [0.12, 1, 0.3, 0.2] });
    const at = findOnset(buf, SR);
    expect(Math.abs(analyzeHit(buf, SR, at)!.freq - 180 * 1.593)).toBeLessThan(1.5);
    expect(Math.abs(analyzeHit(buf, SR, at, 178)!.freq - 180)).toBeLessThan(1.5);
    expect(Math.abs(analyzeHit(buf, SR, at, 290)!.freq - 180 * 1.593)).toBeLessThan(1.5);
  });

  it('ignora ruido sin tono', () => {
    let seed = 7;
    const noise = new Float32Array(32768).map((_, i) => {
      seed = (seed * 16807) % 2147483647;
      return i > 6000 ? (seed / 2147483647 - 0.5) * 0.4 * Math.exp(-(i - 6000) / 4000) : 0;
    });
    const onset = findOnset(noise, SR);
    expect(onset).toBeGreaterThan(0);
    expect(analyzeHit(noise, SR, onset)).toBeNull();
  });

  it('rango de trabajo', () => {
    expect(DRUM_RANGE.min).toBeLessThanOrEqual(35);
    expect(DRUM_RANGE.max).toBeGreaterThanOrEqual(1000);
  });
});
