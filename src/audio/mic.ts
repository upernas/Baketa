import type { AudioEngine } from './engine';

export type MicError = 'unsupported' | 'denied' | 'notfound' | 'busy' | 'unknown';

export class MicOpenError extends Error {
  constructor(readonly code: MicError) {
    super(code);
  }
}

/**
 * Entrada de micrófono para el afinador. El sonido solo llega a un AnalyserNode:
 * no se conecta a los altavoces, no se graba ni sale del dispositivo.
 */
export class MicInput {
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private buf = new Float32Array(0);
  /** Procesados de voz que el dispositivo no ha dejado desactivar */
  processing: string[] = [];

  constructor(private readonly engine: AudioEngine) {}

  get open(): boolean {
    return this.stream !== null;
  }

  get sampleRate(): number {
    return this.engine.ctx?.sampleRate ?? 48000;
  }

  async start(size: number): Promise<void> {
    if (this.stream) {
      this.setSize(size);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) throw new MicOpenError('unsupported');
    await this.engine.init();
    this.engine.setRecording(true);
    let stream: MediaStream;
    try {
      // Los procesados de voz deforman la señal: se piden desactivados
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        video: false,
      });
    } catch (e) {
      this.engine.setRecording(false);
      const name = (e as DOMException)?.name;
      if (name === 'NotAllowedError' || name === 'SecurityError') throw new MicOpenError('denied');
      if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new MicOpenError('notfound');
      if (name === 'NotReadableError' || name === 'AbortError') throw new MicOpenError('busy');
      throw new MicOpenError('unknown');
    }
    await this.engine.resume();
    const ctx = this.engine.ctx!;
    this.stream = stream;
    this.source = ctx.createMediaStreamSource(stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.smoothingTimeConstant = 0;
    this.source.connect(this.analyser);
    this.setSize(size);

    const settings = stream.getAudioTracks()[0]?.getSettings?.() ?? {};
    this.processing = (['echoCancellation', 'noiseSuppression', 'autoGainControl'] as const).filter(
      (k) => (settings as Record<string, unknown>)[k] === true,
    );
  }

  setSize(size: number): void {
    if (!this.analyser) return;
    this.analyser.fftSize = size;
    if (this.buf.length !== size) this.buf = new Float32Array(size);
  }

  /** Últimas muestras captadas, o null si el micrófono está cerrado. */
  read(): Float32Array | null {
    if (!this.analyser) return null;
    this.analyser.getFloatTimeDomainData(this.buf);
    return this.buf;
  }

  stop(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.source?.disconnect();
    this.stream = null;
    this.source = null;
    this.analyser = null;
    this.processing = [];
    this.engine.setRecording(false);
  }
}
