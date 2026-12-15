'use client';

import { safeUUID } from "@/lib/utils/uuid";
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import api, { authedFetch } from '@/lib/utils/fetcher/client/axios';
import type { UploadedImage, MessageResponse } from '@/types/user/tutor-chat';
import { ActionRegistry } from './action-registry';
import { consumeAgentEvents } from './agent-client';
import { admitRun } from '../../assistant/run-admission';
import type { ActionRequest, AgentEvent, ScreenContextSnapshot } from './contracts';

export class AgentUnavailableError extends Error {}
export type SnapshotReader = () => Partial<ScreenContextSnapshot>;
type RegisterAction = ActionRegistry['register'];
interface AgentContextValue {
  registry: ActionRegistry;
  registerSnapshot: (key: string, reader: SnapshotReader) => () => void;
  changed: () => void;
  snapshot: () => ScreenContextSnapshot;
  send: (message: string, threadId: string | undefined, onDelta: (text: string) => void, onActivity?: (event: AgentEvent) => void, images?: UploadedImage[]) => Promise<MessageResponse>;
  stop: () => Promise<void>;
  status: string;
  busy: boolean;
  sessionId?: string;
  currentLessonId?: string;
  prepareSession: () => Promise<string>;
  handleEvent: (event: AgentEvent, signal?: AbortSignal) => Promise<void>;
}
const Context = createContext<AgentContextValue | null>(null);
export function useLearningAgent() { return useContext(Context); }

