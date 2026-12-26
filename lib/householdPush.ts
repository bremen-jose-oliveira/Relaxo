/**
 * Register this phone for household silent pushes and wake partner devices
 * after a successful cloud write. Best-effort: missing table/RPC is ignored.
 */
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';

import { getCurrentUser } from '@/lib/auth';
import {
  buildHouseholdSyncPushMessages,
  isHouseholdSyncPushData,
} from '@/lib/householdPushPayload';
import { isNotificationsSupported, requestNotificationPermissions } from '@/lib/notifications';
import { getSupabase, isSupabaseConfigured } from '@/lib/supabase';
import { useAuthStore } from '@/store/useAuthStore';

const NOTIFY_THROTTLE_MS = 20_000;

let hooksInstalled = false;
let unsubAuth: (() => void) | null = null;
let receivedSub: Notifications.EventSubscription | null = null;
let lastNotifyAt = 0;
let lastNotifyHouseholdId: string | null = null;
let lastRegisteredToken: string | null = null;

function expoProjectId(): string | undefined {
  return (
    Constants.expoConfig?.extra?.eas?.projectId ??
    Constants.easConfig?.projectId ??
    undefined
  );
}

export async function registerHouseholdPushToken(): Promise<void> {
  if (!isNotificationsSupported() || !isSupabaseConfigured()) return;
  const supabase = getSupabase();
  const user = await getCurrentUser();
  if (!supabase || !user) return;

  try {
    const granted = await requestNotificationPermissions();
    if (!granted) return;

    const projectId = expoProjectId();
    const tokenResult = projectId
      ? await Notifications.getExpoPushTokenAsync({ projectId })
      : await Notifications.getExpoPushTokenAsync();
    const token = tokenResult.data;
    if (!token) return;

    const { error } = await supabase.from('household_push_tokens').upsert(
      {
        user_id: user.id,
        token,
        platform: Platform.OS,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,token' }
    );
    if (!error) lastRegisteredToken = token;
  } catch {
    // Simulator / missing push credentials — Realtime + poll still cover foreground.
  }
}

export async function unregisterHouseholdPushToken(): Promise<void> {
  const supabase = getSupabase();
  const user = await getCurrentUser();
  if (!supabase || !user || !lastRegisteredToken) return;
  try {
    await supabase
      .from('household_push_tokens')
      .delete()
      .eq('user_id', user.id)
      .eq('token', lastRegisteredToken);
  } catch {
    // ignore
  }
  lastRegisteredToken = null;
}

/** Tell partner phones the household changed. Throttled; never throws. */
export async function notifyHouseholdChanged(householdId: string | undefined): Promise<void> {
  if (!householdId || !isSupabaseConfigured()) return;
  const now = Date.now();
  if (
    lastNotifyHouseholdId === householdId &&
    now - lastNotifyAt < NOTIFY_THROTTLE_MS
  ) {
    return;
  }

  const supabase = getSupabase();
  if (!supabase) return;

  lastNotifyAt = now;
  lastNotifyHouseholdId = householdId;
  try {
    const { data, error } = await supabase.rpc('household_partner_push_tokens', {
      p_household_id: householdId,
    });
    if (error || !Array.isArray(data) || data.length === 0) return;

    const tokens = data
      .map((row) => (row && typeof row === 'object' && 'token' in row ? String(row.token) : ''))
      .filter(Boolean);
    const messages = buildHouseholdSyncPushMessages(tokens, householdId);
    if (messages.length === 0) return;

    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(messages),
    });
  } catch {
    // SQL not applied yet — partner still gets Realtime / poll / foreground pull.
  }
}

async function pullFromHouseholdPush(): Promise<void> {
  const { scheduleHouseholdPullSync } = await import('@/lib/autoSync');
  scheduleHouseholdPullSync({ urgent: true });
}

async function syncPushRegistrationToAuth(): Promise<void> {
  const { householdId, user, configured, isReady } = useAuthStore.getState();
  if (!isReady || !configured || !user || !householdId) return;
  if (AppState.currentState !== 'active') return;
  await registerHouseholdPushToken();
}

export function installHouseholdPushSync(): () => void {
  if (hooksInstalled) {
    return () => {};
  }
  hooksInstalled = true;

  receivedSub = Notifications.addNotificationReceivedListener((notification) => {
    if (isHouseholdSyncPushData(notification.request.content.data)) {
      void pullFromHouseholdPush();
    }
  });

  unsubAuth = useAuthStore.subscribe((state, prev) => {
    const householdChanged = state.householdId !== prev.householdId;
    const userChanged = state.user?.id !== prev.user?.id;
    const becameReady = state.isReady && !prev.isReady;
    if (householdChanged || userChanged || becameReady) {
      void syncPushRegistrationToAuth();
    }
  });

  void syncPushRegistrationToAuth();

  return () => {
    hooksInstalled = false;
    receivedSub?.remove();
    receivedSub = null;
    unsubAuth?.();
    unsubAuth = null;
  };
}
