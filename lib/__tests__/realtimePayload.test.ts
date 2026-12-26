import {
  householdRealtimeRowId,
  isSoftDeletedRemoteRow,
  parseHouseholdRealtimePayload,
} from '@/lib/realtimePayload';

describe('parseHouseholdRealtimePayload', () => {
  it('accepts an insert with a full row', () => {
    const parsed = parseHouseholdRealtimePayload('sleep_events', {
      eventType: 'INSERT',
      new: { id: 's1', baby_id: 'b1', end_time: null },
      old: {},
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.change.table).toBe('sleep_events');
    expect(householdRealtimeRowId(parsed.change)).toBe('s1');
  });

  it('treats a soft-deleted update as a delete candidate', () => {
    const parsed = parseHouseholdRealtimePayload('feeding_events', {
      eventType: 'UPDATE',
      new: { id: 'f1', deleted_at: '2026-08-30T10:29:00.000Z' },
      old: { id: 'f1' },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(isSoftDeletedRemoteRow(parsed.change.newRow)).toBe(true);
  });

  it('asks for a heal pull when the update payload has no id', () => {
    const parsed = parseHouseholdRealtimePayload('sleep_events', {
      eventType: 'UPDATE',
      new: {},
      old: { id: 's1' },
    });
    expect(parsed).toEqual({
      ok: false,
      needsHeal: true,
      reason: 'row missing id',
    });
  });

  it('accepts deletes that only include the old id', () => {
    const parsed = parseHouseholdRealtimePayload('sleep_pauses', {
      eventType: 'DELETE',
      new: {},
      old: { id: 'p1', household_id: 'h1' },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(householdRealtimeRowId(parsed.change)).toBe('p1');
  });
});
