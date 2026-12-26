import { create } from 'zustand';
import type { Session, User } from '@supabase/supabase-js';
import {
  appleSignInAvailable,
  getSession,
  onAuthStateChange,
  resolveAppleSignInAvailable,
  signInWithApple,
  signOut as authSignOut,
} from '@/lib/auth';
import { isSupabaseConfigured } from '@/lib/supabase';
import {
  createHousehold as createNamedHousehold,
  disconnectCloudSync,
  joinHouseholdByInviteCode,
  resolveExistingHousehold,
  syncHouseholdData,
  type SyncResult,
} from '@/lib/sync';
import { getSyncState } from '@/db/syncState';

type AuthState = {
  configured: boolean;
  appleAvailable: boolean;
  session: Session | null;
  user: User | null;
  householdId: string | null;
  inviteCode: string | null;
  householdName: string | null;
  lastSyncedAt: string | null;
  isReady: boolean;
  isSigningIn: boolean;
  isSyncing: boolean;
  lastSyncError: string | null;

  initializeAuth: () => Promise<void>;
  signInApple: () => Promise<{ ok: boolean; error?: string }>;
  signOut: () => Promise<void>;
  createHousehold: (name: string) => Promise<{ ok: boolean; error?: string }>;
  syncNow: (opts?: { silent?: boolean }) => Promise<SyncResult>;
  joinWithCode: (code: string) => Promise<{ ok: boolean; error?: string }>;
  refreshSyncMeta: () => Promise<void>;
  deleteAccount: () => Promise<{ ok: boolean; error?: string }>;
};

let unsubAuth: (() => void) | null = null;

