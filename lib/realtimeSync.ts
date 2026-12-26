/**
 * Subscribe to household Postgres changes, apply the changed row locally,
 * then refresh Home / widget. A quiet full pull still heals missed events.
 */
import { AppState, type AppStateStatus, type NativeEventSubscription } from 'react-native';
import type { RealtimeChannel, RealtimePostgresChangesPayload } from '@supabase/supabase-js';

import { scheduleHouseholdPullSync } from '@/lib/autoSync';
import { refreshHouseholdUiFromLocal } from '@/lib/householdUiRefresh';
import {
  HOUSEHOLD_REALTIME_TABLES,
  parseHouseholdRealtimePayload,
  type HouseholdRealtimeChange,
} from '@/lib/realtimePayload';
import { applyHouseholdRealtimeChange } from '@/lib/sync';
import { getSupabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/useAuthStore';

/** Coalesce bursty partner writes (start + pause rows, etc.) into one apply. */
const REALTIME_APPLY_COALESCE_MS = 80;
/** Full pull after live apply — heals missed events without blocking the UI. */
const REALTIME_HEAL_MS = 900;
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 15_000;

let channel: RealtimeChannel | null = null;
let subscribedHouseholdId: string | null = null;
let hooksInstalled = false;
let unsubAuth: (() => void) | null = null;
let appSub: NativeEventSubscription | null = null;
let applyTimer: ReturnType<typeof setTimeout> | null = null;
let healTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectDelayMs = RECONNECT_MIN_MS;
let subscribeGeneration = 0;
let pendingChanges: HouseholdRealtimeChange[] = [];
let pendingHeal = false;
let applyInFlight = false;

function clearTimer(timer: ReturnType<typeof setTimeout> | null): null {
  if (timer) clearTimeout(timer);
  return null;
}

function scheduleHealPull(delayMs: number): void {
  pendingHeal = true;
  healTimer = clearTimer(healTimer);
  healTimer = setTimeout(() => {
    healTimer = null;
    pendingHeal = false;
    scheduleHouseholdPullSync({ urgent: true });
  }, delayMs);
}

function enqueueRealtimeChange(table: string, payload: RealtimePostgresChangesPayload<Record<string, unknown>>): void {
  const parsed = parseHouseholdRealtimePayload(table, payload);
  if (!parsed.ok) {
    scheduleHealPull(0);
    return;
  }
  pendingChanges.push(parsed.change);
  applyTimer = clearTimer(applyTimer);
  applyTimer = setTimeout(() => {
    applyTimer = null;
    void flushRealtimeApplies();
  }, REALTIME_APPLY_COALESCE_MS);
}

async function flushRealtimeApplies(): Promise<void> {
  if (applyInFlight) {
    applyTimer = clearTimer(applyTimer);
    applyTimer = setTimeout(() => {
      applyTimer = null;
      void flushRealtimeApplies();
    }, REALTIME_APPLY_COALESCE_MS);
    return;
  }

  const batch = pendingChanges;
  pendingChanges = [];
  if (batch.length === 0) return;

  applyInFlight = true;
  let needsHeal = pendingHeal;
  let applied = 0;
  try {
    for (const change of batch) {
      const result = await applyHouseholdRealtimeChange(change);
      applied += result.applied;
      if (result.needsHeal) needsHeal = true;
    }
    if (applied > 0) {
      await refreshHouseholdUiFromLocal();
    }
  } catch {
    needsHeal = true;
  } finally {
    applyInFlight = false;
  }

  if (pendingChanges.length > 0) {
    void flushRealtimeApplies();
    return;
  }

  scheduleHealPull(needsHeal ? 0 : REALTIME_HEAL_MS);
}

function scheduleReconnect(): void {
  if (reconnectTimer) return;
  if (AppState.currentState === 'background') return;
  const { householdId, user, configured, isReady } = useAuthStore.getState();
  if (!isReady || !configured || !user || !householdId) return;

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void subscribeHousehold(householdId, { force: true });
  }, reconnectDelayMs);
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, RECONNECT_MAX_MS);
}

