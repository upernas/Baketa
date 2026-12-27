// Tipos mínimos de fft.js (MIT, Fedor Indutny), que no publica los suyos.
declare module 'fft.js' {
  export default class FFT {
    constructor(size: number);
    readonly size: number;
    createComplexArray(): number[];
    realTransform(output: number[], input: ArrayLike<number>): void;
    transform(out: number[], data: number[]): void;
    completeSpectrum(spectrum: number[]): void;
  }
}
