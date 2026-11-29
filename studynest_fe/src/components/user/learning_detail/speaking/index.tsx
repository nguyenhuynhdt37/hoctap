"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn, formatApiError } from "@/lib/utils";
import api from "@/lib/utils/fetcher/client/axios";
import { playSound, triggerPerfectConfetti } from "@/lib/utils/helpers/effects";
import { showToast } from "@/lib/utils/helpers/toast";
import {
  ActiveLessonResponse,
  ActiveLessonSpeaking,
} from "@/types/user/activeLesson";
import {
  Bot,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Lightbulb,
  Loader2,
  Maximize2,
  MessageCircle,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneOff,
  RotateCcw,
  Send,
  Star,
  Target,
  Volume2,
  XCircle,
} from "pulsoicon-react";
import { useEffect, useMemo, useRef, useState } from "react";
import QASection from "../qa";
import { useSpeakingRealtime } from "./use-speaking-realtime";

interface SpeakingLessonProps {
  lesson: ActiveLessonResponse;
  speaking?: ActiveLessonSpeaking | null;
  onMarkCompleted?: (lessonId: string) => void;
  completedLessons?: Set<string>;
  onNext?: () => void;
  onPrev?: () => void;
  hasNext?: boolean;
  hasPrev?: boolean;
  previewMode?: boolean;
  lessonAuthorId?: string | null;
}

interface SpeakingEvalResult {
  mission_score: number;
  grammar_score: number;
  fluency_score: number;
  overall_score: number;
  pass_percent: number;
  passed: boolean;
  completed_mission_ids: string[];
  summary: string;
  strengths: string[];
  improvements: Array<{
    original: string;
    better: string;
    note: string;
  }>;
}

