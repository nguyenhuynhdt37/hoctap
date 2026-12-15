'use client';
import { createContext, useContext, useState } from 'react';
import { useStore } from 'zustand';
import { createConversationStore } from './conversation-store';
import { useChatImages } from './chat-images';

const Context = createContext<{ store: ReturnType<typeof createConversationStore>; attachments: ReturnType<typeof useChatImages> } | null>(null);
export function AssistantConversationProvider({ children }: { children: React.ReactNode }) {
  const [store] = useState(createConversationStore);
  const attachments = useChatImages();
  return <Context.Provider value={{store, attachments}}>{children}</Context.Provider>;
}
export function useAssistantConversation() {
  const value = useContext(Context);
  if (!value) throw new Error('Thiếu phiên hội thoại Mây Mây.');
  return { ...useStore(value.store), store: value.store, attachments: value.attachments };
}
