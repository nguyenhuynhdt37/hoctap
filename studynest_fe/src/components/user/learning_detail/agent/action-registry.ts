import type { ActionReceipt, ActionRequest, ScreenContextSnapshot } from './contracts';

type ActionHandler = (args: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>;
interface Definition { execute: ActionHandler; verify: (result: unknown) => boolean; mutation?: boolean; timeout?: number }
const plainObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
export const stringArg = (args: Record<string, unknown>, key: string): string => {
  const value = args[key];
  if (typeof value !== 'string' || !value || value.length > 200) throw new Error(`Tham số ${key} không hợp lệ.`);
  return value;
};
/** Only registered callbacks execute; no selectors, script evaluation, or browser globals. */
export class ActionRegistry {
  private actions = new Map<string, Definition>();
  private receipts = new Map<string, { fingerprint: string; promise: Promise<ActionReceipt> }>();
  private pending = new Map<string, AbortController>();
  constructor(private snapshot: () => ScreenContextSnapshot) {}
  register(name: string, definition: Definition) {
    if (!['ui.get_state', 'video.get_state', 'editor.get_state', 'editor.read_file', 'editor.read_selection', 'quiz.get_state'].includes(name)) return () => {};
    this.actions.set(name, definition);
    return () => { if (this.actions.get(name) === definition) this.actions.delete(name); };
  }
  capabilities() { return [...this.actions.keys()].sort(); }
  cancel() { this.pending.forEach(c => c.abort()); }
  dispatch(request: ActionRequest, signal?: AbortSignal): Promise<ActionReceipt> {
    const existing = this.receipts.get(request.action_id);
    const fingerprint = JSON.stringify(request);
    if (existing) {
      if (existing.fingerprint !== fingerprint) return Promise.resolve({ page_instance_id: request.page_instance_id, context_revision: request.context_revision, lesson_id: request.lesson_id, status: 'failed', verified: false, error: 'Mã thao tác đã được dùng cho một yêu cầu khác.' });
      return existing.promise;
    }
    const task = this.execute(request, signal);
    this.receipts.set(request.action_id, { fingerprint, promise: task });
    // Keep bounded receipts for the page lifetime. Server also rejects duplicate mutations.
    if (this.receipts.size > 256) this.receipts.delete(this.receipts.keys().next().value!);
    return task;
  }
  private async execute(request: ActionRequest, signal?: AbortSignal): Promise<ActionReceipt> {
    const receipt = (status: ActionReceipt['status'], result?: unknown, error?: string): ActionReceipt => ({
      page_instance_id: request.page_instance_id, context_revision: request.context_revision, lesson_id: request.lesson_id,
      status, verified: status === 'completed', ...(result !== undefined ? { result } : {}), ...(error ? { error } : {}),
    });
    const current = this.snapshot();
    const revisionDelta = current.revision - request.context_revision;
    const currentLesson = current.lesson_id ?? null;
    const requestedLesson = request.lesson_id ?? null;
    if (
      current.page_instance_id !== request.page_instance_id ||
      revisionDelta < 0 ||
      (revisionDelta > 0 && Boolean(request.approval_id)) ||
      (requestedLesson !== null && currentLesson !== requestedLesson) ||
      !Number.isFinite(Date.parse(request.expires_at)) ||
      Date.parse(request.expires_at) <= Date.now()
    )
      return receipt('stale_context', undefined, 'Màn hình đã thay đổi hoặc lệnh hết hạn.');
    const definition = this.actions.get(request.name);
    if (!definition || !plainObject(request.arguments)) return receipt('failed', undefined, 'Thao tác không khả dụng trên màn hình này.');
    if (definition.mutation && !request.approval_id) return receipt('failed', undefined, 'Bản sửa cần được bạn xác nhận trước.');
    if (signal?.aborted) return receipt('cancelled');
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    this.pending.set(request.action_id, controller);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error('Thao tác quá thời gian.')); }, definition.timeout ?? 15000);
      });
      const result = await Promise.race([definition.execute(request.arguments, controller.signal), timeout]);
      if (controller.signal.aborted) return receipt('cancelled');
      if (!definition.verify(result)) return receipt('failed', result, 'Chưa xác minh được kết quả thao tác.');
      const completed = receipt('completed', result);
      if (request.name.startsWith('learning.') && plainObject(result) && typeof result.lesson_id === 'string') completed.lesson_id = result.lesson_id;
      return completed;
    } catch (error) {
      return receipt(controller.signal.aborted ? 'cancelled' : 'failed', undefined, error instanceof Error ? error.message : 'Không thực hiện được thao tác.');
    } finally {
      clearTimeout(timer); signal?.removeEventListener('abort', abort); this.pending.delete(request.action_id);
    }
  }
}
