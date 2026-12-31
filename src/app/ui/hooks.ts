import { useEffect, useState } from 'react';

/**
 * Shared UI hooks. `useLiveData` bridges Dexie's liveQuery observables into
 * React state with built-in loading/error handling (widget skeletons + error
 * states come for free); `useMediaQuery` powers responsive behavior.
 */

/** Structural view of a Dexie liveQuery observable (subscribe positional). */
export interface LiveObservable<T> {
  subscribe(onNext: (value: T) => void, onError?: (error: unknown) => void): { unsubscribe(): void };
}

export interface LiveDataState<T> {
  data?: T;
  error?: string;
  loading: boolean;
}

/**
 * Subscribe to a live query. The factory should be stable per render inputs;
 * pass `deps` to force resubscription when they change.
 */
export function useLiveData<T>(factory: () => LiveObservable<T>, deps: readonly unknown[] = []): LiveDataState<T> {
  const [state, setState] = useState<LiveDataState<T>>({ loading: true });

  useEffect(() => {
    let cancelled = false;
    let subscription: { unsubscribe(): void } | undefined;
    try {
      const observable = factory();
      subscription = observable.subscribe(
        (value) => {
          if (!cancelled) setState({ data: value, loading: false });
        },
        (error) => {
          if (!cancelled) {
            setState({ error: error instanceof Error ? error.message : String(error), loading: false });
          }
        },
      );
    } catch (error) {
      setState({ error: error instanceof Error ? error.message : String(error), loading: false });
    }
    return () => {
      cancelled = true;
      subscription?.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return state;
}

/** Reactive media query (mobile-first breakpoints per doc 09). */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    setMatches(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}

