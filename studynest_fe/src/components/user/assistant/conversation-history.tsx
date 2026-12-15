'use client';
import { useEffect, useState } from 'react';
import { MessageSquare, Plus, Search, X } from 'pulsoicon-react';
import api from '@/lib/utils/fetcher/client/axios';
import { Button } from '@/components/ui/button';
interface Conversation { id: string; title: string; updated_at: string }
export function ConversationHistory({activeId, refresh, disabled, onSelect, onNew, onClose, showClose = true}: {
  activeId?: string; refresh: string; disabled: boolean;
  onSelect: (id: string) => void; onNew: () => void; onClose: () => void; showClose?: boolean;
}) {
  const [items, setItems] = useState<Conversation[]>([]);
  const [before, setBefore] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (disabled) return;
    const abort = new AbortController();
    setPending(true);
    void api.get('/agent/conversations', {signal: abort.signal}).then(({data}) => {
      setItems(data.items); setBefore(data.before); setError(false);
    }).catch(() => { if (!abort.signal.aborted) setError(true); })
      .finally(() => { if (!abort.signal.aborted) setPending(false); });
    return () => abort.abort();
  }, [refresh, disabled, retry]);
  const more = async () => {
    if (!before || pending) return;
    setPending(true);
    try {
      const {data} = await api.get('/agent/conversations', {params:{before}});
      setItems(old => [...old, ...data.items.filter((item: Conversation) => !old.some(existing => existing.id === item.id))]);
      setBefore(data.before); setError(false);
    } catch { setError(true); } finally { setPending(false); }
  };
  return <nav aria-label="Lịch sử trò chuyện" className="flex h-full flex-col bg-surface text-foreground">
    <div className="border-b border-border bg-primary-light/60 px-3.5 py-3">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">Cuộc trò chuyện</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Tiếp tục từ nơi bạn dừng lại</p>
        </div>
        {showClose && (
          <Button variant="ghost" size="icon" aria-label="Đóng lịch sử" onClick={onClose} className="h-7 w-7 shrink-0 rounded-lg">
            <X size={16} animated={false} />
          </Button>
        )}
      </div>
      <Button onClick={onNew} disabled={disabled} variant="primary" size="sm" className="mb-2.5 w-full justify-start gap-2">
        <Plus size={15} animated={false} />Đoạn chat mới
      </Button>
      <label className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-muted-foreground focus-within:border-primary">
        <Search size={14} animated={false} aria-hidden="true" />
        <input aria-label="Tìm đoạn chat đã tải" value={query} onChange={event => setQuery(event.target.value)} placeholder="Tìm cuộc trò chuyện" className="w-full min-w-0 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none" />
      </label>
    </div>
    <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto bg-surface p-3">
      <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Gần đây</p>
      {items.filter(item => item.title.toLocaleLowerCase('vi').includes(query.toLocaleLowerCase('vi'))).map(item => <button key={item.id} disabled={disabled} onClick={() => onSelect(item.id)} aria-current={item.id === activeId ? 'page' : undefined}
        className={`flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors disabled:opacity-50 ${item.id === activeId ? 'bg-primary-light text-primary ring-1 ring-primary-pastel' : 'bg-surface text-foreground hover:bg-background'}`}>
        <MessageSquare size={15} animated={false} className="mt-0.5 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium">{item.title}</span>
          <time className="mt-1 block text-[10px] text-muted-foreground">{new Date(item.updated_at).toLocaleDateString('vi-VN')}</time>
        </span>
      </button>)}
      {!pending && !items.length && !error && <p className="px-2 py-2 text-xs text-muted-foreground">Các đoạn chat của bạn sẽ xuất hiện ở đây.</p>}
      {pending && <p role="status" className="px-2 py-3 text-xs text-muted-foreground">Đang tải lịch sử…</p>}
      {error && <Button variant="ghost" size="sm" onClick={() => setRetry(value => value + 1)}>Chưa tải được. Thử lại</Button>}
      {before && <Button variant="ghost" size="sm" disabled={pending || disabled} onClick={() => void more()} className="w-full">Xem thêm đoạn chat</Button>}
    </div>
    <p className="shrink-0 border-t border-border bg-surface px-4 py-2.5 text-[11px] leading-relaxed text-muted-foreground">Hội thoại được lưu theo tài khoản của bạn.</p>
  </nav>;
}
