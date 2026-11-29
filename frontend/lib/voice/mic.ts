/** Microphone capture + level metering (audio processing stage of the voice pipeline).
 * Audio never leaves the browser through this module and is never recorded or stored. */
export type MicError = "denied" | "no_device" | "unsupported" | "failed";

export class MicMonitor {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private buf: Float32Array<ArrayBuffer> | null = null;
  /** Adaptive noise floor (RMS) measured right after the mic opens. */
  noiseFloor = 0.008;

  static supported() {
    return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
  }

  get active() {
    return !!this.stream;
  }

  async open(): Promise<void> {
    if (this.stream) return;
    if (!MicMonitor.supported()) throw "unsupported" satisfies MicError;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      const name = (e as DOMException)?.name;
      throw (name === "NotAllowedError" || name === "SecurityError" ? "denied" : name === "NotFoundError" ? "no_device" : "failed") satisfies MicError;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC();
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.buf = new Float32Array(this.analyser.fftSize);
    src.connect(this.analyser);
    await this.calibrate();
  }

  /** RMS level 0..1 of the latest audio frame. */
  level(): number {
    if (!this.analyser || !this.buf) return 0;
    this.analyser.getFloatTimeDomainData(this.buf);
    let sum = 0;
    for (let i = 0; i < this.buf.length; i++) sum += this.buf[i] * this.buf[i];
    return Math.sqrt(sum / this.buf.length);
  }

  /** Speech threshold relative to the measured room noise (never below an absolute minimum). */
  speechThreshold(multiplier = 2.6): number {
    return Math.max(0.018, this.noiseFloor * multiplier);
  }

  private async calibrate(ms = 500) {
    const samples: number[] = [];
    const end = performance.now() + ms;
    while (performance.now() < end) {
      samples.push(this.level());
      await new Promise((r) => setTimeout(r, 25));
    }
    samples.sort((a, b) => a - b);
    this.noiseFloor = Math.max(0.004, samples[Math.floor(samples.length * 0.6)] ?? 0.008);
  }

  close() {
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close();
    this.stream = null;
    this.ctx = null;
    this.analyser = null;
  }
}
