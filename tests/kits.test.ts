import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KITS, kitFor, resolveKit } from '../src/audio/kits';
import { hydrate } from '../src/core/store';
import { BUILTIN_GROOVES, STYLES } from '../src/data/grooves';

const man = (id: string) => JSON.parse(readFileSync(`public/kits/${id}/kit.json`, 'utf8')) as Record<string, Record<string, [string, number][]>>;

describe('baterías', () => {
  it('todos los archivos que citan los índices existen', () => {
    for (const id of [...KITS.map((k) => k.id).filter((k) => k !== 'synth'), 'perc'])
      for (const layers of Object.values(man(id)))
        for (const takes of Object.values(layers)) for (const [f, g] of takes) {
          expect(existsSync(`public/kits/${id}/${f}`), `${id}/${f}`).toBe(true);
          expect(g).toBeGreaterThan(0);
        }
  });

  it('cada groove incluido tiene grabados los instrumentos que usa en su batería', () => {
    const perc = man('perc');
    for (const g of BUILTIN_GROOVES) {
      const kit = man(kitFor(g));
      for (const [inst, t] of Object.entries(g.pattern.tracks)) {
        if (!t.some((l) => l > 0) || inst === 'woodblock') continue;
        expect(!!(kit[inst] ?? perc[inst] ?? (inst === 'tomM' && kit.tomH)), `${g.name}: ${inst}`).toBe(true);
      }
    }
  });

  it('automática según el estilo, o la elegida', () => {
    expect(STYLES.every((s) => kitFor({ style: s }) !== undefined)).toBe(true);
    expect(resolveKit('auto', { style: 'Jazz' })).toBe('jazz');
    expect(resolveKit('auto', { style: 'Mis grooves', kit: '909' })).toBe('909');
    expect(resolveKit('808', { style: 'Jazz' })).toBe('808');
  });

  it('los datos guardados con la versión anterior pasan a automática', () => {
    expect(hydrate({ settings: { kit: 'acoustic' } }).settings.kit).toBe('auto');
    expect(hydrate({ settings: { kit: 'synth' } }).settings.kit).toBe('synth');
    expect(hydrate({ tuner: { instrument: 'bass', tuning: { bass: 'b-5', guitar: 'x' } } }).tuner).toMatchObject({ instrument: 'bass', tuning: { bass: 'b-5' }, sensitivity: 'medium' });
  });
});
