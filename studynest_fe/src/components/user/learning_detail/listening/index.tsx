"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { playSound, triggerPerfectConfetti } from "@/lib/utils/helpers/effects";
import {
  ActiveLessonListening,
  ActiveLessonListeningLine,
  ActiveLessonQuiz,
  ActiveLessonResponse,
} from "@/types/user/activeLesson";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Headphones,
  Lock,
  Maximize2,
  MessageCircle,
  MessageSquare,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Star,
  Volume2,
  XCircle,
} from "pulsoicon-react";
import { useEffect, useMemo, useRef, useState } from "react";
import QASection from "../qa";

interface ListeningLessonProps {
  lesson: ActiveLessonResponse;
  listening?: ActiveLessonListening | null;
  quizzes?: ActiveLessonQuiz[];
  onMarkCompleted?: (lessonId: string) => void;
  completedLessons?: Set<string>;
  onNext?: () => void;
  onPrev?: () => void;
  hasNext?: boolean;
  hasPrev?: boolean;
  previewMode?: boolean;
  lessonAuthorId?: string | null;
}

const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

const SPEAKER_THEMES = [
  {
    avatar: "bg-primary text-primary-foreground",
    ring: "ring-primary/35 border-primary bg-primary-light/85",
    bubble: "bg-primary-light/55 border-primary-pastel/80",
    activeBubble:
      "bg-surface border-primary shadow-[0_10px_28px_-8px_rgba(53,111,167,0.22)] ring-2 ring-primary/20",
    nameText: "text-primary",
  },
  {
    avatar: "bg-secondary-foreground text-primary-foreground",
    ring: "ring-secondary-foreground/30 border-secondary-foreground bg-secondary-light/85",
    bubble: "bg-secondary-light/55 border-secondary-pastel/80",
    activeBubble:
      "bg-surface border-secondary-foreground shadow-[0_10px_28px_-8px_rgba(138,59,88,0.18)] ring-2 ring-secondary-pastel/70",
    nameText: "text-secondary-foreground",
  },
  {
    avatar: "bg-accent-foreground text-primary-foreground",
    ring: "ring-accent-foreground/30 border-accent-foreground bg-accent/85",
    bubble: "bg-accent/55 border-accent-border/80",
    activeBubble:
      "bg-surface border-accent-foreground shadow-[0_10px_28px_-8px_rgba(89,62,122,0.18)] ring-2 ring-accent-border/70",
    nameText: "text-accent-foreground",
  },
  {
    avatar: "bg-accent-vanilla-foreground text-primary-foreground",
    ring: "ring-accent-vanilla-foreground/30 border-accent-vanilla-foreground bg-accent-vanilla/85",
    bubble: "bg-accent-vanilla/55 border-accent-vanilla-border/80",
    activeBubble:
      "bg-surface border-accent-vanilla-foreground shadow-[0_10px_28px_-8px_rgba(135,84,21,0.18)] ring-2 ring-accent-vanilla-border/70",
    nameText: "text-accent-vanilla-foreground",
  },
];

function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const mins = Math.floor(sec / 60);
  const rem = Math.floor(sec % 60);
  return `${mins}:${rem.toString().padStart(2, "0")}`;
}

