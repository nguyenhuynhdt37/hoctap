'use client';
import { Button } from '@/components/ui/button';
import { useLearningAgent } from './agent-context';
export function AgentStatus() {
  const agent = useLearningAgent();
  if (!agent?.busy) return null;
  return <div className="mx-3 mt-2 flex items-center justify-between gap-2 rounded-xl bg-primary-light px-3 py-2">
    <p role="status" aria-live="polite" className="text-xs text-foreground">{agent.status || 'Đang chuẩn bị trả lời…'}</p>
    <Button variant="outline" size="sm" onClick={() => void agent.stop()}>Dừng</Button>
  </div>;
}
