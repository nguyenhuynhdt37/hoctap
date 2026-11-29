"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { cn } from "@/lib/utils";
import { playSound, triggerPerfectConfetti } from "@/lib/utils/helpers/effects";
import {
  ActiveLessonFlashcard,
  ActiveLessonResponse,
} from "@/types/user/activeLesson";
import {
  ArrowLeftRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  HelpCircle,
  Layers,
  Lightbulb,
  Maximize2,
  MessageCircle,
  Minimize2,
  RotateCcw,
  Shuffle,
  Star,
  Volume2,
  XCircle,
} from "pulsoicon-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QASection from "../qa";

interface FlashcardLessonProps {
  lesson: Pick<
    ActiveLessonResponse,
    "id" | "title" | "description" | "is_completed" | "is_locked"
  >;
  flashcards: ActiveLessonFlashcard[];
  onMarkCompleted?: (lessonId: string) => void;
  completedLessons?: Set<string>;
  isPreviewMode?: boolean;
  lessonAuthorId?: string | null;
}

type StageMode = "flip" | "review";

interface ReviewQuestion {
  card: ActiveLessonFlashcard;
  prompt: string;
  phonetic?: string | null;
  audioUrl?: string | null;
  correctAnswer: string;
  options: string[];
}

const PASS_THRESHOLD_PERCENT = 60;
const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildReviewQuestions(
  cards: ActiveLessonFlashcard[],
  reverseSide: boolean
): ReviewQuestion[] {
  if (cards.length === 0) return [];
  const shuffled = shuffleArray(cards);
  return shuffled.map((card) => {
    const prompt = reverseSide ? card.back_text : card.front_text;
    const correctAnswer = reverseSide ? card.front_text : card.back_text;
    const pool = cards
      .filter((c) => c.id !== card.id)
      .map((c) => (reverseSide ? c.front_text : c.back_text))
      .filter((txt) => txt && txt.trim() !== correctAnswer.trim());

    const uniquePool = Array.from(new Set(pool));
    const distractors = shuffleArray(uniquePool).slice(0, 3);
    const options = shuffleArray([correctAnswer, ...distractors]);

    return {
      card,
      prompt,
      phonetic: reverseSide ? null : card.phonetic,
      audioUrl: reverseSide ? null : card.audio_url,
      correctAnswer,
      options,
    };
  });
}

