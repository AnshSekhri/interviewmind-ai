import { describe, expect, it } from "vitest";
import { Endpointer } from "./endpointing";

/** Drive the machine at 50 ms ticks: `speech` for n ms of activity, then silence. */
function run(ep: Endpointer, t0: number, steps: { activity: boolean; ms: number }[]) {
  let t = t0;
  const events: string[] = [];
  for (const s of steps) {
    for (let i = 0; i < s.ms / 50; i++) {
      t += 50;
      const r = ep.update(t, s.activity);
      if (r.event) events.push(r.event);
    }
  }
  return { t, events };
}

describe("Endpointer", () => {
  it("detects speech start, tolerates short pauses, and ends after the silence threshold", () => {
    const ep = new Endpointer({ silenceMs: 2000 });
    ep.start(0);
    const { events } = run(ep, 0, [
      { activity: false, ms: 500 },
      { activity: true, ms: 1500 },
      { activity: false, ms: 1200 }, // a thinking pause: must NOT end the answer
      { activity: true, ms: 800 },
      { activity: false, ms: 2100 },
    ]);
    expect(events).toEqual(["speech_start", "endpoint"]);
    expect(ep.state).toBe("ended");
  });

  it("does not end the answer on a pause shorter than the threshold", () => {
    const ep = new Endpointer({ silenceMs: 2000 });
    ep.start(0);
    run(ep, 0, [{ activity: true, ms: 1000 }, { activity: false, ms: 1900 }]);
    expect(ep.state).toBe("pausing");
  });

  it("does not submit on a noise blip (minSpeechMs)", () => {
    const ep = new Endpointer({ silenceMs: 1500, minSpeechMs: 400 });
    ep.start(0);
    const { events } = run(ep, 0, [{ activity: true, ms: 100 }, { activity: false, ms: 5000 }]);
    expect(events).not.toContain("endpoint");
  });

  it("shows a 'still listening' hint on long initial silence, once", () => {
    const ep = new Endpointer({ idleHintMs: 8000 });
    ep.start(0);
    const { events } = run(ep, 0, [{ activity: false, ms: 20000 }]);
    expect(events).toEqual(["still_listening"]);
  });

  it("never auto-ends when endpointing is disabled and offers a ready hint instead", () => {
    const ep = new Endpointer({ auto: false, readyHintMs: 4000 });
    ep.start(0);
    const { events } = run(ep, 0, [{ activity: true, ms: 2000 }, { activity: false, ms: 10000 }]);
    expect(events).toEqual(["speech_start", "ready_hint"]);
    expect(ep.state).not.toBe("ended");
  });

  it("resumes speaking after a pause and resets the silence clock", () => {
    const ep = new Endpointer({ silenceMs: 2000 });
    ep.start(0);
    const { events } = run(ep, 0, [{ activity: true, ms: 1000 }, { activity: false, ms: 1500 }, { activity: true, ms: 500 }, { activity: false, ms: 1500 }]);
    expect(events).toEqual(["speech_start"]);
    expect(ep.state).toBe("pausing");
  });

  it("is inert when idle or after ending", () => {
    const ep = new Endpointer();
    expect(ep.update(100, true).state).toBe("idle");
    ep.start(0);
    run(ep, 0, [{ activity: true, ms: 1000 }, { activity: false, ms: 2500 }]);
    expect(ep.state).toBe("ended");
    expect(ep.update(99999, true).event).toBeNull();
  });
});
