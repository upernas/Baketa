import type { Controller } from '../app/controller';
import { KITS } from '../audio/kits';
import type { KitChoice } from '../core/types';
import { select } from './dom';

/** Elección de batería. Es un ajuste único: vale para el beat maker y los grooves. */
export function kitSelect(app: Controller): HTMLSelectElement {
  return select<KitChoice>(
    [{ value: 'auto', label: 'Automática (según estilo)' }, ...KITS.map((k) => ({ value: k.id, label: k.name }))],
    app.store.state.settings.kit,
    (v) => app.store.update('settings', (s) => (s.settings.kit = v)),
    { 'aria-label': 'Batería', class: 'kit-select' },
  );
}
