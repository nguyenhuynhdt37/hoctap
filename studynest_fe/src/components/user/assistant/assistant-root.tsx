"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { Bot, Maximize2, Minimize2, Minus, Zap } from "pulsoicon-react";
import { Button } from "@/components/ui/button";
import { useUserStore } from "@/stores/user";
import { LearningAgentProvider, useLearningAgent } from "../learning_detail/agent/agent-context";
import { AssistantConversationProvider } from "./conversation-context";
import { AssistantVoiceProvider, useAssistantVoice } from "./voice-provider";

const AccountPanel = dynamic(() => import("./account-panel"), {
  loading: () => (
    <div role="status" className="flex h-full flex-col items-center justify-center gap-3 p-6 text-sm text-muted-foreground">
      <div className="h-7 w-7 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      <span>Đang khởi tạo Mây Mây…</span>
    </div>
  ),
});

function AssistantSurface() {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const pathname = usePathname();
  const voice = useAssistantVoice();
  const agent = useLearningAgent();

  useEffect(() => {
    try {
      if (sessionStorage.getItem("maymay:copilot-open") === "1") {
        setLoaded(true);
        setOpen(true);
      }
      if (sessionStorage.getItem("maymay:copilot-expanded") === "1") {
        setExpanded(true);
      }
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  const updateOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    setOpen(prev => {
      const val = typeof next === "function" ? next(prev) : next;
      try {
        sessionStorage.setItem("maymay:copilot-open", val ? "1" : "0");
      } catch {
        // Ignore
      }
      return val;
    });
  };

  const updateExpanded = (next: boolean | ((prev: boolean) => boolean)) => {
    setExpanded(prev => {
      const val = typeof next === "function" ? next(prev) : next;
      try {
        sessionStorage.setItem("maymay:copilot-expanded", val ? "1" : "0");
      } catch {
        // Ignore
      }
      return val;
    });
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "j") {
        event.preventDefault();
        setLoaded(true);
        updateOpen(value => !value);
      }
    };
    const onOpenAssistant = () => {
      setLoaded(true);
      updateOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("maymay:open-assistant", onOpenAssistant);
    window.addEventListener("maymay:quick-prompt", onOpenAssistant);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("maymay:open-assistant", onOpenAssistant);
      window.removeEventListener("maymay:quick-prompt", onOpenAssistant);
    };
  }, []);

  // Ẩn trợ lý nổi trên trang ký hợp đồng toàn màn hình để giữ không gian pháp lý tập trung
  if (pathname?.startsWith("/welcome/sign-contract") || pathname === "/chat-sql" || pathname === "/chat") {
    return null;
  }

  return (
    <div>
      {/* Edge-Docked Cloud Rail Tab — siêu gọn bám mép phải, không chiếm diện tích góc dưới */}
      {!open && (
        <button
          type="button"
          onClick={() => {
            setLoaded(true);
            updateOpen(true);
          }}
          aria-label="Mở Trợ lý Mây Mây (⌘J)"
          title="Trợ lý Mây Mây (⌘J)"
          className={`group fixed right-0 ${
            voice?.active ? "bottom-36" : "bottom-1/3"
          } z-50 flex items-center gap-2 rounded-l-2xl border border-r-0 border-primary-pastel/90 bg-surface/92 py-2 pl-2 pr-2 shadow-[-6px_8px_28px_-8px_rgba(53,111,167,0.28)] backdrop-blur-xl transition-all duration-300 hover:border-primary hover:bg-primary-light/95 hover:pr-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
        >
          <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-primary-hover text-primary-foreground shadow-2xs transition-transform duration-200 group-hover:scale-105">
            {agent?.busy ? (
              <Zap
                animated={false}
                className="h-4 w-4 animate-pulse motion-reduce:animate-none"
              />
            ) : (
              <Bot animated={false} className="h-4 w-4" />
            )}
            <span
              aria-hidden="true"
              className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface ${
                agent?.busy ? "animate-ping bg-primary" : "bg-success-foreground"
              }`}
            />
          </span>

          {/* Chỉ trượt mở nhãn chữ gọn gàng khi hover hoặc khi AI đang xử lý */}
          <div
            className={`overflow-hidden text-left transition-all duration-300 ${
              agent?.busy
                ? "max-w-[140px] opacity-100"
                : "max-w-0 opacity-0 group-hover:max-w-[130px] group-hover:opacity-100"
            }`}
          >
            <div className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-xs font-bold tracking-tight text-foreground">
                Mây Mây AI
              </span>
              <kbd className="rounded border border-primary-pastel bg-surface px-1 py-0.2 font-mono text-[9px] font-semibold text-primary">
                ⌘J
              </kbd>
            </div>
            {agent?.busy && (
              <p className="max-w-[130px] truncate text-[10px] text-primary">
                {agent.status || "Đang xử lý…"}
              </p>
            )}
          </div>
        </button>
      )}

      {/* Floating Hannes-Lite Co-Pilot Studio Panel */}
      {loaded && (
        <section
          data-agent-private
          aria-label="Mây Mây"
          className={`${
            open ? "flex" : "hidden"
          } fixed bottom-4 left-3 right-3 z-50 flex-col overflow-hidden rounded-3xl border border-primary-pastel bg-surface/95 shadow-[0_24px_64px_rgba(40,92,144,0.22)] backdrop-blur-xl transition-all duration-300 sm:left-auto sm:right-4 ${
            expanded
              ? "h-[min(840px,calc(100dvh-90px))] sm:w-[600px]"
              : "h-[min(720px,calc(100dvh-96px))] sm:w-[440px]"
          }`}
        >
          <header className="flex items-center justify-between gap-2 border-b border-border/80 bg-surface px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <img src="/logo/maymay-mark.svg" alt="" aria-hidden="true" className="h-6 w-6 object-contain" />
              <p className="truncate font-display text-sm font-bold text-foreground">Mây Mây</p>
              {agent?.busy && (
                <span role="status" className="truncate text-xs text-primary">
                  {agent.status || "Đang xử lý…"}
                </span>
              )}
            </div>
            <div className="flex items-center gap-0.5">
              <Button
                size="icon"
                variant="ghost"
                onClick={() => updateExpanded(v => !v)}
                aria-label={expanded ? "Thu gọn kích thước khung" : "Mở rộng khung"}
                title={expanded ? "Thu gọn khung" : "Mở rộng khung"}
                className="h-8 w-8 rounded-xl"
              >
                {expanded ? <Minimize2 animated={false} size="1em" /> : <Maximize2 animated={false} size="1em" />}
              </Button>
              <Button
                size="icon"
                variant="ghost"
                onClick={() => updateOpen(false)}
                aria-label="Thu nhỏ khung Mây Mây"
                className="h-8 w-8 rounded-xl"
              >
                <Minus animated={false} size="1em" />
              </Button>
            </div>
          </header>

          <div className="min-h-0 flex-1">
            <AccountPanel />
          </div>
        </section>
      )}
    </div>
  );
}

export default function AssistantRoot({ children }: { children: React.ReactNode; accessToken?: string }) {
  const userId = useUserStore(state => state.user?.id);
  const roles = useUserStore(state => state.user?.roles);
  const pathname = usePathname();
  // Một Co-Pilot duy nhất cho học viên và giảng viên; không hoạt động trong khu vực quản trị.
  const allowed = Boolean(roles?.some(role => role === "USER" || role === "LECTURER")) && !pathname.startsWith("/admin");
  if (!userId || !allowed) return children;
  return (
    <LearningAgentProvider key={userId || "anonymous"}>
      <AssistantConversationProvider>
      <AssistantVoiceProvider>
        {children}
        {userId && allowed && <AssistantSurface />}
      </AssistantVoiceProvider>
      </AssistantConversationProvider>
    </LearningAgentProvider>
  );
}
