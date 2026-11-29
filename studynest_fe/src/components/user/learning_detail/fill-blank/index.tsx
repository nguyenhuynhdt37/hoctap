"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { playSound, triggerPerfectConfetti } from "@/lib/utils/helpers/effects";
import {
  ActiveLessonFillBlank,
  ActiveLessonFillBlankItem,
  ActiveLessonResponse,
} from "@/types/user/activeLesson";
import {
  BookOpen,
  CheckCircle2,
  Headphones,
  Lightbulb,
  Maximize2,
  MessageCircle,
  Minimize2,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Star,
  Volume2,
  X,
  XCircle,
} from "pulsoicon-react";
import { useEffect, useMemo, useRef, useState } from "react";
import QASection from "../qa";

interface FillBlankLessonProps {
  lesson: ActiveLessonResponse;
  fillBlank?: ActiveLessonFillBlank | null;
  onMarkCompleted?: (lessonId: string) => void;
  completedLessons?: Set<string>;
  onNext?: () => void;
  onPrev?: () => void;
  hasNext?: boolean;
  hasPrev?: boolean;
  previewMode?: boolean;
  lessonAuthorId?: string | null;
}

function normalizeAnswer(val: string, caseSensitive: boolean): string {
  const cleaned = val.trim().replace(/\s+/g, " ");
  return caseSensitive ? cleaned : cleaned.toLowerCase();
}

