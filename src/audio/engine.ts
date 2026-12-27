import type { KitId } from '../core/types';
import { PAN } from './kits';
import { SOUNDS, SOUND_MAP, renderSound } from './sounds';

type Bus = 'met' | 'beat';


/** Una variante grabada: buffer y ganancia para igualar su capa de dinámica. */
interface Take {
  buf: AudioBuffer;
  gain: number;
}
/** Capas de dinámica de un instrumento grabado: ghost, normal, acento. */
type Layers = Partial<Record<'g' | 'n' | 'a', Take[]>>;
type KitManifest = Record<string, Partial<Record<'g' | 'n' | 'a', [string, number][]>>>;

/** Tom medio: en la batería de jazz no está grabado y se obtiene del tom agudo bajándolo unos 3 semitonos. */
const DERIVED: Record<string, { from: string; rate: number }> = { tomM: { from: 'tomH', rate: 0.84 } };
/** Nivel general de las muestras respecto a los sonidos sintetizados. */
const SAMPLE_GAIN = 0.62;
/** Ganancia por nivel con los sonidos sintetizados (0 nada, 1 ghost, 2 normal, 3 acento, 4 flam). */
export const SYNTH_GAIN = [0, 0.3, 0.74, 1, 0.9];
const FLAM_GAP = 0.028;

interface Scheduled {
  src: AudioBufferSourceNode;
  time: number;
}

type AudioSessionNavigator = Navigator & { audioSession?: { type: string } };

const ctxPan = (ctx: AudioContext, v: number): StereoPannerNode => {
  const p = ctx.createStereoPanner();
  p.pan.value = v;
  return p;
};

/** Curva de recorte suave: lineal casi hasta el final y sin pasar nunca de ±0,98. */
function softClipCurve(): Float32Array<ArrayBuffer> {
  const n = 2048;
  const curve = new Float32Array(n);
  const k = 1.6;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = (0.98 * Math.tanh(k * x)) / Math.tanh(k);
  }
  return curve;
}

/**
 * Grafo:  voz → ganancia de nota → [canal de instrumento] → bus (met / beat) → master → limitador → salida
 */
export class AudioEngine {
  ctx: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private master!: GainNode;
  /** Último nodo antes de los altavoces (para medir el nivel de salida en pruebas) */
  output: AudioNode | null = null;
  private buses!: Record<Bus, GainNode>;
  private channels = new Map<string, GainNode>();
  private scheduled = new Set<Scheduled>();
  private openHat: { gain: GainNode; time: number } | null = null;
  private initPromise: Promise<void> | null = null;
  private pendingLevels = { master: 0.9, met: 0.9, beat: 0.9 };
  private pendingChannels = new Map<string, number>();
  private kits = new Map<KitId, Map<string, Layers>>();
  private kitJobs = new Map<KitId, Promise<void>>();
  /** Percusión común (cencerro, clave, congas, shaker, palmada) */
  private perc: Map<string, Layers> | null = null;
  private rr = new Map<string, number>();
  kitId: KitId = 'rock';
  /** Se lee al crear el AudioContext; cambiarlo requiere recargar la app. */
  lowLatency = false;

  get ready(): boolean {
    return this.ctx !== null && this.buffers.size > 0;
  }

  now(): number {
    return this.ctx?.currentTime ?? 0;
  }

  /** Latencia de salida estimada, para alinear la parte visual con lo que se oye. */
  outputLatency(): number {
    const c = this.ctx;
    if (!c) return 0;
    return (c.outputLatency || 0) + (c.baseLatency || 0);
  }

