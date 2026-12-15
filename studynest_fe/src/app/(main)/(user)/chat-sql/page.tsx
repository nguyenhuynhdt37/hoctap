import ChatSql from "@/components/user/chat-sql";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Mây Mây · Trợ lý học tập | Mây Mây",
  description:
    "Trò chuyện cùng Mây Mây về lộ trình khóa học, tiến độ học tập và dữ liệu của bạn",
};

export default function ChatSqlPage() {
  return (
    <main className="mx-auto w-full max-w-7xl px-3 py-4 sm:px-6 sm:py-6">
      <div className="mb-4 flex items-end justify-between gap-3">
        <div><p className="mb-1 text-xs font-medium tracking-wider text-primary">KHÔNG GIAN HỌC TẬP</p>
        <h1 className="font-display text-2xl font-semibold text-foreground sm:text-3xl">Cùng Mây Mây học mỗi ngày</h1></div>
        <p className="hidden text-xs text-muted-foreground sm:block">Hỏi bài · Khám phá · Tiếp tục trò chuyện</p>
      </div>
      <div className="h-[calc(100dvh-12rem)] min-h-[420px] overflow-hidden rounded-3xl border border-border bg-surface shadow-sm"><ChatSql /></div>
    </main>
  );
}
