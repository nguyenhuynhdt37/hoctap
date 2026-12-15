"use client";

import { memo, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CirclePlay,
  Clock,
  MessageSquare,
  RotateCcw,
} from "pulsoicon-react";
import { Button } from "@/components/ui/button";
import { getImageUrl } from "@/lib/utils/helpers/image";
import type { MessageSource } from "@/types/user/tutor-chat";

function formatTime(seconds?: number): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return "00:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

function formatPrice(price?: string | null, currency?: string | null): string {
  if (!price) return "";
  const num = Number(price);
  if (!Number.isFinite(num)) return "";
  if (num <= 0) return "Miễn phí";
  const curr = (currency || "VND").toUpperCase();
  if (curr === "VND") return `${Math.round(num).toLocaleString("vi-VN")}₫`;
  return `${num.toLocaleString("vi-VN")} ${curr}`;
}

function CourseCardItem({
  source,
  onSelect,
}: {
  source: MessageSource;
  onSelect: (source: MessageSource) => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const thumb = source.thumbnail_url ? getImageUrl(source.thumbnail_url) : "";
  const priceLabel = formatPrice(source.price, source.currency);
  const progress =
    typeof source.progress === "number" && Number.isFinite(source.progress)
      ? Math.max(0, Math.min(100, Math.round(source.progress)))
      : null;

  return (
    <div className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xs transition-all hover:border-primary-pastel hover:shadow-sm">
      <div className="relative aspect-[16/9] w-full overflow-hidden bg-primary-light">
        {thumb && !imgFailed ? (
          <img
            src={thumb}
            alt={source.course_title || "Ảnh khóa học"}
            loading="lazy"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-primary-light to-secondary-light/60 text-primary">
            <BookOpen animated={false} className="h-7 w-7 opacity-80" />
          </div>
        )}
        <div className="absolute left-2 top-2 flex flex-wrap gap-1">
          {source.is_enrolled ? (
            <span className="rounded-full border border-success-border bg-success-bg/95 px-2 py-0.5 text-[10px] font-semibold text-success-foreground shadow-2xs">
              Đang học
            </span>
          ) : priceLabel ? (
            <span className="rounded-full border border-primary-pastel bg-surface/95 px-2 py-0.5 text-[10px] font-semibold text-primary shadow-2xs">
              {priceLabel}
            </span>
          ) : null}
          {source.level && (
            <span className="rounded-full border border-border bg-surface/92 px-2 py-0.5 text-[10px] font-medium text-foreground">
              {source.level}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
        <div>
          <h4 className="line-clamp-2 text-xs font-semibold leading-snug text-foreground">
            {source.course_title || "Khóa học Mây Mây"}
          </h4>
          {source.summary && (
            <p className="mt-1 line-clamp-1 text-[11px] text-muted-foreground">{source.summary}</p>
          )}
        </div>

        {source.is_enrolled && progress !== null && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] font-medium text-muted-foreground">
              <span>Tiến độ</span>
              <span className="tabular-nums text-primary">{progress}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-primary-light">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        <Button
          type="button"
          size="sm"
          variant={source.is_enrolled ? "primary" : "pastel"}
          onClick={() => onSelect(source)}
          className="mt-0.5 h-8 w-full justify-between px-2.5 text-xs"
        >
          <span>{source.is_enrolled ? "Học tiếp" : "Xem khóa học"}</span>
          <ArrowRight animated={false} className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

export const CourseRichCards = memo(function CourseRichCards({
  courses,
  onSourceClick,
}: {
  courses: MessageSource[];
  onSourceClick: (source: MessageSource) => void;
}) {
  if (!courses.length) return null;
  return (
    <div className="mt-3 border-t border-border pt-3">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        Khóa học liên quan · {courses.length}
      </p>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {courses.map((course, idx) => (
          <CourseCardItem
            key={course.course_id || course.url_path || idx}
            source={course}
            onSelect={onSourceClick}
          />
        ))}
      </div>
    </div>
  );
});

function VideoMomentCardItem({
  source,
  isCurrentLesson,
  onSelect,
}: {
  source: MessageSource;
  isCurrentLesson: boolean;
  onSelect: (source: MessageSource) => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const thumb = source.thumbnail_url ? getImageUrl(source.thumbnail_url) : "";
  const hasTimestamp = typeof source.timestamp_seconds === "number" && Number.isFinite(source.timestamp_seconds);
  const timeText = hasTimestamp ? formatTime(source.timestamp_seconds) : null;
  const durText =
    typeof source.duration_seconds === "number" && source.duration_seconds > 0
      ? formatTime(source.duration_seconds)
      : null;

  return (
    <div className="overflow-hidden rounded-2xl border border-primary-pastel/80 bg-background/80 p-2.5 shadow-2xs">
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <button
          type="button"
          onClick={() => onSelect(source)}
          className="group relative aspect-video w-full shrink-0 overflow-hidden rounded-xl border border-border bg-primary-light sm:w-36"
          aria-label={timeText ? `Mở video tại ${timeText}` : "Mở bài học video"}
        >
          {thumb && !imgFailed ? (
            <img
              src={thumb}
              alt={source.lesson_title || "Thumbnail video bài giảng"}
              loading="lazy"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-primary-light to-accent/50 text-primary">
              <CirclePlay animated={false} className="h-7 w-7" />
            </div>
          )}
          {timeText && (
            <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded-md border border-primary-pastel bg-surface/95 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-primary shadow-xs">
              <Clock animated={false} className="h-2.5 w-2.5" />
              {durText ? `${timeText} / ${durText}` : timeText}
            </span>
          )}
        </button>

        <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-full bg-primary-light px-2 py-0.5 text-[10px] font-semibold text-primary">
                Video bài giảng
              </span>
              {timeText && (
                <span className="rounded-full border border-border bg-surface px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums text-foreground">
                  Mốc {timeText}
                </span>
              )}
            </div>
            <h4 className="mt-1 line-clamp-2 text-xs font-semibold text-foreground">
              {source.lesson_title || "Bài học video hiện tại"}
            </h4>
            {source.difficulty_hint && (
              <p className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-warning-border bg-warning-bg px-2 py-1 text-[11px] leading-snug text-warning-foreground">
                <AlertCircle animated={false} className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{source.difficulty_hint}</span>
              </p>
            )}
            {source.summary && !source.difficulty_hint && (
              <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                {source.summary}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={() => onSelect(source)}
              leftIcon={<CirclePlay animated={false} className="h-3.5 w-3.5" />}
              className="h-7 px-2.5 text-[11px]"
            >
              {isCurrentLesson && timeText
                ? `Tua tới ${timeText}`
                : timeText
                  ? `Mở bài tại ${timeText}`
                  : "Xem bài học"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export const VideoMomentCards = memo(function VideoMomentCards({
  videos,
  currentLessonId,
  onSourceClick,
}: {
  videos: MessageSource[];
  currentLessonId?: string;
  onSourceClick: (source: MessageSource) => void;
}) {
  if (!videos.length) return null;
  return (
    <div className="mt-3 space-y-2 border-t border-border pt-3">
      {videos.map((video, idx) => (
        <VideoMomentCardItem
          key={video.chunk_id || `${video.lesson_id}-${video.timestamp_seconds}-${idx}`}
          source={video}
          isCurrentLesson={Boolean(currentLessonId && video.lesson_id === currentLessonId)}
          onSelect={onSourceClick}
        />
      ))}
    </div>
  );
});

export const AssistantActionBar = memo(function AssistantActionBar({
  actions,
  onSourceClick,
  onActionPrompt,
}: {
  actions: MessageSource[];
  onSourceClick: (source: MessageSource) => void;
  onActionPrompt?: (prompt: string) => void;
}) {
  if (!actions.length) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-1.5 border-t border-border pt-2.5">
      {actions.map((action, idx) => {
        const label = action.action_label || action.summary || "Hành động";
        const isSeek = action.action_kind === "seek";
        const isNavigate = action.action_kind === "navigate";
        const Icon = isSeek ? RotateCcw : isNavigate ? ArrowRight : MessageSquare;
        return (
          <button
            key={action.chunk_id || `${label}-${idx}`}
            type="button"
            onClick={() => {
              if (action.action_kind === "prompt" && action.action_prompt && onActionPrompt) {
                onActionPrompt(action.action_prompt);
              } else {
                onSourceClick(action);
              }
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-primary-pastel bg-primary-light/70 px-2.5 py-1.5 text-xs font-medium text-primary transition-colors hover:border-primary hover:bg-primary-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Icon animated={false} className="h-3.5 w-3.5 shrink-0" />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
});