  /** Debe llamarse desde un gesto del usuario (requisito de los navegadores móviles). */
  init(): Promise<void> {
    if (this.initPromise) {
      void this.ctx?.resume();
      return this.initPromise;
    }
    this.initPromise = (async () => {
      const nav = navigator as AudioSessionNavigator;
      // iOS: reproducir aunque el interruptor de silencio esté activado
      if (nav.audioSession) nav.audioSession.type = 'playback';

      const ctx = new AudioContext({ latencyHint: this.lowLatency ? 'interactive' : 'playback' });
      this.ctx = ctx;
      void ctx.resume();

      // Etapa final de volumen. Los clicks son picos muy cortos: con los volúmenes al
      // máximo ya rozaban 0 dBFS pero con poca energía (medido: −15 dBFS de RMS al
      // sonar). Se suben +6 dB y un limitador rápido aplana solo esos picos, de modo
      // que se oyen más fuerte sin distorsionar. Un recortador suave hace de seguro.
      const makeup = ctx.createGain();
      makeup.gain.value = 2;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.001;
      limiter.release.value = 0.08;
      const safety = ctx.createWaveShaper();
      safety.curve = softClipCurve();
      safety.oversample = 'none';
      makeup.connect(limiter).connect(safety).connect(ctx.destination);
      this.output = safety;

      this.master = ctx.createGain();
      this.master.connect(makeup);
      this.buses = { met: ctx.createGain(), beat: ctx.createGain() };
      this.buses.met.connect(this.master);
      this.buses.beat.connect(this.master);
      this.setVolumes(this.pendingLevels.master, this.pendingLevels.met, this.pendingLevels.beat);

      // Buffer silencioso: desbloquea el audio en Safari
      const silent = ctx.createBufferSource();
      silent.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      silent.connect(ctx.destination);
      silent.start();

      const rendered = await Promise.all(SOUNDS.map((s) => renderSound(s, ctx.sampleRate)));
      SOUNDS.forEach((s, i) => this.buffers.set(s.id, rendered[i]));
      void this.loadKit(this.kitId);
    })();
    return this.initPromise;
  }

  async resume(): Promise<void> {
    if (this.ctx && this.ctx.state !== 'running') await this.ctx.resume();
  }

  /** Permite sustituir un sonido por un sample propio (p. ej. un .wav libre de derechos). */
  async loadSample(id: string, url: string): Promise<void> {
    await this.init();
    const data = await (await fetch(url)).arrayBuffer();
    this.buffers.set(id, await this.ctx!.decodeAudioData(data));
  }

  /** Descarga y decodifica una batería. No falla: sin red suenan los sonidos sintetizados. */
  loadKit(id: KitId): Promise<void> {
    if (id === 'synth') return Promise.resolve();
    const known = this.kitJobs.get(id);
    if (known) return known;
    const ctx = this.ctx;
    if (!ctx) return Promise.resolve();
    const job = Promise.all([this.fetchKit(ctx, id), this.perc ?? this.fetchKit(ctx, 'perc')])
      .then(([kit, perc]) => {
        this.perc = perc;
        this.kits.set(id, kit);
        // Cada batería ocupa unos 15 MB en memoria: se conservan las tres últimas
        for (const old of [...this.kits.keys()]) {
          if (this.kits.size <= 3) break;
          if (old === id || old === this.kitId) continue;
          this.kits.delete(old);
          this.kitJobs.delete(old);
        }
      })
      .catch(() => {
        this.kitJobs.delete(id);
      });
    this.kitJobs.set(id, job);
    return job;
  }

  private async fetchKit(ctx: AudioContext, folder: string): Promise<Map<string, Layers>> {
    const base = new URL(`kits/${folder}/`, document.baseURI);
    const res = await fetch(new URL('kit.json', base));
    if (!res.ok) throw new Error(String(res.status));
    const man = (await res.json()) as KitManifest;
    const cache = new Map<string, Promise<AudioBuffer>>();
    const get = (f: string) => {
      if (!cache.has(f)) {
        cache.set(f, fetch(new URL(f, base)).then((r) => {
          if (!r.ok) throw new Error(String(r.status));
          return r.arrayBuffer();
        }).then((d) => ctx.decodeAudioData(d)));
      }
      return cache.get(f)!;
    };
    const kit = new Map<string, Layers>();
    await Promise.all(
      Object.entries(man).map(async ([id, layers]) => {
        const out: Layers = {};
        for (const [L, takes] of Object.entries(layers) as ['g' | 'n' | 'a', [string, number][]][]) {
          out[L] = await Promise.all(takes.map(async ([f, gain]) => ({ buf: await get(f), gain })));
        }
        kit.set(id, out);
      }),
    );
    return kit;
  }

