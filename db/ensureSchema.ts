/**
 * Heal local SQLite schema when a migration applied only partially
 * (e.g. multi-statement file without --> statement-breakpoint).
 */
import type * as SQLite from 'expo-sqlite';

const APP_SETTINGS_COLUMNS: { name: string; ddl: string }[] = [
  {
    name: 'ask_sleep_context',
    ddl: 'ALTER TABLE app_settings ADD COLUMN ask_sleep_context integer DEFAULT 1 NOT NULL',
  },
  {
    name: 'ask_nap_extension',
    ddl: 'ALTER TABLE app_settings ADD COLUMN ask_nap_extension integer DEFAULT 1 NOT NULL',
  },
  {
    name: 'prompt_pending_sleep_context',
    ddl: 'ALTER TABLE app_settings ADD COLUMN prompt_pending_sleep_context integer DEFAULT 1 NOT NULL',
  },
  {
    name: 'show_day_context_chips',
    ddl: 'ALTER TABLE app_settings ADD COLUMN show_day_context_chips integer DEFAULT 1 NOT NULL',
  },
  {
    name: 'show_calm_nudges',
    ddl: 'ALTER TABLE app_settings ADD COLUMN show_calm_nudges integer DEFAULT 1 NOT NULL',
  },
  {
    name: 'show_sleep_prediction',
    ddl: 'ALTER TABLE app_settings ADD COLUMN show_sleep_prediction integer DEFAULT 1 NOT NULL',
  },
  {
    name: 'pending_sleep_context_event_id',
    ddl: 'ALTER TABLE app_settings ADD COLUMN pending_sleep_context_event_id text',
  },
];

export async function ensureAppSettingsColumns(
  expoDb: SQLite.SQLiteDatabase
): Promise<void> {
  const rows = await expoDb.getAllAsync<{ name: string }>(
    'PRAGMA table_info(app_settings)'
  );
  const existing = new Set(rows.map((r) => r.name));
  for (const col of APP_SETTINGS_COLUMNS) {
    if (existing.has(col.name)) continue;
    try {
      await expoDb.execAsync(col.ddl);
    } catch (err) {
      // Parallel open / already added — ignore duplicate-column errors.
      const message = err instanceof Error ? err.message : String(err);
      if (!/duplicate column/i.test(message)) throw err;
    }
  }
}
