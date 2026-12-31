/**
 * Thin, fully-guarded wrapper around the browser Notification API.
 *
 * LIMITATIONS (why this module ALSO has an in-app fallback):
 * - Notifications only appear while the OS grants permission AND the page
 *   (or an active service worker) is alive. Without a push service, a CLOSED
 *   PWA receives nothing — timers do not run in the background.
 * - iOS only supports notifications from installed PWAs, and only after an
 *   explicit user gesture + permission grant.
 * - Browsers throttle/coalesce notifications under Do-Not-Disturb profiles.
 * Everything degrades gracefully here: unsupported environments report
 * 'unsupported' instead of throwing.
 */

export type PermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

function hasNotificationApi(): boolean {
  return typeof globalThis !== 'undefined' && 'Notification' in globalThis;
}

export function notificationPermissionState(): PermissionState {
  if (!hasNotificationApi()) return 'unsupported';
  return globalThis.Notification.permission as PermissionState;
}

/** Ask the user once; resolves to the resulting state ('unsupported' safe). */
export async function requestNotificationPermission(): Promise<PermissionState> {
  if (!hasNotificationApi()) return 'unsupported';
  try {
    const result = await globalThis.Notification.requestPermission();
    return result as PermissionState;
  } catch {
    return notificationPermissionState();
  }
}

/**
 * Best-effort local notification. Returns false when the channel is
 * unavailable or the OS rejects the call — callers fall back to in-app UI.
 */
export function showLocalNotification(title: string, body: string, tag?: string): boolean {
  if (!hasNotificationApi() || globalThis.Notification.permission !== 'granted') return false;
  try {
    new globalThis.Notification(title, { body, tag, silent: false });
    return true;
  } catch {
    return false;
  }
}

/** Adapts the wrapper to the medication engine's ReminderNotifier shape. */
export function createBrowserReminderNotifier() {
  return {
    canDeliver: () => notificationPermissionState() === 'granted',
    send: async (payload: { title: string; body: string; tag: string }) =>
      showLocalNotification(payload.title, payload.body, payload.tag),
  };
}