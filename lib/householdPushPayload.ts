/** Shared silent-push payload marker (no Expo imports — safe for unit tests). */
export const HOUSEHOLD_SYNC_PUSH_TYPE = 'household_sync';

export function isHouseholdSyncPushData(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  const record = data as Record<string, unknown>;
  return record.relaxo === HOUSEHOLD_SYNC_PUSH_TYPE;
}

export type HouseholdSyncPushMessage = {
  to: string;
  data: { relaxo: typeof HOUSEHOLD_SYNC_PUSH_TYPE; householdId: string };
  contentAvailable: true;
  priority: 'default';
  ttl: number;
};

/** Headless Expo messages: data only, so iOS can wake the partner app. */
export function buildHouseholdSyncPushMessages(
  tokens: string[],
  householdId: string
): HouseholdSyncPushMessage[] {
  const unique = [...new Set(tokens.map((token) => token.trim()).filter(Boolean))];
  return unique.map((to) => ({
    to,
    data: { relaxo: HOUSEHOLD_SYNC_PUSH_TYPE, householdId },
    contentAvailable: true,
    priority: 'default',
    ttl: 60,
  }));
}