  /** Descarga los archivos de todas las baterías (el service worker los guarda) para usarlas sin conexión. */
  async downloadKits(ids: KitId[], onProgress: (done: number, total: number) => void): Promise<boolean> {
    try {
      const urls: string[] = [];
      for (const folder of [...ids.filter((i) => i !== 'synth'), 'perc']) {
        const base = new URL(`kits/${folder}/`, document.baseURI);
        const man = (await (await fetch(new URL('kit.json', base))).json()) as KitManifest;
        for (const layers of Object.values(man)) for (const takes of Object.values(layers)) for (const [f] of takes ?? []) urls.push(new URL(f, base).href);
      }
      const list = [...new Set(urls)];
      for (let i = 0; i < list.length; i += 6) {
        await Promise.all(list.slice(i, i + 6).map(async (u) => {
          const r = await fetch(u);
          if (!r.ok) throw new Error(String(r.status));
          await r.arrayBuffer();
        }));
        onProgress(Math.min(i + 6, list.length), list.length);
      }
      return true;
    } catch {
      return false;
    }
  }

  /** ¿Está lista la batería elegida? */
  get kitReady(): boolean {
    return this.kitId === 'synth' || this.kits.has(this.kitId);
  }

  setKit(id: KitId): void {
    this.kitId = id;
    if (this.ctx) void this.loadKit(id);
  }

  private take(id: string, layer: 'g' | 'n' | 'a'): (Take & { rate: number }) | null {
    const kit = this.kits.get(this.kitId);
    if (!kit) return null;
    let rate = 1;
    let src = kit.get(id) ?? this.perc?.get(id);
    if (!src && DERIVED[id]) {
      src = kit.get(DERIVED[id].from);
      rate = DERIVED[id].rate;
    }
    const list = src && (src[layer] ?? src.n ?? src.a ?? src.g);
    if (!list?.length) return null;
    const k = (this.rr.get(id + layer) ?? 0) + 1;
    this.rr.set(id + layer, k);
    return { ...list[k % list.length], rate };
  }

  /**
   * Golpe de un instrumento del beat con su nivel (1 ghost, 2 normal, 3 acento, 4 flam).
   * Cada nivel usa su propia grabación y se alternan variantes con una pequeña
   * variación de volumen, como un batería real (las cajas de ritmos no varían).
   */
  hit(id: string, time: number, level: number, scale = 1, bus: Bus = 'beat'): void {
    if (!level) return;
    const machine = this.kitId === '808' || this.kitId === '909';
    const k = SAMPLE_GAIN * scale * (machine ? 1 : 1 + (Math.random() - 0.5) * 0.14);
    if (level === 4) {
      const flam = id === 'snare' && this.kits.get(this.kitId)?.has('snareFlam') ? this.take('snareFlam', 'n') : null;
      if (flam) return this.playBuf(id, flam.buf, time, flam.gain * k, bus, flam.rate);
      const grace = this.take(id, 'g');
      if (grace && time - FLAM_GAP > this.now()) this.playBuf(id, grace.buf, time - FLAM_GAP, grace.gain * k * 1.2, bus, grace.rate);
    }
    const t = this.take(id, level === 1 ? 'g' : level >= 3 ? 'a' : 'n');
    if (t) return this.playBuf(id, t.buf, time, t.gain * k, bus, t.rate);
    if (level === 4 && time - FLAM_GAP > this.now()) this.play(id, time - FLAM_GAP, 0.32 * scale, bus);
    this.play(id, time, SYNTH_GAIN[level] * scale, bus);
  }

  setVolumes(master: number, met: number, beat: number): void {
    this.pendingLevels = { master, met, beat };
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(master, t, 0.015);
    this.buses.met.gain.setTargetAtTime(met, t, 0.015);
    this.buses.beat.gain.setTargetAtTime(beat, t, 0.015);
  }

  setChannel(id: string, vol: number, mute: boolean): void {
    const v = mute ? 0 : vol;
    this.pendingChannels.set(id, v);
    if (!this.ctx) return;
    this.channel(id).gain.setTargetAtTime(v, this.ctx.currentTime, 0.01);
  }

  private channel(id: string): GainNode {
    let g = this.channels.get(id);
    if (!g && this.ctx) {
      g = this.ctx.createGain();
      g.gain.value = this.pendingChannels.get(id) ?? 1;
      const pan = PAN[id] ? ctxPan(this.ctx, PAN[id]) : null;
      if (pan) g.connect(pan).connect(this.buses.beat);
      else g.connect(this.buses.beat);
      this.channels.set(id, g);
    }
    return g!;
  }

