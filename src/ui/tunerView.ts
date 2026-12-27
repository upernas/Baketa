import type { Controller } from '../app/controller';
import { MicInput, MicOpenError, type MicError } from '../audio/mic';
import { analyzeHit, findOnset } from '../audio/drumPitch';
import { MIN_RMS, PitchAnalyzer, RANGES, rms, windowFor, type PitchMode } from '../audio/pitch';
import { PitchTracker } from '../core/pitchTracker';
import {
  A4_MAX, A4_MIN, INSTRUMENT_NAMES, TUNER_INSTRUMENTS, TUNINGS, centsToString, matchString, midiToFreq, nearestNote, noteName,
  parseNote, tuningsFor, type TunerInstrument, type TuningDef,
} from '../core/tuning';
import type { TunerState } from '../core/types';
import { ICONS, field, h, icon, segmented, select, stepper } from './dom';
import type { View } from './metronomeView';

const SVG = 'http://www.w3.org/2000/svg';
/** Margen dentro del cual la nota se da por afinada, en cents */
const IN_TUNE = 4;
/** Segundos visibles en la gráfica */
const CHART_S = 8;

const modeOf = (i: TunerInstrument): PitchMode =>
  i === 'drum' || i === 'chromatic' ? i
    : i === 'bass' || i === 'doublebass' ? 'bass'
      : i === 'violin' || i === 'viola' || i === 'cello' ? 'strings' : 'guitar';

/** Tonalidad de los instrumentos transpositores → semitonos que se suman a la nota que suena */
const TRANSPOSE: { value: string; label: string }[] = [
  { value: '0', label: 'Do · sin transposición' },
  { value: '2', label: 'Si♭ · trompeta, clarinete, saxo tenor' },
  { value: '9', label: 'Mi♭ · saxo alto y barítono' },
  { value: '7', label: 'Fa · trompa' },
  { value: '3', label: 'La · clarinete en La' },
];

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

/** Sustituye el contenido, ignorando los huecos (null). */
const put = (el: HTMLElement, ...kids: (Node | null)[]) => el.replaceChildren(...kids.filter((k): k is Node => k !== null));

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

interface ChartPoint {
  t: number;
  cents: number;
  live: boolean;
  /** Nombre de la nota si empieza aquí */
  mark?: string;
}

/** Gráfica del tono en el tiempo: zona verde = afinado, abajo grave, arriba agudo. */
function chart() {
  const el = h('canvas', { class: 'tn-chart', role: 'img', 'aria-label': 'Gráfica del tono en los últimos segundos' });
  const css = (n: string) => getComputedStyle(el).getPropertyValue(n).trim();
  let pts: ChartPoint[] = [];
  return {
    el,
    push: (p: ChartPoint) => {
      pts.push(p);
      while (pts.length && pts[0].t < p.t - CHART_S * 1000) pts.shift();
    },
    clear: () => (pts = []),
    draw(now: number) {
      const w = el.clientWidth;
      const ht = el.clientHeight;
      if (!w || !ht) return;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(ht * dpr)) {
        el.width = Math.round(w * dpr);
        el.height = Math.round(ht * dpr);
      }
      const c = el.getContext('2d')!;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, ht);
      const left = 34;
      const right = w - 14;
      const y = (cents: number) => ht / 2 - (Math.max(-50, Math.min(50, cents)) / 50) * (ht / 2 - 12);
      const x = (t: number) => right - ((now - t) / (CHART_S * 1000)) * (right - left);
      c.font = `11px ${css('--font') || 'sans-serif'}`;
      c.textBaseline = 'middle';
      c.globalAlpha = 0.25;
      c.fillStyle = css('--ok');
      c.fillRect(left, y(IN_TUNE), right - left, y(-IN_TUNE) - y(IN_TUNE));
      c.globalAlpha = 1;
      for (const v of [-50, -25, 0, 25, 50]) {
        c.strokeStyle = css('--line');
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(left, y(v));
        c.lineTo(right, y(v));
        c.stroke();
        c.fillStyle = css('--muted');
        c.textAlign = 'right';
        c.fillText(v > 0 ? `+${v}` : String(v).replace('-', '−'), left - 6, y(v));
      }
      c.save();
      c.beginPath();
      c.rect(left, 0, right - left + 14, ht);
      c.clip();
      c.textAlign = 'left';
      for (const p of pts) {
        if (!p.mark) continue;
        c.strokeStyle = css('--steel-dim');
        c.beginPath();
        c.moveTo(x(p.t), 0);
        c.lineTo(x(p.t), ht);
        c.stroke();
        c.fillStyle = css('--muted');
        c.fillText(p.mark, x(p.t) + 4, 8);
      }
      c.strokeStyle = css('--brass');
      c.lineWidth = 3;
      c.lineJoin = 'round';
      c.lineCap = 'round';
      c.beginPath();
      let prev: ChartPoint | null = null;
      for (const p of pts) {
        if (!p.live) {
          prev = null;
          continue;
        }
        if (!prev || p.mark || p.t - prev.t > 300) c.moveTo(x(p.t), y(p.cents));
        else c.lineTo(x(p.t), y(p.cents));
        prev = p;
      }
      c.stroke();
      const last = pts[pts.length - 1];
      if (last?.live && now - last.t < 400) {
        c.fillStyle = Math.abs(last.cents) <= IN_TUNE ? css('--ok') : css('--brass');
        c.beginPath();
        c.arc(right, y(last.cents), 7, 0, Math.PI * 2);
        c.fill();
      }
      c.restore();
    },
  };
}

