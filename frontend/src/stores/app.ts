/**
 * 虹启智AI指挥中心 - 会话与消息状态 (Zustand)
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { create } from 'zustand';
import type { Session, Message } from '../types';
import { sessions as sessionApi } from '../services/api';

interface AppState {
  sessions: Session[];
  activeSessionId: string | null;
  messages: Message[];
  loading: boolean;
  messagesLoading: boolean;
  streaming: boolean;
  streamContent: string;
  reasoningContent: string;

  loadSessions: () => Promise<void>;
  selectSession: (id: string) => Promise<void>;
  newSession: (title?: string) => Promise<string>;
  closeSession: () => void;
  deleteSession: (id: string) => Promise<void>;
  clearMessages: (id: string) => Promise<void>;
  setStreaming: (v: boolean) => void;
  appendStream: (delta: string) => void;
  appendReasoning: (delta: string) => void;
  finalizeStream: () => void;
  reloadMessages: () => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
  sessions: [],
  activeSessionId: null,
  messages: [],
  loading: false,
  messagesLoading: false,
  streaming: false,
  streamContent: '',
  reasoningContent: '',

  async loadSessions() {
    set({ loading: true });
    try {
      const { sessions: list } = await sessionApi.list();
      set({ sessions: list, loading: false });
    } catch {
      set({ loading: false });
    }
  },

  async selectSession(id) {
    set({ activeSessionId: id, messages: [], messagesLoading: true, streamContent: '', reasoningContent: '' });
    try {
      const { messages } = await sessionApi.get(id);
      set({ messages, messagesLoading: false });
    } catch {
      set({ messagesLoading: false });
    }
  },

  async newSession(title) {
    const { sessionId } = await sessionApi.create({ title: title || '新会话' });
    set((s) => ({
      activeSessionId: sessionId,
      messages: [],
      streamContent: '',
      reasoningContent: '',
      sessions: [
        {
          id: sessionId,
          title: title || '新会话',
          model: 'Qwen/Qwen2.5-7B-Instruct',
          provider: 'siliconflow',
          isPinned: false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
        ...s.sessions,
      ],
    }));
    return sessionId;
  },

  closeSession() {
    set({ activeSessionId: null, messages: [], streamContent: '', reasoningContent: '' });
  },

  async deleteSession(id) {
    await sessionApi.remove(id);
    set((s) => ({
      sessions: s.sessions.filter((x) => x.id !== id),
      activeSessionId: s.activeSessionId === id ? null : s.activeSessionId,
      messages: s.activeSessionId === id ? [] : s.messages,
    }));
  },

  async clearMessages(id) {
    await sessionApi.clearMessages(id);
    set({ messages: [] });
  },

  setStreaming(v) {
    set({ streaming: v });
  },
  appendStream(delta) {
    set((s) => ({ streamContent: s.streamContent + delta }));
  },
  appendReasoning(delta) {
    set((s) => ({ reasoningContent: s.reasoningContent + delta }));
  },
  finalizeStream() {
    const { streamContent, reasoningContent } = get();
    if (streamContent) {
      const msg: Message = {
        id: `local-${Date.now()}`,
        role: 'assistant',
        content: streamContent,
        reasoning: reasoningContent || undefined,
        createdAt: Date.now(),
      };
      set((s) => ({ messages: [...s.messages, msg], streamContent: '', reasoningContent: '', streaming: false }));
    } else {
      set({ streamContent: '', reasoningContent: '', streaming: false });
    }
  },

  async reloadMessages() {
    const id = get().activeSessionId;
    if (!id) return;
    try {
      const { messages } = await sessionApi.get(id);
      set({ messages });
    } catch {
      /* ignore */
    }
  },
}));