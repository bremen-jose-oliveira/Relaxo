import { getDb, schema } from "@/db/client";
import { shouldRemoveChoreOnComplete } from "@/lib/choreRecurrence";
import { newId } from "@/lib/newId";
import type { ProductPrefs } from "@/lib/productPrefs";
import type {
  AppLocale,
  Baby,
  BathEvent,
  ChoreRecurrence,
  DailyChore,
  DailyChoreCompletion,
  DayContextTag,
  DayContextTagEvent,
  DiaperEvent,
  FeedingEvent,
  NapExtension,
  SleepEvent,
  SleepOnsetMethod,
  SleepPause,
  SleepPlace,
  SleepSettleAid,
  SleepSettleQuality,
  SleepWakeManner,
  SleepWakeMood,
  WakeEvent,
} from "@/types";
import { and, asc, desc, eq, inArray } from "drizzle-orm";

const {
  babies,
  sleepEvents,
  sleepPauses,
  feedingEvents,
  diaperEvents,
  bathEvents,
  wakeEvents,
  appSettings,
  dailyChores,
  dailyChoreCompletions,
  dayContextTags,
} = schema;

// Local-only persistence. No multi-device sync in v1.
// Supabase or similar could be added later for cross-device sync.

const DEDUP_TOLERANCE_MS = 60 * 1000;

import { NAP_GOAL_AUTO_DB } from "@/lib/napSchedule";

function toBaby(row: typeof babies.$inferSelect): Baby {
  const raw = row.napGoal ?? NAP_GOAL_AUTO_DB;
  const napGoal =
    raw === NAP_GOAL_AUTO_DB
      ? null
      : ((raw === 2 || raw === 3 || raw === 4 ? raw : null) as Baby["napGoal"]);
  return {
    id: row.id,
    name: row.name,
    birthDate: row.birthDate,
    napGoal: napGoal ?? null,
    trackFeedingDuration: (row.trackFeedingDuration ?? 0) === 1,
    easilyOverstimulated: (row.easilyOverstimulated ?? 0) === 1,
    highNeed: (row.highNeed ?? 0) === 1,
  };
}

export type BulkInsertResult = {
  added: number;
  duplicatesSkipped: number;
};

function toSleepEvent(row: typeof sleepEvents.$inferSelect): SleepEvent {
  return {
    id: row.id,
    babyId: row.babyId,
    type: row.type,
    startTime: row.startTime,
    endTime: row.endTime ?? null,
    extension: (row.extension as NapExtension | null) ?? null,
    onsetMethod: (row.onsetMethod as SleepOnsetMethod | null) ?? null,
    settleMinutes: row.settleMinutes ?? null,
    settleQuality: (row.settleQuality as SleepSettleQuality | null) ?? null,
    settleAid: (row.settleAid as SleepSettleAid | null) ?? null,
    sleepPlace: (row.sleepPlace as SleepPlace | null) ?? null,
    wakeManner: (row.wakeManner as SleepWakeManner | null) ?? null,
    wakeMood: (row.wakeMood as SleepWakeMood | null) ?? null,
  };
}

function toDayContextTag(
  row: typeof dayContextTags.$inferSelect,
): DayContextTagEvent {
  return {
    id: row.id,
    babyId: row.babyId,
    dateKey: row.dateKey,
    tag: row.tag as DayContextTag,
  };
}

function toFeedingEvent(row: typeof feedingEvents.$inferSelect): FeedingEvent {
  return {
    id: row.id,
    babyId: row.babyId,
    feedType: row.feedType,
    startTime: row.startTime,
    endTime: row.endTime ?? null,
    side: row.side ?? null,
    amount: row.amount ?? null,
    unit: row.unit ?? null,
    notes: row.notes ?? null,
  };
}

function toDiaperEvent(row: typeof diaperEvents.$inferSelect): DiaperEvent {
  return {
    id: row.id,
    babyId: row.babyId,
    diaperType: row.diaperType,
    time: row.time,
    notes: row.notes ?? null,
  };
}

function toBathEvent(row: typeof bathEvents.$inferSelect): BathEvent {
  return {
    id: row.id,
    babyId: row.babyId,
    time: row.time,
    notes: row.notes ?? null,
  };
}

function toWakeEvent(row: typeof wakeEvents.$inferSelect): WakeEvent {
  return {
    id: row.id,
    babyId: row.babyId,
    time: row.time,
    endTime: row.endTime ?? null,
    wakeType: row.wakeType ?? "morning",
    notes: row.notes ?? null,
  };
}

