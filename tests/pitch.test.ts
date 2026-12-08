import { describe, expect, it } from 'vitest';
import { MIN_RMS, PitchAnalyzer, RANGES, windowFor } from '../src/audio/pitch';
import { freqToMidi, matchString, midiToFreq, tuningsFor } from '../src/core/tuning';

const SR = 48000;

/** Cuerda pulsada sintética: armónicos con amplitud 1/k, ligera inharmonicidad y caída. */
function pluck(f0: number, n: number, opts: { fundamental?: number; offset?: number; inharm?: number } = {}): Float32Array {
  const out = new Float32Array(n);
  const B = opts.inharm ?? 0.00008;
  const start = opts.offset ?? 2000;
  for (let k = 1; k <= 12; k++) {
    const fk = k * f0 * Math.sqrt(1 + B * k * k);
    if (fk > SR / 2.2) break;
    const amp = (k === 1 ? opts.fundamental ?? 1 : 1) / k;
    for (let i = 0; i < n; i++) {
      const t = (start + i) / SR;
      out[i] += 0.25 * amp * Math.exp(-t * (1.2 + 0.4 * k)) * Math.sin(2 * Math.PI * fk * t + k);
    }
  }
  return out;
}

const cents = (measured: number, target: number) => 1200 * Math.log2(measured / target);

describe('detección de tono', () => {
  it('las seis cuerdas de la guitarra, con error por debajo de 1 cent', () => {
    const a = new PitchAnalyzer(windowFor('guitar'));
    for (const midi of [40, 45, 50, 55, 59, 64]) {
      const target = midiToFreq(midi, 440);
      const r = a.analyze(pluck(target, a.size, { inharm: 0 }), SR, RANGES.guitar);
      expect(r, `midi ${midi}`).not.toBeNull();
      expect(Math.abs(cents(r!.freq, target)), `midi ${midi}`).toBeLessThan(1);
    }
  });

  // Con la inharmonicidad típica de una cuerda de acero los armónicos salen algo
  // estirados y la lectura sube unos 3 cents en el Mi grave (medido: 3,1). Por
  // debajo del umbral audible (~5 cents), igual que en un afinador comercial.
  it('una cuerda real (algo inarmónica) sigue dentro de ±4 cents', () => {
    const a = new PitchAnalyzer(windowFor('guitar'));
    for (const midi of [40, 52, 64]) {
      const target = midiToFreq(midi, 440);
      const r = a.analyze(pluck(target, a.size), SR, RANGES.guitar);
      expect(Math.abs(cents(r!.freq, target)), `midi ${midi}`).toBeLessThan(4);
    }
  });

  it('el bajo: Mi1 (41,2 Hz) y Si0 (30,9 Hz) con ventana de 8192 muestras', () => {
    const a = new PitchAnalyzer(windowFor('bass'));
    for (const midi of [23, 28, 33, 38, 43]) {
      const target = midiToFreq(midi, 440);
      const r = a.analyze(pluck(target, a.size, { inharm: 0 }), SR, RANGES.bass);
      expect(r, `midi ${midi}`).not.toBeNull();
      expect(Math.abs(cents(r!.freq, target)), `midi ${midi}`).toBeLessThan(1);
    }
  });

  it('bajo con la fundamental débil (micrófono de móvil): se asigna igualmente a su cuerda', () => {
    const a = new PitchAnalyzer(windowFor('bass'));
    const bass = tuningsFor('bass')[0];
    const target = midiToFreq(28, 440) * 2 ** (-15 / 1200); // Mi1 15 cents bajo
    const r = a.analyze(pluck(target, a.size, { fundamental: 0.08, inharm: 0 }), SR, RANGES.bass);
    expect(r).not.toBeNull();
    const m = matchString(r!.freq, bass, 440);
    expect(m.index).toBe(0);
    expect(m.cents).toBeCloseTo(-15, 0);
  });

  it('ignora el silencio y el ruido', () => {
    const a = new PitchAnalyzer(windowFor('guitar'));
    expect(a.analyze(new Float32Array(a.size), SR, RANGES.guitar)).toBeNull();
    let seed = 1;
    const noise = new Float32Array(a.size).map(() => {
      seed = (seed * 16807) % 2147483647;
      return (seed / 2147483647 - 0.5) * 0.2;
    });
    expect(noise.some((v) => Math.abs(v) > MIN_RMS)).toBe(true);
    expect(a.analyze(noise, SR, RANGES.guitar)).toBeNull();
  });

  it('modo cromático: cualquier nota entre 30 Hz y 4 kHz', () => {
    const a = new PitchAnalyzer(windowFor('chromatic'));
    for (const midi of [36, 60, 72, 96]) {
      const target = midiToFreq(midi, 442);
      const r = a.analyze(pluck(target, a.size, { inharm: 0 }), SR, RANGES.chromatic);
      expect(Math.round(freqToMidi(r!.freq, 442)), `midi ${midi}`).toBe(midi);
    }
  });
});
