import type { KitChoice, KitId } from '../core/types';

/** Baterías disponibles. Los archivos están en public/kits/ (los genera scripts/build-kits.py). */
export const KITS: { id: KitId; name: string; about: string }[] = [
  { id: 'rock', name: 'Rock', about: 'batería grande y contundente' },
  { id: 'vintage', name: 'Años 70', about: 'seca y cálida, para funk, soul y blues' },
  { id: 'jazz', name: 'Jazz', about: 'abierta y con resonancia' },
  { id: 'brush', name: 'Escobillas', about: 'suave, para baladas y jazz lento' },
  { id: '808', name: 'Electrónica 808', about: 'tipo caja de ritmos de los 80: hip-hop y trap' },
  { id: '909', name: 'Electrónica 909', about: 'bombo con pegada: house y techno' },
  { id: 'synth', name: 'Sintetizada básica', about: 'los sonidos simples de siempre, sin descargas' },
];

const NAMES = new Map(KITS.map((k) => [k.id, k.name]));
export const kitName = (id: KitId): string => NAMES.get(id) ?? id;

const STYLE_KIT: Record<string, KitId> = {
  Rock: 'rock',
  Metal: 'rock',
  Funk: 'vintage',
  Clásicos: 'vintage',
  Blues: 'vintage',
  Reggae: 'vintage',
  Jazz: 'jazz',
  Brasil: 'jazz',
  Latin: 'jazz',
  Salsa: 'jazz',
  'Electrónica y urbano': '808',
  Irregulares: 'rock',
  Otros: 'rock',
};

/** Batería que pide un groove en modo automático. */
export const kitFor = (g: { kit?: KitId; style: string }): KitId => g.kit ?? STYLE_KIT[g.style] ?? 'rock';

export const resolveKit = (choice: KitChoice, g: { kit?: KitId; style: string }): KitId => (choice === 'auto' ? kitFor(g) : choice);

/** Posición en el estéreo, vista desde el batería. */
export const PAN: Record<string, number> = {
  hhc: -0.3, hho: -0.3, hhp: -0.3, crash: -0.35, ride: 0.35, rideBell: 0.35,
  tomH: -0.18, tomM: 0.08, tomF: 0.35, cowbell: 0.15, clave: -0.2, congaH: 0.2, congaL: 0.35, shaker: 0.3,
};
