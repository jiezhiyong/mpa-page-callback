/**
 * PendingMailbox: one-shot, TTL-bound slots in storage.
 *
 * `take()` reads AND deletes, so whoever gets there first (realtime signal,
 * onShow pull, or listener registration) consumes it; later attempts see
 * nothing. Each envelope carries a nonce so repeated writes of identical data
 * still produce a different storage value (and a `storage` event).
 */
export interface Envelope<T = unknown> {
  /** payload */
  d: T;
  /** expiresAt (ms epoch) */
  e: number;
  /** nonce */
  n: string;
}

export interface Mailbox {
  put<T>(key: string, data: T, ttl: number): string | null;
  take<T>(key: string): Envelope<T> | null;
  purge(): void;
}

export const uid = (): string =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

/** Storage key prefix for a namespace. */
export const prefixOf = (namespace: string): string => `__${namespace}__:`;

export const defaultStorage = (): Storage | undefined => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined; // access denied (sandboxed iframe, some private modes)
  }
};

export function createMailbox(
  getStorage: () => Storage | undefined,
  prefix: string,
  now: () => number = Date.now,
): Mailbox {
  const parse = (raw: string | null): Envelope | null => {
    if (raw == null) return null;
    try {
      const env = JSON.parse(raw) as Envelope;
      return env && typeof env.e === 'number' ? env : null;
    } catch {
      return null;
    }
  };

  return {
    put(key, data, ttl) {
      const storage = getStorage();
      if (!storage) return null;
      const env: Envelope = { d: data, e: now() + ttl, n: uid() };
      try {
        storage.setItem(prefix + key, JSON.stringify(env));
        return env.n;
      } catch {
        return null; // quota exceeded / private mode
      }
    },

    take<T>(key: string) {
      const storage = getStorage();
      if (!storage) return null;
      try {
        const fullKey = prefix + key;
        const raw = storage.getItem(fullKey);
        if (raw == null) return null;
        storage.removeItem(fullKey);
        const env = parse(raw);
        return env && env.e > now() ? (env as Envelope<T>) : null;
      } catch {
        return null;
      }
    },

    purge() {
      const storage = getStorage();
      if (!storage) return;
      try {
        const t = now();
        for (let i = storage.length - 1; i >= 0; i--) {
          const k = storage.key(i);
          if (!k || !k.startsWith(prefix)) continue;
          const env = parse(storage.getItem(k));
          if (!env || env.e <= t) storage.removeItem(k);
        }
      } catch {
        /* ignore */
      }
    },
  };
}
