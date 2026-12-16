import type { OnShowAdapter } from './adapters.js';
import { createMailbox, defaultStorage, prefixOf } from './mailbox.js';

export interface MiniHashOptions {
  /** Must match `createPageCallback({ namespace })`. Default `'mpc'`. */
  namespace?: string;
  /** Must match `createPageCallback({ ttl })`. Default 5 minutes. */
  ttl?: number;
  /** Hash param name. Default `'mpc'`. */
  param?: string;
  /** Default `window.localStorage`. */
  storage?: () => Storage | undefined;
}

interface HashPayload {
  /** mailbox key / request id */
  k: string;
  /** data */
  d: unknown;
  /** timestamp, makes every hash unique so `hashchange` always fires */
  t: number;
}

/**
 * Build the hash fragment a mini-program page appends to the `web-view` src.
 * Pure function — usable inside the mini-program itself.
 *
 *   prevPage.setData({ src: `${baseUrl}#${encodeMiniHash(cbId, data)}` })
 *
 * Omit `key` for a signal-only "page shown" ping.
 */
export const encodeMiniHash = (key?: string, data?: unknown, param = 'mpc'): string =>
  `${param}=${encodeURIComponent(
    JSON.stringify(key == null ? { t: Date.now() } : { k: key, d: data, t: Date.now() }),
  )}`;

/**
 * OnShowAdapter for WeChat (and similar) mini-program `web-view`.
 *
 * The mini-program cannot message the H5 directly, so it rewrites the
 * web-view src hash (no reload). Every `hashchange` counts as "page shown";
 * if the hash carries a payload (`#...mpc=<json>`), it is written into the
 * local mailbox first, then the `mpc=` segment is stripped from the URL.
 */
export const miniHashOnShow =
  (options: MiniHashOptions = {}): OnShowAdapter =>
  (cb) => {
    if (typeof window === 'undefined') return () => {};
    const { namespace = 'mpc', ttl = 5 * 60_000, param = 'mpc', storage = defaultStorage } = options;
    const mailbox = createMailbox(storage, prefixOf(namespace));
    const re = new RegExp(`([#?&])${param}=([^&]*)&?`);

    const ingest = (): boolean => {
      const m = location.hash.match(re);
      if (!m) return false;
      try {
        const p = JSON.parse(decodeURIComponent(m[2])) as Partial<HashPayload>;
        if (typeof p.k === 'string') mailbox.put(p.k, p.d, ttl);
      } catch {
        /* malformed payload: still strip it */
      }
      const hash = location.hash.replace(re, '$1').replace(/[?&]$/, '');
      history.replaceState(history.state, '', location.pathname + location.search + (hash === '#' ? '' : hash));
      return true;
    };

    const onHashChange = () => {
      ingest();
      cb();
    };

    // payload already present on first load (page re-created by the mini-program)
    if (ingest()) cb();
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  };
