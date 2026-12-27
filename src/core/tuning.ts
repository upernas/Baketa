/**
 * Lógica pura del afinador: notas, frecuencias, cents y afinaciones.
 * Afinación temperada igual: f = A4 · 2^((n − 69) / 12), con n el número MIDI.
 */

export type StringInstrument =
  | 'guitar' | 'bass' | 'ukulele' | 'violin' | 'viola' | 'cello' | 'doublebass' | 'banjo' | 'mandolin';
export type TunerInstrument = StringInstrument | 'drum' | 'chromatic';
export type Accidentals = 'sharp' | 'flat';

export const INSTRUMENT_NAMES: Record<TunerInstrument, string> = {
  chromatic: 'Cromático (cualquier nota)',
  guitar: 'Guitarra',
  bass: 'Bajo',
  ukulele: 'Ukelele',
  violin: 'Violín',
  viola: 'Viola',
  cello: 'Violonchelo',
  doublebass: 'Contrabajo',
  banjo: 'Banjo',
  mandolin: 'Mandolina',
  drum: 'Percusión (parches)',
};
export const TUNER_INSTRUMENTS = Object.keys(INSTRUMENT_NAMES) as TunerInstrument[];
export type Notation = 'latin' | 'english';

export interface TuningDef {
  id: string;
  instrument: StringInstrument;
  name: string;
  /** De la cuerda más grave a la más aguda, en notación inglesa con octava (E2, Eb2, F#3) */
  notes: string[];
}

