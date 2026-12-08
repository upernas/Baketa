import type { Controller } from '../app/controller';
import { INSTRUMENTS, soundLabel } from '../audio/sounds';
import { countLabels, pulsesPerBar } from '../core/meter';
import type { BeatPattern, InstrumentId, Meter } from '../core/types';
import { ICONS, h, icon, segmented } from './dom';
import { familyColor, longName, shortName } from './instruments';
import { Visualizer, type VizLayer } from './viz';

const ORDER = INSTRUMENTS.map((i) => i.id);

export type StageMode = 'squares' | 'lines' | 'circle';

export const STAGE_MODES: { value: StageMode; label: string }[] = [
  { value: 'squares', label: 'Cuadrados' },
  { value: 'lines', label: 'Líneas' },
  { value: 'circle', label: 'Círculo' },
];

interface Source {
  meter: Meter;
  pattern: BeatPattern;
  /** Filas a mostrar aunque estén vacías (beat maker) */
  visible?: InstrumentId[];
  muted?: (id: InstrumentId) => boolean;
}

/**
 * Vista de solo lectura de un patrón, en cuadrados (un bloque por compás),
 * líneas o círculo. La usan el beat maker (modo «Ver») y la pantalla completa
 * de los grooves. Sigue la reproducción con tick() y frame().
 */
export class PatternStage {
  readonly el = h('div', { class: 'stage' });
  private viz: Visualizer | null = null;
  private cols = new Map<number, HTMLElement[]>();
  private blocks: HTMLElement[] = [];
  private playCol = -1;
  private playBar = -1;
  private vizIndex = new Map<InstrumentId, Map<number, number>>();
  private src: Source | null = null;

  constructor(
    public mode: StageMode = 'squares',
    private readonly onBar?: (bar: number) => void,
  ) {}

  rows(src: Source): InstrumentId[] {
    const set = new Set(src.visible ?? []);
    for (const [id, t] of Object.entries(src.pattern.tracks)) if (t.some((l) => l > 0)) set.add(id);
    const rows = ORDER.filter((id) => set.has(id));
    return rows.length ? rows : ['kick', 'snare', 'hhc'];
  }

  setMode(m: StageMode): void {
    this.mode = m;
    if (this.src) this.render(this.src);
  }

  render(src: Source): void {
    this.src = src;
    this.cols = new Map();
    this.blocks = [];
    this.playCol = -1;
    this.playBar = -1;
    this.el.className = `stage stage-${this.mode}`;
    if (this.mode === 'squares') {
      this.viz = null;
      this.renderSquares(src);
    } else {
      this.renderViz(src);
    }
  }

  private addCol(i: number, el: HTMLElement) {
    const l = this.cols.get(i);
    if (l) l.push(el);
    else this.cols.set(i, [el]);
  }

  private renderSquares(src: Source) {
    const p = src.pattern;
    const per = pulsesPerBar(src.meter) * p.stepsPerBeat;
    const labels = countLabels(src.meter, p.stepsPerBeat);
    const rows = this.rows(src);
    const stepClass = (i: number) => {
      const inBar = i % per;
      const pulse = Math.floor(inBar / p.stepsPerBeat);
      return `${inBar % p.stepsPerBeat === 0 ? ' beat-start' : ''}${pulse % 2 ? ' alt' : ''}`;
    };
    const blocks = Array.from({ length: p.bars }, (_, b) => {
      const header = h('div', { class: 'brow bhead', 'aria-hidden': 'true' }, h('div', { class: 'blabel' }, p.bars > 1 ? h('span', { class: 'sq-bar' }, String(b + 1)) : null));
      for (let i = b * per; i < (b + 1) * per; i++) {
        const c = h('div', { class: `bnum${stepClass(i)}` }, labels[i % per]);
        header.append(c);
        this.addCol(i, c);
      }
      const lines = rows.map((id) => {
        const row = h(
          'div',
          { class: `brow${src.muted?.(id) ? ' muted' : ''}`, style: `--c:${familyColor(id)}` },
          h('div', { class: 'blabel' }, h('span', { class: 'bchip', title: soundLabel(id) }, shortName(id))),
        );
        for (let i = b * per; i < (b + 1) * per; i++) {
          const c = h('div', { class: `bcell lvl-${p.tracks[id]?.[i] ?? 0}${stepClass(i)}` });
          row.append(c);
          this.addCol(i, c);
        }
        return row;
      });
      const attrs = this.onBar
        ? { type: 'button', class: 'sq-block', 'aria-label': `Editar el compás ${b + 1}`, onclick: () => this.onBar?.(b) }
        : { class: 'sq-block' };
      const block = h(this.onBar ? 'button' : 'div', { ...attrs, style: `--rows:${rows.length}` }, h('div', { class: 'bgrid', style: `--cols:${per};--rows:${rows.length}` }, header, lines));
      this.blocks[b] = block;
      return block;
    });
    this.el.style.setProperty('--bars', String(p.bars));
    this.el.replaceChildren(h('div', { class: `sq-grid${p.bars > 1 ? ' multi' : ''}` }, blocks));
  }

  private renderViz(src: Source) {
    const p = src.pattern;
    const pulses = pulsesPerBar(src.meter);
    const len = pulses * p.stepsPerBeat * p.bars;
    if (!this.viz) this.viz = new Visualizer(this.mode === 'lines' ? 'lines' : 'circle', undefined, false);
    else this.viz.setMode(this.mode === 'lines' ? 'lines' : 'circle');
    this.vizIndex = new Map();
    const layers: VizLayer[] = [];
    for (const id of this.rows(src)) {
      const t = p.tracks[id];
      if (!t?.some((l) => l > 0)) continue;
      const idx = new Map<number, number>();
      const positions: number[] = [];
      const levels: number[] = [];
      t.forEach((lv, i) => {
        if (lv > 0) {
          idx.set(i, positions.length);
          positions.push(i / len);
          levels.push(Math.min(lv, 3));
        }
      });
      this.vizIndex.set(id, idx);
      layers.push({ key: id, label: longName(id), color: familyColor(id), positions, levels, ticks: layers.length === 0 ? pulses * p.bars : 0, muted: src.muted?.(id) });
    }
    this.viz.setLayers(layers);
    this.el.replaceChildren(this.viz.el);
  }