function toSleepPause(row: typeof sleepPauses.$inferSelect): SleepPause {
  return {
    id: row.id,
    sleepEventId: row.sleepEventId,
    startTime: row.startTime,
    endTime: row.endTime ?? null,
  };
}

// ─── Baby CRUD ───────────────────────────────────────────────────────────────

export async function getAllBabies(): Promise<Baby[]> {
  const db = await getDb();
  const rows = await db.select().from(babies).orderBy(asc(babies.name));
  return rows.map(toBaby);
}

export async function getBaby(id: string): Promise<Baby | null> {
  const db = await getDb();
  const rows = await db.select().from(babies).where(eq(babies.id, id)).limit(1);
  return rows[0] ? toBaby(rows[0]) : null;
}

export async function upsertBaby(baby: Baby): Promise<void> {
  const db = await getDb();
  const napGoalDb = baby.napGoal ?? NAP_GOAL_AUTO_DB;
  await db
    .insert(babies)
    .values({
      id: baby.id,
      name: baby.name,
      birthDate: baby.birthDate,
      napGoal: napGoalDb,
      trackFeedingDuration: baby.trackFeedingDuration ? 1 : 0,
      easilyOverstimulated: baby.easilyOverstimulated ? 1 : 0,
      highNeed: baby.highNeed ? 1 : 0,
    })
    .onConflictDoUpdate({
      target: babies.id,
      set: {
        name: baby.name,
        birthDate: baby.birthDate,
        napGoal: napGoalDb,
        trackFeedingDuration: baby.trackFeedingDuration ? 1 : 0,
        easilyOverstimulated: baby.easilyOverstimulated ? 1 : 0,
        highNeed: baby.highNeed ? 1 : 0,
      },
    });
}

const DEFAULT_SETTINGS_ID = "default";

export async function getAppLocale(): Promise<AppLocale> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, DEFAULT_SETTINGS_ID))
    .limit(1);
  const locale = rows[0]?.locale;
  if (locale === "en" || locale === "de" || locale === "system") return locale;
  return "system";
}

export async function setAppLocale(locale: AppLocale): Promise<void> {
  const db = await getDb();
  await db
    .insert(appSettings)
    .values({ id: DEFAULT_SETTINGS_ID, locale })
    .onConflictDoUpdate({
      target: appSettings.id,
      set: { locale },
    });
}

export async function getActiveBabyId(): Promise<string | null> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, DEFAULT_SETTINGS_ID))
    .limit(1);
  return rows[0]?.activeBabyId ?? null;
}

export async function setActiveBabyId(babyId: string | null): Promise<void> {
  const db = await getDb();
  await db
    .insert(appSettings)
    .values({ id: DEFAULT_SETTINGS_ID, locale: "system", activeBabyId: babyId })
    .onConflictDoUpdate({
      target: appSettings.id,
      set: { activeBabyId: babyId },
    });
}

export async function deleteBaby(id: string): Promise<void> {
  const db = await getDb();
  const babySleepIds = await db
    .select({ id: sleepEvents.id })
    .from(sleepEvents)
    .where(eq(sleepEvents.babyId, id));
  const sleepIds = babySleepIds.map((r) => r.id);
  if (sleepIds.length > 0) {
    await db
      .delete(sleepPauses)
      .where(inArray(sleepPauses.sleepEventId, sleepIds));
  }
  await db.delete(sleepEvents).where(eq(sleepEvents.babyId, id));
  await db.delete(feedingEvents).where(eq(feedingEvents.babyId, id));
  await db.delete(diaperEvents).where(eq(diaperEvents.babyId, id));
  await db.delete(bathEvents).where(eq(bathEvents.babyId, id));
  await db.delete(wakeEvents).where(eq(wakeEvents.babyId, id));
  await db.delete(dayContextTags).where(eq(dayContextTags.babyId, id));

  const choreRows = await db
    .select({ id: dailyChores.id })
    .from(dailyChores)
    .where(eq(dailyChores.babyId, id));
  const choreIds = choreRows.map((r) => r.id);
  if (choreIds.length > 0) {
    await db
      .delete(dailyChoreCompletions)
      .where(inArray(dailyChoreCompletions.choreId, choreIds));
  }
  await db.delete(dailyChores).where(eq(dailyChores.babyId, id));
  await db.delete(babies).where(eq(babies.id, id));
}

// ─── SleepEvent CRUD ─────────────────────────────────────────────────────────