export const TUNINGS: TuningDef[] = [
  { id: 'g-std', instrument: 'guitar', name: 'Estándar', notes: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
  { id: 'g-dropd', instrument: 'guitar', name: 'Drop D', notes: ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
  { id: 'g-half', instrument: 'guitar', name: 'Medio tono abajo', notes: ['Eb2', 'Ab2', 'Db3', 'Gb3', 'Bb3', 'Eb4'] },
  { id: 'g-full', instrument: 'guitar', name: 'Un tono abajo', notes: ['D2', 'G2', 'C3', 'F3', 'A3', 'D4'] },
  { id: 'g-dropc', instrument: 'guitar', name: 'Drop C', notes: ['C2', 'G2', 'C3', 'F3', 'A3', 'D4'] },
  { id: 'g-dadgad', instrument: 'guitar', name: 'DADGAD', notes: ['D2', 'A2', 'D3', 'G3', 'A3', 'D4'] },
  { id: 'g-openg', instrument: 'guitar', name: 'Abierta de Sol', notes: ['D2', 'G2', 'D3', 'G3', 'B3', 'D4'] },
  { id: 'g-7', instrument: 'guitar', name: '7 cuerdas', notes: ['B1', 'E2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
  { id: 'b-std', instrument: 'bass', name: 'Estándar (4 cuerdas)', notes: ['E1', 'A1', 'D2', 'G2'] },
  { id: 'b-dropd', instrument: 'bass', name: 'Drop D', notes: ['D1', 'A1', 'D2', 'G2'] },
  { id: 'b-half', instrument: 'bass', name: 'Medio tono abajo', notes: ['Eb1', 'Ab1', 'Db2', 'Gb2'] },
  { id: 'b-5', instrument: 'bass', name: '5 cuerdas', notes: ['B0', 'E1', 'A1', 'D2', 'G2'] },
  { id: 'b-6', instrument: 'bass', name: '6 cuerdas', notes: ['B0', 'E1', 'A1', 'D2', 'G2', 'C3'] },
  { id: 'u-std', instrument: 'ukulele', name: 'Estándar (Sol agudo)', notes: ['G4', 'C4', 'E4', 'A4'] },
  { id: 'u-low', instrument: 'ukulele', name: 'Sol grave', notes: ['G3', 'C4', 'E4', 'A4'] },
  { id: 'u-bar', instrument: 'ukulele', name: 'Barítono', notes: ['D3', 'G3', 'B3', 'E4'] },
  { id: 'vn-std', instrument: 'violin', name: 'Estándar', notes: ['G3', 'D4', 'A4', 'E5'] },
  { id: 'va-std', instrument: 'viola', name: 'Estándar', notes: ['C3', 'G3', 'D4', 'A4'] },
  { id: 'vc-std', instrument: 'cello', name: 'Estándar', notes: ['C2', 'G2', 'D3', 'A3'] },
  { id: 'db-std', instrument: 'doublebass', name: 'Orquesta', notes: ['E1', 'A1', 'D2', 'G2'] },
  { id: 'bj-std', instrument: 'banjo', name: '5 cuerdas, abierta de Sol', notes: ['G4', 'D3', 'G3', 'B3', 'D4'] },
  { id: 'mn-std', instrument: 'mandolin', name: 'Estándar', notes: ['G3', 'D4', 'A4', 'E5'] },
];

export const tuningsFor = (instrument: StringInstrument): TuningDef[] =>
  TUNINGS.filter((t) => t.instrument === instrument);

export const A4_MIN = 415;
export const A4_MAX = 466;

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES: Record<Notation, string[]> = {
  latin: ['Do', 'Do♯', 'Re', 'Re♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'],
  english: ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'],
};

const FLATS: Record<Notation, string[]> = {
  latin: ['Do', 'Re♭', 'Re', 'Mi♭', 'Mi', 'Fa', 'Sol♭', 'Sol', 'La♭', 'La', 'Si♭', 'Si'],
  english: ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'],
};

/** 'E2' → 40, 'Eb2' → 39, 'F#3' → 54. NaN si no es válida. */
export function parseNote(note: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(note.trim());
  if (!m) return NaN;
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return 12 * (Number(m[3]) + 1) + LETTERS[m[1]] + acc;
}

export const midiToFreq = (midi: number, a4: number): number => a4 * 2 ** ((midi - 69) / 12);

/** Número MIDI con decimales (69 = La4). */
export const freqToMidi = (freq: number, a4: number): number => 69 + 12 * Math.log2(freq / a4);

/** Nota temperada más cercana y desviación en cents (−50 a +50). */
export function nearestNote(freq: number, a4: number): { midi: number; cents: number } {
  const exact = freqToMidi(freq, a4);
  const midi = Math.round(exact);
  return { midi, cents: (exact - midi) * 100 };
}

export function noteName(midi: number, notation: Notation, acc: Accidentals = 'sharp'): { name: string; octave: number } {
  const pc = ((midi % 12) + 12) % 12;
  return { name: (acc === 'flat' ? FLATS : NAMES)[notation][pc], octave: Math.floor(midi / 12) - 1 };
}

/**
 * Cuerda más probable para una frecuencia y su desviación en cents.
 * Se prueba también la frecuencia a una octava arriba y abajo: el micrófono del
 * móvil a menudo capta mejor el segundo armónico que la fundamental de una cuerda
 * grave, y afinar a la octava da exactamente la misma corrección en la clavija.
 */
export function matchString(freq: number, tuning: TuningDef, a4: number): { index: number; cents: number } {
  const exact = freqToMidi(freq, a4);
  let best = { index: 0, cents: Infinity, octaveShift: 99 };
  tuning.notes.forEach((n, index) => {
    const target = parseNote(n);
    for (const shift of [0, -12, 12]) {
      const cents = (exact + shift - target) * 100;
      // La octava real tiene prioridad salvo que la doblada encaje claramente mejor
      const better = Math.abs(cents) + (shift === 0 ? 0 : 25) < Math.abs(best.cents) + (best.octaveShift === 0 ? 0 : 25);
      if (better) best = { index, cents, octaveShift: shift };
    }
  });
  return { index: best.index, cents: best.cents };
}

/**
 * Desviación respecto a una cuerda fijada a mano. A más de 7 semitonos se prueba
 * la octava vecina (el móvil puede captar solo los armónicos de una cuerda grave).
 */
export function centsToString(freq: number, midi: number, a4: number): number {
  const d = freqToMidi(freq, a4) - midi;
  if (Math.abs(d) <= 7) return d * 100;
  const folded = d > 0 ? d - 12 : d + 12;
  return (Math.abs(folded) < Math.abs(d) ? folded : d) * 100;
}
