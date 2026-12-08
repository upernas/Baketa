import { PitchDetector } from 'pitchy';

/**
 * Detección de tono con el McLeod Pitch Method (librería pitchy, MIT).
 * Funciona sobre un bloque de muestras: no depende del navegador, así que se
 * puede probar con señales sintéticas.
 */

export interface PitchRange {
  min: number;
  max: number;
}

export const RANGES: Record<'guitar' | 'bass' | 'drum' | 'chromatic', PitchRange> = {
  guitar: { min: 55, max: 1400 },
  bass: { min: 25, max: 450 },
  drum: { min: 30, max: 1100 },
  chromatic: { min: 25, max: 4200 },
};

/** Muestras por análisis: el bajo necesita ventanas más largas para sus graves. */
export const windowFor = (instrument: keyof typeof RANGES): number =>
  instrument === 'drum' ? 32768 : instrument === 'bass' ? 8192 : 4096;

/** Nivel mínimo de entrada (≈ −55 dBFS) y claridad mínima para aceptar una lectura. */
export const MIN_RMS = 0.0018;
export const MIN_CLARITY = 0.9;

export interface PitchReading {
  freq: number;
  clarity: number;
  rms: number;
}

export function rms(buf: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / buf.length);
}

export class PitchAnalyzer {
  private detector: PitchDetector<Float32Array>;

  constructor(readonly size: number) {
    this.detector = PitchDetector.forFloat32Array(size);
  }

  /** Devuelve la lectura, o null si no hay sonido claro dentro del rango. */
  analyze(buf: Float32Array, sampleRate: number, range: PitchRange): PitchReading | null {
    const level = rms(buf);
    if (level < MIN_RMS) return null;
    const [freq, clarity] = this.detector.findPitch(buf, sampleRate);
    if (!Number.isFinite(freq) || clarity < MIN_CLARITY || freq < range.min || freq > range.max) return null;
    return { freq, clarity, rms: level };
  }
}