export async function getSleepEventsForBaby(
  babyId: string,
): Promise<SleepEvent[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(sleepEvents)
    .where(eq(sleepEvents.babyId, babyId))
    .orderBy(desc(sleepEvents.startTime));
  return rows.map(toSleepEvent);
}

export async function getSleepEvent(id: string): Promise<SleepEvent | null> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(sleepEvents)
    .where(eq(sleepEvents.id, id))
    .limit(1);
  return rows[0] ? toSleepEvent(rows[0]) : null;
}

export async function insertSleepEvent(event: SleepEvent): Promise<void> {
  const db = await getDb();
  await db.insert(sleepEvents).values({
    id: event.id,
    babyId: event.babyId,
    type: event.type,
    startTime: event.startTime,
    endTime: event.endTime,
    extension: event.extension ?? null,
    onsetMethod: event.onsetMethod ?? null,
    settleMinutes: event.settleMinutes ?? null,
    settleQuality: event.settleQuality ?? null,
    settleAid: event.settleAid ?? null,
    sleepPlace: event.sleepPlace ?? null,
    wakeManner: event.wakeManner ?? null,
    wakeMood: event.wakeMood ?? null,
  });
}

export async function updateSleepEvent(event: SleepEvent): Promise<void> {
  const db = await getDb();
  await db
    .update(sleepEvents)
    .set({
      type: event.type,
      startTime: event.startTime,
      endTime: event.endTime,
      extension: event.extension ?? null,
      onsetMethod: event.onsetMethod ?? null,
      settleMinutes: event.settleMinutes ?? null,
      settleQuality: event.settleQuality ?? null,
      settleAid: event.settleAid ?? null,
      sleepPlace: event.sleepPlace ?? null,
      wakeManner: event.wakeManner ?? null,
      wakeMood: event.wakeMood ?? null,
    })
    .where(eq(sleepEvents.id, event.id));
}

export async function deleteSleepEvent(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(sleepPauses).where(eq(sleepPauses.sleepEventId, id));
  await db.delete(sleepEvents).where(eq(sleepEvents.id, id));
}

function isDuplicateEvent(
  candidate: Omit<SleepEvent, "id">,
  existing: SleepEvent,
): boolean {
  if (
    existing.babyId !== candidate.babyId ||
    existing.type !== candidate.type
  ) {
    return false;
  }
  const existingStart = new Date(existing.startTime).getTime();
  const candidateStart = new Date(candidate.startTime).getTime();
  return Math.abs(existingStart - candidateStart) <= DEDUP_TOLERANCE_MS;
}

export type BulkInsertSleepResult = BulkInsertResult & {
  inserted: SleepEvent[];
};

/** Bulk insert with dedup: same babyId + type + startTime within ~1 minute. */
export async function bulkInsertSleepEvents(
  events: Omit<SleepEvent, "id">[],
  babyId: string,
): Promise<BulkInsertSleepResult> {
  const db = await getDb();
  const existing = await getSleepEventsForBaby(babyId);

  let added = 0;
  let duplicatesSkipped = 0;
  const inserted: SleepEvent[] = [];

  for (const event of events) {
    if (existing.some((e) => isDuplicateEvent(event, e))) {
      duplicatesSkipped++;
      continue;
    }

    const id = newId();
    const row: SleepEvent = {
      id,
      ...event,
      extension: event.extension ?? null,
      onsetMethod: event.onsetMethod ?? null,
      settleMinutes: event.settleMinutes ?? null,
      settleQuality: event.settleQuality ?? null,
      settleAid: event.settleAid ?? null,
      sleepPlace: event.sleepPlace ?? null,
      wakeManner: event.wakeManner ?? null,
      wakeMood: event.wakeMood ?? null,
    };
    await db.insert(sleepEvents).values({
      id: row.id,
      babyId: row.babyId,
      type: row.type,
      startTime: row.startTime,
      endTime: row.endTime,
      extension: row.extension ?? null,
      onsetMethod: row.onsetMethod ?? null,
      settleMinutes: row.settleMinutes ?? null,
      settleQuality: row.settleQuality ?? null,
      settleAid: row.settleAid ?? null,
      sleepPlace: row.sleepPlace ?? null,
      wakeManner: row.wakeManner ?? null,
      wakeMood: row.wakeMood ?? null,
    });
    existing.push(row);
    inserted.push(row);
    added++;
  }

  return { added, duplicatesSkipped, inserted };
}

// ─── SleepPause CRUD ─────────────────────────────────────────────────────────

