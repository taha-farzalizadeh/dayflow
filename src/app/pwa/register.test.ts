import manifestRaw from '../../../public/manifest.webmanifest?raw';
import swSource from '../../../public/sw.js?raw';
import { describe, expect, it } from 'vitest';
import { registerServiceWorker } from './register';

/**
 * PWA/offline-install guards. NOTE ON COVERAGE: real install/update flows
 * need a served browser (E2E territory); what IS verified here:
 *  - the registration helper's environment guards and happy path,
 *  - the manifest is valid JSON with the required install fields,
 *  - the SW source carries the version-keyed invalidation contract.
 */

describe('service worker registration helper', () => {
  /** Node exposes `navigator` as a getter-only global — swap it safely. */
  function withNavigator<T>(fake: unknown, run: () => Promise<T>): Promise<T> {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { value: fake, configurable: true, writable: true });
    return run().finally(() => {
      if (original) Object.defineProperty(globalThis, 'navigator', original);
      else delete (globalThis as Record<string, unknown>)['navigator'];
    });
  }

  it('reports "registered" and calls register() when the API exists', async () => {
    const registered: Array<{ url: string; options?: { scope?: string } }> = [];
    const status = await withNavigator(
      {
        serviceWorker: {
          register: async (url: string, options?: { scope?: string }) => {
            registered.push({ url, options });
            return {};
          },
        },
      },
      () => registerServiceWorker(),
    );
    expect(status).toBe('registered');
    expect(registered[0]).toMatchObject({ url: '/sw.js', options: { scope: '/' } });
  });

  it('degrades to "unsupported" without the ServiceWorker API and never throws on failures', async () => {
    // Bare navigator (Node's own has no serviceWorker) → unsupported.
    expect(await registerServiceWorker()).toBe('unsupported');

    const failedStatus = await withNavigator(
      { serviceWorker: { register: async () => { throw new Error('boom'); } } },
      () => registerServiceWorker(),
    );
    expect(failedStatus).toBe('failed');
  });
});

describe('PWA assets', () => {
  it('manifest is valid JSON carrying install-critical fields', () => {
    const manifest = JSON.parse(manifestRaw) as Record<string, unknown>;
    expect(manifest['name']).toBeTruthy();
    expect(manifest['start_url']).toBe('./');
    expect(manifest['display']).toBe('standalone');
  });

  it('service worker ships version-keyed cache invalidation + shell precache', () => {
    expect(swSource).toContain("const CACHE_VERSION = 'dayflow-v20'");
    expect(swSource).toContain("caches.delete(k)"); // old caches purged on activate
    expect(swSource).toContain("'./index.html'");     // app shell precached
    expect(swSource).toContain("skipWaiting");
  });
});