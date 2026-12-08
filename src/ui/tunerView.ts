import type { Controller } from '../app/controller';
import { MicInput, MicOpenError, type MicError } from '../audio/mic';
import { analyzeHit, findOnset } from '../audio/drumPitch';
import { PitchAnalyzer, RANGES, rms, windowFor } from '../audio/pitch';
import {
  A4_MAX, A4_MIN, ReadingSmoother, TUNINGS, matchString, midiToFreq, nearestNote, noteName, parseNote, tuningsFor,
  type TuningDef,
} from '../core/tuning';
import type { TunerState } from '../core/types';
import { ICONS, field, h, icon, segmented, select, stepper } from './dom';
import type { View } from './metronomeView';

const SVG = 'http://www.w3.org/2000/svg';
/** Margen dentro del cual la nota se da por afinada, en cents */
const IN_TUNE = 4;
/** Tiempo sin señal antes de volver al estado de espera */
const HOLD_MS = 900;

const MIC_ERRORS: Record<MicError, string> = {
  unsupported: 'Este navegador no deja usar el micrófono. Abre Baketa en Chrome o Safari, desde su dirección https.',
  denied: 'No hay permiso para usar el micrófono. Actívalo en los ajustes del navegador o del móvil para esta app y vuelve a intentarlo.',
  notfound: 'No se ha encontrado ningún micrófono.',
  busy: 'El micrófono está ocupado por otra app. Ciérrala y vuelve a intentarlo.',
  unknown: 'No se ha podido abrir el micrófono.',
};

const PROCESSING_NAMES: Record<string, string> = {
  echoCancellation: 'cancelación de eco',
  noiseSuppression: 'supresión de ruido',
  autoGainControl: 'control automático de volumen',
};

const fmtHz = (f: number) => `${f.toFixed(1).replace('.', ',')} Hz`;

/** Aguja: semicírculo de −50 a +50 cents. */
function gauge(): { el: SVGSVGElement; set: (cents: number | null, tuned: boolean) => void } {
  const el = document.createElementNS(SVG, 'svg');
  el.setAttribute('viewBox', '-110 -105 220 118');
  el.setAttribute('class', 'gauge');
  el.setAttribute('aria-hidden', 'true');
  let marks = '';
  for (let c = -50; c <= 50; c += 5) {
    const a = ((c / 50) * 70 * Math.PI) / 180;
    const major = c % 25 === 0;
    const r1 = major ? 78 : 84;
    marks += `<line class="g-tick${major ? ' major' : ''}" x1="${(Math.sin(a) * r1).toFixed(2)}" y1="${(-Math.cos(a) * r1).toFixed(2)}" x2="${(Math.sin(a) * 94).toFixed(2)}" y2="${(-Math.cos(a) * 94).toFixed(2)}"/>`;
  }
  const zone = ((IN_TUNE / 50) * 70 * Math.PI) / 180;
  const arc = (r: number) =>
    `M${(-Math.sin(zone) * r).toFixed(2)} ${(-Math.cos(zone) * r).toFixed(2)} A${r} ${r} 0 0 1 ${(Math.sin(zone) * r).toFixed(2)} ${(-Math.cos(zone) * r).toFixed(2)}`;
  el.innerHTML =
    `<path class="g-zone" d="${arc(98)}"/>` +
    marks +
    `<text class="g-lab" x="-80" y="8">−50</text><text class="g-lab" x="80" y="8">+50</text>` +
    `<g class="g-needle"><line x1="0" y1="0" x2="0" y2="-90"/><circle r="6"/></g>`;
  const needle = el.querySelector('.g-needle') as SVGGElement;
  return {
    el,
    set(cents, tuned) {
      el.classList.toggle('idle', cents === null);
      el.classList.toggle('tuned', tuned);
      const c = Math.max(-50, Math.min(50, cents ?? 0));
      needle.setAttribute('transform', `rotate(${((c / 50) * 70).toFixed(2)})`);
    },
  };
}

