import { createStore } from 'zustand/vanilla';
import type { TutorMessage } from '@/types/user/tutor-chat';
import type { SetStateAction } from 'react';

export interface ConversationState {
  messages: TutorMessage[];
  threadId?: string;
  before: string | null;
  draft: string;
  error: string;
  loading: boolean;
  sending: boolean;
  initialized: boolean;
  setMessages: (value: SetStateAction<TutorMessage[]>) => void;
  setThreadId: (value: string | undefined) => void;
  setBefore: (value: string | null) => void;
  setDraft: (value: string) => void;
  setError: (value: string) => void;
  setLoading: (value: boolean) => void;
  setSending: (value: boolean) => void;
  setInitialized: (value: boolean) => void;
  resetThread: (id: string) => void;
}

/** One instance per signed-in account provider; it never persists credentials or messages to disk. */
export function createConversationStore() {
  return createStore<ConversationState>((set) => ({
    messages: [], before: null, draft: '', error: '', loading: false, sending: false, initialized: false,
    setMessages: value => set(state => ({ messages: typeof value === 'function' ? value(state.messages) : value })),
    setThreadId: threadId => set({threadId}), setBefore: before => set({before}),
    setDraft: draft => set({draft}), setError: error => set({error}),
    setLoading: loading => set({loading}), setSending: sending => set({sending}),
    setInitialized: initialized => set({initialized}),
    resetThread: threadId => set({threadId, messages: [], before: null, draft: '', error: '', initialized: true}),
  }));
}
