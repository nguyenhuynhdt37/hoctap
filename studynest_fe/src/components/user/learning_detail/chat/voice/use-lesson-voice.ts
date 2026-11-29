"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isDpopMode } from "@/lib/auth/mode";
import { openAuthedWebSocket, takeInitialWebSocketMessage } from "@/lib/auth/ws";
import { getDpopSocketBase } from "@/lib/auth/http";
import api from "@/lib/utils/fetcher/client/axios";
import type { MessageSource } from "@/types/user/tutor-chat";
import type { AgentEvent } from "../../agent/contracts";

export type VoiceState = "idle" | "connecting" | "listening" | "thinking" | "speaking" | "ended" | "error";
export interface VoiceTurn { role: "user" | "assistant"; content: string; sources?: MessageSource[] }
interface Resources {
  ws?: WebSocket;
  setupTimer?: ReturnType<typeof setTimeout>;
  pingTimer?: ReturnType<typeof setInterval>;
  playbackEndTimer?: ReturnType<typeof setTimeout>;
  context?: AudioContext;
  workletLoaded: boolean;
  stream?: MediaStream;
  micSource?: MediaStreamAudioSourceNode;
  recorder?: AudioWorkletNode;
  silenceGain?: GainNode;
  analyser?: AnalyserNode;
  raf?: number;
  playback: Set<AudioBufferSourceNode>;
  nextPlay: number;
  ready: boolean;
  muted: boolean;
  micAvailable: boolean;
  stopped: boolean;
}
const empty = (): Resources => ({
  playback: new Set(),
  nextPlay: 0,
  workletLoaded: false,
  ready: false,
  muted: false,
  micAvailable: false,
  stopped: false,
});

function hasLiveTrack(stream?: MediaStream): boolean {
  return Boolean(stream?.getAudioTracks().some(track => track.readyState === "live"));
}

function detachMic(r: Resources) {
  r.stream?.getTracks().forEach(track => {
    track.onended = null;
    try { track.stop(); } catch { /* already stopped */ }
  });
  r.stream = undefined;
  try { r.micSource?.disconnect(); } catch { /* ignore */ }
  r.micSource = undefined;
  if (r.recorder) {
    r.recorder.port.onmessage = null;
    try { r.recorder.disconnect(); } catch { /* ignore */ }
    r.recorder = undefined;
  }
  try { r.silenceGain?.disconnect(); } catch { /* ignore */ }
  r.silenceGain = undefined;
}