export async function getSleepPausesForBaby(
  babyId: string,
): Promise<SleepPause[]> {
  const db = await getDb();
  const babySleepIds = await db
    .select({ id: sleepEvents.id })
    .from(sleepEvents)
    .where(eq(sleepEvents.babyId, babyId));
  const sleepIds = babySleepIds.map((r) => r.id);
  if (sleepIds.length === 0) return [];

  const rows = await db
    .select()
    .from(sleepPauses)
    .where(inArray(sleepPauses.sleepEventId, sleepIds))
    .orderBy(asc(sleepPauses.startTime));
  return rows.map(toSleepPause);
}

export async function insertSleepPause(pause: SleepPause): Promise<void> {
  const db = await getDb();
  await db.insert(sleepPauses).values(pause);
}

export async function updateSleepPause(pause: SleepPause): Promise<void> {
  const db = await getDb();
  await db
    .update(sleepPauses)
    .set({
      startTime: pause.startTime,
      endTime: pause.endTime,
    })
    .where(eq(sleepPauses.id, pause.id));
}

export async function deleteSleepPause(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(sleepPauses).where(eq(sleepPauses.id, id));
}

export async function bulkInsertSleepPauses(
  pauses: Omit<SleepPause, "id">[],
): Promise<number> {
  const db = await getDb();
  let added = 0;
  for (const pause of pauses) {
    await db.insert(sleepPauses).values({ id: newId(), ...pause });
    added++;
  }
  return added;
}

// ─── FeedingEvent CRUD ───────────────────────────────────────────────────────

export async function getFeedingEventsForBaby(
  babyId: string,
): Promise<FeedingEvent[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(feedingEvents)
    .where(eq(feedingEvents.babyId, babyId))
    .orderBy(desc(feedingEvents.startTime));
  return rows.map(toFeedingEvent);
}

export async function insertFeedingEvent(event: FeedingEvent): Promise<void> {
  const db = await getDb();
  await db.insert(feedingEvents).values(event);
}

export async function updateFeedingEvent(event: FeedingEvent): Promise<void> {
  const db = await getDb();
  await db
    .update(feedingEvents)
    .set({
      feedType: event.feedType,
      startTime: event.startTime,
      endTime: event.endTime,
      side: event.side,
      amount: event.amount,
      unit: event.unit,
      notes: event.notes,
    })
    .where(eq(feedingEvents.id, event.id));
}

export async function deleteFeedingEvent(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(feedingEvents).where(eq(feedingEvents.id, id));
}

function isDuplicateFeeding(
  candidate: Omit<FeedingEvent, "id">,
  existing: FeedingEvent,
): boolean {
  if (
    existing.babyId !== candidate.babyId ||
    existing.feedType !== candidate.feedType
  ) {
    return false;
  }
  const existingStart = new Date(existing.startTime).getTime();
  const candidateStart = new Date(candidate.startTime).getTime();
  return Math.abs(existingStart - candidateStart) <= DEDUP_TOLERANCE_MS;
}

export async function bulkInsertFeedingEvents(
  events: Omit<FeedingEvent, "id">[],
  babyId: string,
): Promise<BulkInsertResult> {
  const db = await getDb();
  const existing = await getFeedingEventsForBaby(babyId);

  let added = 0;
  let duplicatesSkipped = 0;

  for (const event of events) {
    if (existing.some((e) => isDuplicateFeeding(event, e))) {
      duplicatesSkipped++;
      continue;
    }
    const id = newId();
    await db.insert(feedingEvents).values({ id, ...event });
    existing.push({ id, ...event });
    added++;
  }

  return { added, duplicatesSkipped };
}

// ─── DiaperEvent CRUD ────────────────────────────────────────────────────────

export async function getDiaperEventsForBaby(
  babyId: string,
): Promise<DiaperEvent[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(diaperEvents)
    .where(eq(diaperEvents.babyId, babyId))
    .orderBy(desc(diaperEvents.time));
  return rows.map(toDiaperEvent);
}

export async function insertDiaperEvent(event: DiaperEvent): Promise<void> {
  const db = await getDb();
  await db.insert(diaperEvents).values(event);
}

export async function updateDiaperEvent(event: DiaperEvent): Promise<void> {
  const db = await getDb();
  await db
    .update(diaperEvents)
    .set({
      diaperType: event.diaperType,
      time: event.time,
      notes: event.notes,
    })
    .where(eq(diaperEvents.id, event.id));
}

export async function deleteDiaperEvent(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(diaperEvents).where(eq(diaperEvents.id, id));
}

