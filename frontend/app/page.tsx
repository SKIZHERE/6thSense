"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getWsUrl } from "@/lib/ws";
import type { RiskPayload, ServerEvent, TranscriptLine } from "@/lib/types";

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function formatClock(sec: number): string {
  if (!isFinite(sec) || sec < 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function riskColor(level: string) {
  if (level === "RED") return { badge: "bg-red-500/15 text-red-300 border-red-500/40", border: "border-red-500/40", glow: "risk-red-glow", dot: "bg-red-400", text: "text-red-300" };
  if (level === "AMBER") return { badge: "bg-amber-500/15 text-amber-200 border-amber-500/40", border: "border-amber-500/40", glow: "risk-amber-glow", dot: "bg-amber-400", text: "text-amber-200" };
  return { badge: "bg-emerald-500/15 text-emerald-200 border-emerald-500/40", border: "border-emerald-500/40", glow: "risk-green-glow", dot: "bg-emerald-400", text: "text-emerald-200" };
}

function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Fallback: highlight based on current risk window terms for per-line display
function highlightByTerms(text: string, terms: string[]) {
  if (!terms || terms.length === 0) return escapeHtml(text);
  const uniq = Array.from(new Set(terms.map((t) => t.trim()).filter((t) => t.length >= 2)))
    .sort((a, b) => b.length - a.length)
    .slice(0, 30);
  if (uniq.length === 0) return escapeHtml(text);
  const pattern = uniq.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const re = new RegExp(`(${pattern})`, "gi");
  let result = "";
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    result += escapeHtml(text.slice(lastIndex, m.index));
    result += `<mark class="risk-hit">${escapeHtml(m[0])}</mark>`;
    lastIndex = m.index + m[0].length;
    if (m.index === re.lastIndex) re.lastIndex++;
  }
  result += escapeHtml(text.slice(lastIndex));
  return result;
}

const DEFAULT_RISK: RiskPayload = {
  type: "risk",
  level: "GREEN",
  score: 0,
  label: "SAFE — Monitoring conversation",
  reasons: [],
  indicators: [],
  recommended_action: "Continue monitoring. Do not share OTP, PIN, passwords, or make payments to unverified callers.",
  highlight_spans: [],
  window_text: "",
};

export default function Home() {
  const [consented, setConsented] = useState(false);
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState("Idle");
  const [error, setError] = useState<string | null>(null);
  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const [interim, setInterim] = useState<TranscriptLine | null>(null);
  const [risk, setRisk] = useState<RiskPayload>(DEFAULT_RISK);
  const [sessionSeconds, setSessionSeconds] = useState(0);
  const [summary, setSummary] = useState<RiskPayload | null>(null);
  const [showHow, setShowHow] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const workletRef = useRef<AudioWorkletNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const timerRef = useRef<number | null>(null);
  const linesEndRef = useRef<HTMLDivElement | null>(null);

  const scrollToBottom = () => {
    linesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  };
  useEffect(() => { scrollToBottom(); }, [lines, interim]);

  useEffect(() => {
    if (!listening) return;
    timerRef.current = window.setInterval(() => setSessionSeconds((s) => s + 1), 1000);
    return () => { if (timerRef.current) window.clearInterval(timerRef.current); timerRef.current = null; };
  }, [listening]);

  const stopAll = useCallback(async (keepSummary = true) => {
    setListening(false);
    setStatus("Stopped");
    if (timerRef.current) { window.clearInterval(timerRef.current); timerRef.current = null; }

    try { workletRef.current?.disconnect(); } catch {}
    try { sourceRef.current?.disconnect(); } catch {}
    try { if (audioCtxRef.current && audioCtxRef.current.state !== "closed") await audioCtxRef.current.close(); } catch {}
    workletRef.current = null;
    sourceRef.current = null;
    audioCtxRef.current = null;

    if (streamRef.current) {
      for (const t of streamRef.current.getTracks()) t.stop();
      streamRef.current = null;
    }

    const ws = wsRef.current;
    wsRef.current = null;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      try { ws.send(JSON.stringify({ type: "close" })); } catch {}
      try { ws.close(); } catch {}
    }

    if (keepSummary) {
      setSummary((prev) => prev ?? risk);
    }
  }, [risk]);

  const start = useCallback(async () => {
    setError(null);
    setSummary(null);
    setRisk(DEFAULT_RISK);
    setLines([]);
    setInterim(null);
    setSessionSeconds(0);

    if (!consented) {
      setError("Please provide consent before starting microphone monitoring.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Microphone access is not supported in this browser.");
      return;
    }

    try {
      setStatus("Requesting microphone...");
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      setStatus("Connecting...");
      const ws = new WebSocket(getWsUrl());
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;

      ws.onopen = async () => {
        try {
          setStatus("Starting audio...");
          const audioCtx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
          audioCtxRef.current = audioCtx;
          await audioCtx.audioWorklet.addModule("/audio/pcm-processor.js");
          const source = audioCtx.createMediaStreamSource(stream);
          sourceRef.current = source;
          const worklet = new AudioWorkletNode(audioCtx, "pcm-processor");
          workletRef.current = worklet;

          worklet.port.onmessage = (ev) => {
            const wsCur = wsRef.current;
            if (wsCur && wsCur.readyState === WebSocket.OPEN) {
              try { wsCur.send(ev.data); } catch {}
            }
          };

          source.connect(worklet);
          // do not connect to destination to avoid echo
          setListening(true);
          setStatus("Microphone active — monitoring");
        } catch (e) {
          console.error(e);
          setError("Failed to start audio processing. See console for details.");
          await stopAll(false);
        }
      };

      ws.onmessage = (ev) => {
        let msg: ServerEvent;
        try { msg = JSON.parse(ev.data as string); } catch { return; }

        if (msg.type === "status") {
          const e = (msg as { event?: string }).event;
          if (e === "deepgram_connected") setStatus("Connected — listening");
          else if (e === "speechstarted") setStatus("Speech detected — listening");
          else if (e === "utteranceend") setStatus("Microphone active — monitoring");
          return;
        }

        if (msg.type === "error") {
          const m = (msg as { message?: string }).message || "Unknown error";
          setError(m);
          setStatus("Error");
          return;
        }

        if (msg.type === "transcript") {
          const t = msg as unknown as { text: string; is_final: boolean; speaker: number; start: number; line_risk?: TranscriptLine["lineRisk"] };
          const line: TranscriptLine = {
            id: `${t.is_final ? "f" : "i"}-${t.start}-${t.speaker}-${t.text.slice(0, 16)}`,
            speaker: typeof t.speaker === "number" ? t.speaker : 0,
            text: t.text,
            start: typeof t.start === "number" ? t.start : 0,
            isFinal: !!t.is_final,
            updatedAt: Date.now(),
            lineRisk: t.line_risk,
          };
          if (t.is_final) {
            setInterim(null);
            setLines((prev) => {
              // If diarization corrects speaker on the last finalized line, update it.
              const last = prev[prev.length - 1];
              if (last && last.isFinal && last.text === line.text && last.speaker !== line.speaker) {
                const copy = [...prev];
                copy[copy.length - 1] = { ...last, speaker: line.speaker, lineRisk: line.lineRisk || last.lineRisk };
                return copy;
              }
              if (last && last.isFinal && last.speaker === line.speaker && last.text === line.text) return prev;
              return [...prev, line].slice(-200);
            });
          } else {
            // keep interim per speaker (helps when speakers interleave)
            setInterim(line);
          }
          return;
        }

        if (msg.type === "risk") {
          setRisk(msg as unknown as RiskPayload);
          return;
        }

        if (msg.type === "summary") {
          const s = msg as unknown as RiskPayload;
          setSummary(s);
          setRisk({ ...s, type: "risk" });
          return;
        }
      };

      ws.onerror = () => {
        setError("WebSocket error. Is the backend running on port 8000?");
        setStatus("Connection error");
      };

      ws.onclose = () => {
        setListening((was) => {
          if (was) setStatus("Disconnected");
          return false;
        });
      };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.toLowerCase().includes("permission") || msg.toLowerCase().includes("denied")) {
        setError("Microphone permission denied. Please allow mic access and try again.");
      } else {
        setError(`Could not start monitoring: ${msg}`);
      }
      setStatus("Error");
      await stopAll(false);
    }
  }, [consented, stopAll]);

  const handleToggle = async () => {
    if (listening) {
      await stopAll(true);
    } else {
      await start();
    }
  };

  const resetSession = async () => {
    await stopAll(false);
    setLines([]);
    setInterim(null);
    setRisk(DEFAULT_RISK);
    setSummary(null);
    setError(null);
    setSessionSeconds(0);
    setStatus("Idle");
  };

  const rc = riskColor(risk.level);
  const indicatorTerms = useMemo(() => {
    const terms: string[] = [];
    for (const ind of risk.indicators || []) {
      for (const ev of ind.evidence || []) terms.push(ev);
    }
    terms.push("499", "OTP", "otp", "abhi", "turant", "immediately", "payment", "bhejo");
    return terms;
  }, [risk]);

  const activeTranscript = [...lines, ...(interim ? [interim] : [])];

  return (
    <main className="bg-grid min-h-screen">
      <header className="border-b border-slate-800/80 bg-slate-950/70 backdrop-blur sticky top-0 z-30">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-xl bg-cyan-400/10 border border-cyan-400/30 flex items-center justify-center shrink-0">
              <ShieldIcon className="h-5 w-5 text-cyan-300" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-white">6thSense</h1>
                <span className="text-slate-500 hidden sm:inline">|</span>
                <span className="text-sm sm:text-base text-slate-300">Call Shield</span>
                <span className="ml-1 text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full border border-cyan-400/30 text-cyan-200 bg-cyan-400/10">MVP</span>
              </div>
              <p className="text-xs text-slate-400 truncate">Real-time call scam detection &middot; loudspeaker to laptop mic</p>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <a href="#how" onClick={(e) => { e.preventDefault(); setShowHow((v) => !v); document.getElementById("how")?.scrollIntoView({ behavior: "smooth" }); }} className="hidden md:inline text-sm text-slate-300 hover:text-white px-3 py-2">How it works</a>
            <div className={`hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs ${listening ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200" : "border-slate-700 bg-slate-900 text-slate-300"}`}>
              <span className={`h-2 w-2 rounded-full ${listening ? "bg-emerald-400 pulse-dot" : "bg-slate-500"}`} />
              {listening ? "Microphone active" : "Mic off"}
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <section className="grid lg:grid-cols-5 gap-6 items-stretch">
          <div className="lg:col-span-3 glass rounded-2xl p-6 sm:p-8 relative overflow-hidden">
            <div className="absolute -top-24 -right-24 h-64 w-64 rounded-full bg-cyan-500/10 blur-3xl pointer-events-none" />
            <p className="text-cyan-300 text-sm font-medium tracking-wide mb-3">REAL-TIME CALL PROTECTION</p>
            <h2 className="text-2xl sm:text-4xl font-semibold text-white leading-tight max-w-2xl">
              Hear the scam <span className="text-cyan-300">before</span> it happens.
            </h2>
            <p className="mt-4 text-slate-300 max-w-2xl text-sm sm:text-base leading-relaxed">
              6thSense listens to a loudspeaker call through your laptop microphone, transcribes the conversation live,
              separates speakers, and flags fraud signals in real time — in English, Hindi, and Hinglish.
            </p>
            <div className="mt-6 flex flex-wrap gap-3 text-xs sm:text-sm">
              {[
                ["Live transcription", "Deepgram Nova-3"],
                ["Speaker separation", "Diarization"],
                ["Multilingual", "EN / HI / Hinglish"],
                ["Privacy-first", "No audio stored"],
              ].map(([k, v]) => (
                <div key={k} className="px-3 py-2 rounded-lg bg-slate-900/80 border border-slate-700/80">
                  <span className="text-slate-400">{k}: </span>
                  <span className="text-slate-100">{v}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-2 glass rounded-2xl p-6 flex flex-col justify-between">
            <div>
              <h3 className="text-base font-semibold text-white flex items-center gap-2">
                <MicIcon className="h-4 w-4 text-cyan-300" /> Live monitor
              </h3>
              <p className="text-sm text-slate-400 mt-2">
                Put your phone on loudspeaker near the laptop. We process audio temporarily with your consent.
              </p>
              <label className="mt-4 flex items-start gap-3 text-sm text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={consented}
                  onChange={(e) => setConsented(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-slate-600 bg-slate-900 text-cyan-500 focus:ring-cyan-500"
                />
                <span>I consent to temporary microphone processing for scam detection. No audio is stored.</span>
              </label>
            </div>

            <div className="mt-6 space-y-3">
              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-400">Status</span>
                <span className={`font-medium ${listening ? "text-emerald-300" : "text-slate-200"}`}>{status}</span>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-400">Session</span>
                <span className="font-mono text-slate-100">{listening ? "🟢 " : ""}{formatTime(sessionSeconds)}</span>
              </div>
              <div className="flex gap-3 pt-1">
                <button
                  onClick={handleToggle}
                  className={`flex-1 inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition ${listening ? "bg-red-500/15 text-red-200 border border-red-500/40 hover:bg-red-500/25" : "bg-cyan-500 text-slate-950 hover:bg-cyan-400"}`}
                >
                  {listening ? <><StopIcon className="h-4 w-4" /> Stop Monitoring</> : <><MicIcon className="h-4 w-4" /> Start Monitoring</>}
                </button>
                <button onClick={resetSession} className="px-4 py-3 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800 text-sm">
                  Reset
                </button>
              </div>
              {error && (
                <div className="text-sm text-red-200 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
                  {error}
                </div>
              )}
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Needs backend running (`uvicorn main:app --port 8000`) and `DEEPGRAM_API_KEY` in `.env`. Browser never sees the key.
              </p>
            </div>
          </div>
        </section>

        <section className="grid lg:grid-cols-5 gap-6">
          <div className="lg:col-span-3 glass rounded-2xl overflow-hidden flex flex-col min-h-[420px]">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-semibold text-white">Live conversation transcript</h3>
                <p className="text-xs text-slate-400 mt-0.5">Speaker-separated, timestamped. Suspicious phrases highlighted.</p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${listening ? "border-emerald-400/30 text-emerald-200 bg-emerald-400/10" : "border-slate-700 text-slate-400"}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${listening ? "bg-emerald-400 pulse-dot" : "bg-slate-500"}`} />
                  {listening ? `LIVE — ${formatTime(sessionSeconds)}` : "IDLE"}
                </span>
              </div>
            </div>

            <div className="flex-1 p-4 sm:p-5 space-y-3 overflow-y-auto max-h-[560px] min-h-[300px] bg-slate-950/30">
              {activeTranscript.length === 0 && (
                <div className="h-full min-h-[240px] flex items-center justify-center text-center px-6">
                  <div>
                    <div className="mx-auto h-12 w-12 rounded-full bg-slate-800/80 border border-slate-700 flex items-center justify-center mb-4">
                      <WaveIcon className="h-5 w-5 text-slate-400" />
                    </div>
                    <p className="text-slate-300 font-medium">Waiting for conversation</p>
                    <p className="text-sm text-slate-500 mt-1 max-w-sm">Start monitoring, then place the phone on loudspeaker near your laptop. Transcript will appear here in real time.</p>
                  </div>
                </div>
              )}

              {activeTranscript.map((line) => {
                const isSpeaker1 = line.speaker % 2 === 0;
                const flagged = !!line.lineRisk?.flagged;
                return (
                  <div key={line.id} className={`slide-in flex gap-3 ${!line.isFinal ? "opacity-70" : ""}`}>
                    <div className={`mt-0.5 h-8 w-8 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${isSpeaker1 ? "bg-sky-500/15 text-sky-200 border border-sky-500/30" : "bg-violet-500/15 text-violet-200 border border-violet-500/30"}`}>
                      S{line.speaker + 1}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <span className={`text-sm font-medium ${isSpeaker1 ? "text-sky-200" : "text-violet-200"}`}>Speaker {line.speaker + 1}</span>
                        <span className="text-[11px] font-mono text-slate-500">{formatClock(line.start)}</span>
                        {!line.isFinal && <span className="text-[10px] text-slate-500 italic">interim</span>}
                        {flagged && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-200 border border-amber-400/40">
                            ⚠ {line.lineRisk?.message || "May be manipulative or asking for something you should not share"}
                          </span>
                        )}
                      </div>
                      <div className={`mt-0.5 rounded-lg px-2.5 py-2 ${flagged ? "bg-amber-500/10 border border-amber-400/30" : ""}`}>
                        <p
                          className={`text-sm sm:text-[15px] leading-relaxed break-words ${flagged ? "text-amber-50" : "text-slate-100"}`}
                          dangerouslySetInnerHTML={{ __html: highlightByTerms(line.text, indicatorTerms) }}
                        />
                        {flagged && line.lineRisk?.indicators && line.lineRisk.indicators.length > 0 && (
                          <p className="mt-1 text-[11px] text-amber-200/90">Signals: {line.lineRisk.indicators.join(" · ")}</p>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={linesEndRef} />
            </div>

            <div className="px-5 py-3 border-t border-slate-800 text-[11px] text-slate-500 flex items-center justify-between gap-3 flex-wrap">
              <span>Audio is processed temporarily for transcription. No recordings are stored.</span>
              <span className="text-slate-600">Model: Deepgram Nova-3 (multilingual)</span>
            </div>
          </div>

          <div className="lg:col-span-2 space-y-6">
            <div className={`glass rounded-2xl p-5 ${rc.glow} border ${rc.border}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium tracking-wide text-slate-400 uppercase">Risk assessment</p>
                  <div className="mt-2 flex items-center gap-2 flex-wrap">
                    <span className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-sm font-semibold ${rc.badge}`}>
                      <span className={`h-2 w-2 rounded-full ${rc.dot}`} />
                      {risk.level}
                    </span>
                    <span className="text-sm text-slate-400">Score: <span className={`font-mono font-semibold ${rc.text}`}>{risk.score}</span>/100</span>
                  </div>
                </div>
                <div className={`h-11 w-11 rounded-xl flex items-center justify-center border ${rc.badge}`}>
                  {risk.level === "RED" ? <AlertIcon className="h-5 w-5" /> : risk.level === "AMBER" ? <WarnIcon className="h-5 w-5" /> : <ShieldIcon className="h-5 w-5" />}
                </div>
              </div>

              <h4 className={`mt-4 text-lg font-semibold ${rc.text}`}>{risk.label}</h4>
              <p className="mt-2 text-sm text-slate-300 leading-relaxed">{risk.recommended_action}</p>

              <div className="mt-5">
                <p className="text-xs font-medium text-slate-400 uppercase tracking-wide mb-2">Detected indicators</p>
                {risk.indicators.length === 0 ? (
                  <p className="text-sm text-slate-500">No suspicious indicators detected yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {risk.indicators.map((ind) => (
                      <li key={ind.name} className="flex items-start gap-2 text-sm">
                        <span className={`mt-0.5 h-5 w-5 rounded-full flex items-center justify-center text-[10px] shrink-0 ${risk.level === "RED" ? "bg-red-500/15 text-red-300 border border-red-500/30" : "bg-amber-500/15 text-amber-200 border border-amber-500/30"}`}>!</span>
                        <div>
                          <span className="text-slate-100">{ind.label}</span>
                          {ind.evidence && ind.evidence.length > 0 && (
                            <span className="text-slate-500"> — <span className="text-slate-400">{ind.evidence.slice(0, 2).join(", ")}</span></span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {risk.reasons.length > 0 && (
                <div className="mt-4 pt-4 border-t border-slate-800">
                  <p className="text-xs text-slate-500">Signals: {risk.reasons.slice(0, 5).join(" · ")}</p>
                </div>
              )}
            </div>

            <div className="glass rounded-2xl p-5">
              <h4 className="font-semibold text-white">What to do right now</h4>
              <ul className="mt-3 space-y-2 text-sm text-slate-300">
                <li className="flex gap-2"><span className="text-emerald-300 mt-0.5">&#10003;</span><span>Never share OTP, PIN, CVV, or passwords on a call.</span></li>
                <li className="flex gap-2"><span className="text-emerald-300 mt-0.5">&#10003;</span><span>Never pay a &ldquo;fee&rdquo; to get a job, interview, or refund.</span></li>
                <li className="flex gap-2"><span className="text-emerald-300 mt-0.5">&#10003;</span><span>Hang up and verify using the official website/number.</span></li>
                <li className="flex gap-2"><span className="text-emerald-300 mt-0.5">&#10003;</span><span>Do not install remote-access apps (AnyDesk/TeamViewer).</span></li>
              </ul>
            </div>
          </div>
        </section>

        {summary && (
          <section className="glass rounded-2xl p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h3 className="font-semibold text-white">Call summary</h3>
                <p className="text-sm text-slate-400 mt-1">Session ended. Final risk assessment based on the captured transcript window.</p>
              </div>
              <span className={`px-3 py-1.5 rounded-full border text-sm font-semibold ${riskColor(summary.level).badge}`}>{summary.level} · {summary.score}/100</span>
            </div>
            <div className="mt-4 grid sm:grid-cols-2 gap-4">
              <div className="bg-slate-950/40 border border-slate-800 rounded-xl p-4">
                <p className="text-xs text-slate-400 uppercase tracking-wide mb-2">Assessment</p>
                <p className={`font-medium ${riskColor(summary.level).text}`}>{summary.label}</p>
                <p className="text-sm text-slate-300 mt-2">{summary.recommended_action}</p>
              </div>
              <div className="bg-slate-950/40 border border-slate-800 rounded-xl p-4">
                <p className="text-xs text-slate-400 uppercase tracking-wide mb-2">Indicators found</p>
                {summary.indicators.length === 0 ? <p className="text-sm text-slate-500">None.</p> : (
                  <div className="flex flex-wrap gap-2">
                    {summary.indicators.map((i) => <span key={i.name} className="text-xs px-2 py-1 rounded-md bg-slate-800 border border-slate-700 text-slate-200">{i.label}</span>)}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        <section id="how" className="glass rounded-2xl p-5 sm:p-6">
          <button onClick={() => setShowHow((v) => !v)} className="w-full flex items-center justify-between gap-3 text-left">
            <div>
              <h3 className="font-semibold text-white">How 6thSense works</h3>
              <p className="text-sm text-slate-400 mt-1">Loudspeaker call → mic → live STT → speaker separation → scam risk engine → alert.</p>
            </div>
            <span className="text-slate-400 text-sm">{showHow ? "Hide" : "Show"}</span>
          </button>
          {showHow && (
            <div className="mt-5 grid sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
              {[
                ["1. Capture", "Phone stays on loudspeaker. Laptop mic captures audio via getUserMedia + AudioWorklet (PCM 16kHz)."],
                ["2. Transcribe", "Audio streams over WebSocket to FastAPI, then to Deepgram Nova-3 for real-time multilingual transcription + diarization."],
                ["3. Detect", "A contextual engine scans the rolling transcript for scam signals (payment, urgency, OTP, impersonation, threats) in EN/HI/Hinglish."],
                ["4. Alert", "Risk score drives GREEN/AMBER/RED warnings, highlights risky phrases, and shows recommended action. No audio stored."],
              ].map(([t, d]) => (
                <div key={t} className="bg-slate-950/40 border border-slate-800 rounded-xl p-4">
                  <p className="font-medium text-cyan-200">{t}</p>
                  <p className="text-slate-400 mt-2 leading-relaxed">{d}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        <footer className="py-6 text-center text-xs text-slate-500 border-t border-slate-900">
          <p><span className="text-slate-300">6thSense Call Shield</span> — MVP demo. Real-time assistance, not a legal determination. Verify independently.</p>
          <p className="mt-1">No call integration · No audio storage · Consent-based processing.</p>
        </footer>
      </div>
    </main>
  );
}

function ShieldIcon({ className = "" }: { className?: string }) {
  return (<svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l7 3v5c0 5-3 7.5-7 9-4-1.5-7-4-7-9V6l7-3z" /><path d="m9 12 2 2 4-5" /></svg>);
}
function MicIcon({ className = "" }: { className?: string }) {
  return (<svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" /><path d="M19 11a7 7 0 0 1-14 0" /><path d="M12 18v4M8 22h8" /></svg>);
}
function StopIcon({ className = "" }: { className?: string }) {
  return (<svg className={className} viewBox="0 0 24 24" fill="currentColor"><rect x="7" y="7" width="10" height="10" rx="1.5" /></svg>);
}
function AlertIcon({ className = "" }: { className?: string }) {
  return (<svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3 2 20h20L12 3z" /><path d="M12 9v4" /><path d="M12 16h.01" /></svg>);
}
function WarnIcon({ className = "" }: { className?: string }) {
  return (<svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5" /><path d="M12 15h.01" /></svg>);
}
function WaveIcon({ className = "" }: { className?: string }) {
  return (<svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M3 12h2M7 8v8M11 5v14M15 8v8M19 10v4M21 12h0" /></svg>);
}
