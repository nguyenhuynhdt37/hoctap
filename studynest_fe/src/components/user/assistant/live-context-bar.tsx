"use client";

import { useEffect, useState } from "react";
import { AlertCircle, CirclePlay, Clock, Pause, RotateCcw } from "pulsoicon-react";
import { useLearningAgent } from "../learning_detail/agent/agent-context";
import type { ScreenContextSnapshot } from "../learning_detail/agent/contracts";

function formatMmss(seconds?: number): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return "00:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

export function LiveContextBar({
  disabled,
  onQuickPrompt,
  onSeekVideo,
}: {
  disabled: boolean;
  onQuickPrompt: (prompt: string) => void;
  onSeekVideo: (lessonId: string, seconds: number) => void;
}) {
  const agent = useLearningAgent();
  const [snap, setSnap] = useState<ScreenContextSnapshot | null>(null);

  useEffect(() => {
    if (!agent) return;
    const refresh = () => {
      try {
        setSnap(agent.snapshot());
      } catch {
        setSnap(null);
      }
    };
    refresh();
    const timer = window.setInterval(refresh, 1500);
    return () => window.clearInterval(timer);
  }, [agent, agent?.currentLessonId]);

  if (!snap?.lesson_id) return null;

  const video = snap.video;
  const currentSec = video ? Math.floor(video.current_time || 0) : null;
  const durationSec = video?.duration ? Math.floor(video.duration) : null;
  const timeLabel = currentSec !== null ? formatMmss(currentSec) : null;
  const durLabel = durationSec ? formatMmss(durationSec) : null;
  const coverage = video?.watch_coverage_percent;
  const struggleNote =
    video?.struggle_summary ||
    (video?.replayed_seconds && video.replayed_seconds.length > 0
      ? `Vừa xem lại quanh mốc ${formatMmss(video.replayed_seconds[video.replayed_seconds.length - 1])}`
      : video?.recent_wrong_questions && video.recent_wrong_questions.length > 0
        ? `Còn ${video.recent_wrong_questions.length} câu quiz chưa đúng`
        : null);

  return (
    <div className="shrink-0 border-b border-border bg-primary-light/55 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-surface text-primary ring-1 ring-primary-pastel">
            {video?.is_playing ? (
              <CirclePlay animated={false} className="h-3.5 w-3.5" />
            ) : (
              <Pause animated={false} className="h-3.5 w-3.5" />
            )}
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-foreground">
              {snap.lesson_title || "Bài học hiện tại"}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
              {timeLabel && (
                <span className="inline-flex items-center gap-1 font-mono font-semibold tabular-nums text-primary">
                  <Clock animated={false} className="h-2.5 w-2.5" />
                  {durLabel ? `${timeLabel} / ${durLabel}` : timeLabel}
                </span>
              )}
              {typeof coverage === "number" && (
                <span>· Đã xem {coverage}%</span>
              )}
              {video && (
                <span>· {video.is_playing ? "Đang phát" : "Đang tạm dừng"}</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {struggleNote && (
        <p className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-warning-border bg-warning-bg px-2 py-1 text-[11px] text-warning-foreground">
          <AlertCircle animated={false} className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{struggleNote}</span>
        </p>
      )}

      {video && timeLabel && snap.lesson_id && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onQuickPrompt(
                `Mình đang xem tới mốc ${timeLabel} và thấy hơi khó hiểu, hãy giải thích rõ đoạn này kèm ví dụ giúp mình.`,
              )
            }
            className="cursor-pointer rounded-lg border border-primary-pastel bg-surface px-2 py-1 text-[11px] font-medium text-primary transition-colors hover:bg-primary-light disabled:opacity-50"
          >
            Giải thích đoạn {timeLabel}
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onQuickPrompt(
                `Tóm tắt các ý quan trọng của video tính đến mốc ${timeLabel} giúp mình.`,
              )
            }
            className="cursor-pointer rounded-lg border border-border bg-surface px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-primary-pastel hover:text-primary disabled:opacity-50"
          >
            Tóm tắt tới {timeLabel}
          </button>
          {currentSec !== null && currentSec >= 10 && (
            <button
              type="button"
              onClick={() => onSeekVideo(snap.lesson_id!, Math.max(0, currentSec - 15))}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border bg-surface px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-primary-pastel hover:text-primary"
            >
              <RotateCcw animated={false} className="h-3 w-3" />
              Tua lại 15s
            </button>
          )}
        </div>
      )}
    </div>
  );
}