function isDuplicateDiaper(
  candidate: Omit<DiaperEvent, "id">,
  existing: DiaperEvent,
): boolean {
  if (
    existing.babyId !== candidate.babyId ||
    existing.diaperType !== candidate.diaperType
  ) {
    return false;
  }
  const existingTime = new Date(existing.time).getTime();
  const candidateTime = new Date(candidate.time).getTime();
  return Math.abs(existingTime - candidateTime) <= DEDUP_TOLERANCE_MS;
}

export async function bulkInsertDiaperEvents(
  events: Omit<DiaperEvent, "id">[],
  babyId: string,
): Promise<BulkInsertResult> {
  const db = await getDb();
  const existing = await getDiaperEventsForBaby(babyId);

  let added = 0;
  let duplicatesSkipped = 0;

  for (const event of events) {
    if (existing.some((e) => isDuplicateDiaper(event, e))) {
      duplicatesSkipped++;
      continue;
    }
    const id = newId();
    await db.insert(diaperEvents).values({ id, ...event });
    existing.push({ id, ...event });
    added++;
  }

  return { added, duplicatesSkipped };
}

// ─── BathEvent CRUD ──────────────────────────────────────────────────────────

export async function getBathEventsForBaby(
  babyId: string,
): Promise<BathEvent[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(bathEvents)
    .where(eq(bathEvents.babyId, babyId))
    .orderBy(desc(bathEvents.time));
  return rows.map(toBathEvent);
}

export async function insertBathEvent(event: BathEvent): Promise<void> {
  const db = await getDb();
  await db.insert(bathEvents).values(event);
}

export async function updateBathEvent(event: BathEvent): Promise<void> {
  const db = await getDb();
  await db
    .update(bathEvents)
    .set({
      time: event.time,
      notes: event.notes,
    })
    .where(eq(bathEvents.id, event.id));
}

export async function deleteBathEvent(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(bathEvents).where(eq(bathEvents.id, id));
}

function isDuplicateBath(
  candidate: Omit<BathEvent, "id">,
  existing: BathEvent,
): boolean {
  if (existing.babyId !== candidate.babyId) return false;
  const existingTime = new Date(existing.time).getTime();
  const candidateTime = new Date(candidate.time).getTime();
  return Math.abs(existingTime - candidateTime) <= DEDUP_TOLERANCE_MS;
}

export async function bulkInsertBathEvents(
  events: Omit<BathEvent, "id">[],
  babyId: string,
): Promise<BulkInsertResult> {
  const db = await getDb();
  const existing = await getBathEventsForBaby(babyId);

  let added = 0;
  let duplicatesSkipped = 0;

  for (const event of events) {
    if (existing.some((e) => isDuplicateBath(event, e))) {
      duplicatesSkipped++;
      continue;
    }
    const id = newId();
    await db.insert(bathEvents).values({ id, ...event });
    existing.push({ id, ...event });
    added++;
  }

  return { added, duplicatesSkipped };
}

// ─── WakeEvent CRUD ──────────────────────────────────────────────────────────

export async function getWakeEventsForBaby(
  babyId: string,
): Promise<WakeEvent[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(wakeEvents)
    .where(eq(wakeEvents.babyId, babyId))
    .orderBy(desc(wakeEvents.time));
  return rows.map(toWakeEvent);
}

export async function insertWakeEvent(event: WakeEvent): Promise<void> {
  const db = await getDb();
  await db.insert(wakeEvents).values(event);
}

export async function updateWakeEvent(event: WakeEvent): Promise<void> {
  const db = await getDb();
  await db
    .update(wakeEvents)
    .set({
      time: event.time,
      endTime: event.endTime,
      wakeType: event.wakeType,
      notes: event.notes,
    })
    .where(eq(wakeEvents.id, event.id));
}

export async function deleteWakeEvent(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(wakeEvents).where(eq(wakeEvents.id, id));
}

function isDuplicateWake(
  candidate: Omit<WakeEvent, "id">,
  existing: WakeEvent,
): boolean {
  if (existing.babyId !== candidate.babyId) return false;
  const existingTime = new Date(existing.time).getTime();
  const candidateTime = new Date(candidate.time).getTime();
  return Math.abs(existingTime - candidateTime) <= DEDUP_TOLERANCE_MS;
}

export async function bulkInsertWakeEvents(
  events: Omit<WakeEvent, "id">[],
  babyId: string,
): Promise<BulkInsertResult> {
  const db = await getDb();
  const existing = await getWakeEventsForBaby(babyId);

  let added = 0;
  let duplicatesSkipped = 0;

  for (const event of events) {
    if (existing.some((e) => isDuplicateWake(event, e))) {
      duplicatesSkipped++;
      continue;
    }
    const id = newId();
    await db.insert(wakeEvents).values({ id, ...event });
    existing.push({ id, ...event });
    added++;
  }

  return { added, duplicatesSkipped };
}

