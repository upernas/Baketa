import { describe, expect, it } from 'vitest';
import {
  TUNINGS, ReadingSmoother, freqToMidi, matchString, midiToFreq, nearestNote, noteName, parseNote, tuningsFor,
} from '../src/core/tuning';

describe('notas y frecuencias', () => {
  it('convierte nota ↔ MIDI ↔ Hz con La 440', () => {
    expect(parseNote('A4')).toBe(69);
    expect(parseNote('E2')).toBe(40);
    expect(parseNote('E1')).toBe(28);
    expect(parseNote('B0')).toBe(23);
    expect(parseNote('Eb2')).toBe(39);
    expect(parseNote('F#3')).toBe(54);
    expect(midiToFreq(69, 440)).toBeCloseTo(440, 9);
    expect(midiToFreq(40, 440)).toBeCloseTo(82.4069, 3);
    expect(midiToFreq(28, 440)).toBeCloseTo(41.2034, 3);
    expect(freqToMidi(110, 440)).toBeCloseTo(45, 9);
  });

  it('respeta una referencia distinta de 440 Hz', () => {
    expect(midiToFreq(69, 442)).toBe(442);
    expect(nearestNote(442, 442)).toEqual({ midi: 69, cents: 0 });
  });

  it('calcula los cents respecto a la nota más cercana', () => {
    const r = nearestNote(440 * 2 ** (10 / 1200), 440);
    expect(r.midi).toBe(69);
    expect(r.cents).toBeCloseTo(10, 6);
    const low = nearestNote(82.4069 * 2 ** (-30 / 1200), 440);
    expect(low.midi).toBe(40);
    expect(low.cents).toBeCloseTo(-30, 2);
  });

  it('nombra notas en Do-Re-Mi y en letras', () => {
    expect(noteName(40, 'latin')).toEqual({ name: 'Mi', octave: 2 });
    expect(noteName(61, 'latin')).toEqual({ name: 'Do♯', octave: 4 });
    expect(noteName(40, 'english')).toEqual({ name: 'E', octave: 2 });
    expect(noteName(70, 'english')).toEqual({ name: 'A♯', octave: 4 });
  });
});

describe('afinaciones', () => {
  it('todas las afinaciones tienen notas válidas, de grave a agudo', () => {
    for (const t of TUNINGS) {
      const midis = t.notes.map(parseNote);
      expect(midis.every(Number.isFinite), t.id).toBe(true);
      for (let i = 1; i < midis.length; i++) expect(midis[i], t.id).toBeGreaterThan(midis[i - 1]);
    }
    expect(new Set(TUNINGS.map((t) => t.id)).size).toBe(TUNINGS.length);
  });

  it('la estándar de guitarra es Mi La Re Sol Si Mi y la de bajo Mi La Re Sol', () => {
    expect(tuningsFor('guitar')[0].notes).toEqual(['E2', 'A2', 'D3', 'G3', 'B3', 'E4']);
    expect(tuningsFor('bass')[0].notes).toEqual(['E1', 'A1', 'D2', 'G2']);
  });

  it('elige la cuerda correcta y su desviación', () => {
    const std = tuningsFor('guitar')[0];
    const m = matchString(midiToFreq(45, 440) * 2 ** (12 / 1200), std, 440);
    expect(m.index).toBe(1);
    expect(m.cents).toBeCloseTo(12, 6);
  });

  it('un armónico a la octava se atribuye a la cuerda grave correcta', () => {
    const bass = tuningsFor('bass')[0];
    // El micrófono del móvil capta el segundo armónico de la cuarta cuerda (Mi1 → 82,4 Hz)
    const m = matchString(82.4069 * 2 ** (-8 / 1200), bass, 440);
    expect(m.index).toBe(0);
    expect(m.cents).toBeCloseTo(-8, 2);
  });
});

describe('suavizado de la lectura', () => {
  it('usa la mediana y descarta un salto aislado', () => {
    const s = new ReadingSmoother(5);
    for (const v of [40.01, 40.02, 52, 40.0, 40.03]) s.push(v);
    expect(s.value()).toBeCloseTo(40.02, 6);
  });

  it('se vacía al resetear', () => {
    const s = new ReadingSmoother(3);
    s.push(40);
    s.reset();
    expect(s.value()).toBeNull();
  });
});

import { parseTrack, trackToString } from '../src/core/patterns';
import { hydrate } from '../src/core/store';

describe('flam en el beat maker', () => {
  it('se escribe con «f» y se conserva al exportar y al cargar', () => {
    const t = parseTrack('X.f. g.x.');
    expect(t).toEqual([3, 0, 4, 0, 1, 0, 2, 0]);
    expect(trackToString(t, 8)).toBe('X.f.g.x.');
    const s = hydrate({ editor: { meter: { num: 4, den: 4 }, pattern: { stepsPerBeat: 2, bars: 1, tracks: { snare: [4, 0, 0, 0, 0, 0, 0, 0] } } } });
    expect(s.editor.pattern.tracks.snare[0]).toBe(4);
  });

  it('el metrónomo no admite flam', () => {
    const s = hydrate({ metronome: { subdivision: 1, steps: [{ level: 4 }, { level: 3 }, { level: 2 }, { level: 1 }] } });
    expect(s.metronome.steps.map((x) => x.level)).toEqual([0, 3, 2, 1]);
  });
});
