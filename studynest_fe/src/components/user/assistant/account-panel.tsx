'use client';

import { safeUUID } from '@/lib/utils/uuid';
import { useUserStore } from '@/stores/user';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Bot, BookOpen, Mic, Send, SquarePen, History } from 'pulsoicon-react';
import api from '@/lib/utils/fetcher/client/axios';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/states';
import MessageBubble from '../learning_detail/chat/message-bubble';
import { AgentStatus } from '../learning_detail/agent/agent-status';
import { AssistantSettings } from './assistant-settings';
import { useLearningAgent } from '../learning_detail/agent/agent-context';
import { useAssistantVoice } from './voice-provider';
import { ChatImageAttachments, ChatImagePreviews } from './chat-images';
import { DictationButton } from './dictation-button';
import { useAssistantConversation } from './conversation-context';
import { ConversationHistory } from './conversation-history';
import { LiveContextBar } from './live-context-bar';
import { sourceDestination } from './source-navigation';
import type { MessageSource, TutorMessage } from '@/types/user/tutor-chat';

const SUGGESTIONS = ['Giải thích bài học này bằng ví dụ đơn giản', 'Xem tiến độ các khóa học của tôi', 'Tìm khóa học phù hợp với mục tiêu của tôi'];

export default function AccountAssistantPanel() {
  const user = useUserStore(state => state.user);
  if (!user) return <div role="status" className="p-4 text-sm text-muted-foreground">Đang tải tài khoản…</div>;
  if (!user.roles?.some(role => role === 'USER' || role === 'LECTURER')) {
    return <div className="p-4 text-sm text-muted-foreground">Trợ lý dành cho học viên và giảng viên.</div>;
  }
  return <AssistantPanel />;
}

