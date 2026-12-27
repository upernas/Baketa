import FFT from 'fft.js';

/**
 * Detección de tono para cuerdas e instrumentos melódicos, pensada para el
 * micrófono de un móvil: graves recortados y ruido de fondo.
 *
 * 1. Espectro de unos 0,17 s de señal (0,34 s en el bajo), con ventana de Hann.
 * 2. Se conservan solo los picos que sobresalen del ruido de su zona del espectro.
 * 3. Autocorrelación de esos picos: da el periodo aunque la fundamental no se
 *    oiga (un móvil apenas capta el Mi grave). Se elige el primer máximo alto,
 *    como en el McLeod Pitch Method, para no caer en la octava de abajo.
 * 4. Ajuste fino con la frecuencia interpolada de los primeros armónicos.
 *
 * Es una función pura sobre un bloque de muestras: se prueba sin navegador.
 */

export interface PitchRange {
  min: number;
  max: number;
}

export type PitchMode = 'guitar' | 'bass' | 'drum' | 'strings' | 'chromatic';

export const RANGES: Record<PitchMode, PitchRange> = {
  guitar: { min: 55, max: 1400 },
  bass: { min: 27, max: 500 },
  drum: { min: 30, max: 1100 },
  strings: { min: 36, max: 2000 },
  chromatic: { min: 30, max: 4200 },
};

/** Muestras por análisis: el bajo necesita ventanas más largas para sus graves. */
export const windowFor = (mode: PitchMode): number => (mode === 'drum' ? 32768 : mode === 'bass' ? 16384 : 8192);

export type Sensitivity = 'low' | 'medium' | 'high';

/** Nivel mínimo de entrada (RMS): −50, −66 y −74 dBFS. */
export const MIN_RMS: Record<Sensitivity, number> = { low: 0.0032, medium: 0.0005, high: 0.0002 };
export const MIN_CLARITY = 0.8;

/** Un pico cuenta si supera este múltiplo del nivel típico de su zona. */
const PEAK_OVER_FLOOR = 4.5;

export interface PitchReading {
  freq: number;
  /** 0–1: cuánto se parece la señal a un sonido periódico */
  clarity: number;
  rms: number;
}

export function rms(buf: Float32Array): number {
  let mean = 0;
  for (let i = 0; i < buf.length; i++) mean += buf[i];
  mean /= buf.length;
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += (buf[i] - mean) ** 2;
  return Math.sqrt(sum / buf.length);
}

export class PitchAnalyzer {
  private readonly n: number;
  private readonly fft: FFT;
  private readonly win: Float64Array;
  private readonly winAcf: Float64Array;
  private readonly input: Float64Array;
  private readonly spec: number[];
  private readonly power: number[];
  private readonly acf: number[];
  private readonly mag: Float64Array;

