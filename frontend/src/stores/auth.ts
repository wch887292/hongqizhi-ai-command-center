/**
 * 虹启智AI指挥中心 - 认证状态 (Zustand)
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
 */

import { create } from 'zustand';
import type { User } from '../types';
import { auth, getToken, setToken } from '../services/api';

interface AuthState {
  user: User | null;
  loading: boolean;
  error: string | null;
  initialize: () => Promise<void>;
  login: (username: string, password: string) => Promise<void>;
  register: (payload: { username: string; email?: string; password: string; displayName?: string }) => Promise<void>;
  logout: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  loading: false,
  error: null,

  async initialize() {
    if (!getToken()) {
      set({ user: null });
      return;
    }
    set({ loading: true, error: null });
    try {
      const { user } = await auth.me();
      set({ user, loading: false });
    } catch {
      setToken(null);
      set({ user: null, loading: false });
    }
  },

  async login(username, password) {
    set({ loading: true, error: null });
    try {
      const user = await auth.login({ username, password });
      set({ user, loading: false });
    } catch (e) {
      set({ loading: false, error: (e as Error).message });
      throw e;
    }
  },

  async register(payload) {
    set({ loading: true, error: null });
    try {
      const user = await auth.register(payload);
      set({ user, loading: false });
    } catch (e) {
      set({ loading: false, error: (e as Error).message });
      throw e;
    }
  },

  logout() {
    setToken(null);
    set({ user: null, error: null });
  },
}));