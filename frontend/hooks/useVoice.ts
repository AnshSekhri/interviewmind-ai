"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Endpointer, type EndpointState } from "@/lib/voice/endpointing";
import { MicMonitor, type MicError } from "@/lib/voice/mic";
import { BrowserSTT } from "@/lib/voice/stt";
import { tts } from "@/lib/voice/tts";

export type VoicePhase = "idle" | "ai_speaking" | "listening" | "candidate_speaking" | "processing";

type Options = {
  lang: string;
  silenceSeconds: number;
  autoEndpoint: boolean;
  bargeIn: boolean;
  /** Called once per answer when an endpoint is detected (or stop() is used). */
  onEndpoint: (transcript: string) => void;
};

/**
 * Turn manager for the voice interview. Pipeline:
 * microphone -> level metering -> endpoint detection (VAD) -> speech recognition -> [caller: evaluate] -> TTS -> playback.
 * Guarantees: the AI never speaks while listening (speak() stops recognition first), only one utterance plays at a time,
 * and speaking over the AI (barge-in) cancels playback and hands the turn back to the candidate.
 */
export function useVoice(opts: Options) {
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [transcript, setTranscriptState] = useState("");
  const [micError, setMicError] = useState<MicError | null>(null);
  const [sttError, setSttError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [levels, setLevels] = useState<number[]>(() => Array(32).fill(0));
  const [sttSupported, setSttSupported] = useState(false);
  const [micReady, setMicReady] = useState(false);

  const optsRef = useRef(opts);
  optsRef.current = opts;
  const mic = useRef<MicMonitor>(new MicMonitor());
  const ep = useRef<Endpointer>(new Endpointer());
  const finalRef = useRef("");
  const interimRef = useRef("");
  const lastTextRef = useRef("");
  const textActivityRef = useRef(false);
  const phaseRef = useRef<VoicePhase>("idle");
  const loopRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const bargeRef = useRef(0);
  const firedRef = useRef(false);
  const sttRef = useRef<BrowserSTT | null>(null);
  const wantListening = useRef(false);
  const beginRef = useRef<(fromBarge?: boolean) => void>(() => {});

  const setPhaseBoth = (p: VoicePhase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  const publish = useCallback(() => {
    const t = `${finalRef.current} ${interimRef.current}`.trim();
    setTranscriptState(t);
  }, []);

  useEffect(() => {
    const stt = new BrowserSTT({
      onResult: (fin, interim) => {
        if (fin) finalRef.current = `${finalRef.current} ${fin}`.trim();
        interimRef.current = interim;
        const joined = `${finalRef.current} ${interim}`.trim();
        if (joined !== lastTextRef.current) {
          lastTextRef.current = joined;
          textActivityRef.current = true; // fresh words count as speech activity for endpointing
        }
        publish();
      },
      onError: (code) => {
        if (code === "no-speech" || code === "aborted") return;
        if (code === "not-allowed" || code === "service-not-allowed") {
          wantListening.current = false; // never restart-loop on a permission error
          setMicError("denied");
        }
        setSttError(code);
      },
      onEnd: () => {
        // Browsers stop recognition after silence; restart while we still want to listen.
        if (wantListening.current && phaseRef.current !== "processing") {
          try {
            sttRef.current?.start(optsRef.current.lang);
          } catch {}
        }
      },
    });
    sttRef.current = stt;
    setSttSupported(stt.isSupported());
    const m = mic.current;
    return () => {
      wantListening.current = false;
      stt.abort();
      tts.cancel();
      if (loopRef.current) clearInterval(loopRef.current);
      m.close();
    };
  }, [publish]);

  const stopLoop = () => {
    if (loopRef.current) clearInterval(loopRef.current);
    loopRef.current = null;
  };

  const finish = useCallback(() => {
    if (firedRef.current) return;
    firedRef.current = true;
    wantListening.current = false;
    sttRef.current?.stop();
    ep.current.stop();
    stopLoop();
    setHint(null);
    setPhaseBoth("processing");
    optsRef.current.onEndpoint(`${finalRef.current} ${interimRef.current}`.trim());
  }, []);

  /** Request microphone access (call from a user gesture). Resolves true if the mic is usable. */
  const enableMic = useCallback(async () => {
    setMicError(null);
    try {
      await mic.current.open();
      setMicReady(true);
      return true;
    } catch (e) {
      setMicError(e as MicError);
      setMicReady(false);
      return false;
    }
  }, []);

  const startLoop = useCallback(() => {
    stopLoop();
    loopRef.current = setInterval(() => {
      const m = mic.current;
      const level = m.level();
      setLevels((prev) => [...prev.slice(1), Math.min(1, level * 9)]);
      const o = optsRef.current;
      if (phaseRef.current === "ai_speaking") {
        // barge-in: sustained, clearly-above-noise audio while the AI talks hands the turn to the candidate
        if (o.bargeIn && m.active && level > m.speechThreshold(5)) {
          bargeRef.current += 60;
          if (bargeRef.current >= 420) {
            bargeRef.current = 0;
            tts.cancel();
            beginRef.current(true);
          }
        } else bargeRef.current = 0;
        return;
      }
      if (phaseRef.current !== "listening" && phaseRef.current !== "candidate_speaking") return;
      const activity = (m.active && level > m.speechThreshold()) || textActivityRef.current;
      textActivityRef.current = false;
      ep.current.configure({ silenceMs: o.silenceSeconds * 1000, auto: o.autoEndpoint });
      const snap = ep.current.update(performance.now(), activity);
      const s: EndpointState = snap.state;
      setPhaseBoth(s === "speaking" ? "candidate_speaking" : "listening");
      if (snap.event === "still_listening") setHint("Still listening. Take your time.");
      else if (snap.event === "ready_hint") setHint("Ready when you are. Press Done when finished.");
      else if (snap.event === "speech_start") setHint(null);
      if (snap.event === "endpoint") finish();
    }, 60);
     
  }, [finish]);

  const beginListening = useCallback(
    (fromBarge = false) => {
      tts.cancel();
      firedRef.current = false;
      if (!fromBarge) {
        finalRef.current = "";
        interimRef.current = "";
        lastTextRef.current = "";
        publish();
      }
      setSttError(null);
      setHint(null);
      wantListening.current = true;
      ep.current.configure({ silenceMs: optsRef.current.silenceSeconds * 1000, auto: optsRef.current.autoEndpoint });
      ep.current.start(performance.now());
      setPhaseBoth("listening");
      if (sttRef.current?.isSupported()) sttRef.current.start(optsRef.current.lang);
      startLoop();
    },
    [publish, startLoop],
  );
  useEffect(() => {
    beginRef.current = beginListening;
  }, [beginListening]);

  /** Speak text aloud. Stops listening first so the AI never talks over the candidate. */
  const speak = useCallback(
    async (text: string) => {
      wantListening.current = false;
      sttRef.current?.abort();
      ep.current.stop();
      if (!tts.isSupported()) return;
      setPhaseBoth("ai_speaking");
      bargeRef.current = 0;
      if (!loopRef.current) startLoop();
      await tts.speak(text, { lang: optsRef.current.lang });
      // if barge-in already moved us to listening, leave it there
      if (phaseRef.current === "ai_speaking") setPhaseBoth("idle");
    },
    [startLoop],
  );

  const setTranscript = useCallback(
    (t: string) => {
      finalRef.current = t;
      interimRef.current = "";
      lastTextRef.current = t;
      publish();
    },
    [publish],
  );

  const setProcessing = useCallback(() => setPhaseBoth("processing"), []);
  const setIdle = useCallback(() => {
    wantListening.current = false;
    sttRef.current?.abort();
    ep.current.stop();
    stopLoop();
    tts.cancel();
    setPhaseBoth("idle");
  }, []);

  return {
    phase,
    transcript,
    interim: interimRef,
    levels,
    level: levels[levels.length - 1] ?? 0,
    hint,
    micError,
    sttError,
    sttSupported,
    ttsSupported: typeof window !== "undefined" && tts.isSupported(),
    micReady,
    enableMic,
    speak,
    cancelSpeech: () => tts.cancel(),
    startListening: () => beginListening(false),
    /** Manual stop fallback / "Done" button. */
    stopAndSubmit: finish,
    setTranscript,
    setProcessing,
    setIdle,
    retryRecognition: () => {
      setSttError(null);
      sttRef.current?.start(optsRef.current.lang);
    },
  };
}