export default function SpeakingLesson({
  lesson,
  speaking: speakingProp,
  onMarkCompleted,
  completedLessons,
  previewMode = false,
  lessonAuthorId,
}: SpeakingLessonProps) {
  const speaking = speakingProp ?? lesson.speaking ?? null;
  const persona = speaking?.ai_persona || {};
  const missions = useMemo(() => speaking?.missions || [], [speaking?.missions]);
  const samplePhrases = useMemo(
    () => speaking?.sample_phrases || [],
    [speaking?.sample_phrases]
  );

  const isCompleted =
    lesson.is_completed || Boolean(completedLessons?.has(lesson.id));

  const [showTranslation, setShowTranslation] = useState(
    () => speaking?.allow_translation ?? true
  );
  const [stageView, setStageView] = useState<"live" | "history">("live");
  const [showTextFallback, setShowTextFallback] = useState(false);
  const [typedFallback, setTypedFallback] = useState("");
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [evalResult, setEvalResult] = useState<SpeakingEvalResult | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [qaOpen, setQaOpen] = useState(false);

  const historyEndRef = useRef<HTMLDivElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);

  const realtime = useSpeakingRealtime(lesson.id, speaking);
  const {
    callStarted,
    callState,
    muted,
    micAvailable,
    audioLevel,
    error: callError,
    messages,
    completedMissions,
    setCompletedMissions,
    liveUserSubtitle,
    liveAiSubtitle,
    isAnalyzingTurn,
    startCall,
    stopCall,
    toggleMute,
    interruptAi,
    sendTextTurn,
    replayTurnAudio,
  } = realtime;

  const isConnected =
    callState === "connecting" ||
    callState === "speaking" ||
    callState === "listening";
  const isAiSpeaking = callState === "speaking";
  const isMicActive = !muted && micAvailable;
  const isListeningLive = callState === "listening" && isMicActive;

  useEffect(() => {
    if (stageView === "history") {
      historyEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [messages.length, stageView]);

  const userTurnCount = useMemo(
    () => messages.filter((m) => m.role === "user").length,
    [messages]
  );
  const maxTurns = speaking?.max_turns || 8;
  const allMissionsDone =
    missions.length > 0 && completedMissions.length >= missions.length;
  const missionPct =
    missions.length > 0
      ? Math.round((completedMissions.length / missions.length) * 100)
      : 0;

  const lastAiMsg = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant") return messages[i];
    }
    return null;
  }, [messages]);

  const lastUserMsg = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user") return messages[i];
    }
    return null;
  }, [messages]);

  const handleStartNewCall = () => {
    setEvalResult(null);
    setStageView("live");
    void startCall();
  };

  const handleSendTypedFallback = (e: React.FormEvent) => {
    e.preventDefault();
    const text = typedFallback.trim();
    if (!text || evalResult) return;
    if (sendTextTurn(text)) {
      setTypedFallback("");
    } else {
      showToast.error("Cuộc gọi chưa kết nối. Hãy bấm Kết nối lại để tiếp tục nhé.");
    }
  };

  const handleUseSamplePhrase = (phrase: string) => {
    if (evalResult) return;
    setShowTextFallback(true);
    setTypedFallback(phrase);
    requestAnimationFrame(() => textInputRef.current?.focus());
  };

  const handleEvaluate = async () => {
    if (userTurnCount === 0 || isEvaluating) {
      showToast.error("Hãy trò chuyện ít nhất 1 lượt trước khi kết thúc & chấm điểm.");
      return;
    }
    stopCall();
    setIsEvaluating(true);
    try {
      const res = await api.post(
        `/learning/speaking/${lesson.id}/evaluate`,
        {
          history: messages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
          completed_mission_ids: completedMissions,
        },
        { timeout: 60_000 }
      );
      const result = res.data as SpeakingEvalResult;
      setEvalResult(result);
      if (Array.isArray(result.completed_mission_ids)) {
        setCompletedMissions(result.completed_mission_ids);
      }
      if (result.passed) {
        triggerPerfectConfetti();
        playSound(result.overall_score >= 95 ? "perfect" : "complete");
        if (!previewMode && onMarkCompleted && !isCompleted) {
          onMarkCompleted(lesson.id);
          showToast.success("Chúc mừng! Bạn đã vượt qua bài Giao tiếp AI!");
        }
      }
    } catch (err) {
      showToast.error(
        formatApiError(err, "Không thể chấm điểm lúc này. Vui lòng thử lại.")
      );
    } finally {
      setIsEvaluating(false);
    }
  };

  if (!speaking) {
    return (
      <div className="flex h-full min-h-[360px] items-center justify-center p-6">
        <div className="max-w-md rounded-[28px] border border-border bg-surface p-10 text-center shadow-xs">
          <Mic className="mx-auto mb-3 h-10 w-10 text-muted-foreground/60" />
          <p className="font-display text-lg font-bold text-foreground">
            Nội dung bài Giao tiếp AI đang được cập nhật
          </p>
        </div>
      </div>
    );
  }

  const ringR = 38;
  const ringC = 2 * Math.PI * ringR;
  const evalOffset = evalResult
    ? ringC - (evalResult.overall_score / 100) * ringC
    : ringC;
  const orbScale = 1 + Math.min(0.16, audioLevel * 0.2);

  return (
    <div className="h-full min-w-0 overflow-x-hidden overflow-y-auto bg-background lg:overflow-hidden">
      <div className="flex min-h-full min-w-0 flex-col gap-3 p-3 pb-20 sm:p-4 sm:pb-20 lg:h-full lg:min-h-0 lg:pb-[4.75rem]">
        {/* ============================================================
            1. TOP STUDIO BAR GỌN GÀNG (1 DÒNG FULL-WIDTH)
           ============================================================ */}
        <div className="shrink-0 rounded-[22px] border border-primary-pastel/75 bg-surface/95 px-4 py-2.5 shadow-2xs backdrop-blur-sm">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-primary-pastel bg-primary-light px-3 py-1 text-xs font-bold text-primary">
                <Mic animated={false} className="size-3.5" aria-hidden="true" />
                Giao tiếp AI · {speaking.lang_code} · {speaking.level}
              </span>
              <h1 className="min-w-0 truncate font-display text-base font-bold text-foreground sm:text-lg">
                {lesson.title}
              </h1>
              <Badge variant="outline" className="bg-background text-xs tabular-nums">
                Lượt {userTurnCount}/{maxTurns}
              </Badge>
              {isCompleted && (
                <Badge variant="success" size="sm">
                  Đã qua bài
                </Badge>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {speaking.allow_translation && (
                <button
                  type="button"
                  onClick={() => setShowTranslation((v) => !v)}
                  className={cn(
                    "inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors",
                    showTranslation
                      ? "border-primary-pastel bg-primary-light text-primary"
                      : "border-border bg-surface text-muted-foreground hover:border-primary-pastel hover:text-primary"
                  )}
                >
                  {showTranslation ? (
                    <EyeOff animated={false} className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Eye animated={false} className="size-3.5" aria-hidden="true" />
                  )}
                  <span>{showTranslation ? "Ẩn dịch" : "Song ngữ"}</span>
                </button>
              )}

              {!previewMode && (
                <button
                  type="button"
                  onClick={() => setQaOpen(true)}
                  className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-xs font-bold text-muted-foreground transition-colors hover:border-primary-pastel hover:bg-primary-light/60 hover:text-primary"
                >
                  <MessageCircle animated={false} className="size-3.5" aria-hidden="true" />
                  <span>Hỏi đáp</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setFocusMode((prev) => !prev)}
                aria-pressed={focusMode}
                title={focusMode ? "Hiện bảng nhiệm vụ" : "Tập trung hội thoại"}
                className={cn(
                  "hidden min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors lg:inline-flex",
                  focusMode
                    ? "border-primary bg-primary-light text-primary"
                    : "border-border bg-surface text-muted-foreground hover:border-primary-pastel hover:bg-primary-light/60 hover:text-primary"
                )}
              >
                {focusMode ? (
                  <>
                    <Minimize2 animated={false} className="size-3.5" aria-hidden="true" />
                    <span>Hiện nhiệm vụ</span>
                  </>
                ) : (
                  <>
                    <Maximize2 animated={false} className="size-3.5" aria-hidden="true" />
                    <span>Tập trung</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* ============================================================
            2. FULL-VIEWPORT SPLIT WORKSPACE (SÂN KHẤU + NHIỆM VỤ)
           ============================================================ */}
        <div
          className={cn(
            "grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-3.5",
            focusMode ? "lg:grid-cols-1" : "lg:grid-cols-12"
          )}
        >
          {/* CỘT TRÁI: SÂN KHẤU ĐÀM THOẠI FULL-HEIGHT */}
          <div
            className={cn(
              "relative flex min-h-[480px] min-w-0 flex-col overflow-hidden rounded-[26px] border border-primary-pastel/80 bg-gradient-to-b from-primary-light/65 via-surface to-secondary-light/25 shadow-xs lg:h-full lg:min-h-0",
              focusMode ? "lg:col-span-1" : "lg:col-span-8"
            )}
          >
            {/* Đốm mây pastel mềm mại chuẩn Mây Mây */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-16 -top-16 h-60 w-60 rounded-full bg-white/80 blur-3xl"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-16 left-1/4 h-56 w-56 rounded-full bg-primary-pastel/35 blur-3xl"
            />

            {/* Thanh tab chuyển nhanh Trực tiếp / Lịch sử khi đang gọi */}
            {callStarted && !evalResult && (
              <div className="relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-primary-pastel/50 bg-surface/80 px-4 py-2.5 backdrop-blur-sm sm:px-6">
                <div className="flex items-center gap-2.5">
                  <span
                    className={cn(
                      "inline-flex h-2.5 w-2.5 rounded-full",
                      callState === "connecting"
                        ? "animate-pulse bg-warning-foreground"
                        : isConnected
                          ? isMicActive
                            ? "animate-pulse bg-success-foreground"
                            : "bg-warning-foreground"
                          : "bg-muted-foreground"
                    )}
                  />
                  <span className="text-xs font-bold text-foreground">
                    {persona.name || "AI"}
                    {persona.role ? ` · ${persona.role}` : ""}
                  </span>
                </div>

                <div className="flex items-center gap-1 rounded-full border border-border bg-background/90 p-0.5">
                  <button
                    type="button"
                    onClick={() => setStageView("live")}
                    className={cn(
                      "cursor-pointer rounded-full px-3 py-1 text-xs font-bold transition-colors",
                      stageView === "live"
                        ? "bg-primary text-primary-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-primary"
                    )}
                  >
                    Đàm thoại trực tiếp
                  </button>
                  <button
                    type="button"
                    onClick={() => setStageView("history")}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold transition-colors",
                      stageView === "history"
                        ? "bg-primary text-primary-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-primary"
                    )}
                  >
                    <MessageSquare animated={false} className="size-3.5" aria-hidden="true" />
                    <span>Lịch sử ({messages.length})</span>
                  </button>
                </div>
              </div>
            )}

            {/* PHẦN THÂN SÂN KHẤU (CUỘN ĐỘC LẬP, CĂN GIỮA RỘNG THOÁNG) */}
            <div className="relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 sm:p-8">
              {evalResult ? (
                /* PHIẾU ĐIỂM SAU KHI CHẤM */
                <div className="mx-auto max-w-3xl space-y-5">
                  <div
                    className={cn(
                      "flex flex-col items-center justify-between gap-5 rounded-[26px] border p-6 sm:flex-row",
                      evalResult.passed
                        ? "border-success-border bg-gradient-to-br from-success-bg/80 via-surface to-primary-light/35"
                        : "border-warning-border bg-gradient-to-br from-warning-bg/80 via-surface to-secondary-light/30"
                    )}
                  >
                    <div className="flex items-center gap-5">
                      <div className="relative h-24 w-24 shrink-0">
                        <svg className="h-24 w-24 -rotate-90" viewBox="0 0 92 92">
                          <circle
                            cx="46"
                            cy="46"
                            r={ringR}
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="8"
                            className="text-border/60"
                          />
                          <circle
                            cx="46"
                            cy="46"
                            r={ringR}
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="8"
                            strokeLinecap="round"
                            strokeDasharray={ringC}
                            strokeDashoffset={evalOffset}
                            className={
                              evalResult.passed
                                ? "text-success-foreground transition-all duration-700"
                                : "text-warning-foreground transition-all duration-700"
                            }
                          />
                        </svg>
                        <div className="absolute inset-0 flex flex-col items-center justify-center">
                          <span className="text-xl font-bold text-foreground tabular-nums">
                            {evalResult.overall_score}
                          </span>
                          <span className="text-[10px] font-semibold text-muted-foreground">
                            / 100
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          {evalResult.passed ? (
                            <Star className="size-5 text-success-foreground" />
                          ) : (
                            <XCircle className="size-5 text-warning-foreground" />
                          )}
                          <h2 className="font-display text-xl font-bold text-foreground">
                            {evalResult.passed
                              ? "Chúc mừng! Bạn đã vượt qua bài Giao tiếp AI"
                              : `Chưa đạt ngưỡng ${evalResult.pass_percent}% — thử gọi lại nhé!`}
                          </h2>
                        </div>
                        <p className="text-sm leading-relaxed text-muted-foreground">
                          {evalResult.summary}
                        </p>
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant="primary"
                      onClick={handleStartNewCall}
                      leftIcon={<RotateCcw className="size-4" />}
                      className="shrink-0 rounded-full px-5"
                    >
                      Gọi lại từ đầu
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    {[
                      {
                        label: "Hoàn thành nhiệm vụ",
                        score: evalResult.mission_score,
                        bar: "bg-primary",
                      },
                      {
                        label: "Ngữ pháp & Từ vựng",
                        score: evalResult.grammar_score,
                        bar: "bg-accent-foreground",
                      },
                      {
                        label: "Độ tự nhiên giao tiếp",
                        score: evalResult.fluency_score,
                        bar: "bg-success-foreground",
                      },
                    ].map((item) => (
                      <div
                        key={item.label}
                        className="rounded-2xl border border-border bg-surface p-4"
                      >
                        <div className="mb-2 flex items-center justify-between text-xs font-bold">
                          <span className="text-foreground">{item.label}</span>
                          <span className="text-primary tabular-nums">{item.score}/100</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-background">
                          <div
                            className={`h-full rounded-full ${item.bar}`}
                            style={{ width: `${item.score}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  {evalResult.improvements.length > 0 && (
                    <div className="space-y-3 rounded-2xl border border-border bg-surface p-5">
                      <p className="text-xs font-bold tracking-wide text-primary uppercase">
                        Gợi ý diễn đạt tự nhiên hơn
                      </p>
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {evalResult.improvements.map((imp, idx) => (
                          <div
                            key={idx}
                            className="rounded-xl border border-border/80 bg-background/70 p-3.5 text-xs"
                          >
                            {imp.original && (
                              <p className="text-muted-foreground line-through">
                                {imp.original}
                              </p>
                            )}
                            <p className="mt-1 text-sm font-bold text-success-foreground">
                              {imp.better}
                            </p>
                            {imp.note && (
                              <p className="mt-1 text-muted-foreground">{imp.note}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : !callStarted ? (
                /* MÀN HÌNH CHỜ TRƯỚC KHI BẮT ĐẦU CUỘC GỌI */
                <div className="flex min-h-full flex-col items-center justify-center py-8 text-center">
                  <div className="mb-5 flex h-24 w-24 items-center justify-center rounded-full border-2 border-primary-pastel bg-surface shadow-[0_16px_36px_-10px_rgba(53,111,167,0.22)]">
                    <Bot className="h-11 w-11 text-primary" />
                  </div>
                  <div className="max-w-xl space-y-2.5">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-primary-pastel bg-primary-light px-3 py-1 text-xs font-bold text-primary">
                      Bạn ({speaking.student_role || "Học viên"}) ↔ {persona.name || "AI"}
                      {persona.role ? ` (${persona.role})` : ""}
                    </span>
                    <h2 className="font-display text-2xl font-bold text-foreground sm:text-3xl">
                      {lesson.title}
                    </h2>
                    <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
                      {speaking.scenario}
                    </p>
                  </div>

                  <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                    <Button
                      type="button"
                      size="lg"
                      onClick={handleStartNewCall}
                      leftIcon={<Phone className="size-5" />}
                      className="rounded-full px-8 shadow-[0_14px_28px_-8px_rgba(53,111,167,0.45)]"
                    >
                      Bắt đầu đàm thoại trực tiếp với {persona.name || "AI"}
                    </Button>
                  </div>
                  <p className="mt-4 text-xs text-muted-foreground">
                    Trò chuyện trực tiếp bằng giọng nói thời gian thực — luôn có thể tắt/bật lại micro hoặc nhập chữ bất cứ lúc nào.
                  </p>
                </div>
              ) : stageView === "history" ? (
                /* LỊCH SỬ HỘI THOẠI ĐẦY ĐỦ */
                <div className="mx-auto max-w-3xl space-y-3">
                  {messages.length === 0 ? (
                    <div className="rounded-2xl border border-border bg-surface/90 p-8 text-center text-sm text-muted-foreground">
                      Chưa có lượt hội thoại nào được ghi lại.
                    </div>
                  ) : (
                    messages.map((m) => (
                      <div
                        key={m.id}
                        className={cn(
                          "rounded-2xl border p-4 text-sm shadow-2xs",
                          m.role === "assistant"
                            ? "border-primary-pastel/80 bg-surface"
                            : "ml-auto max-w-[90%] border-secondary-pastel/80 bg-secondary-light/55"
                        )}
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                          <span
                            className={cn(
                              "font-bold",
                              m.role === "assistant"
                                ? "text-primary"
                                : "text-secondary-foreground"
                            )}
                          >
                            {m.role === "assistant" ? persona.name || "AI" : "Bạn"}
                          </span>
                          {m.role === "assistant" && m.hasAudioCache && (
                            <button
                              type="button"
                              onClick={() => void replayTurnAudio(m.id)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-primary-light px-2.5 py-0.5 text-[11px] font-bold text-primary hover:bg-primary hover:text-primary-foreground"
                            >
                              <Volume2 animated={false} className="size-3" />
                              Nghe lại
                            </button>
                          )}
                        </div>
                        <p className="leading-relaxed font-medium text-foreground">
                          {m.content}
                        </p>
                        {showTranslation && m.translation && (
                          <p className="mt-1.5 border-t border-border/60 pt-1.5 text-xs italic text-muted-foreground">
                            {m.translation}
                          </p>
                        )}
                        {m.grammarCorrection && (
                          <p className="mt-2 flex items-start gap-1.5 rounded-xl bg-accent-vanilla/70 px-3 py-1.5 text-xs text-accent-vanilla-foreground">
                            <Lightbulb animated={false} className="mt-0.5 size-3.5 shrink-0" />
                            <span>Gợi ý hay hơn: {m.grammarCorrection}</span>
                          </p>
                        )}
                        {m.feedbackTip && (
                          <p className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-primary">
                            <Lightbulb animated={false} className="mt-0.5 size-3.5 shrink-0" />
                            <span>{m.feedbackTip}</span>
                          </p>
                        )}
                      </div>
                    ))
                  )}
                  <div ref={historyEndRef} />
                </div>
              ) : (
                /* SÂN KHẤU LIVE VOICE ORB + PHỤ ĐỀ TRỰC TIẾP */
                <div className="flex min-h-full flex-col items-center justify-center space-y-6 text-center">
                  {/* Voice Orb phản hồi theo âm lượng thật */}
                  <div className="flex flex-col items-center space-y-3">
                    <div className="relative flex h-32 w-32 items-center justify-center">
                      {(isAiSpeaking || isListeningLive || callState === "connecting") && (
                        <>
                          <span
                            className={cn(
                              "absolute inset-0 animate-ping rounded-full opacity-25 motion-reduce:animate-none",
                              isListeningLive ? "bg-secondary-pastel" : "bg-primary-pastel"
                            )}
                          />
                          <span
                            className={cn(
                              "absolute -inset-3 animate-pulse rounded-full opacity-30 motion-reduce:animate-none",
                              isListeningLive ? "bg-secondary-light" : "bg-primary-light"
                            )}
                          />
                        </>
                      )}
                      <div
                        style={{ transform: `scale(${orbScale.toFixed(3)})` }}
                        className={cn(
                          "relative flex h-24 w-24 items-center justify-center rounded-full border-2 shadow-[0_16px_40px_-10px_rgba(53,111,167,0.28)] transition-transform duration-100",
                          isListeningLive
                            ? "border-secondary-foreground bg-secondary-foreground text-primary-foreground"
                            : isAiSpeaking
                              ? "border-primary bg-primary text-primary-foreground"
                              : !isMicActive && isConnected
                                ? "border-warning-border bg-warning-bg text-warning-foreground"
                                : "border-primary-pastel bg-surface text-primary"
                        )}
                      >
                        {callState === "connecting" ? (
                          <Loader2 animated={false} className="h-10 w-10 animate-spin" />
                        ) : isListeningLive ? (
                          <Mic animated={false} className="h-10 w-10" />
                        ) : !isMicActive && isConnected ? (
                          <MicOff animated={false} className="h-10 w-10" />
                        ) : (
                          <Bot animated={false} className="h-10 w-10" />
                        )}
                      </div>
                    </div>

                    {/* Thanh mức âm lượng Micro trực quan */}
                    {isConnected && (
                      <div
                        aria-hidden="true"
                        className="flex h-5 items-center justify-center gap-1"
                      >
                        {[0.35, 0.7, 1, 0.7, 0.35].map((weight, idx) => {
                          const h = Math.max(
                            4,
                            Math.round((isAiSpeaking || isMicActive ? audioLevel : 0) * 18 * weight + 4)
                          );
                          return (
                            <span
                              key={idx}
                              style={{ height: `${h}px` }}
                              className={cn(
                                "w-1.5 rounded-full transition-[height] duration-75",
                                isListeningLive
                                  ? "bg-secondary-foreground"
                                  : isAiSpeaking
                                    ? "bg-primary"
                                    : "bg-border-strong"
                              )}
                            />
                          );
                        })}
                      </div>
                    )}

                    <p
                      role="status"
                      aria-live="polite"
                      className="max-w-md text-xs font-bold text-primary sm:text-sm"
                    >
                      {callState === "connecting"
                        ? `Đang kết nối giọng nói trực tiếp với ${persona.name || "AI"}…`
                        : isAiSpeaking
                          ? `${persona.name || "AI"} đang nói — bạn có thể nói to hoặc bấm "Ngắt lời để nói"`
                          : isListeningLive
                            ? "Micro đang mở — hãy nói tự nhiên, AI sẽ đáp lại ngay!"
                            : !isMicActive && isConnected
                              ? "Micro đang tạm tắt — bấm nút \"Bật lại Micro\" bên dưới để nói tiếp"
                              : "Cuộc gọi đã tạm dừng — bấm \"Kết nối lại\" để tiếp tục"}
                    </p>
                  </div>

                  {/* KHUNG PHỤ ĐỀ TRỰC TIẾP RỘNG RÕ */}
                  <div className="w-full max-w-2xl space-y-3">
                    {(liveAiSubtitle || lastAiMsg) && (
                      <div className="rounded-[24px] border border-primary-pastel/70 bg-surface/95 px-6 py-4 shadow-[0_12px_32px_-12px_rgba(53,111,167,0.14)]">
                        <div className="mb-1.5 flex items-center justify-between text-xs">
                          <span className="font-bold text-primary">
                            {persona.name || "AI"}
                          </span>
                          {!liveAiSubtitle && lastAiMsg?.hasAudioCache && (
                            <button
                              type="button"
                              onClick={() => void replayTurnAudio(lastAiMsg.id)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-primary-light px-2.5 py-0.5 text-[11px] font-bold text-primary hover:bg-primary hover:text-primary-foreground"
                            >
                              <Volume2 animated={false} className="size-3" />
                              Nghe lại
                            </button>
                          )}
                        </div>
                        <p className="font-display text-lg font-bold leading-relaxed text-foreground sm:text-xl">
                          &ldquo;{liveAiSubtitle || lastAiMsg?.content}&rdquo;
                        </p>
                        {!liveAiSubtitle &&
                          showTranslation &&
                          lastAiMsg?.translation && (
                            <p className="mt-2.5 border-t border-border/70 pt-2.5 text-xs italic text-muted-foreground sm:text-sm">
                              {lastAiMsg.translation}
                            </p>
                          )}
                        {!liveAiSubtitle && lastAiMsg?.feedbackTip && (
                          <p className="mt-2 flex items-center justify-center gap-1.5 text-xs font-medium text-primary">
                            <Lightbulb animated={false} className="size-3.5 shrink-0" />
                            <span>{lastAiMsg.feedbackTip}</span>
                          </p>
                        )}
                      </div>
                    )}

                    {(liveUserSubtitle || lastUserMsg) && (
                      <div className="rounded-2xl border border-secondary-pastel/80 bg-secondary-light/60 px-4 py-3 text-sm">
                        <span className="mr-2 text-xs font-bold text-secondary-foreground">
                          {liveUserSubtitle ? "Bạn đang nói:" : "Bạn vừa nói:"}
                        </span>
                        <span className="font-semibold text-foreground">
                          {liveUserSubtitle || lastUserMsg?.content}
                        </span>
                        {!liveUserSubtitle && lastUserMsg?.grammarCorrection && (
                          <p className="mt-1.5 flex items-center justify-center gap-1.5 text-xs text-accent-vanilla-foreground">
                            <Lightbulb
                              animated={false}
                              className="size-3.5 shrink-0 text-warning-foreground"
                            />
                            <span>Gợi ý hay hơn: {lastUserMsg.grammarCorrection}</span>
                          </p>
                        )}
                      </div>
                    )}

                    {callError && (
                      <p
                        role="alert"
                        className="rounded-2xl border border-warning-border bg-warning-bg px-4 py-2.5 text-xs font-medium leading-relaxed text-warning-foreground"
                      >
                        {callError}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* DOCK ĐIỀU KHIỂN GHIM ĐÁY SÂN KHẤU (RÕ NHÃN, KHÔNG BAO GIỜ KẸT MIC) */}
            {callStarted && !evalResult && (
              <div className="relative z-10 shrink-0 space-y-2.5 border-t border-primary-pastel/60 bg-surface/95 px-4 py-3 backdrop-blur-md sm:px-6">
                {showTextFallback && (
                  <form
                    onSubmit={handleSendTypedFallback}
                    className="mx-auto flex w-full max-w-2xl items-center gap-2 rounded-2xl border border-primary-pastel bg-background p-1.5"
                  >
                    <input
                      ref={textInputRef}
                      type="text"
                      value={typedFallback}
                      onChange={(e) => setTypedFallback(e.target.value)}
                      disabled={!isConnected}
                      placeholder="Nhập câu bạn muốn nói rồi nhấn Enter (AI vẫn đáp bằng giọng nói)…"
                      className="h-9 flex-1 bg-transparent px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={!isConnected || !typedFallback.trim()}
                      leftIcon={<Send animated={false} className="size-3.5" />}
                    >
                      Gửi
                    </Button>
                  </form>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {isConnected ? (
                      userTurnCount < maxTurns && (
                        <>
                          <Button
                            type="button"
                            variant={isMicActive ? "secondary" : "primary"}
                            disabled={callState === "connecting"}
                            onClick={() => void toggleMute()}
                            aria-pressed={!isMicActive}
                            leftIcon={
                              isMicActive ? (
                                <Mic animated={false} className="size-4" />
                              ) : (
                                <MicOff animated={false} className="size-4" />
                              )
                            }
                            className="rounded-full px-5"
                          >
                            {isMicActive ? "Đang bật Micro (Tắt)" : "Bật lại Micro"}
                          </Button>

                          {isAiSpeaking && (
                            <Button
                              type="button"
                              variant="pastel"
                              onClick={() => void interruptAi()}
                              leftIcon={<Mic animated={false} className="size-4" />}
                              className="rounded-full px-4"
                            >
                              Ngắt lời để nói
                            </Button>
                          )}
                        </>
                      )
                    ) : (
                      <Button
                        type="button"
                        variant="primary"
                        onClick={handleStartNewCall}
                        leftIcon={<RotateCcw animated={false} className="size-4" />}
                        className="rounded-full px-5"
                      >
                        Kết nối lại cuộc gọi
                      </Button>
                    )}

                    <Button
                      type="button"
                      variant={showTextFallback ? "pastel" : "outline"}
                      onClick={() => {
                        setShowTextFallback((v) => !v);
                        requestAnimationFrame(() => textInputRef.current?.focus());
                      }}
                      leftIcon={<MessageSquare animated={false} className="size-4" />}
                      className="rounded-full px-4"
                    >
                      {showTextFallback ? "Ẩn nhập lời" : "Nhập lời nói"}
                    </Button>
                  </div>

                  <Button
                    type="button"
                    variant="destructive"
                    onClick={handleEvaluate}
                    disabled={userTurnCount === 0 || isEvaluating}
                    isLoading={isEvaluating}
                    loadingText="Đang chấm…"
                    leftIcon={<PhoneOff animated={false} className="size-4" />}
                    className="rounded-full px-5"
                  >
                    Kết thúc &amp; Chấm điểm
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* CỘT PHẢI: NHIỆM VỤ CẦN NÓI + MẪU CÂU GỢI Ý (CUỘN ĐỘC LẬP) */}
          {!focusMode && (
            <aside
              data-learning-info
              className="flex min-h-[340px] min-w-0 flex-col overflow-hidden rounded-[26px] border border-border bg-surface shadow-xs lg:col-span-4 lg:h-full lg:min-h-0"
            >
              {/* Header nhiệm vụ ghim đỉnh */}
              <div className="shrink-0 space-y-2.5 border-b border-border bg-gradient-to-r from-primary-light/55 via-surface to-accent-vanilla/35 px-5 py-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-primary-pastel bg-primary-light text-primary">
                      <Target animated={false} className="size-4" aria-hidden="true" />
                    </span>
                    <div>
                      <h2 className="text-sm font-bold text-foreground">
                        Nhiệm vụ cần nói
                      </h2>
                      {isAnalyzingTurn ? (
                        <p className="flex items-center gap-1 text-[11px] font-semibold text-primary">
                          <Loader2 animated={false} className="size-3 animate-spin" />
                          Đang chấm lượt vừa nói…
                        </p>
                      ) : (
                        <p className="text-[11px] text-muted-foreground">
                          Nói đúng ý tự nhiên để hoàn thành
                        </p>
                      )}
                    </div>
                  </div>
                  <Badge variant={allMissionsDone ? "success" : "default"} className="tabular-nums">
                    {completedMissions.length}/{missions.length}
                  </Badge>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-background">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all duration-500",
                      allMissionsDone ? "bg-success-foreground" : "bg-primary"
                    )}
                    style={{ width: `${missionPct}%` }}
                  />
                </div>
              </div>

              {/* Nội dung nhiệm vụ + mẫu câu cuộn độc lập */}
              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4">
                <div className="space-y-2.5">
                  {missions.map((m, idx) => {
                    const done = completedMissions.includes(m.id);
                    return (
                      <div
                        key={m.id}
                        className={cn(
                          "rounded-2xl border p-3.5 transition-all",
                          done
                            ? "border-success-border bg-success-bg/65"
                            : "border-border bg-background/60"
                        )}
                      >
                        <div className="flex items-start gap-2.5">
                          <span
                            className={cn(
                              "mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold",
                              done
                                ? "bg-success-foreground text-primary-foreground"
                                : "border border-primary-pastel bg-surface text-primary"
                            )}
                          >
                            {done ? (
                              <Check animated={false} className="size-3" aria-hidden="true" />
                            ) : (
                              idx + 1
                            )}
                          </span>
                          <div className="min-w-0 text-xs">
                            <p
                              className={cn(
                                "font-bold leading-snug",
                                done
                                  ? "text-success-foreground line-through"
                                  : "text-foreground"
                              )}
                            >
                              {m.title}
                            </p>
                            {!done && m.hint && (
                              <p className="mt-1 text-[11px] italic text-muted-foreground">
                                Gợi ý: {m.hint}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {speaking.allow_suggestion && samplePhrases.length > 0 && (
                  <div className="space-y-2.5 border-t border-border pt-4">
                    <p className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                      <Lightbulb
                        animated={false}
                        className="size-3.5 text-warning-foreground"
                        aria-hidden="true"
                      />
                      Mẫu câu gợi ý (chạm để điền nhanh)
                    </p>
                    <div className="space-y-2">
                      {samplePhrases.map((p, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => handleUseSamplePhrase(p.phrase)}
                          className="w-full cursor-pointer rounded-2xl border border-border bg-background/70 px-3.5 py-2.5 text-left text-xs transition-colors hover:border-primary-pastel hover:bg-primary-light/45"
                        >
                          <p className="font-semibold text-foreground">{p.phrase}</p>
                          {p.translation && (
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              {p.translation}
                            </p>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </aside>
          )}
        </div>
      </div>

      {/* Phòng Hỏi đáp Full màn hình 100vw × 100dvh */}
      {qaOpen && (
        <QASection
          lessonId={lesson.id}
          lessonTitle={lesson.title}
          lessonAuthorId={lessonAuthorId}
          isModal
          fullScreen
          onClose={() => setQaOpen(false)}
        />
      )}
    </div>
  );
}