// ─── Daily chores ────────────────────────────────────────────────────────────

function toDailyChore(row: typeof dailyChores.$inferSelect): DailyChore {
  const recurrence: ChoreRecurrence =
    row.recurrence === "once" ? "once" : "daily";
  return {
    id: row.id,
    babyId: row.babyId,
    title: row.title,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    recurrence,
    reminderMinutes:
      typeof row.reminderMinutes === "number" ? row.reminderMinutes : null,
  };
}

async function getDailyChoreById(id: string): Promise<DailyChore | null> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(dailyChores)
    .where(eq(dailyChores.id, id))
    .limit(1);
  return rows[0] ? toDailyChore(rows[0]) : null;
}

function toDailyChoreCompletion(
  row: typeof dailyChoreCompletions.$inferSelect,
): DailyChoreCompletion {
  return {
    id: row.id,
    choreId: row.choreId,
    dateKey: row.dateKey,
    completedAt: row.completedAt,
  };
}

export async function getDailyChoresForBaby(
  babyId: string,
): Promise<DailyChore[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(dailyChores)
    .where(eq(dailyChores.babyId, babyId))
    .orderBy(asc(dailyChores.sortOrder), asc(dailyChores.createdAt));
  return rows.map(toDailyChore);
}

export async function getDailyChoreCompletionsForDate(
  babyId: string,
  dateKey: string,
): Promise<DailyChoreCompletion[]> {
  const db = await getDb();
  const chores = await getDailyChoresForBaby(babyId);
  if (chores.length === 0) return [];

  const choreIds = chores.map((c) => c.id);
  const rows = await db
    .select()
    .from(dailyChoreCompletions)
    .where(
      and(
        inArray(dailyChoreCompletions.choreId, choreIds),
        eq(dailyChoreCompletions.dateKey, dateKey),
      ),
    );
  return rows.map(toDailyChoreCompletion);
}

export async function getDailyChoreCompletionsForBaby(
  babyId: string,
): Promise<DailyChoreCompletion[]> {
  const db = await getDb();
  const chores = await getDailyChoresForBaby(babyId);
  if (chores.length === 0) return [];

  const choreIds = chores.map((c) => c.id);
  const rows = await db
    .select()
    .from(dailyChoreCompletions)
    .where(inArray(dailyChoreCompletions.choreId, choreIds));
  return rows.map(toDailyChoreCompletion);
}

export async function deleteDailyChoreCompletion(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(dailyChoreCompletions).where(eq(dailyChoreCompletions.id, id));
}

export async function upsertDailyChoreCompletion(
  completion: DailyChoreCompletion,
): Promise<void> {
  const db = await getDb();
  const existing = await db
    .select()
    .from(dailyChoreCompletions)
    .where(eq(dailyChoreCompletions.id, completion.id))
    .limit(1);
  if (existing.length > 0) {
    await db
      .update(dailyChoreCompletions)
      .set({
        choreId: completion.choreId,
        dateKey: completion.dateKey,
        completedAt: completion.completedAt,
      })
      .where(eq(dailyChoreCompletions.id, completion.id));
  } else {
    await db.insert(dailyChoreCompletions).values(completion);
  }
}

/** Returns the completion row id if one was removed (for cloud tombstone). */
export async function clearDailyChoreCompletionForDate(
  choreId: string,
  dateKey: string,
): Promise<string | null> {
  const db = await getDb();
  const existing = await db
    .select()
    .from(dailyChoreCompletions)
    .where(
      and(
        eq(dailyChoreCompletions.choreId, choreId),
        eq(dailyChoreCompletions.dateKey, dateKey),
      ),
    )
    .limit(1);
  if (existing.length === 0) return null;
  const id = existing[0].id;
  await db.delete(dailyChoreCompletions).where(eq(dailyChoreCompletions.id, id));
  return id;
}

export async function insertDailyChore(
  chore: Omit<DailyChore, "id"> & { id?: string },
): Promise<DailyChore> {
  const db = await getDb();
  const row: DailyChore = {
    id: chore.id ?? newId(),
    babyId: chore.babyId,
    title: chore.title,
    sortOrder: chore.sortOrder,
    createdAt: chore.createdAt,
    recurrence: chore.recurrence ?? "daily",
    reminderMinutes:
      chore.reminderMinutes === undefined ? null : chore.reminderMinutes,
  };
  await db.insert(dailyChores).values(row);
  return row;
}

