/**
 * Reload Home / widget state from local SQLite after a silent partner apply.
 */
import { getAllBabies } from '@/db/database';
import { useAppStore } from '@/store/useAppStore';

export async function refreshHouseholdUiFromLocal(): Promise<void> {
  const store = useAppStore.getState();
  if (!store.isInitialized) {
    await refreshSleepSurfacesFromSqlite();
    return;
  }

  const babies = await getAllBabies();
  const activeStillThere =
    store.activeBabyId && babies.some((b) => b.id === store.activeBabyId);
  useAppStore.setState({ babies });
  if (!activeStillThere && babies[0]) {
    await store.setActiveBaby(babies[0].id);
  } else {
    await store.refreshEvents();
    await store.refreshChores();
  }
}

/** Background / headless path: store may not be initialized yet. */
export async function refreshSleepSurfacesFromSqlite(): Promise<void> {
  const { getActiveBabyId, getSleepEventsForBaby, getSleepPausesForBaby, getWakeEventsForBaby, getAppLocale } =
    await import('@/db/database');
  const { isCurrentlyAsleep } = await import('@/lib/predictNextSleep');
  const { syncSleepHomeWidget } = await import('@/lib/sleepHomeWidget');

  const babies = await getAllBabies();
  const savedActiveId = await getActiveBabyId();
  const baby =
    babies.find((b) => b.id === savedActiveId) ?? babies[0] ?? null;
  if (!baby) return;

  const [events, pauses, wakes, locale] = await Promise.all([
    getSleepEventsForBaby(baby.id),
    getSleepPausesForBaby(baby.id),
    getWakeEventsForBaby(baby.id),
    getAppLocale(),
  ]);

  syncSleepHomeWidget({
    ongoing: isCurrentlyAsleep(events),
    pauses,
    events,
    wakes,
    prediction: null,
    baby,
    locale,
    babyName: baby.name,
  });
}
