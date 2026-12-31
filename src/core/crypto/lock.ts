/**
 * In-memory session key holder with automatic locking.
 * - The CryptoKey lives ONLY here (never persisted, never in localStorage).
 * - Auto-lock after idle timeout and after a grace period while hidden.
 * - `lock()` drops the reference. Honest limitation: JS cannot zero the
 *   underlying key memory; the browser may retain it until GC. Non-
 *   extractable keys prevent re-export by scripts, not use while unlocked.
 */
export interface LockManagerOptions {
  idleMs?: number;          // default 5 minutes
  hiddenGraceMs?: number;   // default 30 seconds after tab hidden
}

export class LockManager {
  private key: CryptoKey | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  private readonly idleMs: number;
  private readonly hiddenGraceMs: number;
  private detachFns: Array<() => void> = [];

  constructor(options: LockManagerOptions = {}) {
    this.idleMs = options.idleMs ?? 5 * 60_000;
    this.hiddenGraceMs = options.hiddenGraceMs ?? 30_000;
  }

  get unlocked(): boolean { return this.key !== null; }
  getKey(): CryptoKey | null { return this.key; }

  requireKey(): CryptoKey {
    if (!this.key) throw new Error('LOCKED');
    return this.key;
  }

  setKey(key: CryptoKey): void {
    this.key = key;
    this.resetIdle();
  }

  lock(): void {
    this.key = null;
    this.clearTimers();
    for (const listener of this.listeners) listener();
  }

  onLock(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Call on user activity (pointer/key events) to defer idle lock. */
  handleActivity(): void {
    if (this.unlocked) this.resetIdle();
  }

  handleVisibility(hidden: boolean): void {
    if (!this.unlocked) return;
    if (hidden) {
      this.clearIdle();
      this.hiddenTimer = setTimeout(() => this.lock(), this.hiddenGraceMs);
    } else {
      this.clearHidden();
      this.resetIdle();
    }
  }

  /** Wire DOM events in the browser. Returns a detach function. */
  attach(win: Window): () => void {
    const activity = () => this.handleActivity();
    const visibility = () => this.handleVisibility(win.document.hidden);
    win.addEventListener('pointerdown', activity, { passive: true });
    win.addEventListener('keydown', activity);
    win.document.addEventListener('visibilitychange', visibility);
    const detach = () => {
      win.removeEventListener('pointerdown', activity);
      win.removeEventListener('keydown', activity);
      win.document.removeEventListener('visibilitychange', visibility);
      this.clearTimers();
    };
    this.detachFns.push(detach);
    return detach;
  }

  dispose(): void {
    for (const detach of this.detachFns) detach();
    this.detachFns = [];
    this.lock();
    this.listeners.clear();
  }

  private resetIdle(): void {
    this.clearIdle();
    this.idleTimer = setTimeout(() => this.lock(), this.idleMs);
  }
  private clearIdle(): void {
    if (this.idleTimer !== null) { clearTimeout(this.idleTimer); this.idleTimer = null; }
  }
  private clearHidden(): void {
    if (this.hiddenTimer !== null) { clearTimeout(this.hiddenTimer); this.hiddenTimer = null; }
  }
  private clearTimers(): void { this.clearIdle(); this.clearHidden(); }
}
