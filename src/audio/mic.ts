import type { AudioEngine } from './engine';

export type MicError = 'unsupported' | 'denied' | 'notfound' | 'busy' | 'unknown';

export interface MicDevice {
  id: string;
  label: string;
}

/**
 * Un manos libres Bluetooth baja la calidad a voz telefónica (8–16 kHz, con
 * filtros) y para afinar es mejor el micrófono del propio móvil.
 */
const BLUETOOTH = /bluetooth|hands-?free|manos libres|headset|auricular|airpods|buds/i;
const BUILT_IN = /speakerphone|altavoz|built-?in|integrad|intern|iphone|ipad|microphone array/i;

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

  /** Micrófonos disponibles (los nombres solo se conocen tras dar permiso) */
  devices: MicDevice[] = [];
  deviceId = '';
  /** Se está usando un micrófono Bluetooth porque no hay otro */
  bluetooth = false;

  constructor(private readonly engine: AudioEngine) {}

  get open(): boolean {
    return this.stream !== null;
  }

  get sampleRate(): number {
    return this.engine.ctx?.sampleRate ?? 48000;
  }

  private request(id?: string): Promise<MediaStream> {
    // Los procesados de voz deforman la señal: se piden desactivados
    return navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false, noiseSuppression: false, autoGainControl: false,
        ...(id ? { deviceId: { exact: id } } : {}),
      },
      video: false,
    });
  }

  /** Abre el micrófono; `wanted` es el elegido a mano, si lo hay. */
  async start(size: number, wanted = ''): Promise<void> {
    if (this.stream) {
      this.setSize(size);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) throw new MicOpenError('unsupported');
    await this.engine.init();
    this.engine.setRecording(true);
    let stream: MediaStream;
    try {
      stream = await this.request(wanted).catch((e: DOMException) => {
        // El elegido ya no está conectado: se usa el del sistema
        if (wanted && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) return this.request();
        throw e;
      });
      stream = await this.preferBuiltIn(stream, wanted);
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

  private async preferBuiltIn(stream: MediaStream, wanted: string): Promise<MediaStream> {
    const label = () => stream.getAudioTracks()[0]?.label ?? '';
    try {
      this.devices = (await navigator.mediaDevices.enumerateDevices())
        .filter((d) => d.kind === 'audioinput' && d.deviceId)
        .map((d, i) => ({ id: d.deviceId, label: d.label || `Micrófono ${i + 1}` }));
      const anyBluetooth = this.devices.some((d) => BLUETOOTH.test(d.label));
      if (!wanted && anyBluetooth && !BUILT_IN.test(label())) {
        const own = this.devices.find((d) => BUILT_IN.test(d.label) && !BLUETOOTH.test(d.label));
        if (own) {
          stream.getTracks().forEach((t) => t.stop());
          stream = await this.request(own.id).catch(() => this.request());
        }
      }
    } catch {
      /* sin lista de dispositivos se sigue con el que haya */
    }
    this.deviceId = stream.getAudioTracks()[0]?.getSettings?.().deviceId ?? '';
    this.bluetooth = BLUETOOTH.test(label());
    return stream;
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