export default function ListeningLesson({
  lesson,
  listening: listeningProp,
  quizzes: quizzesProp,
  onMarkCompleted,
  completedLessons,
  previewMode = false,
  lessonAuthorId,
}: ListeningLessonProps) {
  const listening = listeningProp ?? lesson.listening ?? null;
  const quizzes = quizzesProp ?? lesson.quizzes ?? [];

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const lineRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(
    listening?.duration_seconds || 0
  );
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [playCount, setPlayCount] = useState(0);

  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>(
    {}
  );
  const [submitted, setSubmitted] = useState(false);
  const [showTranslation, setShowTranslation] = useState(true);
  const [focusMode, setFocusMode] = useState(false);
  const [qaOpen, setQaOpen] = useState(false);

  const isCompleted =
    lesson.is_completed || Boolean(completedLessons?.has(lesson.id));
  const maxPlays = listening?.max_plays || 0;
  const passPercent = listening?.pass_percent || 70;
  const isPlayLocked = !submitted && maxPlays > 0 && playCount >= maxPlays;
  const canViewTranscript =
    submitted || Boolean(listening?.show_transcript_before_submit);

  const speakers = useMemo(
    () => listening?.speakers || [],
    [listening?.speakers]
  );
  const scriptLines = useMemo(
    () => listening?.script_lines || [],
    [listening?.script_lines]
  );

  const speakerMap = useMemo(() => {
    const map = new Map<
      string,
      { name: string; role?: string | null; idx: number }
    >();
    speakers.forEach((s, idx) =>
      map.set(s.id, { name: s.name, role: s.role, idx })
    );
    return map;
  }, [speakers]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  const currentTimeMs = Math.floor(currentTimeSec * 1000);

  const activeLine = useMemo(() => {
    if (!isPlaying && currentTimeMs <= 0) return null;
    return (
      scriptLines.find(
        (l) =>
          l.end_ms > l.start_ms &&
          currentTimeMs >= l.start_ms &&
          currentTimeMs <= l.end_ms + 120
      ) || null
    );
  }, [scriptLines, currentTimeMs, isPlaying]);

  const activeLineId = activeLine?.id || null;
  const activeSpeakerId = isPlaying ? activeLine?.speaker_id || null : null;

  useEffect(() => {
    if (activeLineId && canViewTranscript && isPlaying) {
      lineRefs.current[activeLineId]?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }
  }, [activeLineId, canViewTranscript, isPlaying]);

  const progressRatio =
    durationSec > 0 ? Math.min(1, Math.max(0, currentTimeSec / durationSec)) : 0;

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || !listening?.audio_url || isPlayLocked) return;
    if (el.paused) {
      el.playbackRate = playbackRate;
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const skipSeconds = (delta: number) => {
    const el = audioRef.current;
    if (!el || isPlayLocked) return;
    const next = Math.min(
      Math.max(0, el.currentTime + delta),
      el.duration || durationSec || 0
    );
    el.currentTime = next;
    setCurrentTimeSec(next);
  };

  const seekByRatio = (ratio: number) => {
    const el = audioRef.current;
    if (!el || isPlayLocked || durationSec <= 0) return;
    const next = Math.min(durationSec, Math.max(0, ratio * durationSec));
    el.currentTime = next;
    setCurrentTimeSec(next);
  };

  const seekToLine = (line: ActiveLessonListeningLine) => {
    const el = audioRef.current;
    if (!el || !listening?.audio_url || isPlayLocked) return;
    const targetSec = Math.max(0, (line.start_ms || 0) / 1000);
    el.currentTime = targetSec;
    setCurrentTimeSec(targetSec);
    el.playbackRate = playbackRate;
    el.play().catch(() => {});
  };

  const normalizedQuizzes = useMemo(() => {
    return quizzes.map((q) => {
      const sortedOpts = [...(q.options || [])].sort(
        (a, b) => a.position - b.position
      );
      const correctIdx = sortedOpts.findIndex((o) => o.is_correct);
      return {
        id: q.id,
        question: q.question,
        explanation: q.explanation,
        options: sortedOpts,
        correctIdx: correctIdx >= 0 ? correctIdx : 0,
      };
    });
  }, [quizzes]);

  const answeredCount = Object.keys(selectedAnswers).length;

  const scoreStats = useMemo(() => {
    if (!submitted || normalizedQuizzes.length === 0) {
      return {
        correct: 0,
        total: normalizedQuizzes.length,
        percent: 0,
        passed: false,
      };
    }
    let correct = 0;
    for (const q of normalizedQuizzes) {
      if (selectedAnswers[q.id] === q.correctIdx) correct += 1;
    }
    const percent = Math.round((correct / normalizedQuizzes.length) * 100);
    return {
      correct,
      total: normalizedQuizzes.length,
      percent,
      passed: percent >= passPercent,
    };
  }, [submitted, normalizedQuizzes, selectedAnswers, passPercent]);

  const handleSubmit = () => {
    setSubmitted(true);
    if (normalizedQuizzes.length === 0) {
      if (!previewMode && onMarkCompleted && !isCompleted) {
        onMarkCompleted(lesson.id);
      }
      return;
    }
    let correct = 0;
    for (const q of normalizedQuizzes) {
      if (selectedAnswers[q.id] === q.correctIdx) correct += 1;
    }
    const percent = Math.round((correct / normalizedQuizzes.length) * 100);
    if (percent >= passPercent) {
      triggerPerfectConfetti();
      playSound(percent === 100 ? "perfect" : "complete");
      if (!previewMode && onMarkCompleted && !isCompleted) {
        onMarkCompleted(lesson.id);
      }
    }
  };

  const handleRetry = () => {
    setSelectedAnswers({});
    setSubmitted(false);
    setPlayCount(0);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setCurrentTimeSec(0);
    setIsPlaying(false);
  };

  if (!listening) {
    return (
      <div className="flex h-full min-h-[360px] items-center justify-center p-6">
        <div className="max-w-md rounded-[28px] border border-border bg-surface p-10 text-center shadow-xs">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-primary-pastel bg-primary-light text-primary">
            <Headphones className="size-7" />
          </div>
          <h2 className="font-display text-xl font-bold text-foreground">
            Nội dung bài Luyện Nghe đang được cập nhật
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Giảng viên chưa hoàn tất tệp âm thanh hoặc kịch bản cho bài học này.
          </p>
        </div>
      </div>
    );
  }

  const ringR = 32;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC - (scoreStats.percent / 100) * ringC;

  return (
    <div className="h-full min-w-0 overflow-x-hidden overflow-y-auto bg-background lg:overflow-hidden">
      {listening.audio_url && (
        <audio
          ref={audioRef}
          src={listening.audio_url}
          preload="metadata"
          onLoadedMetadata={(e) => {
            if (Number.isFinite(e.currentTarget.duration)) {
              setDurationSec(e.currentTarget.duration);
            }
          }}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => {
            setIsPlaying(false);
            setPlayCount((c) => c + 1);
            if (
              normalizedQuizzes.length === 0 &&
              !previewMode &&
              onMarkCompleted &&
              !isCompleted
            ) {
              triggerPerfectConfetti();
              playSound("complete");
              onMarkCompleted(lesson.id);
            }
          }}
          onTimeUpdate={(e) => setCurrentTimeSec(e.currentTarget.currentTime)}
        />
      )}

      <div className="flex min-h-full min-w-0 flex-col gap-3 p-3 pb-20 sm:p-4 sm:pb-20 lg:h-full lg:min-h-0 lg:pb-[4.75rem]">
        {/* ============================================================
            1. TOP STUDIO BAR GỌN GÀNG (1 DÒNG FULL-WIDTH)
           ============================================================ */}
        <div className="shrink-0 rounded-[22px] border border-primary-pastel/75 bg-surface/95 px-4 py-2.5 shadow-2xs backdrop-blur-sm">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-primary-pastel bg-primary-light px-3 py-1 text-xs font-bold text-primary">
                <Headphones animated={false} className="size-3.5" aria-hidden="true" />
                Luyện Nghe · {listening.lang_code}
              </span>
              <h1 className="min-w-0 truncate font-display text-base font-bold text-foreground sm:text-lg">
                {lesson.title}
              </h1>
              {maxPlays > 0 && (
                <Badge
                  variant={isPlayLocked ? "destructive" : "warning"}
                  size="sm"
                  className="tabular-nums"
                >
                  {submitted ? "Nghe tự do" : `Lượt nghe: ${playCount}/${maxPlays}`}
                </Badge>
              )}
              {isCompleted && (
                <Badge variant="success" size="sm">
                  Hoàn thành
                </Badge>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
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
                title={focusMode ? "Hiện cả phụ đề và câu hỏi" : "Tập trung làm bài"}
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
                    <span>Hiện phụ đề</span>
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
            2. FULL-VIEWPORT SPLIT WORKSPACE: PLAYER + KARAOKE | CÂU HỎI
           ============================================================ */}
        <div
          className={cn(
            "grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-3.5",
            focusMode ? "lg:grid-cols-1" : "lg:grid-cols-12"
          )}
        >
          {/* CỘT TRÁI (5/12): PODCAST PLAYER + PHỤ ĐỀ KARAOKE CUỘN ĐỘC LẬP */}
          {!focusMode && (
            <div
              data-learning-info
              className="flex min-h-[420px] min-w-0 flex-col overflow-hidden rounded-[26px] border border-primary-pastel/75 bg-surface shadow-xs lg:col-span-5 lg:h-full lg:min-h-0"
            >
              {/* Podcast Player cố định trên đỉnh cột trái */}
              <div className="relative shrink-0 overflow-hidden border-b border-primary-pastel/60 bg-gradient-to-br from-primary-light/80 via-surface to-accent/30 p-4 sm:p-5">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-white/80 blur-2xl"
                />

                <div className="relative space-y-3">
                  {listening.scenario && (
                    <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                      {listening.scenario}
                    </p>
                  )}

                  {speakers.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {speakers.map((s, idx) => {
                        const theme = SPEAKER_THEMES[idx % SPEAKER_THEMES.length];
                        const speakingNow = activeSpeakerId === s.id;
                        return (
                          <span
                            key={s.id}
                            className={cn(
                              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-all",
                              speakingNow
                                ? `${theme.ring} shadow-2xs`
                                : "border-border bg-surface/90 text-foreground"
                            )}
                          >
                            <span
                              className={cn(
                                "inline-flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold",
                                theme.avatar
                              )}
                            >
                              {s.name.slice(0, 1).toUpperCase()}
                            </span>
                            <span>{s.name}</span>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {listening.audio_url ? (
                    <div className="space-y-2.5 rounded-2xl border border-border/80 bg-surface/95 p-3 shadow-2xs">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          disabled={!listening.audio_url || isPlayLocked}
                          onClick={togglePlay}
                          className={cn(
                            "inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-45",
                            isPlaying && "ring-4 ring-primary-pastel"
                          )}
                          aria-label={isPlaying ? "Tạm dừng" : "Phát bài nghe"}
                        >
                          {isPlayLocked ? (
                            <Lock animated={false} className="size-4" />
                          ) : isPlaying ? (
                            <Pause animated={false} className="size-5" />
                          ) : (
                            <Play animated={false} className="ml-0.5 size-5" />
                          )}
                        </button>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="relative flex h-5 items-center">
                            <div className="relative h-2 w-full overflow-hidden rounded-full bg-primary-light">
                              <div
                                className="h-full rounded-full bg-primary transition-[width] duration-150"
                                style={{ width: `${progressRatio * 100}%` }}
                              />
                              {durationSec > 0 &&
                                scriptLines.slice(1).map((ln) => {
                                  const leftPct = Math.min(
                                    99,
                                    Math.max(1, ((ln.start_ms || 0) / 1000 / durationSec) * 100)
                                  );
                                  return (
                                    <span
                                      key={ln.id}
                                      aria-hidden="true"
                                      style={{ left: `${leftPct}%` }}
                                      className="pointer-events-none absolute top-0 h-full w-0.5 bg-surface"
                                    />
                                  );
                                })}
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={Math.max(durationSec, 1)}
                              step={0.1}
                              disabled={isPlayLocked}
                              value={Math.min(currentTimeSec, Math.max(durationSec, 1))}
                              onChange={(e) => {
                                const t = Number(e.target.value);
                                if (durationSec > 0) seekByRatio(t / durationSec);
                              }}
                              className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                              aria-label="Tiến độ bài nghe"
                            />
                          </div>

                          <div className="flex items-center justify-between font-mono text-[11px] font-semibold">
                            <span className="text-primary">{formatSeconds(currentTimeSec)}</span>
                            <span className="truncate px-2 font-sans text-[11px] font-medium text-muted-foreground">
                              {isPlayLocked
                                ? "Đã hết lượt — nộp bài để mở khóa"
                                : activeLine
                                  ? `${speakerMap.get(activeLine.speaker_id)?.name || "Nhân vật"} đang nói`
                                  : "Kéo thanh để tua"}
                            </span>
                            <span className="text-muted-foreground">
                              {formatSeconds(durationSec)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isPlayLocked}
                            onClick={() => skipSeconds(-5)}
                            className="cursor-pointer rounded-xl border border-border bg-background px-2.5 py-1 text-xs font-bold text-foreground hover:border-primary-pastel hover:bg-primary-light hover:text-primary disabled:opacity-40"
                          >
                            -5s
                          </button>
                          <button
                            type="button"
                            disabled={isPlayLocked}
                            onClick={() => skipSeconds(5)}
                            className="cursor-pointer rounded-xl border border-border bg-background px-2.5 py-1 text-xs font-bold text-foreground hover:border-primary-pastel hover:bg-primary-light hover:text-primary disabled:opacity-40"
                          >
                            +5s
                          </button>
                        </div>

                        <div className="flex items-center gap-0.5 rounded-xl border border-border bg-background p-0.5">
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
                  ) : (
                    <div className="rounded-2xl border border-warning-border bg-warning-bg px-3.5 py-2.5 text-xs text-warning-foreground">
                      Bài học này chưa có file audio ghép sẵn.
                    </div>
                  )}
                </div>
              </div>

              {/* Thanh tiêu đề Phụ đề Karaoke */}
              <div className="flex shrink-0 items-center justify-between border-b border-border bg-surface px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <MessageSquare animated={false} className="size-4 text-primary" />
                  <h2 className="text-xs font-bold text-foreground sm:text-sm">
                    Phụ đề Karaoke
                  </h2>
                </div>
                {canViewTranscript && (
                  <button
                    type="button"
                    onClick={() => setShowTranslation((v) => !v)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1 text-xs font-semibold text-muted-foreground hover:border-primary-pastel hover:text-primary"
                  >
                    {showTranslation ? (
                      <>
                        <EyeOff animated={false} className="size-3.5" />
                        <span>Ẩn dịch</span>
                      </>
                    ) : (
                      <>
                        <Eye animated={false} className="size-3.5" />
                        <span>Song ngữ</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {/* Nội dung phụ đề Karaoke cuộn độc lập */}
              {!canViewTranscript ? (
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-10 text-center">
                  <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-primary-pastel bg-primary-light text-primary">
                    <Lock animated={false} className="size-6" />
                  </div>
                  <p className="font-display text-base font-bold text-foreground">
                    Chế độ Tập Trung Luyện Nghe
                  </p>
                  <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-muted-foreground">
                    Phụ đề sẽ tự động mở khóa ngay sau khi bạn hoàn thành câu hỏi và bấm <strong>Nộp bài</strong>.
                  </p>
                </div>
              ) : (
                <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain bg-background/45 p-4">
                  {scriptLines.map((line) => {
                    const spk = speakerMap.get(line.speaker_id);
                    const idx = spk?.idx ?? 0;
                    const theme = SPEAKER_THEMES[idx % SPEAKER_THEMES.length];
                    const isRight = idx % 2 === 1;
                    const isActive = activeLineId === line.id;

                    return (
                      <div
                        key={line.id}
                        className={cn("flex", isRight ? "justify-end" : "justify-start")}
                      >
                        <button
                          ref={(el) => {
                            lineRefs.current[line.id] = el;
                          }}
                          type="button"
                          onClick={() => seekToLine(line)}
                          className={cn(
                            "w-[92%] cursor-pointer rounded-2xl border p-3.5 text-left transition-all duration-200",
                            isActive
                              ? `${theme.activeBubble} scale-[1.01]`
                              : `${theme.bubble} ${activeLineId ? "opacity-75 hover:opacity-100" : ""}`
                          )}
                        >
                          <div className="mb-1 flex items-center justify-between gap-2">
                            <span className={cn("text-xs font-bold", theme.nameText)}>
                              {spk?.name || "Người nói"}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-surface/90 px-2 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                              <Volume2 animated={false} className="size-3 text-primary" />
                              {formatSeconds((line.start_ms || 0) / 1000)}
                            </span>
                          </div>
                          <p className="text-sm font-semibold leading-relaxed text-foreground">
                            {line.text}
                          </p>
                          {showTranslation && line.translation && (
                            <p className="mt-1.5 border-t border-border/50 pt-1.5 text-xs italic leading-relaxed text-muted-foreground">
                              {line.translation}
                            </p>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* CỘT PHẢI (7/12): DANH SÁCH CÂU HỎI NGHE-HIỂU & CHẤM ĐIỂM */}
          <div
            className={cn(
              "flex min-h-[420px] min-w-0 flex-col overflow-hidden rounded-[26px] border border-border bg-surface shadow-xs lg:h-full lg:min-h-0",
              focusMode ? "mx-auto w-full max-w-4xl lg:col-span-1" : "lg:col-span-7"
            )}
          >
            {/* Header câu hỏi ghim đỉnh */}
            <div className="shrink-0 border-b border-border bg-gradient-to-r from-primary-light/50 via-surface to-accent-vanilla/30 px-4 py-3.5 sm:px-6">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div>
                  <h2 className="text-sm font-bold text-foreground sm:text-base">
                    Câu hỏi Nghe-Hiểu
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Lắng nghe hội thoại và chọn phương án đúng nhất (đạt ≥ {passPercent}% để qua bài).
                  </p>
                </div>
                {normalizedQuizzes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {normalizedQuizzes.map((q, idx) => {
                      const picked = selectedAnswers[q.id];
                      const isRight = submitted && picked === q.correctIdx;
                      const isWrong = submitted && picked !== q.correctIdx;
                      return (
                        <span
                          key={q.id}
                          className={cn(
                            "inline-flex h-7 w-7 items-center justify-center rounded-full border text-xs font-bold tabular-nums",
                            isRight
                              ? "border-success-border bg-success-bg text-success-foreground"
                              : isWrong
                                ? "border-destructive-border bg-destructive-bg text-destructive-foreground"
                                : typeof picked === "number"
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-border bg-background text-muted-foreground"
                          )}
                        >
                          {idx + 1}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Vùng danh sách câu hỏi cuộn độc lập */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-6">
              {/* Banner kết quả chấm điểm ngay đầu danh sách khi đã nộp */}
              {submitted && normalizedQuizzes.length > 0 && (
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
                        <p className="font-display text-base font-bold text-foreground">
                          {scoreStats.passed
                            ? "Tuyệt vời! Bạn đã chinh phục bài nghe"
                            : "Gần đạt rồi! Nghe lại cùng phụ đề Karaoke nhé"}
                        </p>
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Chính xác{" "}
                        <strong className="text-foreground">
                          {scoreStats.correct}/{scoreStats.total}
                        </strong>{" "}
                        câu · Ngưỡng đạt {passPercent}%.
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
                    Luyện lại
                  </Button>
                </div>
              )}

              {normalizedQuizzes.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-background/60 p-8 text-center text-sm text-muted-foreground">
                  Bài nghe này không có câu hỏi trắc nghiệm — bạn chỉ cần nghe hết đoạn hội thoại để hoàn thành.
                </div>
              ) : (
                normalizedQuizzes.map((q, qIdx) => {
                  const chosenIdx = selectedAnswers[q.id];
                  return (
                    <div
                      key={q.id}
                      className="space-y-3 rounded-[22px] border border-border bg-background/50 p-4 sm:p-5"
                    >
                      <p className="flex items-start gap-2.5 text-sm font-bold leading-relaxed text-foreground sm:text-base">
                        <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-xl bg-primary-light text-xs font-bold text-primary tabular-nums">
                          {qIdx + 1}
                        </span>
                        <span>{q.question}</span>
                      </p>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        {q.options.map((opt, optIdx) => {
                          const isSelected = chosenIdx === optIdx;
                          const isCorrectOpt = optIdx === q.correctIdx;

                          let cls =
                            "border-border bg-surface text-foreground hover:-translate-y-0.5 hover:border-primary/60 hover:shadow-2xs";
                          if (submitted) {
                            if (isCorrectOpt) {
                              cls =
                                "border-success-border bg-success-bg text-success-foreground font-semibold";
                            } else if (isSelected && !isCorrectOpt) {
                              cls =
                                "border-destructive-border bg-destructive-bg text-destructive-foreground";
                            } else {
                              cls =
                                "border-border/60 bg-surface/60 text-muted-foreground opacity-75";
                            }
                          } else if (isSelected) {
                            cls =
                              "border-primary bg-primary-light/85 text-primary font-semibold shadow-2xs ring-2 ring-primary/15";
                          }

                          return (
                            <button
                              key={opt.id || optIdx}
                              type="button"
                              disabled={submitted}
                              onClick={() =>
                                setSelectedAnswers((prev) => ({
                                  ...prev,
                                  [q.id]: optIdx,
                                }))
                              }
                              className={cn(
                                "flex cursor-pointer items-start gap-3 rounded-2xl border px-3.5 py-3 text-left text-sm transition-all disabled:cursor-default",
                                cls
                              )}
                            >
                              <span
                                className={cn(
                                  "mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold",
                                  isSelected && !submitted
                                    ? "bg-primary text-primary-foreground"
                                    : "border border-current/25 bg-surface/80"
                                )}
                              >
                                {OPTION_LETTERS[optIdx] || optIdx + 1}
                              </span>
                              <span className="leading-relaxed">{opt.text}</span>
                            </button>
                          );
                        })}
                      </div>

                      {submitted && q.explanation && (
                        <div className="rounded-2xl border border-primary-pastel/80 bg-primary-light/45 px-4 py-3 text-xs leading-relaxed text-foreground">
                          <span className="font-bold text-primary">Giải thích: </span>
                          {q.explanation}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer Nộp bài ghim sát đáy cột phải */}
            {normalizedQuizzes.length > 0 && (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border bg-surface/95 px-4 py-3 sm:px-6">
                <span className="text-xs font-semibold text-muted-foreground tabular-nums">
                  {submitted
                    ? `Kết quả: ${scoreStats.correct}/${scoreStats.total} câu đúng (${scoreStats.percent}%)`
                    : `Đã chọn ${answeredCount}/${normalizedQuizzes.length} câu hỏi`}
                </span>
                {!submitted ? (
                  <Button
                    type="button"
                    onClick={handleSubmit}
                    disabled={answeredCount < normalizedQuizzes.length}
                    leftIcon={<CheckCircle2 animated={false} className="size-4" />}
                    className="rounded-full px-6"
                  >
                    Nộp bài &amp; Mở phụ đề
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleRetry}
                    leftIcon={<RotateCcw animated={false} className="size-4" />}
                    className="rounded-full px-5"
                  >
                    Làm lại bài nghe
                  </Button>
                )}
              </div>
            )}
          </div>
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