export function useLessonVoice(
  lessonId: string | undefined,
  _accessToken?: string,
  agentSessionId?: string,
  onAgentEvent?: (event: AgentEvent) => Promise<void>,
) {
  const [voiceName, setVoiceName] = useState("Tina");
  const [speed, setSpeed] = useState(1);
  const [micThreshold, setMicThreshold] = useState(0.012);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [preferencesError, setPreferencesError] = useState("");
  const thresholdRef = useRef(micThreshold);
  thresholdRef.current = micThreshold;

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void api.get("/agent/voice-settings").then(({ data }) => {
        if (!active) return;
        setVoiceName(data.voice); setSpeed(data.speed); setMicThreshold(data.mic_threshold);
        setPreferencesLoaded(true);
      }).catch(() => { if (active) setPreferencesError("Chưa tải được cài đặt giọng nói. Đang dùng cài đặt mặc định."); });
    };
    refresh();
    window.addEventListener("maymay:voice-settings-updated", refresh);
    return () => { active = false; window.removeEventListener("maymay:voice-settings-updated", refresh); };
  }, []);

  useEffect(() => {
    if (!preferencesLoaded) return;
    const timer = setTimeout(() => {
      void api.put("/agent/voice-settings", { voice: voiceName, speed, mic_threshold: micThreshold })
        .then(() => setPreferencesError("")).catch(() => setPreferencesError("Chưa lưu được cài đặt giọng nói vào tài khoản."));
    }, 500);
    return () => clearTimeout(timer);
  }, [preferencesLoaded, voiceName, speed, micThreshold]);

  const [state, setState] = useState<VoiceState>("idle");
  const [error, setError] = useState("");
  const [muted, setMuted] = useState(false);
  const [micAvailable, setMicAvailable] = useState(true);
  const [level, setLevel] = useState(0);
  const [canRead, setCanRead] = useState<boolean | null>(null);
  const [imageCount, setImageCount] = useState(0);
  const [threadId, setThreadId] = useState<string>();
  const [turns, setTurns] = useState<VoiceTurn[]>([]);
  const [draft, setDraft] = useState({ user: "", assistant: "" });
  const [sources, setSources] = useState<MessageSource[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const resources = useRef<Resources>(empty());
  const stateRef = useRef<VoiceState>("idle");
  const draftRef = useRef({ user: "", assistant: "" });
  const setStatus = useCallback((s: VoiceState) => { stateRef.current = s; setState(s); }, []);

  useEffect(() => { resources.current.recorder?.port.postMessage({ threshold: micThreshold }); }, [micThreshold]);

  const clearPlayback = useCallback((r: Resources) => {
    if (r.playbackEndTimer) {
      clearTimeout(r.playbackEndTimer);
      r.playbackEndTimer = undefined;
    }
    for (const node of r.playback) {
      try { node.onended = null; node.stop(); } catch { /* already stopped */ }
    }
    r.playback.clear();
    r.nextPlay = r.context?.currentTime ?? 0;
  }, []);

  const scheduleListeningFallback = useCallback((r: Resources) => {
    if (r.playbackEndTimer) {
      clearTimeout(r.playbackEndTimer);
      r.playbackEndTimer = undefined;
    }
    const ctx = r.context;
    if (!ctx || r.stopped) return;
    const remainingMs = Math.max(250, (r.nextPlay - ctx.currentTime) * 1000 + 500);
    r.playbackEndTimer = setTimeout(() => {
      if (r.stopped) return;
      const curTime = r.context?.currentTime ?? 0;
      if (stateRef.current === "speaking" && (r.playback.size === 0 || curTime >= r.nextPlay - 0.05)) {
        r.playback.clear();
        setStatus("listening");
      }
    }, remainingMs);
  }, [setStatus]);

  const attachMic = useCallback(async (r: Resources): Promise<boolean> => {
    if (r.stopped) return false;
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
      r.micAvailable = false;
      r.muted = true;
      setMicAvailable(false);
      setMuted(true);
      return false;
    }
    let context = r.context;
    if (!context || context.state === "closed") {
      context = new AudioContext();
      r.context = context;
      r.workletLoaded = false;
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      r.analyser = analyser;
    }
    if (context.state === "suspended") {
      await context.resume();
    }
    if (!r.analyser) {
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      r.analyser = analyser;
    }
    detachMic(r);
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    if (r.stopped) {
      stream.getTracks().forEach(track => track.stop());
      return false;
    }
    r.stream = stream;
    stream.getAudioTracks().forEach(track => {
      track.enabled = true;
      track.onended = () => {
        if (r.stopped || r.stream !== stream) return;
        r.micAvailable = false;
        r.muted = true;
        setMicAvailable(false);
        setMuted(true);
        setError("Micro vừa bị ngắt bởi hệ thống — bấm Bật micro để tiếp tục nói nhé.");
      };
    });
    const mic = context.createMediaStreamSource(stream);
    r.micSource = mic;
    mic.connect(r.analyser);
    if (!r.workletLoaded) {
      await context.audioWorklet.addModule("/audio/tutor-recorder.js?v=4");
      r.workletLoaded = true;
    }
    if (r.stopped) return false;
    const recorder = new AudioWorkletNode(context, "tutor-recorder", {
      processorOptions: { threshold: thresholdRef.current },
    });
    r.recorder = recorder;
    mic.connect(recorder);
    const silence = context.createGain();
    silence.gain.value = 0;
    r.silenceGain = silence;
    recorder.connect(silence).connect(context.destination);
    recorder.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      const ws = r.ws;
      if (r.stopped || !r.ready || r.muted || !(event.data instanceof ArrayBuffer) || !ws || ws.readyState !== WebSocket.OPEN) {
        return;
      }
      if (ws.bufferedAmount > 96000) return;
      ws.send(event.data);
    };
    r.micAvailable = true;
    r.muted = false;
    setMicAvailable(true);
    setMuted(false);
    setError("");
    return true;
  }, []);

  const cleanup = useCallback((r: Resources) => {
    r.stopped = true; r.ready = false;
    if (r.setupTimer) clearTimeout(r.setupTimer);
    if (r.pingTimer) clearInterval(r.pingTimer);
    if (r.playbackEndTimer) clearTimeout(r.playbackEndTimer);
    if (r.raf !== undefined) cancelAnimationFrame(r.raf);
    detachMic(r);
    clearPlayback(r);
    if (r.ws?.readyState === WebSocket.OPEN) {
      try { r.ws.send(JSON.stringify({ type: "stop" })); } catch { /* ignore */ }
    }
    try { r.ws?.close(); } catch { /* ignore */ }
    if (r.context && r.context.state !== "closed") {
      r.context.onstatechange = null;
      void r.context.close().catch(() => undefined);
    }
  }, [clearPlayback]);

  const stop = useCallback(() => {
    cleanup(resources.current);
    setStatus("ended"); setLevel(0); setMuted(false);
  }, [cleanup, setStatus]);

  useEffect(() => {
    const onReleaseMic = (ev: Event) => {
      const detail = (ev as CustomEvent<{ source?: string }>).detail;
      if (detail?.source === "tutor-voice") return;
      const r = resources.current;
      if (!r.stopped && !r.muted) {
        r.muted = true;
        setMuted(true);
        r.stream?.getAudioTracks().forEach(track => { track.enabled = false; });
      }
    };
    window.addEventListener("maymay:release-mic", onReleaseMic);
    return () => {
      window.removeEventListener("maymay:release-mic", onReleaseMic);
      cleanup(resources.current);
    };
  }, [lessonId, cleanup]);

  useEffect(() => {
    if (!["listening", "thinking", "speaking"].includes(state)) return;
    const timer = window.setInterval(() => setElapsed(n => n + 1), 1000);
    return () => clearInterval(timer);
  }, [state]);

  const start = useCallback(async () => {
    window.dispatchEvent(new CustomEvent("maymay:release-mic", { detail: { source: "tutor-voice" } }));
    cleanup(resources.current);
    const r = empty(); resources.current = r;
    setStatus("connecting"); setError(""); setMuted(false); setMicAvailable(true); setElapsed(0);
    setTurns([]); setSources([]); setCanRead(null); setImageCount(0);
    draftRef.current = { user: "", assistant: "" }; setDraft(draftRef.current);
    const fail = (message: string) => {
      if (r.stopped) return;
      cleanup(r); setError(message); setStatus("error"); setLevel(0);
    };
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
        throw new Error("Trình duyệt cần hỗ trợ micro và Web Audio. Hãy mở trang bằng HTTPS hoặc localhost.");
      }
      const context = new AudioContext(); r.context = context;
      await context.resume();
      // Không tự kill phiên voice nếu trình duyệt tạm suspend audio trong nền; chỉ thử resume êm ái.
      context.onstatechange = () => {
        if (!r.stopped && context.state === "suspended") {
          void context.resume().catch(() => undefined);
        }
      };
      const analyser = context.createAnalyser(); analyser.fftSize = 256; r.analyser = analyser;
      await attachMic(r);
      if (r.stopped) return;

      const base = isDpopMode ? getDpopSocketBase() : (
        process.env.NEXT_PUBLIC_URL_BACKEND_WS || process.env.NEXT_PUBLIC_URL_BACKEND || "ws://127.0.0.1:8000"
      );
      const url = new URL(`${base.replace(/\/$/, "")}/api/v1/tutor-chat/${lessonId ? `lessons/${lessonId}/voice` : "voice"}`);
      url.searchParams.set("voice", voiceName);
      url.searchParams.set("speed", String(speed));
      if (agentSessionId) url.searchParams.set("agent_session_id", agentSessionId);
      const protocols = ["studynest-voice"];
      if (isDpopMode) {
        await api.get("/auth/me");
      } else {
        const { data } = await api.post<{ ticket: string }>("/tutor-chat/voice-ticket", {});
        protocols.push(`ticket.${data.ticket}`);
      }
      if (r.stopped) return;
      r.setupTimer = setTimeout(() => fail("Kết nối voice quá lâu. Vui lòng thử lại."), 20000);
      const ws = await openAuthedWebSocket(url.href, { protocols });
      if (r.stopped) { ws.close(); return; }
      r.ws = ws;

      // Keepalive ping mỗi 25s để phiên không bị ngắt khi người dùng tắt mic hoặc nghe lâu
      r.pingTimer = setInterval(() => {
        if (!r.stopped && ws.readyState === WebSocket.OPEN) {
          try { ws.send(JSON.stringify({ type: "ping" })); } catch { /* ignore */ }
        }
      }, 25_000);

      const onMessage = (event: MessageEvent) => {
        if (r.stopped || typeof event.data !== "string") return;
        try {
          const message = JSON.parse(event.data);
          if (message.type === "pong") return;
          if (message.type === "agent_event") {
            if (onAgentEvent) void onAgentEvent(message.event).catch(() => setError("Không hoàn tất được thao tác. Bạn có thể thử lại."));
          } else if (message.type === "memory_saved") {
            window.dispatchEvent(new CustomEvent("maymay:memory-proposed"));
          } else if (message.type === "ready") {
            if (r.setupTimer) clearTimeout(r.setupTimer);
            r.setupTimer = undefined;
            r.ready = true; setImageCount(message.image_count || 0); setCanRead(message.can_read_lesson); setThreadId(message.thread_id);
            setStatus("listening");
          } else if (message.type === "audio") {
            const activeCtx = r.context;
            if (!activeCtx || activeCtx.state === "closed") return;
            if (activeCtx.state === "suspended") {
              void activeCtx.resume().catch(() => undefined);
            }
            const bytes = Uint8Array.from(atob(message.data), c => c.charCodeAt(0));
            const view = new DataView(bytes.buffer);
            const buffer = activeCtx.createBuffer(1, bytes.length / 2, message.sample_rate || 24000);
            const channel = buffer.getChannelData(0);
            for (let i = 0; i < channel.length; i++) channel[i] = view.getInt16(i * 2, true) / 32768;
            if (r.nextPlay - activeCtx.currentTime > 150) { return; }
            const node = activeCtx.createBufferSource(); node.buffer = buffer;
            node.playbackRate.value = speed;
            node.connect(activeCtx.destination);
            if (r.analyser) {
              try { node.connect(r.analyser); } catch { /* ignore */ }
            }
            r.playback.add(node);
            const when = r.nextPlay > activeCtx.currentTime ? r.nextPlay : activeCtx.currentTime + 0.08;
            node.start(when); r.nextPlay = when + (buffer.duration / Math.max(0.5, speed));
            node.onended = () => {
              r.playback.delete(node);
              if (!r.stopped && r.playback.size === 0 && stateRef.current === "speaking") setStatus("listening");
            };
            setStatus("speaking");
            scheduleListeningFallback(r);
          } else if (message.type === "interrupted") {
            clearPlayback(r); setStatus("listening");
          } else if (message.type === "retrieving") setStatus("thinking");
          else if (message.type === "sources") setSources(message.sources || []);
          else if (message.type === "transcript") {
            const role = message.role as "user" | "assistant";
            if (!["user", "assistant"].includes(role)) return;
            const text = typeof message.text === "string" ? message.text : draftRef.current[role] + message.delta;
            draftRef.current = { ...draftRef.current, [role]: text };
            setDraft(draftRef.current);
          } else if (message.type === "turn") {
            setTurns(previous => [...previous,
              ...(message.user ? [{ role: "user" as const, content: message.user }] : []),
              ...(message.assistant ? [{ role: "assistant" as const, content: message.assistant, sources: message.sources }] : []),
            ]);
            draftRef.current = { user: "", assistant: "" }; setDraft(draftRef.current);
            setSources([]);
          } else if (message.type === "listening") {
            if (r.playback.size === 0) setStatus("listening");
            else scheduleListeningFallback(r);
          } else if (message.type === "error" || message.error) {
            fail(message.message || message.error || "Không thể mở voice.");
          } else if (message.type === "ended") {
            cleanup(r); setStatus("ended"); setError(message.message || "");
          }
        } catch {
          // ignore malformed frame instead of killing the call
        }
      };
      ws.onerror = () => fail("Không kết nối được voice. Kiểm tra mạng và thử lại.");
      ws.onclose = () => {
        if (!r.stopped) fail("Phiên voice đã ngắt kết nối. Bạn có thể bắt đầu lại.");
      };
      ws.onmessage = onMessage;
      const firstMessage = takeInitialWebSocketMessage(ws);
      if (firstMessage) onMessage(firstMessage);
      const values = new Float32Array(analyser.fftSize);
      let lastPaint = 0;
      const animate = (timestamp = 0) => {
        if (r.stopped) return;
        if (timestamp - lastPaint < 40) { r.raf = requestAnimationFrame(animate); return; }
        lastPaint = timestamp;
        if (r.analyser) {
          r.analyser.getFloatTimeDomainData(values);
          const rms = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
          setLevel(r.muted && stateRef.current !== "speaking" ? 0 : Math.min(1, rms * 8));
        }
        r.raf = requestAnimationFrame(animate);
      };
      animate();
    } catch (err) {
      const e = err as DOMException;
      fail(e.name === "NotAllowedError" ? "Bạn chưa cho phép dùng micro. Hãy cấp quyền micro rồi thử lại."
        : e.name === "NotFoundError" ? "Không tìm thấy micro. Hãy kết nối micro rồi thử lại."
        : e.message || "Không thể mở voice.");
    }
  }, [voiceName, speed, lessonId, agentSessionId, onAgentEvent, attachMic, cleanup, clearPlayback, scheduleListeningFallback, setStatus]);

  const toggleMute = useCallback(async () => {
    const r = resources.current;
    if (r.stopped) return;
    const wantsToUnmute = r.muted || !r.micAvailable;
    if (wantsToUnmute) {
      window.dispatchEvent(new CustomEvent("maymay:release-mic", { detail: { source: "tutor-voice" } }));
      if (r.context && r.context.state === "suspended") {
        await r.context.resume().catch(() => undefined);
      }
      if (r.micAvailable && r.recorder && hasLiveTrack(r.stream)) {
        r.muted = false; setMuted(false); setError("");
        r.stream?.getAudioTracks().forEach(track => { track.enabled = true; });
        return;
      }
      try {
        await attachMic(r);
      } catch (err) {
        const e = err as DOMException;
        setError(
          e.name === "NotAllowedError"
            ? "Bạn chưa cấp quyền micro cho trình duyệt. Hãy bật lại quyền micro rồi bấm Bật micro."
            : "Không bật lại được micro. Hãy kiểm tra thiết bị âm thanh rồi thử lại.",
        );
      }
      return;
    }
    r.muted = true; setMuted(true);
    r.stream?.getAudioTracks().forEach(track => { track.enabled = false; });
    if (r.ready && r.ws?.readyState === WebSocket.OPEN) {
      try { r.ws.send(JSON.stringify({ type: "audio_end" })); } catch { /* ignore */ }
    }
  }, [attachMic]);

  return {
    preferencesLoaded, preferencesError, voiceName, setVoiceName, speed, setSpeed,
    micThreshold, setMicThreshold, state, error, muted, micAvailable, level, canRead,
    imageCount, threadId, turns, draft, sources, elapsed, start, stop, toggleMute,
  };
}
