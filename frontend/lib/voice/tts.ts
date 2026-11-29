/** Text-to-speech abstraction. The MVP uses the browser's speechSynthesis; swap the provider here later. */
export interface TTSProvider {
  readonly name: string;
  isSupported(): boolean;
  speak(text: string, opts?: { rate?: number; voiceURI?: string; lang?: string }): Promise<void>;
  cancel(): void;
  isSpeaking(): boolean;
  voices(): { uri: string; name: string; lang: string }[];
}

export class BrowserTTS implements TTSProvider {
  readonly name = "browser-speech-synthesis";
  private speaking = false;
  private token = 0;

  isSupported() {
    return typeof window !== "undefined" && "speechSynthesis" in window;
  }

  voices() {
    if (!this.isSupported()) return [];
    return window.speechSynthesis.getVoices().map((v) => ({ uri: v.voiceURI, name: v.name, lang: v.lang }));
  }

  isSpeaking() {
    return this.speaking;
  }

  cancel() {
    this.token++; // invalidates any chunk chain still pending
    if (this.isSupported()) window.speechSynthesis.cancel();
    this.speaking = false;
  }

  /** Resolves when speech finishes OR is cancelled. Long text is spoken sentence by sentence (Chrome truncates long utterances). */
  async speak(text: string, opts: { rate?: number; voiceURI?: string; lang?: string } = {}): Promise<void> {
    if (!this.isSupported() || !text.trim()) return;
    this.cancel();
    const my = ++this.token;
    const synth = window.speechSynthesis;
    const voices = synth.getVoices();
    const voice =
      voices.find((v) => v.voiceURI === opts.voiceURI) ||
      voices.find((v) => v.lang.startsWith((opts.lang || "en").slice(0, 2)) && /natural|google|samantha|aria|jenny/i.test(v.name)) ||
      voices.find((v) => v.lang.startsWith((opts.lang || "en").slice(0, 2)));
    const chunks = text.match(/[^.!?\n]+[.!?]*\s*/g)?.map((s) => s.trim()).filter(Boolean) ?? [text];
    this.speaking = true;
    for (const chunk of chunks) {
      if (my !== this.token) return;
      await new Promise<void>((resolve) => {
        const u = new SpeechSynthesisUtterance(chunk);
        u.rate = opts.rate ?? 1.0;
        u.pitch = 1;
        if (voice) u.voice = voice;
        u.lang = voice?.lang || opts.lang || "en-US";
        u.onend = () => resolve();
        u.onerror = () => resolve();
        synth.speak(u);
      });
    }
    if (my === this.token) this.speaking = false;
  }
}

export const tts: TTSProvider = new BrowserTTS();
