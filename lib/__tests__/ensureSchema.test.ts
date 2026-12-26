import { ensureAppSettingsColumns } from '@/db/ensureSchema';

describe('ensureAppSettingsColumns', () => {
  it('adds only missing columns', async () => {
    const existing = new Set(['id', 'locale', 'ask_sleep_context']);
    const added: string[] = [];
    const expoDb = {
      getAllAsync: async () =>
        [...existing].map((name) => ({ name })),
      execAsync: async (sql: string) => {
        const m = sql.match(/ADD COLUMN (\w+)/);
        if (m) {
          existing.add(m[1]);
          added.push(m[1]);
        }
      },
    };

    await ensureAppSettingsColumns(expoDb as never);
    expect(added).toContain('ask_nap_extension');
    expect(added).toContain('pending_sleep_context_event_id');
    expect(added).not.toContain('ask_sleep_context');

    added.length = 0;
    await ensureAppSettingsColumns(expoDb as never);
    expect(added).toEqual([]);
  });
});
