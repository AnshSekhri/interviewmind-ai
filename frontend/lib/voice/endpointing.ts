/**
 * Speech endpoint detection as a pure, deterministic state machine (no browser APIs), so it can be
 * unit-tested. It consumes "activity" signals (audio level above threshold, or fresh transcript text)
 * and decides when the candidate has started, paused, and finished speaking.
 *
 *   waiting --activity--> speaking --silence>=SHORT_PAUSE_MS--> pausing --silence>=silenceMs--> ended
 *                            ^---------------activity----------------|
 *
 * A short pause (< silenceMs) never ends the answer. "ended" requires some real speech first
 * (minSpeechMs) so a cough or a noise blip cannot submit an empty answer.
 */
export type EndpointState = "idle" | "waiting" | "speaking" | "pausing" | "ended";
export type EndpointEvent = "speech_start" | "endpoint" | "still_listening" | "ready_hint" | null;

export interface EndpointConfig {
  /** Silence after speech that marks the answer complete (default 2000 ms; sensible range 1500-2500). */
  silenceMs: number;
  /** Minimum accumulated speech before an endpoint may fire. */
  minSpeechMs: number;
  /** Silence shorter than this is still the same "speaking" burst (breathing between words). */
  shortPauseMs: number;
  /** With no speech at all after this long, hint "Still listening". */
  idleHintMs: number;
  /** If auto endpointing is off, show "Ready when you are" after this much post-speech silence. */
  readyHintMs: number;
  /** When false the machine never emits "endpoint"; the user submits manually. */
  auto: boolean;
}

export const DEFAULT_ENDPOINT_CONFIG: EndpointConfig = {
  silenceMs: 2000,
  minSpeechMs: 350,
  shortPauseMs: 450,
  idleHintMs: 8000,
  readyHintMs: 4000,
  auto: true,
};

export interface EndpointSnapshot {
  state: EndpointState;
  event: EndpointEvent;
  speechMs: number;
  silenceMs: number;
}

export class Endpointer {
  state: EndpointState = "idle";
  private cfg: EndpointConfig;
  private startedAt = 0;
  private lastTick = 0;
  private lastActivity = 0;
  private speechMs = 0;
  private idleHinted = false;
  private readyHinted = false;

  constructor(cfg: Partial<EndpointConfig> = {}) {
    this.cfg = { ...DEFAULT_ENDPOINT_CONFIG, ...cfg };
  }

  configure(cfg: Partial<EndpointConfig>) {
    this.cfg = { ...this.cfg, ...cfg };
  }

  start(now: number) {
    this.state = "waiting";
    this.startedAt = this.lastTick = this.lastActivity = now;
    this.speechMs = 0;
    this.idleHinted = this.readyHinted = false;
  }

  stop() {
    this.state = "idle";
  }

  update(now: number, activity: boolean): EndpointSnapshot {
    const dt = Math.max(0, now - this.lastTick);
    this.lastTick = now;
    let event: EndpointEvent = null;
    if (this.state === "idle" || this.state === "ended") return this.snap(now, event);

    if (activity) {
      this.lastActivity = now;
      this.readyHinted = false;
      if (this.state === "waiting") {
        this.state = "speaking";
        event = "speech_start";
      } else if (this.state === "pausing") {
        this.state = "speaking";
      }
      this.speechMs += dt;
      return this.snap(now, event);
    }

    const silence = now - this.lastActivity;
    if (this.state === "waiting") {
      if (!this.idleHinted && now - this.startedAt >= this.cfg.idleHintMs) {
        this.idleHinted = true;
        event = "still_listening";
      }
    } else if (this.state === "speaking") {
      if (silence >= this.cfg.shortPauseMs) this.state = "pausing";
    }
    if (this.state === "pausing") {
      if (this.cfg.auto && this.speechMs >= this.cfg.minSpeechMs && silence >= this.cfg.silenceMs) {
        this.state = "ended";
        event = "endpoint";
      } else if (!this.cfg.auto && !this.readyHinted && silence >= this.cfg.readyHintMs) {
        this.readyHinted = true;
        event = "ready_hint";
      }
    }
    return this.snap(now, event);
  }

  private snap(now: number, event: EndpointEvent): EndpointSnapshot {
    return { state: this.state, event, speechMs: this.speechMs, silenceMs: this.state === "waiting" ? 0 : now - this.lastActivity };
  }
}
