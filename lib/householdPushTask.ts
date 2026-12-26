/**
 * Headless handler for household silent pushes. Must be imported at app start
 * so iOS can run JS while the partner phone is backgrounded or locked.
 */
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';

import { isHouseholdSyncPushData } from '@/lib/householdPushPayload';

export const HOUSEHOLD_PUSH_TASK = 'RELAXO-HOUSEHOLD-SYNC';

function payloadData(data: Notifications.NotificationTaskPayload): unknown {
  if ('actionIdentifier' in data) {
    return data.notification?.request?.content?.data;
  }
  const nested = data.data;
  if (nested && typeof nested === 'object') {
    if (typeof nested.dataString === 'string') {
      try {
        return JSON.parse(nested.dataString);
      } catch {
        // Fall through to the nested object.
      }
    }
    return nested;
  }
  return data;
}

TaskManager.defineTask<Notifications.NotificationTaskPayload>(
  HOUSEHOLD_PUSH_TASK,
  async ({ data, error }) => {
    if (error) {
      return Notifications.BackgroundNotificationTaskResult.Failed;
    }
    if ('actionIdentifier' in data) {
      return Notifications.BackgroundNotificationTaskResult.NoData;
    }
    if (!isHouseholdSyncPushData(payloadData(data))) {
      return Notifications.BackgroundNotificationTaskResult.NoData;
    }

    try {
      const { syncHouseholdData } = await import('@/lib/sync');
      const result = await syncHouseholdData();
      if (!result.ok) {
        return Notifications.BackgroundNotificationTaskResult.Failed;
      }
      const { refreshHouseholdUiFromLocal } = await import('@/lib/householdUiRefresh');
      await refreshHouseholdUiFromLocal();
      return Notifications.BackgroundNotificationTaskResult.NewData;
    } catch {
      return Notifications.BackgroundNotificationTaskResult.Failed;
    }
  }
);

void Notifications.registerTaskAsync(HOUSEHOLD_PUSH_TASK);
