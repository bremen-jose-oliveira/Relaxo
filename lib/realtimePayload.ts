/**
 * Parse Supabase Realtime postgres_changes payloads for household care tables.
 */
import type { SyncTable } from '@/lib/sync';

export const HOUSEHOLD_REALTIME_TABLES = [
  'sleep_events',
  'sleep_pauses',
  'feeding_events',
  'diaper_events',
  'bath_events',
  'wake_events',
  'day_context_tags',
  'babies',
  'daily_chores',
  'daily_chore_completions',
] as const;

export type HouseholdRealtimeTable = (typeof HOUSEHOLD_REALTIME_TABLES)[number];

export type HouseholdRealtimeEventType = 'INSERT' | 'UPDATE' | 'DELETE';

export type HouseholdRealtimeChange = {
  table: SyncTable;
  eventType: HouseholdRealtimeEventType;
  newRow: Record<string, unknown> | null;
  oldRow: Record<string, unknown> | null;
};

export type ParsedHouseholdRealtimeChange =
  | { ok: true; change: HouseholdRealtimeChange }
  | { ok: false; needsHeal: true; reason: string };

const TABLE_SET = new Set<string>(HOUSEHOLD_REALTIME_TABLES);

function asRow(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  return Object.keys(row).length > 0 ? row : null;
}

function rowId(row: Record<string, unknown> | null): string | null {
  if (!row || row.id == null) return null;
  const id = String(row.id);
  return id.length > 0 ? id : null;
}

export function isHouseholdRealtimeTable(table: string): table is HouseholdRealtimeTable {
  return TABLE_SET.has(table);
}

export function isSoftDeletedRemoteRow(row: Record<string, unknown> | null): boolean {
  if (!row) return false;
  return row.deleted_at != null && String(row.deleted_at).length > 0;
}

/**
 * Normalize a Realtime payload. Incomplete rows fall back to a heal pull.
 */
export function parseHouseholdRealtimePayload(
  table: string,
  payload: {
    eventType?: string;
    new?: unknown;
    old?: unknown;
  }
): ParsedHouseholdRealtimeChange {
  if (!isHouseholdRealtimeTable(table)) {
    return { ok: false, needsHeal: true, reason: 'unknown table' };
  }

  const eventType = String(payload.eventType ?? '').toUpperCase();
  if (eventType !== 'INSERT' && eventType !== 'UPDATE' && eventType !== 'DELETE') {
    return { ok: false, needsHeal: true, reason: 'unknown event' };
  }

  const newRow = asRow(payload.new);
  const oldRow = asRow(payload.old);

  if (eventType === 'DELETE') {
    if (!rowId(oldRow) && !rowId(newRow)) {
      return { ok: false, needsHeal: true, reason: 'delete missing id' };
    }
    return {
      ok: true,
      change: { table, eventType, newRow, oldRow },
    };
  }

  if (!rowId(newRow)) {
    return { ok: false, needsHeal: true, reason: 'row missing id' };
  }

  return {
    ok: true,
    change: { table, eventType, newRow, oldRow },
  };
}

export function householdRealtimeRowId(change: HouseholdRealtimeChange): string | null {
  return rowId(change.newRow) ?? rowId(change.oldRow);
}