  play(sound: string, time: number, gain: number, bus: Bus): void {
    const buf = this.buffers.get(sound);
    if (buf) this.playBuf(sound, buf, time, gain, bus);
  }

  private playBuf(sound: string, buf: AudioBuffer, time: number, gain: number, bus: Bus, rate = 1): void {
    const ctx = this.ctx;
    if (!ctx || gain <= 0) return;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    if (rate !== 1) src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g);
    g.connect(bus === 'beat' && SOUND_MAP.get(sound)?.instrument ? this.channel(sound) : this.buses[bus]);

    // El hi-hat cerrado o de pedal corta el abierto, como en una batería real
    if ((sound === 'hhc' || sound === 'hhp') && this.openHat && this.openHat.time < time) {
      this.openHat.gain.gain.setTargetAtTime(0, time, 0.012);
      this.openHat = null;
    }
    if (sound === 'hho') this.openHat = { gain: g, time };

    const rec: Scheduled = { src, time };
    this.scheduled.add(rec);
    src.onended = () => {
      this.scheduled.delete(rec);
      src.disconnect();
      g.disconnect();
    };
    src.start(Math.max(time, ctx.currentTime));
  }

  preview(sound: string, gain = 0.85): void {
    void this.init().then(() => {
      void this.resume();
      if (this.ctx) this.play(sound, this.ctx.currentTime + 0.01, gain, 'met');
    });
  }

  /** Escucha un instrumento del beat con su nivel (y la batería elegida). */
  previewHit(id: string, level = 2): void {
    void this.init().then(() => {
      void this.resume();
      if (this.ctx) this.hit(id, this.ctx.currentTime + 0.01, level, 0.95, 'met');
    });
  }

  /** Tono de referencia para afinar de oído: onda triangular con entrada y salida suaves. */
  tone(freq: number, seconds = 2.5): void {
    void this.init().then(() => {
      void this.resume();
      const ctx = this.ctx;
      if (!ctx) return;
      const t = ctx.currentTime + 0.01;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.5, t + 0.03);
      g.gain.setValueAtTime(0.5, t + seconds - 0.4);
      g.gain.linearRampToValueAtTime(0, t + seconds);
      osc.connect(g).connect(this.master);
      osc.start(t);
      osc.stop(t + seconds + 0.05);
      osc.onended = () => g.disconnect();
    });
  }

  private droneStop: (() => void) | null = null;

  /** Nota de referencia mantenida hasta que se llame con null. Lleva armónicos para que un móvil la dé en graves. */
  drone(freq: number | null): void {
    this.droneStop?.();
    this.droneStop = null;
    if (freq === null) return;
    let cancelled = false;
    this.droneStop = () => (cancelled = true);
    void this.init().then(() => {
      void this.resume();
      const ctx = this.ctx;
      if (!ctx || cancelled) return;
      const g = ctx.createGain();
      const t = ctx.currentTime;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.32, t + 0.05);
      g.connect(this.master);
      const osc = ctx.createOscillator();
      osc.setPeriodicWave(ctx.createPeriodicWave(new Float32Array(7), new Float32Array([0, 1, 0.55, 0.35, 0.2, 0.12, 0.07])));
      osc.frequency.value = freq;
      osc.connect(g);
      osc.start(t);
      osc.onended = () => g.disconnect();
      this.droneStop = () => {
        const e = ctx.currentTime;
        g.gain.cancelScheduledValues(e);
        g.gain.setTargetAtTime(0, e, 0.03);
        osc.stop(e + 0.25);
      };
    });
  }

  /**
   * iOS: con el micrófono abierto la sesión de audio debe ser de grabación; al
   * cerrarlo se vuelve a reproducción, que suena por el altavoz principal.
   */
  setRecording(on: boolean): void {
    const nav = navigator as AudioSessionNavigator;
    if (nav.audioSession) nav.audioSession.type = on ? 'play-and-record' : 'playback';
  }

  /** Cancela las notas ya programadas que aún no han sonado. */
  cancelScheduled(): void {
    const now = this.now();
    for (const rec of this.scheduled) {
      if (rec.time > now + 0.002) {
        try {
          rec.src.stop();
        } catch {
          /* ya detenido */
        }
      }
    }
    this.openHat = null;
  }
}
