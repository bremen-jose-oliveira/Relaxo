import {
  HOUSEHOLD_SYNC_PUSH_TYPE,
  buildHouseholdSyncPushMessages,
  isHouseholdSyncPushData,
} from '@/lib/householdPushPayload';

describe('isHouseholdSyncPushData', () => {
  it('recognizes the silent household wake payload', () => {
    expect(
      isHouseholdSyncPushData({ relaxo: HOUSEHOLD_SYNC_PUSH_TYPE, householdId: 'h1' })
    ).toBe(true);
  });

  it('ignores unrelated notification data', () => {
    expect(isHouseholdSyncPushData({ type: 'sleep-reminder' })).toBe(false);
    expect(isHouseholdSyncPushData(null)).toBe(false);
  });

  it('builds headless Expo messages for unique partner tokens', () => {
    expect(
      buildHouseholdSyncPushMessages(
        ['ExponentPushToken[aaa]', 'ExponentPushToken[aaa]', ''],
        'house-1'
      )
    ).toEqual([
      {
        to: 'ExponentPushToken[aaa]',
        data: { relaxo: HOUSEHOLD_SYNC_PUSH_TYPE, householdId: 'house-1' },
        contentAvailable: true,
        priority: 'default',
        ttl: 60,
      },
    ]);
  });
});