export default function FlashcardLesson({
  lesson,
  flashcards,
  onMarkCompleted,
  completedLessons,
  isPreviewMode = false,
  lessonAuthorId,
}: FlashcardLessonProps) {
  const [stage, setStage] = useState<StageMode>("flip");
  const [deck, setDeck] = useState<ActiveLessonFlashcard[]>(() => flashcards);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [flippedIds, setFlippedIds] = useState<Set<string>>(() => new Set());
  const [reverseSide, setReverseSide] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<0.75 | 1 | 1.25>(1);
  const [showHint, setShowHint] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [qaOpen, setQaOpen] = useState(false);

  // Vòng Ôn Câu Hỏi (đạt >= 60% để qua bài)
  const [reviewQuestions, setReviewQuestions] = useState<ReviewQuestion[]>([]);
  const [reviewIdx, setReviewIdx] = useState(0);
  const [pickedOption, setPickedOption] = useState<string | null>(null);
  const [reviewAnswers, setReviewAnswers] = useState<
    Array<{
      cardId: string;
      correct: boolean;
      picked: string;
      expected: string;
      prompt: string;
    }>
  >([]);
  const [reviewFinished, setReviewFinished] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    setDeck(flashcards);
    setStage("flip");
    setCurrentIndex(0);
    setFlipped(false);
    setFlippedIds(new Set());
    setShowHint(false);
    setReviewQuestions([]);
    setReviewIdx(0);
    setPickedOption(null);
    setReviewAnswers([]);
    setReviewFinished(false);
  }, [lesson.id, flashcards]);

  const currentCard = deck[currentIndex] ?? null;
  const isCompleted =
    completedLessons?.has(lesson.id) || lesson.is_completed || false;
  const allFlipped = deck.length > 0 && flippedIds.size >= deck.length;
  const flippedPct =
    deck.length > 0 ? Math.round((flippedIds.size / deck.length) * 100) : 0;

  const playAudio = useCallback(
    (url?: string | null, customRate?: number) => {
      if (!url) return;
      try {
        if (audioRef.current) {
          audioRef.current.pause();
        }
        const audio = new Audio(url);
        audio.playbackRate = customRate ?? playbackRate;
        audioRef.current = audio;
        void audio.play().catch(() => {});
      } catch {
        // Ignore browser autoplay block
      }
    },
    [playbackRate]
  );

  const handleToggleFlip = useCallback(() => {
    setFlipped((prev) => {
      const next = !prev;
      if (next && currentCard) {
        setFlippedIds((old) => {
          if (old.has(currentCard.id)) return old;
          const cloned = new Set(old);
          cloned.add(currentCard.id);
          return cloned;
        });
      }
      return next;
    });
  }, [currentCard]);

  const handleGoCard = useCallback(
    (nextIndex: number) => {
      if (nextIndex < 0 || nextIndex >= deck.length) return;
      setFlipped(false);
      setShowHint(false);
      setCurrentIndex(nextIndex);
    },
    [deck.length]
  );

  const handleShuffleDeck = () => {
    setDeck((prev) => shuffleArray(prev));
    setCurrentIndex(0);
    setFlipped(false);
    setShowHint(false);
  };

  const startReviewQuiz = useCallback(() => {
    const qs = buildReviewQuestions(flashcards, reverseSide);
    setReviewQuestions(qs);
    setReviewIdx(0);
    setPickedOption(null);
    setReviewAnswers([]);
    setReviewFinished(false);
    setStage("review");
  }, [flashcards, reverseSide]);

  const handlePickReviewOption = useCallback(
    (opt: string) => {
      if (pickedOption !== null) return;
      const q = reviewQuestions[reviewIdx];
      if (!q) return;
      const isCorrect = opt === q.correctAnswer;
      setPickedOption(opt);
      setReviewAnswers((prev) => [
        ...prev,
        {
          cardId: q.card.id,
          correct: isCorrect,
          picked: opt,
          expected: q.correctAnswer,
          prompt: q.prompt,
        },
      ]);
    },
    [pickedOption, reviewQuestions, reviewIdx]
  );

  const handleNextReviewQuestion = useCallback(() => {
    if (reviewIdx + 1 < reviewQuestions.length) {
      setReviewIdx((i) => i + 1);
      setPickedOption(null);
    } else {
      setReviewFinished(true);
      const total = reviewQuestions.length;
      const correct = reviewAnswers.filter((a) => a.correct).length;
      const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
      if (pct >= PASS_THRESHOLD_PERCENT) {
        triggerPerfectConfetti();
        playSound(pct === 100 ? "perfect" : "complete");
        if (!isPreviewMode && onMarkCompleted && !isCompleted) {
          onMarkCompleted(lesson.id);
        }
      }
    }
  }, [
    reviewIdx,
    reviewQuestions.length,
    reviewAnswers,
    isPreviewMode,
    onMarkCompleted,
    isCompleted,
    lesson.id,
  ]);

  // Phím tắt tiện dụng cho cả 2 giai đoạn
  useEffect(() => {
    if (qaOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (stage === "flip" && deck.length > 0) {
        if (e.code === "Space") {
          e.preventDefault();
          handleToggleFlip();
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          handleGoCard(currentIndex + 1);
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          handleGoCard(currentIndex - 1);
        } else if (e.key.toLowerCase() === "a" && currentCard?.audio_url) {
          e.preventDefault();
          playAudio(currentCard.audio_url);
        }
      } else if (stage === "review" && !reviewFinished) {
        const q = reviewQuestions[reviewIdx];
        if (!q) return;
        const num = Number(e.key);
        if (pickedOption === null && num >= 1 && num <= q.options.length) {
          e.preventDefault();
          handlePickReviewOption(q.options[num - 1]);
        } else if (pickedOption !== null && e.key === "Enter") {
          e.preventDefault();
          handleNextReviewQuestion();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    qaOpen,
    stage,
    deck.length,
    currentIndex,
    currentCard?.audio_url,
    handleToggleFlip,
    handleGoCard,
    playAudio,
    reviewFinished,
    reviewQuestions,
    reviewIdx,
    pickedOption,
    handlePickReviewOption,
    handleNextReviewQuestion,
  ]);

  const reviewStats = useMemo(() => {
    const total = reviewQuestions.length;
    const correct = reviewAnswers.filter((a) => a.correct).length;
    const percent = total > 0 ? Math.round((correct / total) * 100) : 0;
    return {
      total,
      correct,
      percent,
      passed: percent >= PASS_THRESHOLD_PERCENT,
    };
  }, [reviewQuestions.length, reviewAnswers]);

  if (!flashcards || flashcards.length === 0) {
    return (
      <div className="flex h-full min-h-[360px] items-center justify-center p-6">
        <div className="max-w-md rounded-[28px] border border-border bg-surface p-10 shadow-xs">
          <EmptyState
            title="Bộ thẻ ghi nhớ đang được cập nhật"
            description="Giảng viên chưa thêm thẻ Flashcard nào cho bài học này."
          />
        </div>
      </div>
    );
  }

  const frontMain = currentCard
    ? reverseSide
      ? currentCard.back_text
      : currentCard.front_text
    : "";
  const backMain = currentCard
    ? reverseSide
      ? currentCard.front_text
      : currentCard.back_text
    : "";

  const currentQuestion = reviewQuestions[reviewIdx] ?? null;
  const ringR = 38;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC - (reviewStats.percent / 100) * ringC;

  return (
    <div className="h-full min-w-0 overflow-x-hidden overflow-y-auto bg-background lg:overflow-hidden">
      <div className="flex min-h-full min-w-0 flex-col gap-3 p-3 pb-20 sm:p-4 sm:pb-20 lg:h-full lg:min-h-0 lg:pb-[4.75rem]">
        {/* ============================================================
            1. TOP STUDIO BAR GỌN GÀNG (1 DÒNG FULL-WIDTH)
           ============================================================ */}
        <div className="shrink-0 rounded-[22px] border border-secondary-pastel/80 bg-surface/95 px-4 py-2.5 shadow-2xs backdrop-blur-sm">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-secondary-pastel bg-secondary-light px-3 py-1 text-xs font-bold text-secondary-foreground">
                <Layers animated={false} className="size-3.5" aria-hidden="true" />
                Flashcard 3D
              </span>
              <h1 className="min-w-0 truncate font-display text-base font-bold text-foreground sm:text-lg">
                {lesson.title}
              </h1>
              <Badge variant="outline" className="bg-background text-xs tabular-nums">
                Đã lật {flippedIds.size}/{deck.length}
              </Badge>
              {isCompleted && (
                <Badge variant="success" size="sm">
                  Đã hoàn thành
                </Badge>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {/* Bộ chuyển 2 giai đoạn ngay trên Top Bar */}
              <div className="flex items-center gap-1 rounded-full border border-border bg-background p-0.5">
                <button
                  type="button"
                  onClick={() => setStage("flip")}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition-colors",
                    stage === "flip"
                      ? "bg-primary text-primary-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-primary"
                  )}
                >
                  <Layers animated={false} className="size-3.5" aria-hidden="true" />
                  <span>1. Lật thẻ</span>
                </button>
                <button
                  type="button"
                  onClick={startReviewQuiz}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition-colors",
                    stage === "review"
                      ? "bg-primary text-primary-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-primary"
                  )}
                >
                  <HelpCircle animated={false} className="size-3.5" aria-hidden="true" />
                  <span>2. Ôn câu hỏi (≥{PASS_THRESHOLD_PERCENT}%)</span>
                </button>
              </div>

              {!isPreviewMode && (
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
                title={focusMode ? "Hiện danh sách thẻ" : "Tập trung học thẻ"}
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
                    <span>Hiện danh sách</span>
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
            2. FULL-VIEWPORT SPLIT WORKSPACE
           ============================================================ */}
        <div
          className={cn(
            "grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-3.5",
            focusMode ? "lg:grid-cols-1" : "lg:grid-cols-12"
          )}
        >
          {/* CỘT TRÁI: SÂN KHẤU LẬT THẺ 3D HOẶC ÔN CÂU HỎI */}
          <div
            className={cn(
              "relative flex min-h-[480px] min-w-0 flex-col overflow-hidden rounded-[26px] border border-primary-pastel/75 bg-gradient-to-br from-secondary-light/40 via-surface to-primary-light/55 shadow-xs lg:h-full lg:min-h-0",
              focusMode ? "lg:col-span-1" : "lg:col-span-8"
            )}
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-14 -top-14 h-56 w-56 rounded-full bg-white/80 blur-3xl"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-16 left-1/4 h-48 w-48 rounded-full bg-secondary-pastel/30 blur-3xl"
            />

            {stage === "flip" && currentCard ? (
              <>
                {/* Thanh công cụ sân khấu 3D */}
                <div className="relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-surface/85 px-4 py-2.5 backdrop-blur-sm sm:px-6">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleShuffleDeck}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 text-xs font-bold text-foreground transition-colors hover:border-primary-pastel hover:bg-primary-light hover:text-primary"
                    >
                      <Shuffle animated={false} className="size-3.5" aria-hidden="true" />
                      <span>Trộn bài</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setReverseSide((v) => !v);
                        setFlipped(false);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 text-xs font-bold text-foreground transition-colors hover:border-primary-pastel hover:bg-primary-light hover:text-primary"
                    >
                      <ArrowLeftRight animated={false} className="size-3.5" aria-hidden="true" />
                      <span>{reverseSide ? "Mặt Việt trước" : "Mặt Ngoại ngữ trước"}</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="hidden text-[11px] font-medium text-muted-foreground xl:inline">
                      Phím tắt: Space lật · ← → chuyển · A nghe
                    </span>
                    <div className="flex items-center gap-0.5 rounded-full border border-border bg-background p-0.5">
                      {([0.75, 1, 1.25] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setPlaybackRate(r)}
                          className={cn(
                            "cursor-pointer rounded-full px-2.5 py-0.5 text-xs font-bold transition-colors",
                            playbackRate === r
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {r}x
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Vùng sân khấu Lá bài 3D rộng thoáng */}
                <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-6 sm:px-8">
                  <div className="relative w-full max-w-2xl pb-5 pt-1">
                    {deck.length > 2 && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-8 bottom-0 top-6 rounded-[32px] border border-primary-pastel/45 bg-surface/60 shadow-2xs"
                      />
                    )}
                    {deck.length > 1 && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-4 bottom-2.5 top-3 rounded-[32px] border border-primary-pastel/75 bg-surface/85 shadow-xs"
                      />
                    )}

                    <div
                      onClick={handleToggleFlip}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleToggleFlip();
                      }}
                      aria-label="Bấm để lật thẻ bài"
                      className="relative h-[340px] w-full cursor-pointer select-none sm:h-[400px]"
                      style={{ perspective: "1400px" }}
                    >
                      <div
                        className="relative h-full w-full transition-transform duration-500 motion-reduce:transition-none"
                        style={{
                          transformStyle: "preserve-3d",
                          transform: flipped ? "rotateY(180deg)" : "rotateY(0deg)",
                          transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
                        }}
                      >
                        {/* MẶT TRƯỚC */}
                        <div
                          className="absolute inset-0 flex flex-col justify-between overflow-hidden rounded-[32px] border-2 border-primary-pastel bg-gradient-to-br from-surface via-surface to-primary-light/55 p-6 shadow-[0_24px_48px_-14px_rgba(53,111,167,0.16)] sm:p-8"
                          style={{ backfaceVisibility: "hidden" }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="inline-flex h-8 min-w-[34px] items-center justify-center rounded-xl bg-primary-light px-2.5 text-xs font-extrabold text-primary tabular-nums">
                                #{currentIndex + 1}
                              </span>
                              {currentCard.part_of_speech && (
                                <Badge variant="outline" className="bg-surface text-xs">
                                  {currentCard.part_of_speech}
                                </Badge>
                              )}
                              {flippedIds.has(currentCard.id) && (
                                <Badge variant="success" size="sm">
                                  Đã xem
                                </Badge>
                              )}
                            </div>

                            {currentCard.audio_url && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  playAudio(currentCard.audio_url);
                                }}
                                className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-primary-pastel bg-primary-light text-primary shadow-2xs transition hover:scale-105 hover:bg-primary hover:text-primary-foreground"
                                title="Nghe phát âm (phím A)"
                                aria-label="Nghe phát âm"
                              >
                                <Volume2 className="size-5" />
                              </button>
                            )}
                          </div>

                          <div className="flex flex-1 flex-col items-center justify-center space-y-3 px-4 text-center">
                            <p className="font-display text-3xl font-bold tracking-tight text-foreground sm:text-5xl">
                              {frontMain}
                            </p>
                            {!reverseSide && currentCard.phonetic && (
                              <p className="rounded-full bg-primary-light/80 px-3.5 py-1 font-mono text-sm font-medium text-primary">
                                {currentCard.phonetic}
                              </p>
                            )}
                            {currentCard.hint && (
                              <div className="pt-2">
                                {showHint ? (
                                  <p className="inline-flex items-center gap-1.5 rounded-2xl border border-accent-vanilla-border bg-accent-vanilla/80 px-4 py-1.5 text-xs font-medium text-accent-vanilla-foreground">
                                    <Lightbulb animated={false} className="size-3.5 shrink-0" />
                                    <span>{currentCard.hint}</span>
                                  </p>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setShowHint(true);
                                    }}
                                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-background px-3.5 py-1 text-xs font-semibold text-muted-foreground hover:border-primary-pastel hover:text-primary"
                                  >
                                    <Lightbulb animated={false} className="size-3.5" />
                                    <span>Xem gợi ý</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center justify-between text-xs text-muted-foreground">
                            <span>Mặt trước</span>
                            <span className="font-semibold text-primary">
                              Chạm thẻ hoặc nhấn Space để lật
                            </span>
                          </div>
                        </div>

                        {/* MẶT SAU */}
                        <div
                          className="absolute inset-0 flex flex-col justify-between overflow-hidden rounded-[32px] border-2 border-secondary-pastel bg-gradient-to-br from-surface via-surface to-secondary-light/55 p-6 shadow-[0_24px_48px_-14px_rgba(138,59,88,0.16)] sm:p-8"
                          style={{
                            backfaceVisibility: "hidden",
                            transform: "rotateY(180deg)",
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-secondary-pastel bg-secondary-light px-3 py-1 text-xs font-bold text-secondary-foreground tabular-nums">
                              Đáp án · #{currentIndex + 1}
                            </span>
                            {currentCard.example_audio_url && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  playAudio(currentCard.example_audio_url);
                                }}
                                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-secondary-pastel bg-surface px-3 py-1 text-xs font-semibold text-secondary-foreground hover:bg-secondary-light"
                              >
                                <Volume2 animated={false} className="size-3.5" />
                                <span>Nghe ví dụ</span>
                              </button>
                            )}
                          </div>

                          <div className="flex flex-1 flex-col items-center justify-center space-y-4 px-4 text-center">
                            <p className="font-display text-2xl font-bold text-foreground sm:text-4xl">
                              {backMain}
                            </p>
                            {currentCard.example_sentence && (
                              <div className="w-full max-w-lg rounded-2xl border border-border/80 bg-surface/95 p-4 text-left shadow-2xs">
                                <p className="text-sm font-semibold text-foreground">
                                  &ldquo;{currentCard.example_sentence}&rdquo;
                                </p>
                                {currentCard.example_translation && (
                                  <p className="mt-1 text-xs italic text-muted-foreground">
                                    {currentCard.example_translation}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center justify-between text-xs text-muted-foreground">
                            <span>Mặt sau</span>
                            <span className="font-semibold text-secondary-foreground">
                              Chạm để lật lại
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Dock điều hướng lá bài ghim đáy */}
                <div className="relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border/70 bg-surface/95 px-4 py-3 backdrop-blur-md sm:px-6">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={currentIndex === 0}
                    onClick={() => handleGoCard(currentIndex - 1)}
                    leftIcon={<ChevronLeft animated={false} className="size-4" />}
                    className="rounded-full px-4"
                  >
                    Thẻ trước
                  </Button>

                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="pastel"
                      onClick={handleToggleFlip}
                      className="rounded-full px-5"
                    >
                      {flipped ? "Xem mặt trước" : "Lật đáp án (Space)"}
                    </Button>
                    <span className="hidden text-xs font-bold text-muted-foreground tabular-nums sm:inline">
                      {currentIndex + 1} / {deck.length}
                    </span>
                  </div>

                  {currentIndex < deck.length - 1 ? (
                    <Button
                      type="button"
                      onClick={() => handleGoCard(currentIndex + 1)}
                      rightIcon={<ChevronRight animated={false} className="size-4" />}
                      className="rounded-full px-5"
                    >
                      Thẻ tiếp
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      onClick={startReviewQuiz}
                      rightIcon={<ChevronRight animated={false} className="size-4" />}
                      className="rounded-full px-5"
                    >
                      Ôn câu hỏi qua bài
                    </Button>
                  )}
                </div>
              </>
            ) : !reviewFinished && currentQuestion ? (
              /* GIAI ĐOẠN 2: VÒNG ÔN CÂU HỎI FULL-HEIGHT */
              <>
                <div className="relative z-10 shrink-0 border-b border-border bg-surface/90 px-4 py-3 sm:px-6">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-primary tabular-nums">
                      Câu hỏi {reviewIdx + 1} / {reviewQuestions.length}
                    </span>
                    <span className="text-muted-foreground">
                      Phím 1–4 chọn nhanh · Cần đạt ≥ {PASS_THRESHOLD_PERCENT}%
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-primary-light">
                    <div
                      className="h-full rounded-full bg-primary transition-all duration-300"
                      style={{
                        width: `${((reviewIdx + 1) / reviewQuestions.length) * 100}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="relative z-10 flex min-h-0 flex-1 flex-col justify-center overflow-y-auto px-4 py-6 sm:px-8">
                  <div className="mx-auto w-full max-w-2xl space-y-5">
                    <div className="flex flex-col items-center space-y-3 rounded-[26px] border border-primary-pastel/80 bg-surface/95 px-6 py-8 text-center shadow-xs">
                      <span className="text-xs font-semibold text-muted-foreground">
                        {reverseSide
                          ? "Chọn từ ngoại ngữ tương ứng với nghĩa sau:"
                          : "Chọn nghĩa đúng của từ / cụm từ sau:"}
                      </span>
                      <p className="font-display text-2xl font-bold text-foreground sm:text-4xl">
                        {currentQuestion.prompt}
                      </p>
                      <div className="flex items-center gap-2">
                        {currentQuestion.phonetic && (
                          <span className="rounded-full bg-primary-light px-3 py-0.5 font-mono text-xs font-medium text-primary">
                            {currentQuestion.phonetic}
                          </span>
                        )}
                        {currentQuestion.audioUrl && (
                          <button
                            type="button"
                            onClick={() => playAudio(currentQuestion.audioUrl)}
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-primary-pastel bg-surface px-3 py-1 text-xs font-semibold text-primary hover:bg-primary-light"
                          >
                            <Volume2 animated={false} className="size-3.5" />
                            <span>Nghe phát âm</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {currentQuestion.options.map((opt, idx) => {
                        const isPicked = pickedOption === opt;
                        const isCorrectOpt = opt === currentQuestion.correctAnswer;
                        const answered = pickedOption !== null;

                        let cls =
                          "border-border bg-surface text-foreground hover:-translate-y-0.5 hover:border-primary hover:bg-primary-light/40";
                        if (answered) {
                          if (isCorrectOpt) {
                            cls =
                              "border-success-border bg-success-bg text-success-foreground font-bold";
                          } else if (isPicked && !isCorrectOpt) {
                            cls =
                              "border-destructive-border bg-destructive-bg text-destructive-foreground";
                          } else {
                            cls =
                              "border-border/50 bg-background/40 text-muted-foreground opacity-60";
                          }
                        }

                        return (
                          <button
                            key={idx}
                            type="button"
                            disabled={answered}
                            onClick={() => handlePickReviewOption(opt)}
                            className={cn(
                              "flex cursor-pointer items-center gap-3 rounded-2xl border-2 px-4 py-4 text-left text-sm font-semibold transition-all disabled:cursor-default",
                              cls
                            )}
                          >
                            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-current/25 bg-surface text-xs font-bold">
                              {OPTION_LETTERS[idx] || idx + 1}
                            </span>
                            <span className="leading-snug">{opt}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Dock phản hồi & chuyển câu */}
                <div className="relative z-10 flex shrink-0 items-center justify-between gap-3 border-t border-border bg-surface/95 px-4 py-3 sm:px-6">
                  {pickedOption !== null ? (
                    <>
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 text-sm font-bold",
                          pickedOption === currentQuestion.correctAnswer
                            ? "text-success-foreground"
                            : "text-destructive-foreground"
                        )}
                      >
                        {pickedOption === currentQuestion.correctAnswer ? (
                          <>
                            <CheckCircle2 animated={false} className="size-4" />
                            <span>Chính xác!</span>
                          </>
                        ) : (
                          <>
                            <XCircle animated={false} className="size-4" />
                            <span>Đáp án đúng: {currentQuestion.correctAnswer}</span>
                          </>
                        )}
                      </span>
                      <Button
                        type="button"
                        onClick={handleNextReviewQuestion}
                        rightIcon={<ChevronRight animated={false} className="size-4" />}
                        className="rounded-full px-6"
                      >
                        {reviewIdx + 1 < reviewQuestions.length
                          ? "Câu tiếp theo (Enter)"
                          : "Xem kết quả"}
                      </Button>
                    </>
                  ) : (
                    <span className="text-xs font-medium text-muted-foreground">
                      Chọn một đáp án để kiểm tra trí nhớ của bạn
                    </span>
                  )}
                </div>
              </>
            ) : (
              /* KẾT QUẢ VÒNG ÔN CÂU HỎI */
              <div className="relative z-10 min-h-0 flex-1 overflow-y-auto p-5 sm:p-8">
                <div className="mx-auto max-w-3xl space-y-5">
                  <div
                    className={cn(
                      "flex flex-col items-center justify-between gap-5 rounded-[26px] border p-6 sm:flex-row",
                      reviewStats.passed
                        ? "border-success-border bg-gradient-to-br from-success-bg/80 via-surface to-primary-light/40"
                        : "border-warning-border bg-gradient-to-br from-warning-bg/80 via-surface to-secondary-light/35"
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
                            strokeDashoffset={ringOffset}
                            className={
                              reviewStats.passed
                                ? "text-success-foreground transition-all duration-700"
                                : "text-warning-foreground transition-all duration-700"
                            }
                          />
                        </svg>
                        <span className="absolute inset-0 flex items-center justify-center text-xl font-bold text-foreground tabular-nums">
                          {reviewStats.percent}%
                        </span>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          {reviewStats.passed ? (
                            <CheckCircle2 className="size-6 text-success-foreground" />
                          ) : (
                            <XCircle className="size-6 text-warning-foreground" />
                          )}
                          <h2 className="font-display text-xl font-bold text-foreground">
                            {reviewStats.passed
                              ? "Chúc mừng! Bạn đã hoàn thành bài Flashcard"
                              : `Chưa đạt ${PASS_THRESHOLD_PERCENT}% — ôn thêm chút nhé!`}
                          </h2>
                        </div>
                        <p className="text-sm text-muted-foreground">
                          Đúng{" "}
                          <strong className="text-foreground">
                            {reviewStats.correct}/{reviewStats.total}
                          </strong>{" "}
                          câu hỏi · Ngưỡng đạt tối thiểu {PASS_THRESHOLD_PERCENT}%.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setStage("flip");
                          setCurrentIndex(0);
                          setFlipped(false);
                        }}
                        leftIcon={<Layers animated={false} className="size-4" />}
                        className="rounded-full bg-surface"
                      >
                        Lật lại thẻ
                      </Button>
                      <Button
                        type="button"
                        onClick={startReviewQuiz}
                        leftIcon={<RotateCcw animated={false} className="size-4" />}
                        className="rounded-full"
                      >
                        Làm lại vòng ôn
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {reviewAnswers.map((item, idx) => (
                      <div
                        key={`${item.cardId}-${idx}`}
                        className={cn(
                          "rounded-2xl border bg-surface p-3.5 text-xs",
                          item.correct
                            ? "border-success-border"
                            : "border-destructive-border"
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-foreground">{item.prompt}</span>
                          <Badge variant={item.correct ? "success" : "destructive"} size="sm">
                            {item.correct ? "Đúng" : "Sai"}
                          </Badge>
                        </div>
                        <p className="mt-1 text-muted-foreground">
                          Đáp án: <strong className="text-foreground">{item.expected}</strong>
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* CỘT PHẢI: DANH SÁCH BỘ THẺ (DECK NAVIGATOR) HOẶC BẢN ĐỒ VÒNG ÔN */}
          {!focusMode && (
            <aside
              data-learning-info
              className="flex min-h-[300px] min-w-0 flex-col overflow-hidden rounded-[26px] border border-border bg-surface shadow-xs lg:col-span-4 lg:h-full lg:min-h-0"
            >
              {stage === "flip" ? (
                <>
                  <div className="shrink-0 space-y-2.5 border-b border-border bg-gradient-to-r from-secondary-light/50 via-surface to-primary-light/40 px-5 py-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold text-foreground">
                          Danh sách thẻ ghi nhớ
                        </h2>
                        <p className="text-[11px] text-muted-foreground">
                          Chạm vào thẻ bất kỳ để mở ngay
                        </p>
                      </div>
                      <Badge variant={allFlipped ? "success" : "secondary"} className="tabular-nums">
                        {flippedIds.size}/{deck.length}
                      </Badge>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-background">
                      <div
                        className={cn(
                          "h-full rounded-full transition-all duration-500",
                          allFlipped ? "bg-success-foreground" : "bg-primary"
                        )}
                        style={{ width: `${flippedPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain p-3.5">
                    {deck.map((c, idx) => {
                      const seen = flippedIds.has(c.id);
                      const isCur = idx === currentIndex;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => handleGoCard(idx)}
                          className={cn(
                            "flex w-full cursor-pointer items-center gap-3 rounded-2xl border p-3 text-left transition-all",
                            isCur
                              ? "border-primary bg-primary-light/70 shadow-2xs"
                              : seen
                                ? "border-success-border/70 bg-success-bg/35 hover:border-primary-pastel"
                                : "border-border bg-background/50 hover:border-primary-pastel hover:bg-surface"
                          )}
                        >
                          <span
                            className={cn(
                              "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl text-xs font-bold tabular-nums",
                              isCur
                                ? "bg-primary text-primary-foreground"
                                : seen
                                  ? "bg-success-foreground text-primary-foreground"
                                  : "border border-border bg-surface text-muted-foreground"
                            )}
                          >
                            {seen && !isCur ? (
                              <Check animated={false} className="size-3.5" />
                            ) : (
                              idx + 1
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold text-foreground">
                              {reverseSide ? c.back_text : c.front_text}
                            </p>
                            {c.phonetic && !reverseSide && (
                              <p className="truncate font-mono text-[11px] text-muted-foreground">
                                {c.phonetic}
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="shrink-0 border-t border-border bg-surface-muted/70 p-4">
                    <div className="mb-2.5 flex items-center gap-2 text-xs">
                      <Star animated={false} className="size-4 text-primary" />
                      <span className="font-semibold text-foreground">
                        {allFlipped
                          ? "Đã xem hết bộ thẻ! Sẵn sàng ôn tập?"
                          : `Hoàn thành vòng ôn ≥ ${PASS_THRESHOLD_PERCENT}% để qua bài`}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant={allFlipped ? "primary" : "pastel"}
                      fullWidth
                      onClick={startReviewQuiz}
                      leftIcon={<HelpCircle animated={false} className="size-4" />}
                      className="rounded-full"
                    >
                      Bắt đầu vòng ôn câu hỏi
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <div className="shrink-0 space-y-1 border-b border-border bg-gradient-to-r from-primary-light/55 via-surface to-accent-vanilla/35 px-5 py-4">
                    <h2 className="text-sm font-bold text-foreground">
                      Tiến độ vòng ôn câu hỏi
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      Đúng {reviewStats.correct}/{reviewAnswers.length} câu đã trả lời
                    </p>
                  </div>

                  <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
                    <div className="grid grid-cols-5 gap-2">
                      {reviewQuestions.map((q, idx) => {
                        const ans = reviewAnswers[idx];
                        const isCur = !reviewFinished && idx === reviewIdx;
                        return (
                          <div
                            key={`${q.card.id}-${idx}`}
                            className={cn(
                              "flex h-10 items-center justify-center rounded-xl border text-xs font-bold tabular-nums",
                              isCur
                                ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                                : ans
                                  ? ans.correct
                                    ? "border-success-border bg-success-bg text-success-foreground"
                                    : "border-destructive-border bg-destructive-bg text-destructive-foreground"
                                  : "border-border bg-background text-muted-foreground"
                            )}
                          >
                            {idx + 1}
                          </div>
                        );
                      })}
                    </div>

                    <div className="rounded-2xl border border-primary-pastel/70 bg-primary-light/40 p-4 text-xs leading-relaxed text-foreground">
                      <p className="font-bold text-primary">Mục tiêu qua bài</p>
                      <p className="mt-1 text-muted-foreground">
                        Trả lời đúng từ <strong className="text-foreground">{PASS_THRESHOLD_PERCENT}%</strong> tổng số thẻ trở lên để hoàn thành bài học này.
                      </p>
                    </div>
                  </div>

                  <div className="shrink-0 border-t border-border p-4">
                    <Button
                      type="button"
                      variant="outline"
                      fullWidth
                      onClick={() => setStage("flip")}
                      leftIcon={<Layers animated={false} className="size-4" />}
                      className="rounded-full"
                    >
                      Quay lại lật thẻ
                    </Button>
                  </div>
                </>
              )}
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