  constructor(readonly size: number) {
    this.n = size * 2;
    this.fft = new FFT(this.n);
    this.win = new Float64Array(size).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)));
    this.input = new Float64Array(this.n);
    this.spec = this.fft.createComplexArray();
    this.power = this.fft.createComplexArray();
    this.acf = this.fft.createComplexArray();
    this.mag = new Float64Array(size + 1);
    // Autocorrelación de la propia ventana, para compensar su caída con el retardo
    this.input.set(this.win);
    this.fft.realTransform(this.spec, this.input);
    this.fft.completeSpectrum(this.spec);
    for (let k = 0; k < this.n; k++) {
      this.power[2 * k] = this.spec[2 * k] ** 2 + this.spec[2 * k + 1] ** 2;
      this.power[2 * k + 1] = 0;
    }
    this.fft.transform(this.acf, this.power);
    this.winAcf = new Float64Array(size).map((_, i) => this.acf[2 * i] / this.acf[0]);
  }

  /** Devuelve la lectura, o null si no hay un tono claro dentro del rango. */
  analyze(buf: Float32Array, sampleRate: number, range: PitchRange, minRms = MIN_RMS.medium): PitchReading | null {
    const level = rms(buf);
    if (level < minRms) return null;
    const { size, n, win, input, spec, power, acf, mag } = this;
    let mean = 0;
    for (let i = 0; i < size; i++) mean += buf[i];
    mean /= size;
    input.fill(0);
    for (let i = 0; i < size; i++) input[i] = (buf[i] - mean) * win[i];
    this.fft.realTransform(spec, input);

    const hz = sampleRate / n;
    const lo = Math.max(3, Math.floor((range.min * 0.9) / hz));
    const hi = Math.min(size - 2, Math.ceil(Math.min(range.max * 4, 6000) / hz));
    for (let k = 0; k <= size; k++) mag[k] = Math.hypot(spec[2 * k], spec[2 * k + 1]);

    // Nivel de ruido por zonas de ~1/2 octava: el cuartil bajo no lo mueven los armónicos
    power.fill(0);
    const peaks: { f: number; m: number }[] = [];
    let tonal = 0;
    for (let a = lo; a < hi; ) {
      const b = Math.min(hi, Math.max(a + 60, Math.round(a * 1.45)));
      const zone = Array.from(mag.subarray(a, b)).sort((x, y) => x - y);
      const floor = zone[Math.floor(zone.length * 0.35)] * 1.35 + 1e-12;
      for (let k = a; k < b; k++) {
        const m = mag[k];
        if (m <= mag[k - 1] || m < mag[k + 1] || m < floor * PEAK_OVER_FLOOR) continue;
        const la = Math.log(mag[k - 1] + 1e-15);
        const lb = Math.log(m + 1e-15);
        const lc = Math.log(mag[k + 1] + 1e-15);
        const d = Math.max(-0.5, Math.min(0.5, (0.5 * (la - lc)) / (la - 2 * lb + lc || -1e-9)));
        peaks.push({ f: (k + d) * hz, m });
        for (let j = Math.max(1, k - 4); j <= Math.min(size - 1, k + 4); j++) {
          if (power[2 * j]) continue;
          const p = mag[j] * mag[j];
          power[2 * j] = p;
          power[2 * (n - j)] = p;
          tonal += p;
        }
      }
      a = b;
    }
    if (!peaks.length || !tonal) return null;

    // Descarta picos muy por debajo del mayor (−40 dB): no aportan y ensucian
    const top = Math.max(...peaks.map((p) => p.m));
    const strong = peaks.filter((p) => p.m > top * 0.01);

    this.fft.transform(acf, power);
    const r0 = acf[0];
    if (!(r0 > 0)) return null;
    const minLag = Math.max(2, Math.floor(sampleRate / range.max));
    const maxLag = Math.min(size - 2, Math.ceil(sampleRate / range.min));
    const nsdf = (i: number) => acf[2 * i] / r0 / Math.max(0.12, this.winAcf[i]);

    // Máximos entre cruces por cero ascendentes y descendentes
    const cands: { lag: number; v: number }[] = [];
    let i = 1;
    while (i < maxLag && nsdf(i) > 0) i++;
    let best = 0;
    while (i <= maxLag) {
      while (i <= maxLag && nsdf(i) <= 0) i++;
      let pk = -1;
      let pv = 0;
      while (i <= maxLag) {
        const v = nsdf(i);
        if (v <= 0) break;
        if (v > pv) {
          pv = v;
          pk = i;
        }
        i++;
      }
      if (pk >= minLag && pk < maxLag) {
        const a = nsdf(pk - 1);
        const c = nsdf(pk + 1);
        const d = (0.5 * (a - c)) / (a - 2 * pv + c || -1e-9);
        cands.push({ lag: pk + Math.max(-0.5, Math.min(0.5, d)), v: pv });
        best = Math.max(best, pv);
      }
    }
    if (best < MIN_CLARITY) return null;
    const pick = cands.find((c) => c.v >= best * 0.9)!;
    let f0 = sampleRate / pick.lag;

    // Ajuste fino con los primeros armónicos, ponderados por su nivel
    let num = 0;
    let den = 0;
    for (const p of strong) {
      const h = Math.round(p.f / f0);
      if (h < 1 || h > 5) continue;
      if (Math.abs(1200 * Math.log2(p.f / (h * f0))) > 35) continue;
      const w = p.m / h;
      num += (w * p.f) / h;
      den += w;
    }
    if (den) f0 = num / den;
    if (f0 < range.min || f0 > range.max) return null;
    return { freq: f0, clarity: Math.min(1, best), rms: level };
  }
}