function AssistantPanel() {
  const agent = useLearningAgent();
  const voice = useAssistantVoice();
  const router = useRouter();
  const conversation = useAssistantConversation();
  const {messages, threadId, before, draft, error, loading, sending, store, attachments,
    setMessages, setThreadId, setBefore, setDraft, setError, setLoading, setSending, setInitialized} = conversation;
  const [dictating, setDictating] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const lessonId = agent?.currentLessonId;
  const fullPage = usePathname() === '/chat-sql';
  const [historyOpen, setHistoryOpen] = useState(false);
  const drafts = useRef(new Map<string, string>());
  const blocked = sending || loading || Boolean(agent?.busy || voice?.active) || dictating;
  const applyConversation = (data: {thread: {id: string}; messages: (TutorMessage & {created_at: string})[]; before: string | null}) => {
    setThreadId(data.thread.id); setBefore(data.before);
    setMessages(data.messages.map(item => ({...item, timestamp: new Date(item.created_at)})));
    setInitialized(true);
  };
  const selectChat = async (id: string) => {
    if (store.getState().sending || store.getState().loading || blocked) return;
    setLoading(true); setError('');
    try {
      const {data} = await api.post(`/agent/conversation/${encodeURIComponent(id)}/select`);
      const current = store.getState();
      if (current.threadId) drafts.current.set(current.threadId, current.draft);
      applyConversation(data); setDraft(drafts.current.get(id) || ''); attachments.clear(); setHistoryOpen(false);
    } catch { setError('Chưa mở được đoạn chat. Vui lòng thử lại.'); }
    finally { setLoading(false); }
  };

  const load = useCallback(async (cursor?: string, force = false) => {
    const current = store.getState();
    if (current.loading || (!cursor && current.initialized && !force)) return;
    setLoading(true);
    try {
      const {data} = await api.get('/agent/conversation', {params: {...(current.threadId ? {thread_id: current.threadId} : {}), ...(cursor ? {before: cursor} : {})}});
      const rows: TutorMessage[] = data.messages.map((item: TutorMessage & {created_at: string}) => ({...item, timestamp: new Date(item.created_at)}));
      setThreadId(data.thread.id);
      setBefore(data.before);
      setMessages(previous => cursor ? [...rows, ...previous] : rows);
      setInitialized(true);
    } finally { setLoading(false); }
  }, [store, setLoading, setThreadId, setBefore, setMessages, setInitialized]);

  useEffect(() => { void load().catch(() => setError('Chưa tải được lịch sử. Bạn có thể thử lại.')); }, [load, setError]);
  useEffect(() => { if (sending) end.current?.scrollIntoView({block: 'nearest'}); }, [messages, sending]);

  const newChat = async () => {
    if (store.getState().sending || agent?.busy || voice?.active || dictating) return;
    setError('');
    setLoading(true);
    try {
      const {data} = await api.post('/agent/conversation/new');
      store.getState().resetThread(data.thread.id);
      attachments.clear();
      setHistoryOpen(false);
      input.current?.focus();
    } catch { setError('Chưa tạo được đoạn chat mới. Vui lòng thử lại.'); }
    finally { setLoading(false); }
  };

  const sourceClick = useCallback((source: MessageSource) => {
    const destination = sourceDestination(source);
    if (!destination) return;
    if ('url' in destination) { window.open(destination.url, '_blank', 'noopener,noreferrer'); return; }
    if ('path' in destination) { router.push(destination.path); return; }
    if (destination.lessonId === agent?.snapshot().lesson_id && destination.seconds !== undefined) {
      const seek = (window as unknown as Record<string, unknown>)[`seekVideo_${destination.lessonId}`];
      if (typeof seek === 'function') { if (seek(destination.seconds) !== false) return; }
    }
    void api.get(`/agent/lessons/${encodeURIComponent(destination.lessonId)}/destination`).then(({data}) => {
      const params = new URLSearchParams({lesson_id: data.lesson_id});
      if (destination.seconds !== undefined) params.set('source_time', String(destination.seconds));
      router.push(`/learning/${encodeURIComponent(data.course_slug)}?${params}`);
    }).catch(() => setError('Chưa mở được bài học nguồn hoặc quyền truy cập đã thay đổi.'));
  }, [agent, router, setError]);

  const seekActiveVideo = useCallback((targetLessonId: string, seconds: number) => {
    const seek = (window as unknown as Record<string, unknown>)[`seekVideo_${targetLessonId}`];
    if (typeof seek === 'function') {
      seek(seconds);
    }
  }, []);

  const submitMessage = async (text = store.getState().draft) => {
    if (!agent || store.getState().sending || store.getState().loading || agent.busy || dictating || voice?.active || !attachments.ready) return false;
    const candidate = text.trim() || (attachments.images.length ? 'Bạn hãy xem và giải thích ảnh này.' : '');
    if (!candidate) return false;
    setSending(true);
    setError('');
    if (store.getState().draft === text) setDraft('');
    const id = safeUUID();
    const images = attachments.images;
    setMessages(previous => [...previous,
      {id: safeUUID(), role: 'user', content: candidate, images, timestamp: new Date()},
      {id, role: 'assistant', content: '', timestamp: new Date(), isStreaming: true}]);
    try {
      const response = await agent.send(candidate, threadId, delta => {
        setMessages(previous => previous.map(item => item.id === id ? {...item, content: item.content + delta} : item));
      }, undefined, images);
      setThreadId(response.thread_id);
      setMessages(previous => previous.map(item => item.id === id ? {...item, id: response.id,
        content: response.content, sources: response.sources, isStreaming: false, timestamp: new Date(response.created_at)} : item));
      attachments.clear();
      return true;
    } catch (cause) {
      if (!store.getState().draft) setDraft(candidate);
      const stopped = cause instanceof DOMException && cause.name === 'AbortError';
      setError(stopped ? 'Đã dừng trả lời. Bạn có thể sửa bản nháp rồi gửi lại.' : cause instanceof Error ? cause.message : 'Chưa trả lời được. Vui lòng thử lại.');
      setMessages(previous => previous.map(item => item.id === id ? {...item, isStreaming: false,
        content: item.content || (stopped ? 'Đã dừng.' : 'Yêu cầu chưa hoàn tất.')} : item));
      return false;
    } finally { setSending(false); }
  };

  const startVoice = async () => {
    if (attachments.images.length && !(await submitMessage())) return;
    try { await voice?.open({lessonTitle: 'Mây Mây', onSourceClick: sourceClick,
      onClose: () => { void load(undefined, true).catch(() => setError('Chưa tải được bản chữ cuộc gọi.')); }}); }
    catch { setError('Chưa mở được cuộc gọi. Vui lòng thử lại.'); }
  };

  return <div className="relative flex h-full min-h-0 overflow-hidden bg-surface">
    <aside className={`${historyOpen ? 'absolute inset-y-0 left-0 z-30 flex w-72 max-w-[85%] bg-surface shadow-[12px_0_32px_-12px_rgba(53,111,167,0.28)]' : fullPage ? 'hidden md:flex md:w-64 lg:w-72 bg-surface' : 'hidden'} shrink-0 flex-col border-r border-border`}>
      <ConversationHistory activeId={threadId} refresh={`${threadId}-${messages.length}`} disabled={blocked} showClose={!fullPage || historyOpen} onSelect={id => void selectChat(id)} onNew={() => void newChat()} onClose={() => setHistoryOpen(false)} />
    </aside>
    {historyOpen && <button type="button" aria-label="Đóng bảng lịch sử" className="absolute inset-0 z-20 bg-foreground/25 backdrop-blur-[2px]" onClick={() => setHistoryOpen(false)} />}
    <div data-agent-private className="relative flex h-full min-w-0 min-h-0 flex-1 flex-col bg-surface"
    onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
    onDrop={event => { const files = Array.from(event.dataTransfer.files); if (files.length) {
      event.preventDefault(); if (!sending && !dictating && !voice?.active) void attachments.add(files);
    } }}>
    <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <Button size="icon" variant="ghost" aria-label="Mở lịch sử trò chuyện" onClick={() => setHistoryOpen(value => !value)} className={fullPage ? 'md:hidden' : ''}><History size={18} animated={false} /></Button>
        <div className="min-w-0">
        <Button size="sm" variant="pastel" onClick={() => void newChat()} disabled={sending || agent?.busy || loading || dictating || voice?.active}
          leftIcon={<SquarePen animated={false} size="1em" />}>Đoạn chat mới</Button>
        <p className="mt-1 truncate text-xs text-muted-foreground">{lessonId ? 'Đang đồng hành cùng bài học hiện tại' : 'Hỏi đáp và tư vấn học tập'}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button size="icon" variant="ghost" onClick={() => void startVoice()} disabled={agent?.busy || dictating || !attachments.ready}
          aria-label={voice?.active ? 'Mở lại cuộc gọi' : 'Trò chuyện bằng giọng nói'}><Mic animated={false} size="1em" /></Button>
        <AssistantSettings />
      </div>
    </header>
    <LiveContextBar disabled={blocked} onQuickPrompt={prompt => void submitMessage(prompt)} onSeekVideo={seekActiveVideo} />
    <AgentStatus />
    {error && <Alert variant="warning" className="mx-3 mt-2 text-xs">{error}
      <Button size="sm" variant="ghost" disabled={sending || loading} onClick={() => void load(undefined, true).then(() => setError('')).catch(() => undefined)}>Tải lại lịch sử</Button>
    </Alert>}
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-6 sm:px-6 lg:px-10" aria-label="Hội thoại Mây Mây">
      {before && <div className="flex justify-center"><Button variant="outline" size="sm" disabled={loading || sending}
        onClick={() => void load(before).catch(() => setError('Chưa tải được tin nhắn cũ.'))}>Xem tin nhắn trước</Button></div>}
      {loading && !messages.length && <p role="status" className="py-10 text-center text-sm text-muted-foreground">Đang tải hội thoại…</p>}
      {!loading && !messages.length && <div className="mx-auto flex max-w-lg flex-col items-center gap-4 py-10 text-center">
        <span className="rounded-2xl bg-primary-light p-3 text-primary"><Bot animated={false} className="h-5 w-5" /></span>
        <h2 className="font-display text-2xl font-semibold text-foreground">Hôm nay, mình cùng học gì?</h2>
        <p className="text-xs text-muted-foreground">Hỏi bài, gửi ảnh bài tập hoặc tìm hiểu khóa học.</p>
        <div className="mt-3 grid w-full gap-2">{SUGGESTIONS.filter((_, index) => lessonId || index > 0).map(prompt => <button key={prompt}
          type="button" disabled={sending || agent?.busy} onClick={() => void submitMessage(prompt)}
          className="flex w-full items-center gap-2 rounded-xl border border-border px-3 py-2 text-left text-sm text-foreground transition-colors hover:bg-primary-light disabled:opacity-50">
          <BookOpen animated={false} className="h-4 w-4 shrink-0 text-primary" />{prompt}</button>)}</div>
      </div>}
      {messages.map(message => <MessageBubble key={message.id} message={message} onSourceClick={sourceClick} onActionPrompt={prompt => void submitMessage(prompt)} currentLessonId={lessonId} />)}
      <div ref={end} />
    </div>
    <ChatImagePreviews attachments={attachments} />
    <form className="shrink-0 border-t border-border bg-surface px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2"
      onSubmit={event => { event.preventDefault(); void submitMessage(); }}
      onPaste={event => { const files = Array.from(event.clipboardData.files); if (files.length && !sending && !dictating && !voice?.active) {
        event.preventDefault(); void attachments.add(files);
      } }}>
      <div className="flex items-end gap-1 rounded-2xl border border-border bg-background p-1.5 focus-within:border-primary">
        <ChatImageAttachments attachments={attachments} disabled={sending || dictating || voice?.active} />
        <DictationButton disabled={sending || voice?.active} onBusyChange={setDictating}
          getValue={() => store.getState().draft} onValueChange={setDraft} />
        <textarea ref={input} aria-label="Nhắn Mây Mây" placeholder={sending ? 'Soạn câu hỏi tiếp theo…' : 'Nhắn cho Mây Mây…'}
          value={draft} onChange={event => setDraft(event.target.value)} rows={2} maxLength={12000} readOnly={dictating}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault(); void submitMessage();
          } }}
          className="min-h-11 min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none" />
        <Button type="submit" size="icon" disabled={sending || agent?.busy || loading || dictating || voice?.active || !attachments.ready || (!draft.trim() && !attachments.images.length)}
          aria-label="Gửi tin nhắn"><Send animated={false} size="1em" /></Button>
      </div>
    </form>
  </div></div>;
}
