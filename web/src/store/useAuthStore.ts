import { create } from 'zustand';
import { api, ApiError, type SessionUser } from '@/api/client';

type AuthStatus = 'checking' | 'signedOut' | 'signedIn';

interface AuthState {
  status: AuthStatus;
  user: SessionUser | null;
  /** Shown on the sign-in page, e.g. after a session expired. */
  notice: string | null;
  check: () => Promise<void>;
  /** Checks the credentials; throws ApiError with the server's message. */
  login: (email: string, password: string, remember: boolean) => Promise<SessionUser>;
  /** Opens the app — called once the sign-in success animation has played. */
  enter: (user: SessionUser) => void;
  logout: () => Promise<void>;
  expire: () => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  status: 'checking',
  user: null,
  notice: null,

  check: async () => {
    try {
      const { user } = await api.auth.me();
      set({ status: 'signedIn', user });
    } catch (err) {
      const offline = err instanceof ApiError && err.status === 0;
      set({
        status: 'signedOut',
        user: null,
        notice: offline ? 'The TraceLens server is not reachable right now.' : null,
      });
    }
  },

  login: async (email, password, remember) => (await api.auth.login(email, password, remember)).user,

  enter: (user) => set({ status: 'signedIn', user, notice: null }),

  logout: async () => {
    try {
      await api.auth.logout();
    } finally {
      // A full reload drops every cached record from memory.
      window.location.replace(window.location.pathname);
    }
  },

  expire: () => {
    if (get().status !== 'signedIn') return;
    set({ status: 'signedOut', user: null, notice: 'Your session has ended. Please sign in again.' });
  },
}));