export function LearningAgentProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const pageId = useRef('');
  const revision = useRef(0);
  const knownLesson = useRef<string | undefined>(undefined);
  const readers = useRef(new Map<string, SnapshotReader>());
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [currentLessonId, setCurrentLessonId] = useState<string>();
  const seenEvents = useRef(new Set<string>());
  const [sessionId, setSessionId] = useState<string>();
  const session = useRef<string | undefined>(undefined);
  const sessionPromise = useRef<Promise<string> | null>(null);
  const run = useRef<string | undefined>(undefined);
  const controller = useRef<AbortController | null>(null);
  const contextSync = useRef<Promise<unknown>>(Promise.resolve());
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSyncedRevision = useRef(-1);
  const snapshot = useCallback((): ScreenContextSnapshot => {
    if (!pageId.current) pageId.current = safeUUID();
    return { schema_version: 1, page_instance_id: pageId.current, revision: revision.current,
      captured_at: new Date().toISOString(), route: window.location.pathname,
      ...Object.assign({}, ...[...readers.current.values()].map(read => read())),
    };
  }, []);
  const registryRef = useRef<ActionRegistry | null>(null);
  if (!registryRef.current) registryRef.current = new ActionRegistry(snapshot);
  const registry = registryRef.current;
  const flushContext = useCallback(() => {
    if (syncTimer.current) { clearTimeout(syncTimer.current); syncTimer.current = null; }
    if (!session.current) return Promise.resolve();
    const captured = { ...snapshot(), capabilities: registry.capabilities() };
    const id = session.current;
    const sync = contextSync.current.catch(() => undefined).then(async () => {
      if (captured.revision <= lastSyncedRevision.current) return;
      await api.put(`/agent/sessions/${id}/context`, captured);
      lastSyncedRevision.current = captured.revision;
    });
    contextSync.current = sync;
    return sync;
  }, [registry, snapshot]);
  const changed = useCallback(() => {
    revision.current += 1;
    const lesson = snapshot().lesson_id;
    setCurrentLessonId(lesson);
    if (knownLesson.current && knownLesson.current !== lesson && run.current) {
      const activeRun = run.current; registry.cancel(); controller.current?.abort();
      void api.post(`/agent/runs/${activeRun}/cancel`, {}).catch(() => undefined);
      setBusy(false); setStatus('Đã dừng câu hỏi vì bạn chuyển bài học.');
    }
    knownLesson.current = lesson;
    if (session.current) {
      if (syncTimer.current) clearTimeout(syncTimer.current);
      syncTimer.current = setTimeout(() => { void flushContext().catch(() => undefined); }, 180);
    }
  }, [snapshot, registry, flushContext]);
  useEffect(() => { changed(); }, [pathname, changed]);
  const registerSnapshot = useCallback((key: string, reader: SnapshotReader) => {
    readers.current.set(key, reader);
    return () => { if (readers.current.get(key) === reader) readers.current.delete(key); };
  }, []);
  const ensureSession = useCallback(async () => {
    if (session.current) return session.current;
    if (!sessionPromise.current) sessionPromise.current = (async () => {
      const screen = snapshot();
      const response = await api.post<{ id: string }>('/agent/sessions', {
        page_instance_id: screen.page_instance_id, route: screen.route, course_id: screen.course_id,
        lesson_id: screen.lesson_id, capabilities: registry.capabilities(),
      }).catch(error => {
        if ([404, 503].includes(error?.response?.status)) throw new AgentUnavailableError('Trợ lý hiện chưa sẵn sàng. Bạn có thể thử lại sau.');
        throw error;
      });
      session.current = response.data.id; setSessionId(response.data.id); return response.data.id;
    })().finally(() => { sessionPromise.current = null; });
    return sessionPromise.current;
  }, [registry, snapshot]);
  const prepareSession = useCallback(async () => {
    const id = await ensureSession(); revision.current += 1;
    await flushContext();
    return id;
  }, [ensureSession, flushContext]);
  const handleEvent = useCallback(async (event: AgentEvent, signal?: AbortSignal) => {
    if (event.schema_version !== 1 || typeof event.run_id !== 'string' || !Number.isInteger(event.sequence)) return;
    const key = `${event.run_id}:${event.sequence}`;
    if (seenEvents.current.has(key)) return;
    seenEvents.current.add(key);
    if (seenEvents.current.size > 512) seenEvents.current.delete(seenEvents.current.values().next().value!);
    const payload = event.payload;
    if (event.type === 'run.started') { run.current = event.run_id; setBusy(true); setStatus('Đang chuẩn bị trả lời…'); }
    if (event.type === 'tool.started') setStatus('Đang tìm thông tin liên quan…');
    if (event.type === 'message.delta') setStatus('Đang trả lời…');
    if (event.type === 'ui.action_requested') {
      const request = payload as unknown as ActionRequest;
      const receipt = await registry.dispatch(request, signal);
      if (syncTimer.current) await flushContext(); else await contextSync.current.catch(() => undefined);
      await api.post(`/agent/runs/${event.run_id}/actions/${request.action_id}/receipt`, receipt, { signal });
    }
    if (event.type === 'memory.proposed' || event.type === 'memory.saved') window.dispatchEvent(new CustomEvent('maymay:memory-proposed'));
    if (['run.completed', 'run.partially_completed', 'run.cancelled', 'run.failed', 'run.expired'].includes(event.type)) {
      setBusy(false);
      if (run.current === event.run_id) run.current = undefined;
      setStatus(event.type === 'run.completed' ? 'Đã trả lời.' : event.type === 'run.partially_completed' ? 'Đã hoàn tất một phần.' : event.type === 'run.cancelled' ? 'Đã dừng yêu cầu.' : 'Mây Mây chưa hoàn tất yêu cầu.');
    }
  }, [registry, flushContext]);
  const stop = useCallback(async () => {
    registry.cancel();
    const id = run.current;
    if (id) await api.post(`/agent/runs/${id}/cancel`, {}).catch(() => undefined);
    controller.current?.abort(); setBusy(false); setStatus('Đã dừng trả lời.');
  }, [registry]);
  useEffect(() => () => {
    registry.cancel(); controller.current?.abort();
    if (syncTimer.current) clearTimeout(syncTimer.current);
    if (run.current) void authedFetch(`/api/agent/runs/${run.current}/cancel`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => undefined);
  }, [registry]);
  const send = useCallback(async (message: string, threadId: string | undefined, onDelta: (text: string) => void, onActivity?: (event: AgentEvent) => void, images?: UploadedImage[]) => {
    if (run.current) throw new Error('Mây Mây đang xử lý một yêu cầu khác.');
    setBusy(true); setStatus('Đang chuẩn bị trả lời…');
    const abort = new AbortController(); controller.current = abort;
    let final: MessageResponse | undefined;
    let content = '';
    const activity: AgentEvent[] = [];
    try {
      const id = await prepareSession();
      const response = {data: await admitRun(async () => {
        const admitted = await api.post<{ id: string }>('/agent/runs', { session_id: id, thread_id: threadId, message, images: images?.map(({url,file_size,mime_type,ocr_text})=>({url,file_size,mime_type,ocr_text})), idempotency_key: safeUUID() });
        return admitted.data;
      }, runId => api.post(`/agent/runs/${runId}/cancel`, {}), abort.signal)};
      run.current = response.data.id;
      await consumeAgentEvents(response.data.id, async event => {
        const payload = event.payload;
        onActivity?.(event);
        if (event.type === 'message.delta' && typeof payload.delta === 'string') { content += payload.delta; onDelta(payload.delta); }
        await handleEvent(event, abort.signal);
        if (event.type === 'run.completed' || event.type === 'run.partially_completed') {
          final = (payload.message || payload.assistant_message || payload.result) as MessageResponse | undefined;
          setStatus(event.type === 'run.completed' ? 'Đã trả lời.' : 'Đã hoàn tất một phần.');
        }
        if (event.type === 'run.failed' || event.type === 'run.expired') throw new Error(String(payload.message || payload.error || 'Mây Mây chưa hoàn tất yêu cầu.'));
        if (event.type === 'run.cancelled') throw new DOMException('Đã hủy', 'AbortError');
      }, abort.signal);
      if (!final || typeof final.content !== 'string') {
        const result = await api.get(`/agent/runs/${response.data.id}`);
        final = result.data.message || result.data.assistant_message || result.data.response?.message || result.data.response;
      }
      if (!final || typeof final.content !== 'string') throw new Error(content ? 'Phản hồi chưa được xác nhận lưu. Hãy kiểm tra lịch sử.' : 'Mây Mây chưa trả về kết quả đã xác minh.');
      return { ...final, activity };
    } catch (error) {
      if (error instanceof AgentUnavailableError) setStatus('');
      else if (run.current) {
        const activeRun = run.current;
        const recovered = await api.get(`/agent/runs/${activeRun}`).catch(() => null);
        const recoveredMessage = recovered?.data.message || recovered?.data.response?.message || recovered?.data.response;
        if (['completed', 'partially_completed'].includes(recovered?.data.state) && typeof recoveredMessage?.content === 'string') return { ...recoveredMessage, activity } as MessageResponse;
        registry.cancel();
        await api.post(`/agent/runs/${activeRun}/cancel`, {}).catch(() => undefined);
        setStatus('Đã dừng yêu cầu chưa hoàn tất. Hãy kiểm tra lịch sử và trạng thái bài học.');
      }
      throw error;
    } finally { run.current = undefined; controller.current = null; setBusy(false); }
  }, [prepareSession, handleEvent, registry, snapshot]);
  return <Context.Provider value={{ registry, registerSnapshot, changed, snapshot, send, stop,
    status, busy, sessionId, currentLessonId, prepareSession, handleEvent }}>{children}</Context.Provider>;
}

/** Handlers read current refs so registration never captures an obsolete editor buffer. */
export function useAgentAction(name: string, definition: Parameters<RegisterAction>[1]) {
  const agent = useLearningAgent();
  const current = useRef(definition); current.current = definition;
  useEffect(() => agent?.registry.register(name, {
    execute: (args, signal) => current.current.execute(args, signal), verify: result => current.current.verify(result),
    mutation: definition.mutation, timeout: definition.timeout,
  }), [agent?.registry, name, definition.mutation, definition.timeout]);
}
export function useAgentSnapshot(key: string, reader: SnapshotReader) {
  const agent = useLearningAgent(); const current = useRef(reader); current.current = reader;
  useEffect(() => agent?.registerSnapshot(key, () => current.current()), [agent?.registerSnapshot, key]);
}
