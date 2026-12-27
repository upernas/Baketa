import { kitSelect } from './kitSelect';
import type { Controller } from '../app/controller';
import { INSTRUMENTS, SOUND_MAP, soundLabel } from '../audio/sounds';
import { beatStepOptions, countLabels, isCompound, pulsesPerBar, subdivisionLabel } from '../core/meter';
import { isPatternEmpty } from '../core/patterns';
import type { InstrumentId, Level } from '../core/types';
import { STYLES } from '../data/grooves';
import { ICONS, field, h, icon, modal, range, segmented, select, toast, toggle } from './dom';
import { meterPicker, swingControl, type View } from './metronomeView';
import { PatternStage, exitFocus, focusButton, focusTransport, isFocused, stageModes, type StageMode } from './patternStage';
import { familyColor, familyOf, longName, shortName } from './instruments';

const INSTRUMENT_ORDER = INSTRUMENTS.map((i) => i.id);

export function beatView(app: Controller): View {
  const st = () => app.store.state;
  const ed = () => app.store.state.editor;
  const root = h('section', { class: 'view view-beat', 'aria-label': 'Beat maker' });

  let brush: Level = 2;
  let barView: number | 'all' = window.innerWidth >= 1000 ? 'all' : 0;

  /* ---------- cabecera ---------- */
  const head = h('div', { class: 'panel beat-head' });
  const undoBtn = h('button', { type: 'button', class: 'btn', title: 'Deshacer', onclick: () => app.undo() }, icon(ICONS.undo, 18), h('span', null, 'Deshacer'));

  function renderHead() {
    const e = ed();
    const name = h('input', { type: 'text', class: 'text-input name-input', value: e.name, maxlength: 80, 'aria-label': 'Nombre del groove' });
    name.addEventListener('change', () => app.updateEditor((x) => (x.name = name.value.trim() || 'Sin nombre'), false));
    const styles = [...new Set(['Mis grooves', ...STYLES, e.style])];
    head.replaceChildren(
      h(
        'div',
        { class: 'beat-title' },
        name,
        select<string>(styles.map((v) => ({ value: v, label: v })), e.style, (v) => app.updateEditor((x) => (x.style = v), false), { 'aria-label': 'Estilo' }),
      ),
      h(
        'div',
        { class: 'row wrap' },
        h('button', {
          type: 'button', class: 'btn primary',
          onclick: () => {
            const g = app.saveEditor();
            toast(`«${g.name}» guardado en Mis grooves`);
          },
        }, e.grooveId ? 'Guardar' : 'Guardar en Mis grooves'),
        e.grooveId
          ? h('button', { type: 'button', class: 'btn', onclick: () => toast(`Copia guardada: «${app.saveEditor(true).name}»`) }, 'Guardar como nuevo')
          : null,
        h('button', {
          type: 'button', class: 'btn',
          onclick: () => {
            const had = !isPatternEmpty(ed().pattern);
            app.newGroove();
            if (had) toast('Cuadrícula vacía', { label: 'Deshacer', onClick: () => app.undo() });
          },
        }, 'Nuevo'),
        undoBtn,
      ),
    );
    undoBtn.disabled = !app.canUndo;
  }

  /* ---------- ajustes del patrón ---------- */
  const opts = h('div', { class: 'panel beat-opts' });

  function renderOpts() {
    const e = ed();
    const p = e.pattern;
    const binary = !isCompound(e.meter) && [2, 4].includes(p.stepsPerBeat);
    opts.replaceChildren(
      h('div', { class: 'opt-block' }, h('h3', null, 'Compás'), meterPicker(e.meter, (meter) => app.resizeEditor({ meter }))),
      h(
        'div',
        { class: 'opt-block' },
        h('h3', null, 'Resolución'),
        segmented(
          beatStepOptions(e.meter).map((n) => ({ value: n, label: subdivisionLabel(e.meter, n), title: `${n} pasos por pulso` })),
          p.stepsPerBeat,
          (n) => app.resizeEditor({ stepsPerBeat: n }),
          'wrap',
          'Resolución',
        ),
        h('h3', null, 'Compases'),
        segmented([1, 2, 3, 4, 8].map((n) => ({ value: n, label: String(n) })), p.bars, (bars) => {
          app.resizeEditor({ bars });
          if (barView !== 'all' && barView >= bars) barView = 0;
        }, '', 'Número de compases'),
      ),
      h(
        'div',
        { class: 'opt-block' },
        binary
          ? swingControl(p.swing, (sw) => app.updateEditor((x) => (x.pattern.swing = sw)))
          : h('p', { class: 'hint' }, 'El swing se aplica a resoluciones binarias (corcheas o semicorcheas) en compases simples.'),
        h(
          'div',
          { class: 'toggles' },
          field('Batería', kitSelect(app)),
          toggle('Repetir en bucle', st().loop, (v) => app.store.update('loop', (s) => (s.loop = v))),
          toggle('Click del metrónomo', st().beatClick, (v) => app.store.update('beatClick', (s) => (s.beatClick = v)), 'Usa los sonidos y la subdivisión del metrónomo'),
        ),
      ),
    );
  }

  /* ---------- cuadrícula ---------- */
  const gridPanel = h('div', { class: 'panel beat-grid-panel' });
  let cellMap = new Map<InstrumentId, Map<number, HTMLButtonElement>>();
  let cols = new Map<number, HTMLElement[]>();
  let playCol = -1;
  let barTabs: HTMLButtonElement[] = [];
  let playingBar = -1;
  /** Editar la cuadrícula o solo verla (cuadrados, líneas o círculo) */
  let gridMode: 'edit' | 'view' = 'edit';
  let stageMode: StageMode = 'squares';
  const stage = new PatternStage('squares', (b) => {
    barView = b;
    gridMode = 'edit';
    renderGrid();
  });
  const fxTransport = focusTransport(app, () => app.state === 'playing' && app.mode === 'beat' && !app.preview, () => app.toggle('beat'));

  const shownRows = (): InstrumentId[] => {
    const e = ed();
    const set = new Set(e.visible);
    for (const [id, t] of Object.entries(e.pattern.tracks)) if (t.some((l) => l > 0)) set.add(id);
    return INSTRUMENT_ORDER.filter((id) => set.has(id));
  };

  function levelAt(inst: InstrumentId, i: number): Level {
    return ed().pattern.tracks[inst]?.[i] ?? 0;
  }

  const LEVEL_NAMES = ['', 'ghost', 'normal', 'acento', 'flam'];

  function renderGrid() {
    const e = ed();
    const p = e.pattern;
    if (barView !== 'all' && barView >= p.bars) barView = 0;
    cellMap = new Map();
    cols = new Map();
    playCol = -1;
    barTabs = [];
    if (gridMode === 'view') renderStage();
    else renderEditor();
    if (app.state === 'playing' && app.mode === 'beat') {
      markPlay(app.current.beatStep);
      markBar(app.current.beatStep);
    } else {
      playingBar = -1;
    }
  }

  const addCol = (i: number, el: HTMLElement) => {
    const list = cols.get(i);
    if (list) list.push(el);
    else cols.set(i, [el]);
  };

  function stepClass(i: number, per: number, spb: number): string {
    const inBar = i % per;
    const pulse = Math.floor(inBar / spb);
    return `${inBar % spb === 0 ? ' beat-start' : ''}${inBar === 0 ? ' bar-start' : ''}${pulse % 2 ? ' alt' : ''}`;
  }

  function modeSwitch(): HTMLElement {
    return segmented<'edit' | 'view'>(
      [
        { value: 'edit', label: h('span', null, icon(ICONS.edit, 15), ' Editar') },
        { value: 'view', label: h('span', null, icon(ICONS.grid, 15), ' Ver') },
      ],
      gridMode,
      (m) => {
        gridMode = m;
        renderGrid();
      },
      'small mode-switch',
      'Editar o ver',
    );
  }

  function focusTools(): HTMLElement {
    return h(
      'div',
      { class: 'row focus-tools' },
      isFocused() ? fxTransport : null,
      focusButton(() => gridPanel, () => renderGrid()),
    );
  }

  function renderEditor() {
    const e = ed();
    const p = e.pattern;
    const pulses = pulsesPerBar(e.meter);
    const per = pulses * p.stepsPerBeat;
    const from = barView === 'all' ? 0 : barView * per;
    const to = barView === 'all' ? per * p.bars : from + per;
    const labels = countLabels(e.meter, p.stepsPerBeat);
    const mixer = st().mixer;

    const header = h('div', { class: 'brow bhead', 'aria-hidden': 'true' }, h('div', { class: 'blabel' }));
    for (let i = from; i < to; i++) {
      const inBar = i % per;
      const txt = inBar === 0 && barView === 'all' && p.bars > 1 ? `${Math.floor(i / per) + 1}·1` : labels[inBar];
      const c = h('div', { class: `bnum${stepClass(i, per, p.stepsPerBeat)}` }, txt);
      header.append(c);
      addCol(i, c);
    }

    const rows = shownRows().map((inst) => {
      const muted = mixer[inst]?.mute ?? false;
      const map = new Map<number, HTMLButtonElement>();
      cellMap.set(inst, map);
      const row = h(
        'div',
        { class: `brow fam-${familyOf(inst)}${muted ? ' muted' : ''}`, 'data-inst': inst, style: `--c:${familyColor(inst)}` },
        h(
          'div',
          { class: 'blabel' },
          h(
            'button',
            { type: 'button', class: 'bname', title: `${soundLabel(inst)}: toca para escuchar`, 'aria-label': `Escuchar ${soundLabel(inst)}`, onclick: () => app.audio.previewHit(inst) },
            h('span', { class: 'bchip' }, shortName(inst)),
            h('span', { class: 'blong' }, longName(inst)),
          ),
          h(
            'button',
            {
              type: 'button',
              class: `bmute${muted ? ' on' : ''}`,
              'aria-pressed': String(muted),
              'aria-label': `${muted ? 'Activar' : 'Silenciar'} ${soundLabel(inst)}`,
              title: 'Silenciar',
              onclick: () => app.setChannel(inst, { mute: !muted }),
            },
            icon(muted ? ICONS.mute : ICONS.speaker, 16),
          ),
        ),
      );
      for (let i = from; i < to; i++) {
        const lv = levelAt(inst, i);
        const c = h('button', {
          type: 'button',
          class: `bcell lvl-${lv}${stepClass(i, per, p.stepsPerBeat)}`,
          'data-i': i,
          'aria-label': `${soundLabel(inst)}, ${labels[i % per]} del compás ${Math.floor(i / per) + 1}${lv ? `, ${LEVEL_NAMES[lv]}` : ''}`,
          'aria-pressed': String(lv > 0),
        });
        map.set(i, c);
        addCol(i, c);
        row.append(c);
      }
      return row;
    });

    const grid = h('div', { class: 'bgrid', style: `--cols:${to - from};--rows:${rows.length}` }, header, rows);
    attachPainting(grid);

    const tabs =
      p.bars > 1
        ? h(
            'div',
            { class: 'seg bar-tabs', role: 'tablist', 'aria-label': 'Compás que se edita' },
            [{ v: 'all' as const, l: 'Todos' }, ...Array.from({ length: p.bars }, (_, b) => ({ v: b, l: String(b + 1) }))].map((o) => {
              const b = h('button', {
                type: 'button',
                role: 'tab',
                class: barView === o.v ? 'on' : '',
                'aria-selected': String(barView === o.v),
                'aria-label': o.v === 'all' ? 'Todos los compases' : `Compás ${o.l}`,
                onclick: () => {
                  barView = o.v;
                  renderGrid();
                },
              }, o.l);
              if (o.v !== 'all') barTabs[o.v] = b;
              return b;
            }),
          )
        : null;

    const brushSeg = segmented<number>(
      [
        { value: 2, label: 'Normal' },
        { value: 3, label: h('span', null, h('b', { class: 'mark' }, '>'), ' Acento') },
        { value: 1, label: 'Ghost' },
        { value: 4, label: h('span', null, h('b', { class: 'mark' }, '/'), ' Flam') },
      ],
      brush,
      (v) => {
        brush = v as Level;
        renderGrid();
      },
      `small brush brush-${brush}`,
      'Intensidad al tocar',
    );

    const barActions =
      barView !== 'all'
        ? [
            barView > 0
              ? h('button', { type: 'button', class: 'btn small ghost', onclick: () => app.copyBar((barView as number) - 1, barView as number) }, 'Copiar compás anterior')
              : null,
            h('button', { type: 'button', class: 'btn small ghost', onclick: () => app.clearBars(barView as number) }, 'Vaciar compás'),
          ]
        : [];

    gridPanel.classList.remove('viewing');
    gridPanel.replaceChildren(
      h('div', { class: 'grid-tools' }, modeSwitch(), brushSeg, tabs, focusTools()),
      h('div', { class: 'grid-scroll' }, grid),
      h(
        'div',
        { class: 'row wrap grid-foot' },
        h('button', { type: 'button', class: 'btn small', onclick: openInstruments }, icon(ICONS.plus, 16), 'Instrumentos'),
        ...barActions,
        h('button', {
          type: 'button', class: 'btn small ghost',
          onclick: () => {
            app.clearBars(null);
            toast('Patrón vaciado', { label: 'Deshacer', onClick: () => app.undo() });
          },
        }, 'Vaciar todo'),
      ),
    );
  }

  /** Solo ver: cuadrados (todos los compases), líneas o círculo. Tocar un compás lo abre para editar. */
  function renderStage() {
    const e = ed();
    stage.mode = stageMode;
    stage.render({ meter: e.meter, pattern: e.pattern, muted: (id) => st().mixer[id]?.mute ?? false });
    gridPanel.classList.add('viewing');
    gridPanel.replaceChildren(
      h(
        'div',
        { class: 'grid-tools' },
        modeSwitch(),
        stageModes(stageMode, (m) => {
          stageMode = m;
          renderGrid();
        }),
        focusTools(),
      ),
      stage.el,
    );
  }

  let lastPointer = '';
  let painting: Level | null = null;
  window.addEventListener('pointerup', () => (painting = null));
  window.addEventListener('pointercancel', () => (painting = null));

  function attachPainting(grid: HTMLElement) {
    const cellFrom = (target: EventTarget | null) => (target as HTMLElement | null)?.closest?.<HTMLButtonElement>('.bcell') ?? null;
    const instOf = (cell: HTMLElement) => cell.parentElement?.dataset.inst ?? '';

    const hit = (cell: HTMLButtonElement, value: Level | null, record: boolean): Level => {
      const inst = instOf(cell);
      const i = Number(cell.dataset.i);
      const next = value ?? (levelAt(inst, i) === brush ? 0 : brush);
      app.setBeatCell(inst, i, next, record);
      if (next > 0 && app.state !== 'playing') app.audio.previewHit(inst, next);
      return next;
    };

    grid.addEventListener('pointerdown', (e) => {
      lastPointer = e.pointerType;
      const cell = cellFrom(e.target);
      if (!cell || e.pointerType !== 'mouse' || e.button !== 0) return;
      e.preventDefault();
      painting = hit(cell, null, true);
    });
    grid.addEventListener('pointermove', (e) => {
      if (painting === null || e.pointerType !== 'mouse') return;
      const cell = cellFrom(document.elementFromPoint(e.clientX, e.clientY));
      if (cell && grid.contains(cell)) {
        const inst = instOf(cell);
        if (levelAt(inst, Number(cell.dataset.i)) !== painting) hit(cell, painting, false);
      }
    });
    grid.addEventListener('click', (e) => {
      const cell = cellFrom(e.target);
      if (!cell) return;
      // Ratón: ya se ha aplicado en pointerdown. Táctil y teclado: se aplica aquí.
      if (e.detail !== 0 && lastPointer === 'mouse') return;
      hit(cell, null, true);
    });
  }

  function syncCells() {
    for (const [inst, map] of cellMap) {
      for (const [i, c] of map) {
        const lv = levelAt(inst, i);
        const cls = `lvl-${lv}`;
        if (!c.classList.contains(cls)) {
          c.classList.remove('lvl-0', 'lvl-1', 'lvl-2', 'lvl-3', 'lvl-4');
          c.classList.add(cls);
          c.setAttribute('aria-pressed', String(lv > 0));
        }
      }
    }
    // Si se ha añadido una nota a una fila oculta, hay que redibujar
    if (gridMode === 'view' || shownRows().length !== cellMap.size) renderGrid();
    undoBtn.disabled = !app.canUndo;
  }

  function markPlay(step: number) {
    if (playCol >= 0) for (const c of cols.get(playCol) ?? []) c.classList.remove('play');
    playCol = step;
    if (step >= 0) for (const c of cols.get(step) ?? []) c.classList.add('play');
  }

  function markBar(step: number) {
    const e = ed();
    const per = pulsesPerBar(e.meter) * e.pattern.stepsPerBeat;
    const bar = step >= 0 ? Math.floor(step / per) : -1;
    if (bar === playingBar) return;
    barTabs[playingBar]?.classList.remove('playing');
    playingBar = bar;
    barTabs[bar]?.classList.add('playing');
  }

  function openInstruments() {
    const e = ed();
    const used = new Set(Object.entries(e.pattern.tracks).filter(([, t]) => t.some((l) => l > 0)).map(([id]) => id));
    const list = h(
      'div',
      { class: 'inst-list' },
      INSTRUMENTS.map((inst) => {
        const hasNotes = used.has(inst.id);
        const box = h('input', {
          type: 'checkbox',
          checked: ed().visible.includes(inst.id) || hasNotes,
          disabled: hasNotes,
          onchange: () =>
            app.updateEditor((x) => {
              x.visible = box.checked ? [...new Set([...x.visible, inst.id])] : x.visible.filter((v) => v !== inst.id);
            }, false),
        });
        return h(
          'div',
          { class: 'inst-item' },
          h('label', null, box, inst.label),
          hasNotes
            ? h('button', {
                type: 'button', class: 'btn small ghost',
                onclick: () => {
                  app.updateEditor((x) => delete x.pattern.tracks[inst.id]);
                  box.disabled = false;
                  (box.nextSibling as Text).textContent = inst.label;
                  toast(`Fila de ${inst.label.toLowerCase()} vaciada`, { label: 'Deshacer', onClick: () => app.undo() });
                },
              }, 'Vaciar')
            : null,
        );
      }),
    );
    modal('Instrumentos visibles', [h('p', { class: 'hint' }, 'Los instrumentos con notas siempre se muestran.'), list], [{ label: 'Hecho', primary: true }]);
  }

  /* ---------- mezclador ---------- */
  const mixer = h('details', { class: 'panel mixer' });
  function renderMixer() {
    const open = mixer.open;
    const s = st();
    // Mientras se arrastra solo cambia el audio; el estado se guarda al soltar (evita redibujar el control).
    const vol = (key: 'beat' | 'metronome', label: string) => {
      const live = (v: number) => {
        const cur = { ...s.volumes, [key]: v };
        app.audio.setVolumes(cur.master, cur.metronome, cur.beat);
      };
      const el = range(s.volumes[key], 0, 1.5, 0.01, live, { 'aria-label': label });
      el.addEventListener('change', () => app.store.update('volumes', (x) => (x.volumes[key] = Number(el.value))));
      return h('div', { class: 'mix-row' }, h('span', { class: 'mix-name' }, label), el);
    };
    mixer.replaceChildren(
      h('summary', null, h('h3', null, 'Mezclador')),
      vol('beat', 'Beat (general)'),
      vol('metronome', 'Click'),
      h('hr'),
      ...shownRows().map((id) => {
        const ch = s.mixer[id] ?? { vol: 1, mute: false };
        const slider = range(ch.vol, 0, 1.5, 0.01, (v) => app.audio.setChannel(id, v, ch.mute), { 'aria-label': `Volumen ${soundLabel(id)}` });
        slider.addEventListener('change', () => app.setChannel(id, { vol: Number(slider.value) }));
        return h(
          'div',
          { class: `mix-row${ch.mute ? ' muted' : ''}` },
          h('span', { class: 'mix-name' }, SOUND_MAP.get(id)?.label ?? id),
          slider,
          h('button', {
            type: 'button',
            class: `bmute${ch.mute ? ' on' : ''}`,
            'aria-pressed': String(ch.mute),
            'aria-label': 'Silenciar',
            onclick: () => app.setChannel(id, { mute: !ch.mute }),
          }, icon(ch.mute ? ICONS.mute : ICONS.speaker, 16)),
        );
      }),
    );
    mixer.open = open;
  }

  root.append(head, opts, gridPanel, mixer);
  renderHead();
  renderOpts();
  renderGrid();
  renderMixer();

  app.store.subscribe((keys) => {
    const all = keys.has('all');
    if (all || keys.has('editor')) {
      renderHead();
      renderOpts();
      renderGrid();
      renderMixer();
      return;
    }
    if (keys.has('cell')) syncCells();
    if (keys.has('library')) renderHead();
    if (keys.has('loop') || keys.has('beatClick') || keys.has('settings')) renderOpts();
    if (keys.has('mixer')) {
      renderGrid();
      renderMixer();
    } else if (keys.has('volumes')) {
      renderMixer();
    }
  });

  app.onTick((e) => {
    if (e.kind !== 'beat' || app.mode !== 'beat' || app.preview) return;
    const step = e.mode === 'silent' ? -1 : e.step;
    if (gridMode === 'view') stage.tick(step);
    else {
      markPlay(step);
      markBar(e.step);
    }
  });
  app.onFrame((ph) => {
    if (gridMode !== 'view' || stageMode === 'squares') return;
    if (!ph || app.mode !== 'beat' || app.preview) {
      stage.frame(null, '');
      return;
    }
    const cycle = ph.pulses * ed().pattern.bars;
    stage.frame((ph.pulse % cycle) / cycle, String(Math.floor(ph.pulse % ph.pulses) + 1));
  });
  app.onTransport(() => {
    if (app.state !== 'playing') {
      markPlay(-1);
      markBar(-1);
      stage.tick(-1);
    }
  });
  // Al cambiar de pestaña se sale de la pantalla completa
  app.store.subscribe((k) => {
    if (k.has('tab') && app.store.state.tab !== 'beat' && isFocused() && gridPanel.classList.contains('max')) exitFocus();
  });

  return { el: root };
}