export const useAuthStore = create<AuthState>((set, get) => ({
  configured: isSupabaseConfigured(),
  appleAvailable: appleSignInAvailable(),
  session: null,
  user: null,
  householdId: null,
  inviteCode: null,
  householdName: null,
  lastSyncedAt: null,
  isReady: false,
  isSigningIn: false,
  isSyncing: false,
  lastSyncError: null,

  initializeAuth: async () => {
    if (unsubAuth) {
      unsubAuth();
      unsubAuth = null;
    }

    const configured = isSupabaseConfigured();
    const appleAvailable = await resolveAppleSignInAvailable();
    set({ configured, appleAvailable });

    if (!configured) {
      set({ isReady: true, session: null, user: null });
      return;
    }

    const session = await getSession();
    set({
      session,
      user: session?.user ?? null,
      isReady: true,
    });

    if (session) {
      await resolveExistingHousehold();
      await get().refreshSyncMeta();
    }

    unsubAuth = onAuthStateChange(async (next) => {
      set({ session: next, user: next?.user ?? null });
      if (next) {
        await resolveExistingHousehold();
        await get().refreshSyncMeta();
      } else {
        set({
          householdId: null,
          inviteCode: null,
          householdName: null,
          lastSyncedAt: null,
        });
      }
    });
  },

  refreshSyncMeta: async () => {
    const meta = await getSyncState();
    set({
      householdId: meta.householdId,
      inviteCode: meta.inviteCode,
      householdName: meta.householdName,
      lastSyncedAt: meta.lastSyncedAt,
    });
    try {
      const { publishWidgetBridge } = await import('@/lib/widgetBridge');
      await publishWidgetBridge();
    } catch {
      // ignore — native bridge may be unavailable in tests / Android
    }
  },

  signInApple: async () => {
    set({ isSigningIn: true, lastSyncError: null });
    try {
      const result = await signInWithApple();
      if ('error' in result) {
        if (result.error === 'canceled') {
          return { ok: false, error: 'canceled' };
        }
        set({ lastSyncError: result.error });
        return { ok: false, error: result.error };
      }
      set({ user: result.user });

      // Restore membership if this Apple ID already belongs to a household.
      // Do not auto-create — user chooses Create (with a name) or Join.
      const existing = await resolveExistingHousehold();
      if (existing && 'error' in existing) {
        set({ lastSyncError: existing.error });
      }
      await get().refreshSyncMeta();

      if (existing && !('error' in existing)) {
        const sync = await syncHouseholdData();
        if (!sync.ok) {
          set({ lastSyncError: sync.error ?? 'Sync failed after sign-in.' });
        }
        await get().refreshSyncMeta();
      }

      return { ok: true };
    } finally {
      set({ isSigningIn: false });
    }
  },

  signOut: async () => {
    const { unregisterHouseholdPushToken } = await import('@/lib/householdPush');
    await unregisterHouseholdPushToken();
    await authSignOut();
    await disconnectCloudSync();
    set({
      session: null,
      user: null,
      householdId: null,
      inviteCode: null,
      householdName: null,
      lastSyncedAt: null,
      lastSyncError: null,
    });
  },

  createHousehold: async (name) => {
    set({ isSyncing: true, lastSyncError: null });
    try {
      const created = await createNamedHousehold(name);
      if ('error' in created) {
        set({ lastSyncError: created.error });
        return { ok: false, error: created.error };
      }
      await get().refreshSyncMeta();
      return { ok: true };
    } finally {
      set({ isSyncing: false });
    }
  },

  syncNow: async (opts) => {
    const silent = opts?.silent === true;
    if (!silent) set({ isSyncing: true, lastSyncError: null });
    try {
      const result = await syncHouseholdData();
      if (!result.ok) {
        set({ lastSyncError: result.error ?? 'Sync failed.' });
      } else {
        set({ lastSyncError: null });
        await get().refreshSyncMeta();
        if ((result.pushed ?? 0) > 0) {
          const { notifyHouseholdChanged } = await import('@/lib/householdPush');
          void notifyHouseholdChanged(result.householdId);
        }
      }
      return result;
    } finally {
      if (!silent) set({ isSyncing: false });
    }
  },

  joinWithCode: async (code) => {
    set({ isSyncing: true, lastSyncError: null });
    try {
      const joined = await joinHouseholdByInviteCode(code);
      if ('error' in joined) {
        set({ lastSyncError: joined.error });
        return { ok: false, error: joined.error };
      }
      // Persist membership in UI even if the following sync fails.
      await get().refreshSyncMeta();
      const sync = await syncHouseholdData();
      if (!sync.ok) {
        const msg = sync.error ?? 'Joined but sync failed.';
        set({ lastSyncError: msg });
        return { ok: false, error: msg };
      }
      await get().refreshSyncMeta();
      if ((sync.pushed ?? 0) > 0) {
        const { notifyHouseholdChanged } = await import('@/lib/householdPush');
        void notifyHouseholdChanged(sync.householdId);
      }
      return { ok: true };
    } finally {
      set({ isSyncing: false });
    }
  },

  deleteAccount: async () => {
    set({ isSyncing: true, lastSyncError: null });
    try {
      const { deleteCloudAccountAndWipeLocal } = await import('@/lib/deleteAccount');
      const result = await deleteCloudAccountAndWipeLocal();
      if (!result.ok) {
        set({ lastSyncError: result.error });
        return { ok: false, error: result.error };
      }
      set({
        session: null,
        user: null,
        householdId: null,
        inviteCode: null,
        householdName: null,
        lastSyncedAt: null,
        lastSyncError: null,
      });
      const { useAppStore } = await import('@/store/useAppStore');
      useAppStore.setState({
        babies: [],
        activeBabyId: null,
        events: [],
        sleepPauses: [],
        feedings: [],
        diapers: [],
        baths: [],
        wakes: [],
        dayContextTags: [],
        dailyChores: [],
        completedChoreIdsToday: [],
        prediction: null,
        onboardingCompleted: true,
      });
      return { ok: true };
    } finally {
      set({ isSyncing: false });
    }
  },
}));
