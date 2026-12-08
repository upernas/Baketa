import { SOUND_MAP, soundLabel } from '../audio/sounds';

/**
 * Familias de instrumentos y su color. Los mismos colores se usan en el beat
 * maker, en las miniaturas de Grooves y en el visualizador, para que al tocar se
 * reconozca cada voz de un vistazo. Los valores están en styles.css (--c-*).
 */
export type Family = 'kick' | 'snare' | 'hihat' | 'cymbal' | 'tom' | 'perc';

const FAMILY: Record<string, Family> = {
  kick: 'kick',
  snare: 'snare',
  rim: 'snare',
  clap: 'snare',
  hhc: 'hihat',
  hho: 'hihat',
  hhp: 'hihat',
  ride: 'cymbal',
  rideBell: 'cymbal',
  crash: 'cymbal',
  tomH: 'tom',
  tomM: 'tom',
  tomF: 'tom',
};

export const FAMILY_NAMES: Record<Family, string> = {
  kick: 'Bombo',
  snare: 'Caja',
  hihat: 'Hi-hat',
  cymbal: 'Platos',
  tom: 'Toms',
  perc: 'Percusión',
};

export const familyOf = (id: string): Family => FAMILY[id] ?? 'perc';

/** Color CSS de un instrumento, para usar en style="--c: …" */
export const familyColor = (id: string): string => `var(--c-${familyOf(id)})`;

/** Abreviatura de dos letras (BO, CJ, HH, T1…) */
export const shortName = (id: string): string => SOUND_MAP.get(id)?.short ?? id.slice(0, 2).toUpperCase();

/** Nombre completo, con los hi-hats acortados para que quepan en escritorio */
const LONG: Record<string, string> = { hhc: 'HH cerrado', hho: 'HH abierto', hhp: 'HH pedal' };
export const longName = (id: string): string => LONG[id] ?? soundLabel(id);