export function tunerView(app: Controller): View {
  const st = () => app.store.state.tuner;
  const update = (fn: (t: TunerState) => void) => app.store.update('tuner', (s) => fn(s.tuner));
  const root = h('section', { class: 'view view-tuner', 'aria-label': 'Afinador' });
  const mic = new MicInput(app.audio);
  let analyzer = new PitchAnalyzer(windowFor(modeOf(st().instrument)));
  const tracker = new PitchTracker();
  const graph = chart();
  let locked = -1; // cuerda fijada a mano (−1 = automática)
  let wantedMic = '';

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
  const viewBar = h('div', { class: 'tn-viewbar' });
  const strings = h('div', { class: 'tn-strings' });
  const display = h(
    'div',
    { class: 'panel tn-display' },
    viewBar,
    g.el,
    graph.el,
    h('div', { class: 'tn-readout' }, h('div', { class: 'tn-notebox' }, noteEl, octEl), targetEl, centsEl, hintEl),
    meter,
    strings,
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
  const prefs = h('details', { class: 'panel tn-prefs' });
  let stringBtns: HTMLButtonElement[] = [];
  let activeString = -1;

  const currentTuning = (): TuningDef | null => {
    const t = st();
    const inst = t.instrument;
    if (inst === 'chromatic' || inst === 'drum') return null;
    return TUNINGS.find((x) => x.id === t.tuning[inst] && x.instrument === inst) ?? tuningsFor(inst)[0];
  };

  const nameOf = (midi: number) => noteName(midi, st().notation, st().accidentals);
  const waiting = () => (st().instrument === 'drum' ? 'Golpea el parche' : currentTuning() ? 'Toca una cuerda' : 'Toca una nota');

  function renderHead() {
    const t = st();
    const tuning = currentTuning();
    const list = tuning ? tuningsFor(tuning.instrument) : [];
    put(head,
      field('Instrumento', select<TunerInstrument>(
        TUNER_INSTRUMENTS.map((v) => ({ value: v, label: INSTRUMENT_NAMES[v] })),
        t.instrument,
        (v) => update((x) => (x.instrument = v)),
        { 'aria-label': 'Instrumento' },
      )),
      tuning && list.length > 1
        ? field('Afinación', select<string>(
            list.map((x) => ({ value: x.id, label: `${x.name} · ${x.notes.map((n) => nameOf(parseNote(n)).name).join(' ')}` })),
            tuning.id,
            (v) => update((x) => (x.tuning[tuning.instrument] = v)),
            { 'aria-label': 'Afinación' },
          ))
        : null,
      t.instrument === 'drum'
        ? h('p', { class: 'hint' }, 'Cajas, bombos, toms y otra percusión con parche. Golpea suave, siempre igual, a 2–3 cm del aro y delante de cada tornillo. Apaga el otro parche con la mano o un paño.')
        : null,
    );
  }

  function renderViewBar() {
    const drum = st().instrument === 'drum';
    const asChart = st().view === 'chart' && !drum;
    viewBar.replaceChildren(
      drum
        ? h('span')
        : segmented<TunerState['view']>(
            [{ value: 'needle', label: 'Aguja' }, { value: 'chart', label: 'Gráfica' }],
            st().view,
            (v) => update((x) => (x.view = v)),
            'small',
            'Vista del afinador',
          ),
    );
    g.el.style.display = asChart ? 'none' : '';
    graph.el.hidden = !asChart;
  }

  function setLock(i: number) {
    locked = locked === i ? -1 : i;
    tracker.reset();
    graph.clear();
    renderStrings();
    showIdle(mic.open ? waiting() : hintEl.textContent ?? '');
  }

  function renderStrings() {
    const tuning = currentTuning();
    strings.hidden = !tuning;
    stringBtns = [];
    activeString = -1;
    if (!tuning) return;
    const n = tuning.notes.length;
    if (locked >= n) locked = -1;
    stringBtns = tuning.notes.map((note, i) => {
      const nm = nameOf(parseNote(note));
      return h(
        'button',
        {
          type: 'button',
          class: `tn-string${locked === i ? ' locked' : ''}`,
          'aria-pressed': String(locked === i),
          'aria-label': `Cuerda ${n - i}, ${nm.name}${nm.octave}: ${locked === i ? 'soltar' : 'afinar solo esta'}`,
          onclick: () => setLock(i),
        },
        h('small', null, String(n - i)),
        h('b', null, nm.name),
        h('sub', null, String(nm.octave)),
      );
    });
    strings.replaceChildren(
      h('div', { class: 'tn-string-row' }, stringBtns),
      h(
        'div',
        { class: 'tn-lockbar' },
        h('span', { class: 'hint' }, locked < 0 ? 'Automático. Toca una nota para fijarla.' : `Fijada la cuerda ${n - locked}.`),
        locked < 0
          ? null
          : h('button', { type: 'button', class: 'btn small', onclick: () => setLock(locked) }, 'Automático'),
        locked < 0
          ? null
          : h('button', { type: 'button', class: 'btn small', onclick: () => setDrone(droneMidi === null ? parseNote(tuning.notes[locked]) : null) }, icon(droneMidi === null ? ICONS.speaker : ICONS.stop, 16), droneMidi === null ? 'Oír la nota' : 'Parar la nota'),
      ),
    );
  }

  /* ---------- nota de referencia ---------- */
  const refPanel = h('details', { class: 'panel tn-prefs' });
  let droneMidi: number | null = null;
  let refMidi = 69;

  function setDrone(midi: number | null) {
    droneMidi = midi;
    app.audio.drone(midi === null ? null : midiToFreq(midi, st().a4));
    tracker.reset();
    renderRef();
    renderStrings();
  }

  function renderRef() {
    const open = refPanel.open;
    const nm = nameOf(refMidi);
    const pick = (m: number) => {
      refMidi = Math.max(24, Math.min(96, m));
      if (droneMidi !== null) setDrone(refMidi);
      else renderRef();
    };
    const playing = droneMidi !== null;
    refPanel.replaceChildren(
      h('summary', null, h('h3', null, 'Nota de referencia')),
      h('p', { class: 'hint' }, 'Suena de forma continua para afinar de oído.'),
      field('Nota', select<string>(
        Array.from({ length: 12 }, (_, i) => ({ value: String(i), label: nameOf(60 + i).name })),
        String(refMidi % 12),
        (v) => pick(refMidi - (refMidi % 12) + Number(v)),
        { 'aria-label': 'Nota' },
      ), 'inline'),
      field('Octava', stepper(nm.octave, 1, 6, (v) => pick(refMidi + (v - nm.octave) * 12), 'octava'), 'inline'),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: `btn${playing ? '' : ' primary'}`, onclick: () => setDrone(playing ? null : refMidi) }, icon(playing ? ICONS.stop : ICONS.play, 18), playing ? 'Parar' : `Oír ${nm.name}${nm.octave} · ${fmtHz(midiToFreq(refMidi, st().a4))}`),
      ),
    );
    refPanel.open = open;
  }

  function renderPrefs() {
    const open = prefs.open;
    const t = st();
    put(prefs,
      h('summary', null, h('h3', null, 'Ajustes del afinador')),
      field('Sensibilidad del micrófono', segmented<TunerState['sensitivity']>(
        [{ value: 'low', label: 'Baja' }, { value: 'medium', label: 'Media' }, { value: 'high', label: 'Alta' }],
        t.sensitivity,
        (v) => update((x) => (x.sensitivity = v)),
        'small',
        'Sensibilidad',
      ), 'inline'),
      h('p', { class: 'hint' }, 'Alta si el instrumento suena flojo (eléctrica sin ampli). Baja si hay mucho ruido alrededor.'),
      mic.devices.length > 1
        ? field('Micrófono', select<string>(
            mic.devices.map((d) => ({ value: d.id, label: d.label })),
            mic.deviceId,
            (v) => {
              wantedMic = v;
              if (mic.open) {
                stopMic();
                void startMic();
              }
            },
            { 'aria-label': 'Micrófono' },
          ), 'inline')
        : null,
      field('Referencia (La4)', h('div', { class: 'row' }, stepper(t.a4, A4_MIN, A4_MAX, (v) => update((x) => (x.a4 = v)), 'Hz del La4'), h('span', { class: 'muted' }, 'Hz')), 'inline'),
      field('Notación', segmented<TunerState['notation']>(
        [{ value: 'latin', label: 'Do Re Mi' }, { value: 'english', label: 'C D E' }],
        t.notation,
        (v) => update((x) => (x.notation = v)),
        'small',
        'Notación',
      ), 'inline'),
      field('Alteraciones', segmented<TunerState['accidentals']>(
        [{ value: 'sharp', label: 'Sostenidos ♯' }, { value: 'flat', label: 'Bemoles ♭' }],
        t.accidentals,
        (v) => update((x) => (x.accidentals = v)),
        'small',
        'Alteraciones',
      ), 'inline'),
      t.instrument === 'chromatic'
        ? field('Tonalidad del instrumento', select<string>(TRANSPOSE, String(t.transpose), (v) => update((x) => (x.transpose = Number(v))), { 'aria-label': 'Tonalidad del instrumento' }), 'inline')
        : null,
    );
    prefs.open = open;
  }

  /* ---------- lectura en vivo ---------- */
  let raf = 0;
  let lastFrame = 0;
  let lastMidi: number | null = null;
  let tunedFrames = 0;

  function showIdle(text: string) {
    noteEl.textContent = '—';
    octEl.textContent = '';
    targetEl.textContent = '';
    centsEl.textContent = '';
    hintEl.textContent = text;
    hintEl.className = 'tn-hint';
    g.set(null, false);
    display.classList.remove('held');
    lastMidi = null;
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
    const level = rms(buf);
    // Nivel de entrada, en escala logarítmica de −70 a −10 dBFS
    meterFill.style.width = `${Math.max(0, Math.min(100, ((20 * Math.log10(level + 1e-9) + 70) / 60) * 100)).toFixed(0)}%`;
    if (t.view === 'chart') graph.draw(now);
    // Con la nota de referencia sonando, el micrófono solo la oiría a ella
    if (droneMidi !== null) return;

    const reading = analyzer.analyze(buf, mic.sampleRate, RANGES[modeOf(t.instrument)], MIN_RMS[t.sensitivity]);
    const track = tracker.push(reading?.freq ?? null, now);
    if (track.freq === null) {
      if (lastMidi !== null) showIdle(waiting());
      return;
    }
    // Al apagarse el sonido se queda la última lectura, atenuada
    display.classList.toggle('held', track.state === 'held');
    if (track.state === 'held') return;

    const freq = track.freq;
    const tuning = currentTuning();
    let midi: number;
    let cents: number;
    if (tuning) {
      let index = locked;
      if (locked >= 0) cents = centsToString(freq, parseNote(tuning.notes[locked]), t.a4);
      else ({ index, cents } = matchString(freq, tuning, t.a4));
      midi = parseNote(tuning.notes[index]);
      setActiveString(index);
      targetEl.textContent = `Cuerda ${tuning.notes.length - index} · objetivo ${fmtHz(midiToFreq(midi, t.a4))} · oído ${fmtHz(freq)}`;
    } else {
      const n = nearestNote(freq, t.a4);
      midi = n.midi;
      cents = n.cents;
      targetEl.textContent = fmtHz(freq);
    }
    const nm = nameOf(tuning ? midi : midi + t.transpose);
    noteEl.textContent = nm.name;
    octEl.textContent = String(nm.octave);

    const fresh = track.onset || midi !== lastMidi;
    lastMidi = midi;
    graph.push({ t: now, cents, live: true, ...(fresh ? { mark: `${nm.name}${nm.octave}` } : {}) });

    const c = Math.round(cents);
    const semis = Math.round(Math.abs(cents) / 100);
    const far = Math.abs(cents) > 50;
    // Con histéresis: una vez afinada no parpadea por 1 cent
    tunedFrames = Math.abs(cents) <= (tunedFrames >= 3 ? IN_TUNE + 2 : IN_TUNE) ? tunedFrames + 1 : 0;
    const tuned = tunedFrames >= 3;
    g.set(cents, tuned);
    centsEl.textContent = far
      ? semis < 1 ? `${cents > 0 ? '+' : '−'}${Math.abs(c)} cents` : `${cents > 0 ? 'sobran' : 'faltan'} ~${semis} semitono${semis > 1 ? 's' : ''}`
      : `${c > 0 ? '+' : c < 0 ? '−' : ''}${Math.abs(c)} cents`;
    hintEl.className = `tn-hint${tuned ? ' ok' : cents < 0 ? ' flat' : ' sharp'}`;
    hintEl.textContent = tuned ? 'Afinado' : cents < 0 ? (tuning ? 'Grave: tensa la cuerda' : 'Grave') : tuning ? 'Aguda: afloja la cuerda' : 'Aguda';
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
      const r = analyzeHit(buf, mic.sampleRate, findOnset(buf, mic.sampleRate), drumRef);
      if (r) showDrumHit(r.freq);
      else {
        hintEl.className = 'tn-hint';
        hintEl.textContent = drumRef === null
          ? 'No se distingue un tono claro: golpea otra vez, más cerca del aro'
          : 'En ese golpe no suena el tono de la referencia: golpea otra vez';
      }
      return;
    }
    if (now < cooldownUntil) return;
    if (tail > Math.max({ low: 0.015, medium: 0.004, high: 0.0015 }[st().sensitivity], floor * 6)) {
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
    const nm = nameOf(n.midi);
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
      // Dos golpes en el mismo punto ya varían cerca de 0,6 Hz (medido con un tom real)
      const same = Math.abs(cents) <= 10 || Math.abs(dHz) <= 1;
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
      setDrone(null);
      await mic.start(analyzer.size, wantedMic);
    } catch (e) {
      msg.textContent = MIC_ERRORS[e instanceof MicOpenError ? e.code : 'unknown'];
      msg.classList.add('error');
      renderMicBtn();
      return;
    }
    msg.classList.remove('error');
    if (mic.bluetooth) {
      msg.textContent = 'Se está usando el micrófono de los auriculares Bluetooth, que recorta mucho el sonido. Desconéctalos o elige otro micrófono en los ajustes del afinador.';
    } else if (mic.processing.length) {
      msg.textContent = `Este dispositivo mantiene activada la ${mic.processing.map((k) => PROCESSING_NAMES[k]).join(', ')}. La lectura puede ser menos estable.`;
    }
    tracker.reset();
    graph.clear();
    showIdle(waiting());
    renderPrefs();
    app.keepAwake(true);
    pendingAt = 0;
    floor = 0.002;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(frame);
    renderMicBtn();
  }

  function stopMic() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (mic.open) app.keepAwake(false);
    mic.stop();
    meterFill.style.width = '0%';
    showIdle('Pulsa «Empezar a afinar» y permite el uso del micrófono');
    renderMicBtn();
  }

  async function toggleMic() {
    if (mic.open) stopMic();
    else await startMic();
  }

  root.append(head, display, drumPanel, refPanel, prefs);
  renderViewBar();
  renderRef();
  renderHead();
  renderStrings();
  renderDrum();
  renderPrefs();
  stopMic();
  msg.textContent = '';

  let lastInst = `${st().instrument}${currentTuning()?.id}`;
  app.store.subscribe((keys) => {
    if (keys.has('tuner') || keys.has('all')) {
      const inst = `${st().instrument}${currentTuning()?.id}`;
      if (inst !== lastInst) locked = -1;
      lastInst = inst;
      if (droneMidi !== null) app.audio.drone(midiToFreq(droneMidi, st().a4));
      const size = windowFor(modeOf(st().instrument));
      if (size !== analyzer.size) {
        analyzer = new PitchAnalyzer(size);
        mic.setSize(size);
      }
      tracker.reset();
      graph.clear();
      renderHead();
      renderViewBar();
      renderRef();
      renderStrings();
      renderDrum();
      renderPrefs();
      if (mic.open) showIdle(waiting());
    }
    // Al salir de la pestaña se cierra el micrófono
    if ((keys.has('tab') || keys.has('all')) && app.store.state.tab !== 'tuner') {
      if (droneMidi !== null) setDrone(null);
      if (mic.open) stopMic();
    }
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
