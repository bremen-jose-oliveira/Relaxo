import type { SleepEvent } from '@/types';

/** App-wide product toggles (SQLite `app_settings`). */
export type ProductPrefs = {
  askSleepContext: boolean;
  askNapExtension: boolean;
  promptPendingSleepContext: boolean;
  showDayContextChips: boolean;
  showCalmNudges: boolean;
  showSleepPrediction: boolean;
};

export const DEFAULT_PRODUCT_PREFS: ProductPrefs = {
  askSleepContext: true,
  askNapExtension: true,
  promptPendingSleepContext: true,
  showDayContextChips: true,
  showCalmNudges: true,
  showSleepPrediction: true,
};

/** True when settle/wake notes are still empty (skip prompt if already filled). */
export function sleepEventNeedsContext(event: SleepEvent): boolean {
  return (
    event.settleMinutes == null &&
    event.settleQuality == null &&
    event.settleAid == null &&
    event.sleepPlace == null &&
    event.wakeManner == null &&
    event.wakeMood == null
  );
}

export function sleepEventNeedsExtension(event: SleepEvent): boolean {
  return event.type === 'nap' && (event.extension == null || event.extension === undefined);
}