async function teardownChannel(): Promise<void> {
  subscribeGeneration += 1;
  reconnectTimer = clearTimer(reconnectTimer);
  const supabase = getSupabase();
  if (channel && supabase) {
    try {
      await supabase.removeChannel(channel);
    } catch {
      // ignore
    }
  }
  channel = null;
  subscribedHouseholdId = null;
}

async function ensureRealtimeAuth(): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) return;
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) {
      await supabase.realtime.setAuth(token);
    }
  } catch {
    // Older clients / offline — subscribe may still work via existing session.
  }
}

async function subscribeHousehold(
  householdId: string,
  opts?: { force?: boolean }
): Promise<void> {
  const supabase = getSupabase();
  const { user, configured } = useAuthStore.getState();
  if (!supabase || !configured || !user || !householdId) {
    await teardownChannel();
    return;
  }

  if (!opts?.force && subscribedHouseholdId === householdId && channel) {
    return;
  }

  await teardownChannel();
  await ensureRealtimeAuth();

  const generation = subscribeGeneration;
  const filter = `household_id=eq.${householdId}`;
  let next = supabase.channel(`relaxo-household:${householdId}`);

  for (const table of HOUSEHOLD_REALTIME_TABLES) {
    next = next.on(
      'postgres_changes',
      { event: '*', schema: 'public', table, filter },
      (payload) => {
        enqueueRealtimeChange(
          table,
          payload as RealtimePostgresChangesPayload<Record<string, unknown>>
        );
      }
    );
  }

  channel = next.subscribe((status) => {
    if (generation !== subscribeGeneration) return;
    if (status === 'SUBSCRIBED') {
      subscribedHouseholdId = householdId;
      reconnectDelayMs = RECONNECT_MIN_MS;
      reconnectTimer = clearTimer(reconnectTimer);
      // Catch rows written while the socket was down.
      scheduleHealPull(0);
      return;
    }
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      if (subscribedHouseholdId === householdId) {
        subscribedHouseholdId = null;
      }
      scheduleReconnect();
    }
  });
}

async function syncSubscriptionToAuth(): Promise<void> {
  const { householdId, user, configured, isReady } = useAuthStore.getState();
  if (!isReady || !configured || !user || !householdId) {
    await teardownChannel();
    return;
  }
  // Keep the socket during Control Center / inactive. Drop only in background.
  if (AppState.currentState === 'background') {
    await teardownChannel();
    return;
  }
  await subscribeHousehold(householdId);
}

function onAppStateChange(next: AppStateStatus): void {
  if (next === 'active' || next === 'inactive') {
    void syncSubscriptionToAuth();
    return;
  }
  if (next === 'background') {
    void teardownChannel();
  }
}

/** Install Realtime household listeners (idempotent). */
export function installHouseholdRealtimeSync(): () => void {
  if (hooksInstalled) {
    return () => {};
  }
  hooksInstalled = true;

  appSub = AppState.addEventListener('change', onAppStateChange);

  unsubAuth = useAuthStore.subscribe((state, prev) => {
    const householdChanged = state.householdId !== prev.householdId;
    const userChanged = state.user?.id !== prev.user?.id;
    const becameReady = state.isReady && !prev.isReady;
    if (householdChanged || userChanged || becameReady) {
      void syncSubscriptionToAuth();
    }
  });

  void syncSubscriptionToAuth();

  return () => {
    hooksInstalled = false;
    appSub?.remove();
    appSub = null;
    unsubAuth?.();
    unsubAuth = null;
    applyTimer = clearTimer(applyTimer);
    healTimer = clearTimer(healTimer);
    reconnectTimer = clearTimer(reconnectTimer);
    pendingChanges = [];
    void teardownChannel();
  };
}
