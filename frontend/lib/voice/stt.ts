/**
 * Speech recognition abstraction. Uses the browser's SpeechRecognition (Chrome/Edge/Safari). It is
 * sequential recognition, NOT real-time streaming to a model: audio is transcribed by the browser's
 * recognizer, then the transcript is sent to the API. Firefox has no SpeechRecognition, so callers fall
 * back to typed answers.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface SpeechRecognizer {
  isSupported(): boolean;
  start(lang: string): void;
  stop(): void;
  abort(): void;
}

export type RecognizerEvents = {
  onResult: (finalText: string, interimText: string) => void;
  onError: (code: string) => void;
  onEnd: () => void;
};

export class BrowserSTT implements SpeechRecognizer {
  private rec: any = null;
  private active = false;

  constructor(private ev: RecognizerEvents) {}

  private ctor(): any {
    if (typeof window === "undefined") return null;
    const w = window as any;
    return w.SpeechRecognition || w.webkitSpeechRecognition || null;
  }

  isSupported() {
    return !!this.ctor();
  }

  start(lang: string) {
    const C = this.ctor();
    if (!C) return this.ev.onError("unsupported");
    this.abort();
    const rec = new C();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (e: any) => {
      let fin = "";
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) fin += r[0].transcript + " ";
        else interim += r[0].transcript;
      }
      this.ev.onResult(fin.trim(), interim.trim());
    };
    rec.onerror = (e: any) => this.ev.onError(e.error || "error");
    rec.onend = () => {
      this.ev.onEnd();
    };
    this.rec = rec;
    this.active = true;
    try {
      rec.start();
    } catch {
      this.ev.onError("start_failed");
    }
  }

  stop() {
    this.active = false;
    try {
      this.rec?.stop();
    } catch {}
  }

  abort() {
    this.active = false;
    try {
      this.rec?.abort();
    } catch {}
    this.rec = null;
  }

  get running() {
    return this.active;
  }
}
