import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LockManager } from './lock';

async function sessionKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

describe('LockManager auto-lock', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('locks after the idle timeout and notifies listeners', async () => {
    const manager = new LockManager({ idleMs: 1000 });
    const onLock = vi.fn();
    manager.onLock(onLock);
    manager.setKey(await sessionKey());
    expect(manager.unlocked).toBe(true);
    vi.advanceTimersByTime(1001);
    expect(manager.unlocked).toBe(false);
    expect(manager.getKey()).toBeNull();
    expect(onLock).toHaveBeenCalledTimes(1);
    expect(() => manager.requireKey()).toThrow('LOCKED');
  });

  it('user activity defers the idle lock', async () => {
    const manager = new LockManager({ idleMs: 1000 });
    manager.setKey(await sessionKey());
    vi.advanceTimersByTime(800);
    manager.handleActivity();
    vi.advanceTimersByTime(800);
    expect(manager.unlocked).toBe(true); // timer restarted
    vi.advanceTimersByTime(300);
    expect(manager.unlocked).toBe(false);
  });

  it('locks after the hidden grace period; returning in time cancels it', async () => {
    const manager = new LockManager({ idleMs: 60_000, hiddenGraceMs: 5000 });
    manager.setKey(await sessionKey());
    manager.handleVisibility(true);
    vi.advanceTimersByTime(4000);
    manager.handleVisibility(false); // came back before grace expired
    vi.advanceTimersByTime(10_000);
    expect(manager.unlocked).toBe(true);
    manager.handleVisibility(true);
    vi.advanceTimersByTime(5001);
    expect(manager.unlocked).toBe(false);
  });

  it('does nothing on activity/visibility while already locked', async () => {
    const manager = new LockManager({ idleMs: 1000 });
    manager.handleActivity();
    manager.handleVisibility(true);
    vi.advanceTimersByTime(10_000);
    expect(manager.unlocked).toBe(false);
    expect(manager.getKey()).toBeNull();
  });

  it('dispose clears timers and listeners', async () => {
    const manager = new LockManager({ idleMs: 1000 });
    const onLock = vi.fn();
    manager.onLock(onLock);
    manager.setKey(await sessionKey());
    manager.dispose();
    expect(manager.unlocked).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(onLock).toHaveBeenCalledTimes(1); // only the dispose lock, no timer fire
  });
});