export async function deleteDailyChore(id: string): Promise<void> {
  const db = await getDb();
  await db
    .delete(dailyChoreCompletions)
    .where(eq(dailyChoreCompletions.choreId, id));
  await db.delete(dailyChores).where(eq(dailyChores.id, id));
}

export async function setDailyChoreCompleted(
  choreId: string,
  dateKey: string,
  completed: boolean,
): Promise<{ removedChoreId?: string; removedCompletionId?: string }> {
  const chore = await getDailyChoreById(choreId);
  if (!chore) return {};

  if (shouldRemoveChoreOnComplete(chore.recurrence, completed)) {
    await deleteDailyChore(choreId);
    return { removedChoreId: choreId };
  }

  if (chore.recurrence === "once") {
    return {};
  }

  const db = await getDb();
  if (!completed) {
    const existing = await db
      .select()
      .from(dailyChoreCompletions)
      .where(
        and(
          eq(dailyChoreCompletions.choreId, choreId),
          eq(dailyChoreCompletions.dateKey, dateKey),
        ),
      )
      .limit(1);
    if (existing.length === 0) return {};
    const id = existing[0].id;
    await db.delete(dailyChoreCompletions).where(eq(dailyChoreCompletions.id, id));
    return { removedCompletionId: id };
  }

  const existing = await db
    .select()
    .from(dailyChoreCompletions)
    .where(
      and(
        eq(dailyChoreCompletions.choreId, choreId),
        eq(dailyChoreCompletions.dateKey, dateKey),
      ),
    )
    .limit(1);

  if (existing.length > 0) return {};

  await db.insert(dailyChoreCompletions).values({
    id: newId(),
    choreId,
    dateKey,
    completedAt: new Date().toISOString(),
  });
  return {};
}

// ─── Day context tags ────────────────────────────────────────────────────────

export async function getDayContextTagsForBaby(
  babyId: string,
): Promise<DayContextTagEvent[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(dayContextTags)
    .where(eq(dayContextTags.babyId, babyId))
    .orderBy(asc(dayContextTags.dateKey));
  return rows.map(toDayContextTag);
}

export async function getDayContextTagsForDate(
  babyId: string,
  dateKey: string,
): Promise<DayContextTagEvent[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(dayContextTags)
    .where(
      and(
        eq(dayContextTags.babyId, babyId),
        eq(dayContextTags.dateKey, dateKey),
      ),
    );
  return rows.map(toDayContextTag);
}

export async function insertDayContextTag(
  event: DayContextTagEvent,
): Promise<void> {
  const db = await getDb();
  await db.insert(dayContextTags).values({
    id: event.id,
    babyId: event.babyId,
    dateKey: event.dateKey,
    tag: event.tag,
  });
}

export async function deleteDayContextTag(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(dayContextTags).where(eq(dayContextTags.id, id));
}

/** Remap a local day-tag primary key to match a cloud canonical id. */
export async function replaceDayContextTagId(
  oldId: string,
  newId: string,
): Promise<void> {
  if (!oldId || !newId || oldId === newId) return;
  const db = await getDb();
  const rows = await db
    .select()
    .from(dayContextTags)
    .where(eq(dayContextTags.id, oldId))
    .limit(1);
  const row = rows[0];
  if (!row) return;

  const existing = await db
    .select({ id: dayContextTags.id })
    .from(dayContextTags)
    .where(eq(dayContextTags.id, newId))
    .limit(1);
  await db.delete(dayContextTags).where(eq(dayContextTags.id, oldId));
  if (existing[0]) return;
  await db.insert(dayContextTags).values({
    id: newId,
    babyId: row.babyId,
    dateKey: row.dateKey,
    tag: row.tag,
  });
}

export async function toggleDayContextTag(
  babyId: string,
  dateKey: string,
  tag: DayContextTag,
): Promise<DayContextTagEvent[]> {
  const existing = await getDayContextTagsForDate(babyId, dateKey);
  const match = existing.find((e) => e.tag === tag);
  if (match) {
    await deleteDayContextTag(match.id);
  } else {
    await insertDayContextTag({
      id: newId(),
      babyId,
      dateKey,
      tag,
    });
  }
  return getDayContextTagsForDate(babyId, dateKey);
}

export async function getOnboardingCompleted(): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, DEFAULT_SETTINGS_ID))
    .limit(1);
  return Number(rows[0]?.onboardingCompleted ?? 0) === 1;
}

