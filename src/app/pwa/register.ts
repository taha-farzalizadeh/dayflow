/**
 * Service-worker registration helper — fully guarded so it is a no-op in
 * unsupported environments (older browsers, non-secure contexts, Node tests).
 * Returns a status string instead of throwing; callers log and move on.
 */
export type SwRegistrationStatus = 'unsupported' | 'registered' | 'failed';

interface MinimalServiceWorkerContainer {
  register(scriptURL: string, options?: { scope?: string }): Promise<unknown>;
}

export async function registerServiceWorker(scriptUrl = import.meta.env.BASE_URL + 'sw.js'): Promise<SwRegistrationStatus> {
  try {
    const nav = globalThis.navigator as Navigator | undefined;
    if (!nav || !('serviceWorker' in nav)) return 'unsupported';
    if (typeof location !== 'undefined') {
      const secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
      if (!secure) return 'unsupported'; // SWs require a secure context
    }
    const container = (nav as unknown as { serviceWorker: MinimalServiceWorkerContainer }).serviceWorker;
    await container.register(scriptUrl, { scope: import.meta.env.BASE_URL });
    return 'registered';
  } catch {
    return 'failed';
  }
}