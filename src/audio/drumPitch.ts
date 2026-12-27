import FFT from 'fft.js';

/**
 * Afinador de percusión. Un parche no suena como una cuerda: el sonido se apaga
 * en décimas de segundo y sus modos no son múltiplos de la fundamental
 * (1; 1,593; 2,135… en una membrana ideal). Por eso no se usa el detector de
 * la guitarra, sino:
 *
 * 1. detectar el golpe por un salto brusco de energía,
 * 2. saltar el ataque (ruido del palo) y analizar unos 0,4 s,
 * 3. transformada de Fourier con ventana de Hann y relleno de ceros,
 * 4. picos entre 30 y 1100 Hz, afinados con interpolación parabólica.
 *
 * Qué pico se da: el mismo tambor reparte su energía de forma distinta en cada
 * golpe, así que el más fuerte va saltando de un modo a otro. Por eso, sin
 * referencia se toma el más grave de los que suenan con fuerza, y con una
 * referencia fijada se busca el pico más cercano a ella: así todos los tornillos
 * se comparan en el mismo modo de vibración.
 */

export const DRUM_RANGE = { min: 30, max: 1100 };

const FRAME = 0.005; // s, para la detección del golpe
const SKIP_ATTACK = 0.02; // s tras el golpe que se descartan
const WINDOW = 0.42; // s analizados como máximo
const MIN_WINDOW = 0.12;
const FFT_SIZE = 65536; // 0,73 Hz por bin a 48 kHz
/** Relación mínima entre el pico y el nivel típico del espectro */
const MIN_PROMINENCE = 8;

/** Índice de muestra donde empieza el golpe, o −1 si no hay ninguno. */
export function findOnset(buf: Float32Array, sampleRate: number): number {
  const n = Math.max(32, Math.round(sampleRate * FRAME));
  const energies: number[] = [];
  for (let i = 0; i + n <= buf.length; i += n) {
    let e = 0;
    for (let j = i; j < i + n; j++) e += buf[j] * buf[j];
    energies.push(e / n);
  }
  let best = -1;
  let bestRatio = 0;
  for (let k = 4; k < energies.length; k++) {
    const prev = (energies[k - 1] + energies[k - 2] + energies[k - 3] + energies[k - 4]) / 4;
    const ratio = energies[k] / (prev + 1e-9);
    // Golpe: energía alta (> −46 dBFS de RMS) que salta respecto a lo anterior
    if (energies[k] > 2.5e-5 && ratio > 8 && ratio > bestRatio) {
      best = k;
      bestRatio = ratio;
    }
  }
  return best < 0 ? -1 : best * n;
}

let fft: FFT | null = null;
let input: Float64Array | null = null;
let spectrum: number[] = [];

export interface HitReading {
  freq: number;
  /** Relación pico / mediana del espectro en el rango (cuánto destaca el tono) */
  prominence: number;
}

/** Un pico cuenta como «fuerte» desde esta fracción del mayor. */
const STRONG = 0.4;
/** Margen de búsqueda alrededor de la referencia (±3,5 semitonos). */
const NEAR = 3.5 / 12;

/**
 * Tono del golpe que empieza en `onset`, o null si no hay tono claro. Con `near`
 * (Hz de la referencia) sigue el mismo modo de vibración que la referencia.
 */
export function analyzeHit(buf: Float32Array, sampleRate: number, onset: number, near: number | null = null): HitReading | null {
  if (onset < 0) return null;
  const start = onset + Math.round(SKIP_ATTACK * sampleRate);
  const len = Math.min(buf.length - start, Math.round(WINDOW * sampleRate), FFT_SIZE);
  if (len < MIN_WINDOW * sampleRate) return null;

  fft ??= new FFT(FFT_SIZE);
  input ??= new Float64Array(FFT_SIZE);
  if (!spectrum.length) spectrum = fft.createComplexArray();
  input.fill(0);
  for (let i = 0; i < len; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (len - 1));
    input[i] = buf[start + i] * w;
  }
  fft.realTransform(spectrum, input);

  const binHz = sampleRate / FFT_SIZE;
  const lo = Math.ceil(DRUM_RANGE.min / binHz);
  const hi = Math.min(FFT_SIZE / 2 - 2, Math.floor(DRUM_RANGE.max / binHz));
  const mag = new Float64Array(hi - lo + 1);
  let peak = 0;
  for (let k = lo; k <= hi; k++) {
    const re = spectrum[2 * k];
    const im = spectrum[2 * k + 1];
    const m = Math.sqrt(re * re + im * im);
    mag[k - lo] = m;
    if (m > mag[peak]) peak = k - lo;
  }
  const sorted = Float64Array.from(mag).sort();
  const median = sorted[sorted.length >> 1] + 1e-12;
  if (mag[peak] / median < MIN_PROMINENCE) return null;

  const peaks: { k: number; m: number }[] = [];
  const reach = Math.max(2, Math.round(5 / binHz)); // máximo en ±5 Hz
  for (let k = 1; k < mag.length - 1; k++) {
    const m = mag[k];
    if (m < median * MIN_PROMINENCE || m <= mag[k - 1] || m < mag[k + 1]) continue;
    let top = true;
    for (let j = Math.max(0, k - reach); j <= Math.min(mag.length - 1, k + reach) && top; j++) top = mag[j] <= m;
    if (top) peaks.push({ k, m });
  }
  if (!peaks.length) return null;
  let chosen = peaks.find((p) => p.m >= mag[peak] * STRONG) ?? peaks[0];
  if (near !== null) {
    let best = -1;
    for (const p of peaks) {
      const dist = Math.abs(Math.log2(((lo + p.k) * binHz) / near));
      if (dist > NEAR || p.m < mag[peak] * 0.05) continue;
      const score = p.m * Math.exp(-((dist / 0.12) ** 2));
      if (score > best) {
        best = score;
        chosen = p;
      }
    }
    if (best < 0) return null;
  }
  const at = chosen.k;
  // Interpolación parabólica sobre el logaritmo de la magnitud
  const a = Math.log(mag[at - 1] + 1e-12);
  const b = Math.log(mag[at] + 1e-12);
  const c = Math.log(mag[at + 1] + 1e-12);
  const delta = (0.5 * (a - c)) / (a - 2 * b + c || 1e-12);
  const freq = (lo + at + Math.max(-0.5, Math.min(0.5, delta))) * binHz;
  return { freq, prominence: mag[at] / median };
}