export function tunerView(app: Controller): View {
  const st = () => app.store.state.tuner;
  const update = (fn: (t: TunerState) => void) => app.store.update('tuner', (s) => fn(s.tuner));
  const root = h('section', { class: 'view view-tuner', 'aria-label': 'Afinador' });
  const mic = new MicInput(app.audio);
  let analyzer = new PitchAnalyzer(windowFor(st().instrument));
  const smoother = new ReadingSmoother(5);

  /* ---------- pantalla principal ---------- */
  const noteEl = h('div', { class: 'tn-note' });
  const octEl = h('sub');
  const targetEl = h('div', { class: 'tn-target' });
  const centsEl = h('div', { class: 'tn-cents' });
  const hintEl = h('div', { class: 'tn-hint', 'aria-live': 'polite' });
  const meterFill = h('i');
  const meter = h('div', { class: 'tn-level', 'aria-hidden': 'true' }, meterFill);
  const msg = h('p', { class: 'tn-msg', role: 'status' });
  const g = gauge();
  const micBtn = h('button', { type: 'button', class: 'btn primary tn-mic', onclick: () => void toggleMic() });
  const display = h(
    'div',
    { class: 'panel tn-display' },
    g.el,
    h('div', { class: 'tn-readout' }, h('div', { class: 'tn-notebox' }, noteEl, octEl), targetEl, centsEl, hintEl),
    meter,
    micBtn,
    msg,
    h('p', { class: 'hint tn-privacy' }, 'El sonido se analiza en el propio dispositivo: no se graba, no se guarda y no sale de él.'),
  );

  /* ---------- percusión: referencia e historial ---------- */
  const drumPanel = h('div', { class: 'panel tn-drum' });
  let drumRef: number | null = null;
  let drumHistory: number[] = [];
  let drumLast: number | null = null;

  function renderDrum() {
    drumPanel.hidden = st().instrument !== 'drum';
    if (drumPanel.hidden) return;
    const chips = drumHistory.map((f) =>
      h(
        'button',
        {
          type: 'button',
          class: `tn-chip${drumRef !== null && Math.abs(f - drumRef) < 1e-6 ? ' on' : ''}`,
          title: 'Usar como referencia',
          onclick: () => {
            drumRef = f;
            renderDrum();
          },
        },
        fmtHz(f),
      ),
    );
    drumPanel.replaceChildren(
      h('h3', null, 'Igualar tensores'),
      h(
        'p',
        { class: 'hint' },
        drumRef === null
          ? 'Golpea delante del primer tornillo y fíjalo como referencia. Después, en cada tornillo la aguja te dirá si está más agudo o más grave que esa referencia.'
          : `Referencia: ${fmtHz(drumRef)}. Golpea delante de cada tornillo y ajústalo hasta que diga «igual».`,
      ),
      h(
        'div',
        { class: 'row wrap' },
        h('button', {
          type: 'button',
          class: 'btn small',
          disabled: drumLast === null,
          onclick: () => {
            drumRef = drumLast;
            renderDrum();
          },
        }, 'Fijar el último golpe como referencia'),
        drumRef !== null
          ? h('button', { type: 'button', class: 'btn small ghost', onclick: () => { drumRef = null; renderDrum(); } }, 'Quitar referencia')
          : null,
      ),
      ...(drumHistory.length
        ? [h('div', { class: 'tn-history' }, h('span', { class: 'muted' }, 'Últimos golpes · toca uno para usarlo de referencia'), h('div', { class: 'tn-chips' }, chips))]
        : []),
    );
  }

  /* ---------- instrumento y cuerdas ---------- */
  const head = h('div', { class: 'panel tn-head' });
  const strings = h('div', { class: 'panel tn-strings' });
  const prefs = h('details', { class: 'panel tn-prefs' });
  let stringBtns: HTMLButtonElement[] = [];
  let activeString = -1;

  const currentTuning = (): TuningDef | null => {
    const t = st();
    const inst = t.instrument;
    if (inst === 'chromatic' || inst === 'drum') return null;
    return TUNINGS.find((x) => x.id === t.tuning[inst]) ?? tuningsFor(inst)[0];
  };

  function renderHead() {
    const t = st();
    const tuning = currentTuning();
    head.replaceChildren(
      segmented(
        [
          { value: 'guitar', label: 'Guitarra' },
          { value: 'bass', label: 'Bajo' },
          { value: 'drum', label: 'Percusión' },
          { value: 'chromatic', label: 'Cromático' },
        ],
        t.instrument,
        (v) => update((x) => (x.instrument = v as TunerState['instrument'])),
        '',
        'Instrumento',
      ),
      tuning
        ? select<string>(
            tuningsFor(tuning.instrument).map((x) => ({ value: x.id, label: `${x.name} · ${x.notes.map((n) => label(parseNote(n))).join(' ')}` })),
            tuning.id,
            (v) => update((x) => (x.tuning[tuning.instrument] = v)),
            { 'aria-label': 'Afinación' },
          )
        : t.instrument === 'drum'
          ? h('p', { class: 'hint' }, 'Cajas, bombos, toms y otra percusión con parche. Golpea suave con la baqueta a 2–3 cm del aro, delante de cada tornillo, y ve igualándolos. Para el tono del centro, apaga el otro parche.')
          : h('p', { class: 'hint' }, 'Detecta cualquier nota: sirve para cualquier instrumento.'),
    );
  }

  const label = (midi: number) => noteName(midi, st().notation).name;

  function renderStrings() {
    const tuning = currentTuning();
    strings.hidden = !tuning;
    stringBtns = [];
    activeString = -1;
    if (!tuning) return;
    const n = tuning.notes.length;
    stringBtns = tuning.notes.map((note, i) => {
      const midi = parseNote(note);
      const nm = noteName(midi, st().notation);
      return h(
        'button',
        {
          type: 'button',
          class: 'tn-string',
          title: `Escuchar ${nm.name}${nm.octave}`,
          'aria-label': `Cuerda ${n - i}, ${nm.name}${nm.octave}: escuchar la nota de referencia`,
          onclick: () => app.audio.tone(midiToFreq(midi, st().a4)),
        },
        h('small', null, String(n - i)),
        h('b', null, nm.name),
        h('sub', null, String(nm.octave)),
      );
    });
    strings.replaceChildren(
      h('div', { class: 'tn-string-row' }, stringBtns),
      h('p', { class: 'hint' }, 'Toca una cuerda para oír su nota de referencia.'),
    );
  }

  function renderPrefs() {
    const open = prefs.open;
    const t = st();
    prefs.replaceChildren(
      h('summary', null, h('h3', null, 'Ajustes del afinador')),
      field('Referencia (La4)', h('div', { class: 'row' }, stepper(t.a4, A4_MIN, A4_MAX, (v) => update((x) => (x.a4 = v)), 'Hz del La4'), h('span', { class: 'muted' }, 'Hz')), 'inline'),
      field(
        'Notación',
        segmented(
          [
            { value: 'latin', label: 'Do Re Mi' },
            { value: 'english', label: 'C D E' },
          ],
          t.notation,
          (v) => update((x) => (x.notation = v as TunerState['notation'])),
          'small',
          'Notación',
        ),
        'inline',
      ),
    );
    prefs.open = open;
  }

  /* ---------- lectura en vivo ---------- */
  let raf = 0;
  let lastFrame = 0;
  let lastHit = 0;
  let shownCents: number | null = null;
  let tunedFrames = 0;

  function showIdle(text: string) {
    noteEl.textContent = '—';
    octEl.textContent = '';
    targetEl.textContent = '';
    centsEl.textContent = '';
    hintEl.textContent = text;
    hintEl.className = 'tn-hint';
    g.set(null, false);
    shownCents = null;
    tunedFrames = 0;
    setActiveString(-1);
  }

  function setActiveString(i: number) {
    if (i === activeString) return;
    stringBtns[activeString]?.classList.remove('on');
    activeString = i;
    stringBtns[i]?.classList.add('on');
  }

  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    if (now - lastFrame < 45) return; // ~22 lecturas por segundo bastan
    lastFrame = now;
    const buf = mic.read();
    if (!buf) return;
    const t = st();
    if (t.instrument === 'drum') {
      drumFrame(now, buf);
      return;
    }
    const reading = analyzer.analyze(buf, mic.sampleRate, RANGES[t.instrument]);

    // Nivel de entrada, en escala logarítmica de −60 a 0 dBFS
    let peak = 0;
    for (let i = 0; i < buf.length; i += 4) peak = Math.max(peak, Math.abs(buf[i]));
    meterFill.style.width = `${Math.max(0, Math.min(100, ((20 * Math.log10(peak + 1e-9) + 60) / 60) * 100)).toFixed(0)}%`;

    if (!reading) {
      if (now - lastHit > HOLD_MS && shownCents !== null) {
        smoother.reset();
        showIdle(currentTuning() ? 'Toca una cuerda' : 'Toca una nota');
      }
      return;
    }
    lastHit = now;
    smoother.push(Math.log2(reading.freq));
    const freq = 2 ** smoother.value()!;

    const tuning = currentTuning();
    let midi: number;
    let cents: number;
    if (tuning) {
      const m = matchString(freq, tuning, t.a4);
      midi = parseNote(tuning.notes[m.index]);
      cents = m.cents;
      setActiveString(m.index);
      const nm = noteName(midi, t.notation);
      targetEl.textContent = `Cuerda ${tuning.notes.length - m.index} · objetivo ${fmtHz(midiToFreq(midi, t.a4))} · oído ${fmtHz(freq)}`;
      noteEl.textContent = nm.name;
      octEl.textContent = String(nm.octave);
    } else {
      const n = nearestNote(freq, t.a4);
      midi = n.midi;
      cents = n.cents;
      const nm = noteName(midi, t.notation);
      noteEl.textContent = nm.name;
      octEl.textContent = String(nm.octave);
      targetEl.textContent = fmtHz(freq);
    }

    // Suavizado de la aguja sin retrasar los cambios grandes
    shownCents = shownCents === null || Math.abs(cents - shownCents) > 20 ? cents : shownCents + (cents - shownCents) * 0.35;
    const c = Math.round(shownCents);
    const far = Math.abs(shownCents) > 50;
    tunedFrames = Math.abs(shownCents) <= IN_TUNE ? tunedFrames + 1 : 0;
    const tuned = tunedFrames >= 3;
    g.set(shownCents, tuned);
    centsEl.textContent = far ? (shownCents > 0 ? '> +50 cents' : '< −50 cents') : `${c > 0 ? '+' : c < 0 ? '−' : ''}${Math.abs(c)} cents`;
    hintEl.className = `tn-hint${tuned ? ' ok' : ''}`;
    hintEl.textContent = tuned ? 'Afinado' : shownCents < 0 ? (tuning ? 'Grave: tensa la cuerda' : 'Grave') : tuning ? 'Aguda: afloja la cuerda' : 'Aguda';
  }

  // Detección de golpes: se espera ~0,4 s tras el golpe para tener su sonido entero
  let floor = 0.002;
  let pendingAt = 0;
  let cooldownUntil = 0;

  function drumFrame(now: number, buf: Float32Array) {
    const tail = rms(buf.subarray(buf.length - 2048));
    meterFill.style.width = `${Math.max(0, Math.min(100, ((20 * Math.log10(tail * 1.41 + 1e-9) + 60) / 60) * 100)).toFixed(0)}%`;
    if (pendingAt) {
      if (now - pendingAt < 400) return;
      pendingAt = 0;
      cooldownUntil = now + 200;
      const r = analyzeHit(buf, mic.sampleRate, findOnset(buf, mic.sampleRate));
      if (r) showDrumHit(r.freq);
      else {
        hintEl.className = 'tn-hint';
        hintEl.textContent = 'No se distingue un tono claro: golpea otra vez, más cerca del aro';
      }
      return;
    }
    if (now < cooldownUntil) return;
    if (tail > Math.max(0.006, floor * 6)) {
      pendingAt = now;
      return;
    }
    floor = floor * 0.93 + tail * 0.07;
  }

  function showDrumHit(freq: number) {
    const t = st();
    drumLast = freq;
    drumHistory = [freq, ...drumHistory].slice(0, 8);
    const n = nearestNote(freq, t.a4);
    const nm = noteName(n.midi, t.notation);
    noteEl.textContent = freq.toFixed(1).replace('.', ',');
    octEl.textContent = 'Hz';
    const rounded = Math.round(n.cents);
    targetEl.textContent = `≈ ${nm.name}${nm.octave} ${rounded > 0 ? '+' : rounded < 0 ? '−' : '±'}${Math.abs(rounded)} cents`;
    if (drumRef === null) {
      g.set(n.cents, false);
      centsEl.textContent = '';
      hintEl.className = 'tn-hint';
      hintEl.textContent = 'Fija una referencia para igualar los tornillos';
    } else {
      const cents = 1200 * Math.log2(freq / drumRef);
      const dHz = freq - drumRef;
      const same = Math.abs(cents) <= 8;
      g.set(cents, same);
      const d = Math.abs(dHz) < 0.05 ? '0,0' : `${dHz > 0 ? '+' : '−'}${Math.abs(dHz).toFixed(1).replace('.', ',')}`;
      centsEl.textContent = `${d} Hz respecto a la referencia`;
      hintEl.className = `tn-hint${same ? ' ok' : ''}`;
      hintEl.textContent = same ? 'Igual que la referencia' : cents > 0 ? 'Más agudo: afloja este tornillo' : 'Más grave: aprieta este tornillo';
    }
    renderDrum();
  }

  function renderMicBtn() {
    micBtn.replaceChildren(icon(mic.open ? ICONS.stop : ICONS.mic, 20), mic.open ? 'Parar el afinador' : 'Empezar a afinar');
    micBtn.classList.toggle('on', mic.open);
    display.classList.toggle('live', mic.open);
  }

  async function startMic() {
    msg.textContent = '';
    // El metrónomo se colaría en el micrófono
    if (app.state !== 'stopped') app.stop();
    try {
      await mic.start(analyzer.size);
    } catch (e) {
      msg.textContent = MIC_ERRORS[e instanceof MicOpenError ? e.code : 'unknown'];
      msg.classList.add('error');
      renderMicBtn();
      return;
    }
    msg.classList.remove('error');
    if (mic.processing.length) {
      msg.textContent = `Este dispositivo mantiene activada la ${mic.processing.map((k) => PROCESSING_NAMES[k]).join(', ')}. La lectura puede ser menos estable.`;
    }
    smoother.reset();
    showIdle(st().instrument === 'drum' ? 'Golpea el parche' : currentTuning() ? 'Toca una cuerda' : 'Toca una nota');
    lastHit = 0;
    pendingAt = 0;
    floor = 0.002;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(frame);
    renderMicBtn();
  }

  function stopMic() {
    cancelAnimationFrame(raf);
    raf = 0;
    mic.stop();
    meterFill.style.width = '0%';
    showIdle('Pulsa «Empezar a afinar» y permite el uso del micrófono');
    renderMicBtn();
  }

  async function toggleMic() {
    if (mic.open) stopMic();
    else await startMic();
  }

  root.append(head, display, strings, drumPanel, prefs);
  renderHead();
  renderStrings();
  renderDrum();
  renderPrefs();
  stopMic();
  msg.textContent = '';

  app.store.subscribe((keys) => {
    if (keys.has('tuner') || keys.has('all')) {
      const size = windowFor(st().instrument);
      if (size !== analyzer.size) {
        analyzer = new PitchAnalyzer(size);
        mic.setSize(size);
      }
      smoother.reset();
      renderHead();
      renderStrings();
      renderDrum();
      renderPrefs();
      if (mic.open) showIdle(st().instrument === 'drum' ? 'Golpea el parche' : currentTuning() ? 'Toca una cuerda' : 'Toca una nota');
    }
    // Al salir de la pestaña se cierra el micrófono
    if ((keys.has('tab') || keys.has('all')) && app.store.state.tab !== 'tuner' && mic.open) stopMic();
  });
  // Al reproducir algo (por ejemplo, con el teclado) se cierra el micrófono
  app.onTransport(() => {
    if (app.state === 'playing' && mic.open) stopMic();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && mic.open) stopMic();
  });

  return { el: root };
}