export async function setOnboardingCompleted(done: boolean): Promise<void> {
  const db = await getDb();
  await db
    .insert(appSettings)
    .values({
      id: DEFAULT_SETTINGS_ID,
      locale: "system",
      onboardingCompleted: done ? 1 : 0,
    })
    .onConflictDoUpdate({
      target: appSettings.id,
      set: { onboardingCompleted: done ? 1 : 0 },
    });
}

function rowToProductPrefs(row: Partial<typeof appSettings.$inferSelect> | undefined): ProductPrefs {
  return {
    askSleepContext: Number(row?.askSleepContext ?? 1) === 1,
    askNapExtension: Number(row?.askNapExtension ?? 1) === 1,
    promptPendingSleepContext: Number(row?.promptPendingSleepContext ?? 1) === 1,
    showDayContextChips: Number(row?.showDayContextChips ?? 1) === 1,
    showCalmNudges: Number(row?.showCalmNudges ?? 1) === 1,
    showSleepPrediction: Number(row?.showSleepPrediction ?? 1) === 1,
  };
}

export async function getProductPrefs(): Promise<ProductPrefs> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, DEFAULT_SETTINGS_ID))
    .limit(1);
  return rowToProductPrefs(rows[0]);
}

export async function setProductPrefs(prefs: Partial<ProductPrefs>): Promise<ProductPrefs> {
  const db = await getDb();
  const current = await getProductPrefs();
  const next: ProductPrefs = { ...current, ...prefs };
  await db
    .insert(appSettings)
    .values({
      id: DEFAULT_SETTINGS_ID,
      locale: "system",
      askSleepContext: next.askSleepContext ? 1 : 0,
      askNapExtension: next.askNapExtension ? 1 : 0,
      promptPendingSleepContext: next.promptPendingSleepContext ? 1 : 0,
      showDayContextChips: next.showDayContextChips ? 1 : 0,
      showCalmNudges: next.showCalmNudges ? 1 : 0,
      showSleepPrediction: next.showSleepPrediction ? 1 : 0,
    })
    .onConflictDoUpdate({
      target: appSettings.id,
      set: {
        askSleepContext: next.askSleepContext ? 1 : 0,
        askNapExtension: next.askNapExtension ? 1 : 0,
        promptPendingSleepContext: next.promptPendingSleepContext ? 1 : 0,
        showDayContextChips: next.showDayContextChips ? 1 : 0,
        showCalmNudges: next.showCalmNudges ? 1 : 0,
        showSleepPrediction: next.showSleepPrediction ? 1 : 0,
      },
    });
  return next;
}

export async function getPendingSleepContextEventId(): Promise<string | null> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, DEFAULT_SETTINGS_ID))
    .limit(1);
  const id = rows[0]?.pendingSleepContextEventId;
  return id && id.length > 0 ? id : null;
}

export async function setPendingSleepContextEventId(
  eventId: string | null
): Promise<void> {
  const db = await getDb();
  await db
    .insert(appSettings)
    .values({
      id: DEFAULT_SETTINGS_ID,
      locale: "system",
      pendingSleepContextEventId: eventId,
    })
    .onConflictDoUpdate({
      target: appSettings.id,
      set: { pendingSleepContextEventId: eventId },
    });
}

/** Wipe all local care data and reset settings (keeps DB file + schema). */
export async function wipeAllLocalCareData(): Promise<void> {
  const db = await getDb();
  const { syncState, pendingSyncDeletes } = schema;

  await db.delete(sleepPauses);
  await db.delete(sleepEvents);
  await db.delete(feedingEvents);
  await db.delete(diaperEvents);
  await db.delete(bathEvents);
  await db.delete(wakeEvents);
  await db.delete(dayContextTags);
  await db.delete(dailyChoreCompletions);
  await db.delete(dailyChores);
  await db.delete(babies);
  await db.delete(pendingSyncDeletes);
  await db.delete(syncState);
  await db.delete(appSettings);

  await db.insert(appSettings).values({
    id: DEFAULT_SETTINGS_ID,
    locale: "system",
    activeBabyId: null,
    onboardingCompleted: 1,
    askSleepContext: 1,
    askNapExtension: 1,
    promptPendingSleepContext: 1,
    showDayContextChips: 1,
    showCalmNudges: 1,
    showSleepPrediction: 1,
    pendingSleepContextEventId: null,
  });
  await db.insert(syncState).values({
    id: "default",
    householdId: null,
    inviteCode: null,
    householdName: null,
    lastSyncedAt: null,
  });
}