function deterministicShuffle<T>(items: T[], seedStr: string): T[] {
  const arr = [...items];
  let hash = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    hash ^= seedStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  for (let i = arr.length - 1; i > 0; i--) {
    hash ^= hash << 13;
    hash ^= hash >>> 17;
    hash ^= hash << 5;
    const j = Math.abs(hash) % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const mins = Math.floor(sec / 60);
  const rem = Math.floor(sec % 60);
  return `${mins}:${rem.toString().padStart(2, "0")}`;
}

export default function FillBlankLesson({
  lesson,
  fillBlank: fillBlankProp,
  onMarkCompleted,
  completedLessons,
  previewMode = false,
  lessonAuthorId,
}: FillBlankLessonProps) {
  const fillBlank = fillBlankProp ?? lesson.fill_blank ?? null;
  const blanks = useMemo(
    () => [...(fillBlank?.blanks || [])].sort((a, b) => a.index - b.index),
    [fillBlank?.blanks]
  );

  const [values, setValues] = useState<Record<number, string>>({});
  const [activeBlankIdx, setActiveBlankIdx] = useState<number>(
    () => blanks[0]?.index ?? 1
  );
  const [revealedHints, setRevealedHints] = useState<Record<number, boolean>>(
    {}
  );
  const [submitted, setSubmitted] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [qaOpen, setQaOpen] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(
    fillBlank?.duration_seconds || 0
  );
  const [playbackRate, setPlaybackRate] = useState<number>(1);

  const inputRefs = useRef<Record<number, HTMLInputElement | null>>({});

  const isCompleted =
    lesson.is_completed || Boolean(completedLessons?.has(lesson.id));
  const mode = fillBlank?.mode || "typing";
  const caseSensitive = Boolean(fillBlank?.case_sensitive);
  const allowHint = fillBlank?.allow_hint ?? true;
  const passPercent = fillBlank?.pass_percent || 70;

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  const blankByIndex = useMemo(() => {
    const m = new Map<number, ActiveLessonFillBlankItem>();
    for (const b of blanks) m.set(b.index, b);
    return m;
  }, [blanks]);

  const wordBankItems = useMemo(() => {
    if (mode !== "word_bank") return [];
    const correctWords = blanks
      .map((b) => (b.answers?.[0] || "").trim())
      .filter(Boolean);
    const distractors = (fillBlank?.distractors || [])
      .map((d) => d.trim())
      .filter(Boolean);
    const all = [...correctWords, ...distractors].map((word, idx) => ({
      key: `wb-${idx}-${word}`,
      word,
    }));
    return deterministicShuffle(all, lesson.id || "fill-blank");
  }, [mode, blanks, fillBlank?.distractors, lesson.id]);

  const usedWordCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const val of Object.values(values)) {
      const w = (val || "").trim();
      if (!w) continue;
      counts.set(w, (counts.get(w) || 0) + 1);
    }
    return counts;
  }, [values]);

  const segments = useMemo(() => {
    const text = fillBlank?.prompt_text || "";
    const parts: Array<
      { type: "text"; content: string } | { type: "blank"; index: number }
    > = [];
    const regex = /\{\{\s*(\d+)\s*\}\}/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parts.push({
          type: "text",
          content: text.slice(lastIndex, match.index),
        });
      }
      parts.push({ type: "blank", index: Number(match[1]) });
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < text.length) {
      parts.push({ type: "text", content: text.slice(lastIndex) });
    }
    return parts;
  }, [fillBlank?.prompt_text]);

  const checkBlankCorrect = (index: number): boolean => {
    const blank = blankByIndex.get(index);
    if (!blank) return false;
    const userVal = normalizeAnswer(values[index] || "", caseSensitive);
    if (!userVal) return false;
    return (blank.answers || []).some(
      (ans) => normalizeAnswer(ans, caseSensitive) === userVal
    );
  };

  const filledCount = blanks.filter((b) => (values[b.index] || "").trim()).length;

  const scoreStats = useMemo(() => {
    if (!submitted || blanks.length === 0) {
      return { correct: 0, total: blanks.length, percent: 0, passed: false };
    }
    let correct = 0;
    for (const b of blanks) {
      if (checkBlankCorrect(b.index)) correct += 1;
    }
    const percent = Math.round((correct / blanks.length) * 100);
    return {
      correct,
      total: blanks.length,
      percent,
      passed: percent >= passPercent,
    };
  }, [submitted, blanks, values, caseSensitive, passPercent]);

  const handleSubmit = () => {
    setSubmitted(true);
    if (blanks.length === 0) return;
    let correct = 0;
    for (const b of blanks) {
      if (checkBlankCorrect(b.index)) correct += 1;
    }
    const percent = Math.round((correct / blanks.length) * 100);
    if (percent >= passPercent) {
      triggerPerfectConfetti();
      playSound(percent === 100 ? "perfect" : "complete");
      if (!previewMode && onMarkCompleted && !isCompleted) {
        onMarkCompleted(lesson.id);
      }
    }
  };

  const handleRetry = () => {
    setValues({});
    setRevealedHints({});
    setSubmitted(false);
    setActiveBlankIdx(blanks[0]?.index ?? 1);
  };

  const handlePickWordBank = (word: string) => {
    if (submitted) return;
    let targetIdx = activeBlankIdx;
    if (!blankByIndex.has(targetIdx) || (values[targetIdx] || "").trim()) {
      const firstEmpty = blanks.find((b) => !(values[b.index] || "").trim());
      if (firstEmpty) targetIdx = firstEmpty.index;
    }
    setValues((prev) => ({ ...prev, [targetIdx]: word }));
    const nextEmpty = blanks.find(
      (b) => b.index !== targetIdx && !(values[b.index] || "").trim()
    );
    if (nextEmpty) {
      setActiveBlankIdx(nextEmpty.index);
    }
  };

  const handleRevealHint = () => {
    if (!allowHint || submitted) return;
    const target =
      blankByIndex.get(activeBlankIdx) ||
      blanks.find((b) => !(values[b.index] || "").trim()) ||
      blanks[0];
    if (!target) return;
    setRevealedHints((prev) => ({ ...prev, [target.index]: true }));
    if (mode !== "word_bank" && !(values[target.index] || "").trim()) {
      const firstChar = (target.answers?.[0] || "").slice(0, 1);
      if (firstChar) {
        setValues((prev) => ({ ...prev, [target.index]: firstChar }));
      }
      inputRefs.current[target.index]?.focus();
    }
  };

  const toggleAudio = () => {
    const el = audioRef.current;
    if (!el || !fillBlank?.audio_url) return;
    if (el.paused) {
      el.playbackRate = playbackRate;
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const skipAudio = (delta: number) => {
    const el = audioRef.current;
    if (!el) return;
    const next = Math.min(
      Math.max(0, el.currentTime + delta),
      el.duration || durationSec || 0
    );
    el.currentTime = next;
    setCurrentTimeSec(next);
  };

  if (!fillBlank) {
    return (
      <div className="flex h-full min-h-[360px] items-center justify-center p-6">
        <div className="max-w-md rounded-[28px] border border-border bg-surface p-10 text-center shadow-xs">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-accent-border bg-accent text-accent-foreground">
            <Pencil className="size-7" />
          </div>
          <h2 className="font-display text-xl font-bold text-foreground">
            Nội dung bài Điền từ đang được cập nhật
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Giảng viên chưa hoàn tất đoạn văn và chỗ trống cho bài học này.
          </p>
        </div>
      </div>
    );
  }

  const activeBlankObj = blankByIndex.get(activeBlankIdx);
  const ringR = 32;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC - (scoreStats.percent / 100) * ringC;

  return (
    <div className="h-full min-w-0 overflow-x-hidden overflow-y-auto bg-background lg:overflow-hidden">
      <div className="flex min-h-full min-w-0 flex-col gap-3 p-3 pb-20 sm:p-4 sm:pb-20 lg:h-full lg:min-h-0 lg:pb-[4.75rem]">
        {/* ============================================================
            1. TOP STUDIO BAR GỌN GÀNG + AUDIO BAR (NẾU CÓ)
           ============================================================ */}
        <div className="shrink-0 space-y-2.5 rounded-[22px] border border-accent-border/80 bg-surface/95 px-4 py-2.5 shadow-2xs backdrop-blur-sm">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-accent-border bg-accent px-3 py-1 text-xs font-bold text-accent-foreground">
                {mode === "dictation" ? (
                  <Headphones animated={false} className="size-3.5" aria-hidden="true" />
                ) : (
                  <Pencil animated={false} className="size-3.5" aria-hidden="true" />
                )}
                {mode === "typing"
                  ? "Điền từ · Gõ trực tiếp"
                  : mode === "word_bank"
                    ? "Điền từ · Chọn từ"
                    : "Nghe & Điền từ"}
              </span>
              <h1 className="min-w-0 truncate font-display text-base font-bold text-foreground sm:text-lg">
                {lesson.title}
              </h1>
              <Badge variant="outline" className="bg-background text-xs tabular-nums">
                {filledCount}/{blanks.length} ô
              </Badge>
              {isCompleted && (
                <Badge variant="success" size="sm">
                  Hoàn thành
                </Badge>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {allowHint && !submitted && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleRevealHint}
                  leftIcon={<Lightbulb animated={false} className="size-3.5" />}
                  className="h-9 rounded-full border-accent-vanilla-border bg-accent-vanilla/85 px-3 text-xs font-bold text-accent-vanilla-foreground hover:bg-accent-vanilla"
                >
                  Gợi ý #{activeBlankIdx}
                </Button>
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
                title={focusMode ? "Hiện khay hỗ trợ" : "Tập trung đoạn văn"}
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
                    <span>Hiện bảng hỗ trợ</span>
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

          {fillBlank.audio_url && (
            <div className="rounded-2xl border border-primary-pastel/70 bg-background/85 px-3 py-2">
              <audio
                ref={audioRef}
                src={fillBlank.audio_url}
                preload="metadata"
                onLoadedMetadata={(e) => {
                  if (Number.isFinite(e.currentTarget.duration)) {
                    setDurationSec(e.currentTarget.duration);
                  }
                }}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => setIsPlaying(false)}
                onTimeUpdate={(e) => setCurrentTimeSec(e.currentTarget.currentTime)}
              />
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={toggleAudio}
                  className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground shadow-2xs transition hover:bg-primary-hover"
                  aria-label={isPlaying ? "Tạm dừng" : "Phát giọng đọc"}
                >
                  {isPlaying ? (
                    <Pause animated={false} className="size-4" />
                  ) : (
                    <Play animated={false} className="ml-0.5 size-4" />
                  )}
                </button>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => skipAudio(-5)}
                    className="cursor-pointer rounded-xl border border-border bg-surface px-2.5 py-1 text-xs font-bold text-foreground hover:border-primary-pastel hover:text-primary"
                  >
                    -5s
                  </button>
                  <button
                    type="button"
                    onClick={() => skipAudio(5)}
                    className="cursor-pointer rounded-xl border border-border bg-surface px-2.5 py-1 text-xs font-bold text-foreground hover:border-primary-pastel hover:text-primary"
                  >
                    +5s
                  </button>
                </div>

                <div className="flex min-w-[140px] flex-1 items-center gap-2">
                  <span className="w-9 text-right font-mono text-[11px] font-semibold text-primary">
                    {formatSeconds(currentTimeSec)}
                  </span>
                  <div className="relative flex h-5 flex-1 items-center">
                    <div className="h-2 w-full overflow-hidden rounded-full bg-primary-light">
                      <div
                        className="h-full rounded-full bg-primary transition-[width] duration-150"
                        style={{
                          width: `${
                            durationSec > 0
                              ? Math.min(100, (currentTimeSec / durationSec) * 100)
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(durationSec, 1)}
                      step={0.1}
                      value={Math.min(currentTimeSec, Math.max(durationSec, 1))}
                      onChange={(e) => {
                        const t = Number(e.target.value);
                        if (audioRef.current) audioRef.current.currentTime = t;
                        setCurrentTimeSec(t);
                      }}
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      aria-label="Tiến độ audio"
                    />
                  </div>
                  <span className="w-9 font-mono text-[11px] font-semibold text-muted-foreground">
                    {formatSeconds(durationSec)}
                  </span>
                </div>

                <div className="flex items-center gap-0.5 rounded-xl border border-border bg-surface p-0.5">
                  {[0.75, 1, 1.25].map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => setPlaybackRate(rate)}
                      className={cn(
                        "cursor-pointer rounded-lg px-2 py-0.5 text-xs font-bold transition-colors",
                        playbackRate === rate
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {rate}x
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ============================================================
            2. FULL-VIEWPORT SPLIT WORKSPACE: TỜ BÀI ĐỌC | KHAY HỖ TRỢ
           ============================================================ */}
        <div
          className={cn(
            "grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-3.5",
            focusMode ? "lg:grid-cols-1" : "lg:grid-cols-12"
          )}
        >
          {/* CỘT TRÁI (8/12): TỜ GIẤY BIÊN TẬP ĐIỀN TỪ RỘNG THOÁNG */}
          <div
            className={cn(
              "flex min-h-[420px] min-w-0 flex-col overflow-hidden rounded-[26px] border border-border bg-surface shadow-xs lg:h-full lg:min-h-0",
              focusMode ? "mx-auto w-full max-w-4xl lg:col-span-1" : "lg:col-span-8"
            )}
          >
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-5 sm:p-8">
              {/* Kết quả chấm điểm */}
              {submitted && (
                <div
                  className={cn(
                    "flex flex-col items-center justify-between gap-4 rounded-2xl border p-4 sm:flex-row",
                    scoreStats.passed
                      ? "border-success-border bg-success-bg/65"
                      : "border-warning-border bg-warning-bg/70"
                  )}
                >
                  <div className="flex items-center gap-4">
                    <div className="relative h-16 w-16 shrink-0">
                      <svg className="h-16 w-16 -rotate-90" viewBox="0 0 76 76">
                        <circle
                          cx="38"
                          cy="38"
                          r={ringR}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="6"
                          className="text-border/60"
                        />
                        <circle
                          cx="38"
                          cy="38"
                          r={ringR}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="6"
                          strokeLinecap="round"
                          strokeDasharray={ringC}
                          strokeDashoffset={ringOffset}
                          className={
                            scoreStats.passed
                              ? "text-success-foreground transition-all duration-700"
                              : "text-warning-foreground transition-all duration-700"
                          }
                        />
                      </svg>
                      <span className="absolute inset-0 flex items-center justify-center text-sm font-bold text-foreground tabular-nums">
                        {scoreStats.percent}%
                      </span>
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        {scoreStats.passed ? (
                          <Star animated={false} className="size-4 text-success-foreground" />
                        ) : (
                          <XCircle animated={false} className="size-4 text-warning-foreground" />
                        )}
                        <h2 className="font-display text-base font-bold text-foreground sm:text-lg">
                          {scoreStats.passed
                            ? "Xuất sắc! Bạn đã hoàn thành bài Điền từ"
                            : "Thử lại lần nữa sau khi xem giải thích nhé!"}
                        </h2>
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Đúng{" "}
                        <strong className="text-foreground">
                          {scoreStats.correct}/{scoreStats.total}
                        </strong>{" "}
                        chỗ trống · Ngưỡng đạt {passPercent}%.
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleRetry}
                    leftIcon={<RotateCcw animated={false} className="size-3.5" />}
                    className="shrink-0 rounded-full bg-surface px-4"
                  >
                    Làm lại
                  </Button>
                </div>
              )}

              {/* Gợi ý ô đang chọn */}
              {!submitted &&
                allowHint &&
                activeBlankObj &&
                revealedHints[activeBlankObj.index] && (
                  <div className="flex items-center gap-3 rounded-2xl border border-accent-vanilla-border bg-accent-vanilla/75 px-4 py-3 text-sm text-accent-vanilla-foreground">
                    <Lightbulb animated={false} className="size-5 shrink-0" />
                    <span>
                      <strong>Gợi ý ô #{activeBlankObj.index}:</strong>{" "}
                      {activeBlankObj.hint ||
                        `Từ bắt đầu bằng "${(activeBlankObj.answers?.[0] || "").slice(0, 1)}" (${(activeBlankObj.answers?.[0] || "").length} ký tự)`}
                      {activeBlankObj.part_of_speech
                        ? ` · ${activeBlankObj.part_of_speech}`
                        : ""}
                    </span>
                  </div>
                )}

              {/* Đoạn văn có chỗ trống */}
              <div className="whitespace-pre-wrap text-[17px] leading-[2.7] text-foreground sm:text-[19px] sm:leading-[2.85]">
                {segments.map((seg, i) => {
                  if (seg.type === "text") {
                    return <span key={i}>{seg.content}</span>;
                  }
                  const b = blankByIndex.get(seg.index);
                  const val = values[seg.index] || "";
                  const isCorrect = submitted ? checkBlankCorrect(seg.index) : false;
                  const expectedLen = Math.max(
                    10,
                    Math.min(28, (b?.answers?.[0]?.length || 10) + 4)
                  );

                  if (mode === "word_bank") {
                    return (
                      <span
                        key={i}
                        className="mx-1.5 inline-flex items-center gap-1.5 align-baseline"
                      >
                        <button
                          type="button"
                          disabled={submitted}
                          onClick={() => {
                            if (val) {
                              setValues((prev) => ({ ...prev, [seg.index]: "" }));
                              setActiveBlankIdx(seg.index);
                            } else {
                              setActiveBlankIdx(seg.index);
                            }
                          }}
                          className={cn(
                            "inline-flex min-w-[96px] cursor-pointer items-center justify-center gap-1.5 rounded-2xl border-2 border-b-[3px] px-3.5 py-0.5 text-base font-bold transition-all disabled:cursor-default",
                            submitted
                              ? isCorrect
                                ? "border-success-border bg-success-bg text-success-foreground"
                                : "border-destructive-border bg-destructive-bg text-destructive-foreground line-through"
                              : activeBlankIdx === seg.index
                                ? "border-primary bg-primary-light/85 text-primary ring-4 ring-primary-pastel/70"
                                : val
                                  ? "border-primary-pastel bg-primary-light/40 text-foreground hover:border-primary"
                                  : "border-dashed border-primary-pastel bg-background/80 text-muted-foreground hover:border-primary"
                          )}
                        >
                          <span className="text-[11px] opacity-60">{seg.index}</span>
                          <span>{val || "______"}</span>
                        </button>
                        {submitted && !isCorrect && b?.answers?.[0] && (
                          <span className="rounded-xl border border-success-border bg-success-bg px-2.5 py-0.5 text-sm font-bold text-success-foreground">
                            {b.answers[0]}
                          </span>
                        )}
                      </span>
                    );
                  }

                  return (
                    <span
                      key={i}
                      className="mx-1.5 inline-flex items-center gap-1.5 align-baseline"
                    >
                      <span className="relative inline-flex items-center">
                        <span className="pointer-events-none absolute -top-2.5 left-2 rounded-full bg-primary-light px-1.5 text-[10px] font-bold leading-4 text-primary">
                          {seg.index}
                        </span>
                        <input
                          ref={(el) => {
                            inputRefs.current[seg.index] = el;
                          }}
                          type="text"
                          value={val}
                          disabled={submitted}
                          onFocus={() => setActiveBlankIdx(seg.index)}
                          onChange={(e) =>
                            setValues((prev) => ({
                              ...prev,
                              [seg.index]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              const pos = blanks.findIndex(
                                (x) => x.index === seg.index
                              );
                              const next = blanks[pos + 1];
                              if (next) inputRefs.current[next.index]?.focus();
                            }
                          }}
                          placeholder="······"
                          style={{ width: `${expectedLen}ch` }}
                          className={cn(
                            "rounded-2xl border-2 px-3 py-1 text-center text-base font-bold outline-none transition-all",
                            submitted
                              ? isCorrect
                                ? "border-success-border bg-success-bg text-success-foreground"
                                : "border-destructive-border bg-destructive-bg text-destructive-foreground"
                              : activeBlankIdx === seg.index
                                ? "border-primary bg-primary-light/45 text-foreground ring-4 ring-primary-pastel/70"
                                : "border-border bg-background/70 text-foreground hover:border-primary/60"
                          )}
                        />
                      </span>
                      {submitted && !isCorrect && b?.answers?.[0] && (
                        <span className="rounded-xl border border-success-border bg-success-bg px-2.5 py-0.5 text-sm font-bold text-success-foreground">
                          {b.answers[0]}
                        </span>
                      )}
                    </span>
                  );
                })}
              </div>

              {/* Bản dịch tiếng Việt sau khi nộp bài */}
              {submitted && fillBlank.translation && (
                <div className="space-y-2 rounded-2xl border border-primary-pastel bg-primary-light/45 p-5">
                  <div className="flex items-center gap-2 text-primary">
                    <BookOpen animated={false} className="size-4" />
                    <h3 className="text-sm font-bold">Bản dịch tiếng Việt</h3>
                  </div>
                  <p className="whitespace-pre-wrap text-sm leading-7 text-foreground">
                    {fillBlank.translation}
                  </p>
                </div>
              )}
            </div>

            {/* Footer Nộp bài ghim sát đáy */}
            {blanks.length > 0 && (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border bg-surface/95 px-4 py-3 sm:px-6">
                <span className="text-xs font-semibold text-muted-foreground tabular-nums">
                  Đã điền{" "}
                  <strong className="text-foreground">
                    {filledCount}/{blanks.length}
                  </strong>{" "}
                  chỗ trống ·{" "}
                  {mode === "typing"
                    ? "Nhấn Enter để nhảy sang ô tiếp theo"
                    : mode === "word_bank"
                      ? "Chọn từ ở khay bên phải để điền"
                      : "Nghe audio và điền từ còn thiếu"}
                </span>
                {!submitted ? (
                  <Button
                    type="button"
                    onClick={handleSubmit}
                    disabled={filledCount === 0}
                    leftIcon={<CheckCircle2 animated={false} className="size-4" />}
                    className="rounded-full px-6"
                  >
                    Kiểm tra &amp; Chấm điểm
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleRetry}
                    leftIcon={<RotateCcw animated={false} className="size-4" />}
                    className="rounded-full px-5"
                  >
                    Làm lại bài tập
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* CỘT PHẢI (4/12): KHAY TỪ NAM CHÂM / BẢN ĐỒ Ô TRỐNG / PHÂN TÍCH ĐÁP ÁN */}
          {!focusMode && (
            <aside
              data-learning-info
              className="flex min-h-[300px] min-w-0 flex-col overflow-hidden rounded-[26px] border border-border bg-surface shadow-xs lg:col-span-4 lg:h-full lg:min-h-0"
            >
              <div className="shrink-0 border-b border-border bg-gradient-to-r from-accent/45 via-surface to-primary-light/40 px-5 py-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-foreground">
                      {submitted
                        ? "Phân tích đáp án chi tiết"
                        : mode === "word_bank"
                          ? "Ngân hàng từ (Word Bank)"
                          : "Danh sách chỗ trống"}
                    </h2>
                    <p className="text-[11px] text-muted-foreground">
                      {submitted
                        ? "Xem giải thích ngữ pháp & từ vựng từng ô"
                        : mode === "word_bank"
                          ? `Đang chọn ô #${activeBlankIdx} — chạm thẻ từ để điền`
                          : "Chạm vào số ô để nhảy nhanh"}
                    </p>
                  </div>
                  {!submitted && filledCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setValues({});
                        setActiveBlankIdx(blanks[0]?.index ?? 1);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-1 text-[11px] font-semibold text-muted-foreground hover:border-destructive-border hover:text-destructive-foreground"
                    >
                      <X animated={false} className="size-3" />
                      <span>Xóa hết</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
                {/* Khay ngân hàng từ (khi mode === word_bank và chưa nộp) */}
                {!submitted && mode === "word_bank" && wordBankItems.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {(() => {
                      const remaining = new Map(usedWordCounts);
                      return wordBankItems.map((item) => {
                        const usedCount = remaining.get(item.word) || 0;
                        const isUsed = usedCount > 0;
                        if (isUsed) remaining.set(item.word, usedCount - 1);
                        return (
                          <button
                            key={item.key}
                            type="button"
                            disabled={isUsed}
                            onClick={() => handlePickWordBank(item.word)}
                            className={cn(
                              "cursor-pointer rounded-2xl border border-b-[3px] px-3.5 py-2 text-sm font-semibold transition-all",
                              isUsed
                                ? "cursor-not-allowed border-border/50 bg-background/60 text-muted-foreground/40 line-through"
                                : "border-primary-pastel bg-surface text-foreground shadow-2xs hover:-translate-y-0.5 hover:border-primary hover:bg-primary-light hover:text-primary"
                            )}
                          >
                            {item.word}
                          </button>
                        );
                      });
                    })()}
                  </div>
                )}

                {/* Bản đồ nhảy nhanh từng ô trống (trước khi nộp) */}
                {!submitted && (
                  <div className="space-y-2.5 border-t border-border/70 pt-3 first:border-t-0 first:pt-0">
                    <p className="text-xs font-bold text-muted-foreground uppercase tracking-wide">
                      Tiến độ các ô ({filledCount}/{blanks.length})
                    </p>
                    <div className="grid grid-cols-4 gap-2">
                      {blanks.map((b) => {
                        const val = (values[b.index] || "").trim();
                        const isCur = activeBlankIdx === b.index;
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => {
                              setActiveBlankIdx(b.index);
                              inputRefs.current[b.index]?.focus();
                            }}
                            className={cn(
                              "flex h-10 cursor-pointer items-center justify-center rounded-xl border text-xs font-bold tabular-nums transition-colors",
                              isCur
                                ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                                : val
                                  ? "border-primary-pastel bg-primary-light text-primary"
                                  : "border-border bg-background text-muted-foreground hover:border-primary-pastel"
                            )}
                          >
                            #{b.index}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Phân tích chi tiết từng ô sau khi nộp bài */}
                {submitted && (
                  <div className="space-y-2.5">
                    {blanks.map((b) => {
                      const ok = checkBlankCorrect(b.index);
                      return (
                        <div
                          key={b.id}
                          className={cn(
                            "rounded-2xl border p-3.5 text-xs",
                            ok
                              ? "border-success-border bg-success-bg/45"
                              : "border-destructive-border/70 bg-destructive-bg/40"
                          )}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-surface font-bold text-primary shadow-2xs tabular-nums">
                              {b.index}
                            </span>
                            <span className="text-sm font-bold text-foreground">
                              {b.answers.join(" / ")}
                            </span>
                            {b.part_of_speech && (
                              <Badge variant="outline" size="sm">
                                {b.part_of_speech}
                              </Badge>
                            )}
                          </div>
                          <p
                            className={cn(
                              "mt-1.5 font-semibold",
                              ok ? "text-success-foreground" : "text-destructive-foreground"
                            )}
                          >
                            {ok
                              ? "Chính xác"
                              : `Bạn điền: "${values[b.index] || "(chưa điền)"}"`}
                          </p>
                          {b.explanation && (
                            <p className="mt-1.5 leading-relaxed text-muted-foreground">
                              {b.explanation}
                            </p>
                          )}
                        </div>
                      );
                    })}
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
