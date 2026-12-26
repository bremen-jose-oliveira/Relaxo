import {
  DEFAULT_PRODUCT_PREFS,
  sleepEventNeedsContext,
  sleepEventNeedsExtension,
} from '@/lib/productPrefs';
import type { SleepEvent } from '@/types';

describe('productPrefs helpers', () => {
  const base: SleepEvent = {
    id: 's1',
    babyId: 'b1',
    type: 'nap',
    startTime: '2026-09-04T10:00:00.000Z',
    endTime: '2026-09-04T10:30:00.000Z',
  };

  it('defaults are all on', () => {
    expect(DEFAULT_PRODUCT_PREFS.askSleepContext).toBe(true);
    expect(DEFAULT_PRODUCT_PREFS.promptPendingSleepContext).toBe(true);
  });

  it('detects missing sleep context', () => {
    expect(sleepEventNeedsContext(base)).toBe(true);
    expect(
      sleepEventNeedsContext({
        ...base,
        wakeManner: 'self',
      })
    ).toBe(false);
  });

  it('detects missing nap extension only for naps', () => {
    expect(sleepEventNeedsExtension(base)).toBe(true);
    expect(
      sleepEventNeedsExtension({
        ...base,
        type: 'night',
      })
    ).toBe(false);
    expect(
      sleepEventNeedsExtension({
        ...base,
        extension: 'independent',
      })
    ).toBe(false);
  });
});
