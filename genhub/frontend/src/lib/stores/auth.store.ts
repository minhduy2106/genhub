'use client';
import { create } from 'zustand';
import { API_URL, ApiError, apiFetch } from '@/lib/api';
import { closeCart, openCart } from '@/lib/stores/cart.store';

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  phone?: string;
  role: string;
  permissions: string[];
  store: { id: string; name: string; plan: string };
}

interface AuthState {
  user: AuthUser | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  isRehydrating: boolean;
  rehydrateError: string | null;
  setAuth: (user: AuthUser, token: string) => void;
  logout: () => Promise<void>;
  rehydrate: () => Promise<void>;
}

function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('accessToken');
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  accessToken: getStoredToken(),
  isAuthenticated: !!getStoredToken(),
  isRehydrating: false,
  rehydrateError: null,
  setAuth: (user, accessToken) => {
    openCart(user.id);
    set({ user, accessToken, isAuthenticated: true });
  },
  // Chỉ máy chủ xóa được cookie phiên. Nếu nó không trả lời mà vẫn báo đã đăng xuất,
  // lần mở sau sẽ tự đăng nhập lại người cũ, nên ném lỗi để người dùng thử lại.
  logout: async () => {
    const res = await fetch(`${API_URL}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
    });
    if (!res.ok) throw new Error('Logout failed');

    closeCart();
    localStorage.removeItem('accessToken');
    set({ user: null, accessToken: null, isAuthenticated: false });
  },
  rehydrate: async () => {
    set({ isRehydrating: true, rehydrateError: null });
    try {
      const user = await apiFetch<AuthUser>('/auth/me');
      openCart(user.id);
      set({
        user,
        accessToken: getStoredToken(),
        isAuthenticated: true,
        isRehydrating: false,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        localStorage.removeItem('accessToken');
        set({ user: null, accessToken: null, isAuthenticated: false, isRehydrating: false });
        return;
      }
      set({
        isRehydrating: false,
        rehydrateError: err instanceof Error ? err.message : 'Không thể tải phiên đăng nhập',
      });
    }
  },
}));