  /** Paso que suena (−1 = parado). */
  tick(step: number): void {
    if (this.mode === 'squares') {
      if (this.playCol >= 0) for (const c of this.cols.get(this.playCol) ?? []) c.classList.remove('play');
      this.playCol = step;
      if (step >= 0) for (const c of this.cols.get(step) ?? []) c.classList.add('play');
      const src = this.src;
      if (!src) return;
      const per = pulsesPerBar(src.meter) * src.pattern.stepsPerBeat;
      const bar = step >= 0 ? Math.floor(step / per) : -1;
      if (bar !== this.playBar) {
        this.blocks[this.playBar]?.classList.remove('playing');
        this.playBar = bar;
        this.blocks[bar]?.classList.add('playing');
      }
      return;
    }
    if (step < 0 || !this.viz) return;
    for (const [id, idx] of this.vizIndex) {
      const k = idx.get(step);
      if (k !== undefined) this.viz.hit(id, k);
    }
  }

  /** Fase continua (fracción del ciclo completo) para líneas y círculo. */
  frame(frac: number | null, count = ''): void {
    if (this.mode !== 'squares' && this.viz?.visible) this.viz.frame(frac, count);
  }
}

export function stageModes(current: StageMode, onChange: (m: StageMode) => void): HTMLElement {
  return segmented<StageMode>(STAGE_MODES, current, onChange, 'small stage-modes', 'Tipo de vista');
}

/* ---------- pantalla completa ---------- */

let active: { el: HTMLElement; onExit: () => void } | null = null;

type FsDoc = Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => void };

export const isFocused = (): boolean => active !== null;

/**
 * Maximiza un panel: oculta cabecera, pestañas y barra de reproducción, y pide
 * pantalla completa al navegador si la admite (en iPhone no: allí se queda en
 * el modo maximizado, que ocupa toda la ventana).
 */
export function enterFocus(el: HTMLElement, onExit: () => void): void {
  if (active) exitFocus();
  active = { el, onExit };
  document.body.classList.add('focus-mode');
  el.classList.add('max');
  const root = document.documentElement as FsEl;
  try {
    const req = root.requestFullscreen?.bind(root) ?? root.webkitRequestFullscreen?.bind(root);
    const r = req?.() as Promise<void> | undefined;
    r?.catch?.(() => undefined);
  } catch {
    /* sin pantalla completa: basta con el modo maximizado */
  }
}

export function exitFocus(): void {
  if (!active) return;
  const { el, onExit } = active;
  active = null;
  document.body.classList.remove('focus-mode');
  el.classList.remove('max');
  const d = document as FsDoc;
  if (d.fullscreenElement || d.webkitFullscreenElement) {
    try {
      const r = (d.exitFullscreen?.() ?? d.webkitExitFullscreen?.()) as Promise<void> | undefined;
      r?.catch?.(() => undefined);
    } catch {
      /* nada */
    }
  }
  onExit();
}

const onFsChange = () => {
  const d = document as FsDoc;
  if (!d.fullscreenElement && !d.webkitFullscreenElement && active) exitFocus();
};
document.addEventListener('fullscreenchange', onFsChange);
document.addEventListener('webkitfullscreenchange', onFsChange);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && active && !document.querySelector('.overlay')) exitFocus();
});

/** Botón de maximizar / salir. */
export function focusButton(el: () => HTMLElement, onChange: () => void): HTMLButtonElement {
  const on = active?.el === el();
  return h(
    'button',
    {
      type: 'button',
      class: 'btn small icon-btn focus-btn',
      title: on ? 'Salir de pantalla completa' : 'Pantalla completa',
      'aria-label': on ? 'Salir de pantalla completa' : 'Pantalla completa',
      onclick: () => {
        if (on) exitFocus();
        else {
          enterFocus(el(), onChange);
          onChange();
        }
      },
    },
    icon(on ? ICONS.shrink : ICONS.expand, 18),
  );
}

/** Controles mínimos dentro de la pantalla completa: play/stop y tempo. */
export function focusTransport(app: Controller, playing: () => boolean, toggle: () => void): HTMLElement {
  const btn = h('button', { type: 'button', class: 'btn primary icon-btn fx-play', 'aria-label': 'Reproducir', onclick: toggle });
  const bpm = h('span', { class: 'fx-bpm' });
  const sync = () => {
    const p = playing();
    btn.replaceChildren(icon(p ? ICONS.stop : ICONS.play, 20));
    btn.setAttribute('aria-label', p ? 'Detener' : 'Reproducir');
    bpm.textContent = `${app.store.state.bpm} BPM`;
  };
  sync();
  app.onTransport(sync);
  app.store.subscribe((k) => {
    if (k.has('bpm') || k.has('all')) sync();
  });
  return h(
    'div',
    { class: 'fx-transport' },
    btn,
    h('button', { type: 'button', class: 'btn small icon-btn', 'aria-label': 'Bajar tempo', onclick: () => app.setBpm(app.store.state.bpm - 2) }, '−'),
    bpm,
    h('button', { type: 'button', class: 'btn small icon-btn', 'aria-label': 'Subir tempo', onclick: () => app.setBpm(app.store.state.bpm + 2) }, '+'),
  );
}
