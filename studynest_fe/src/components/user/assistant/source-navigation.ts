import type { MessageSource } from '@/types/user/tutor-chat';
export type SourceDestination =
  | { lessonId: string; seconds?: number }
  | { url: string }
  | { path: string };

export function sourceDestination(source: MessageSource): SourceDestination | null {
  if (source.lesson_id) {
    const seconds = source.timestamp_seconds;
    return {
      lessonId: source.lesson_id,
      ...(typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 && seconds <= 1_000_000
        ? { seconds }
        : {}),
    };
  }
  if (typeof source.url_path === 'string' && source.url_path.startsWith('/') && !source.url_path.startsWith('//')) {
    return { path: source.url_path };
  }
  if (source.resource_url) {
    try {
      const url = new URL(source.resource_url);
      if (url.protocol === 'https:' || url.protocol === 'http:') return { url: url.toString() };
    } catch { /* Invalid resource URLs are not navigable. */ }
  }
  return null;
}
