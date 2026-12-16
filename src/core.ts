import { createNanoEvents, type Unsubscribe } from 'nanoevents';
import { webOnShow, type OnShowAdapter } from './adapters.js';
import { createMailbox, defaultStorage, prefixOf, uid, type Mailbox } from './mailbox.js';
import { createTransport, type Transport } from './transport.js';

export interface PageCallbackOptions {
  /** Storage key prefix & BroadcastChannel name. Default `'mpc'`. */
  namespace?: string;
  /** Mailbox entry lifetime in ms. Default 5 minutes. */
  ttl?: number;
  /** "Page visible again" source. Default {@link webOnShow}. */
  onShow?: OnShowAdapter;
  /** Storage backend. Default `window.localStorage`. */
  storage?: () => Storage | undefined;
  /** URL query param carrying the request id. Default `'_cbId'`. */
  param?: string;
}

export interface RequestOptions {
  /** Fixed id instead of a random one (survives opener reload). */
  id?: string;
  /** Reject `result` after N ms. Default: never. */
  timeout?: number;
}

export interface PageRequest<T> {
  id: string;
  /** Append `param=id` to a target URL. */
  withUrl(url: string): string;
  /** Resolves with the first result delivered for `id`. */
  result: Promise<T>;
  /** Stop waiting (rejects `result` with `AbortError`-like error). */
  cancel(): void;
}

export interface PageCallback {
  /** Listen for results on `key`. Pending result (if any) is delivered immediately. */
  on<T = unknown>(key: string, handler: (data: T) => void): Unsubscribe;
  /** Like `on`, auto-unbinds after the first delivery. */
  once<T = unknown>(key: string, handler: (data: T) => void): Unsubscribe;
  /** Deliver `data` to whoever listens on `key` (now, or when that page shows again). */
  send<T = unknown>(key: string, data: T): boolean;
  /** Promise style: open a page and await its reply. */
  request<T = unknown>(options?: RequestOptions): PageRequest<T>;
  /** Reply to the request id found in `url` (default: current location). */
  reply<T = unknown>(data: T, url?: string): boolean;
  /** Read the request id from `url` (search first, then hash query). */
  getRequestId(url?: string): string | null;
  /** Pull pending results now (all listened keys, or one). */
  check(key?: string): void;
  /** Remove expired mailbox entries under this namespace. */
  purge(): void;
  /** Unbind everything and close the channel. */
  destroy(): void;
}

const currentHref = () => (typeof location !== 'undefined' ? location.href : '');

export function createPageCallback(options: PageCallbackOptions = {}): PageCallback {
  const {
    namespace = 'mpc',
    ttl = 5 * 60_000,
    onShow = webOnShow,
    storage = defaultStorage,
    param = '_cbId',
  } = options;

  const prefix = prefixOf(namespace);
  const emitter = createNanoEvents<Record<string, (data: unknown) => void>>();
  const mailbox: Mailbox = createMailbox(storage, prefix);
  const seen = new Set<string>();

  let transport: Transport | null = null;
  let stop: (() => void) | null = null;

  const getTransport = () => (transport ??= createTransport(namespace, prefix));

  const hasListener = (key: string) => !!emitter.events[key]?.length;

  const pull = (key: string) => {
    if (!hasListener(key)) return; // keep it in the mailbox for a future listener
    const env = mailbox.take(key);
    if (!env || seen.has(env.n)) return;
    seen.add(env.n);
    emitter.emit(key, env.d);
  };

  const pullAll = () => Object.keys(emitter.events).forEach(pull);

  const start = () => {
    if (stop) return;
    mailbox.purge();
    const offSignal = getTransport().listen(pull);
    const offShow = onShow(pullAll);
    stop = () => {
      offSignal();
      offShow();
    };
  };

  const on: PageCallback['on'] = (key, handler) => {
    start();
    const unbind = emitter.on(key, handler as (data: unknown) => void);
    pull(key);
    return unbind;
  };

  const once: PageCallback['once'] = (key, handler) => {
    // `on` may deliver synchronously (pending result), so guard with a flag.
    let done = false;
    const unbind = on(key, (data) => {
      if (done) return;
      done = true;
      Promise.resolve().then(() => unbind());
      handler(data as never);
    });
    if (done) unbind();
    return unbind;
  };

  const send: PageCallback['send'] = (key, data) => {
    if (mailbox.put(key, data, ttl) == null) return false;
    getTransport().post(key);
    return true;
  };

  const getRequestId: PageCallback['getRequestId'] = (url = currentHref()) => {
    const [beforeHash, hash = ''] = url.split('#');
    const qs = (s: string) => {
      const i = s.indexOf('?');
      return i < 0 ? null : new URLSearchParams(s.slice(i + 1)).get(param);
    };
    return qs(beforeHash) ?? qs(hash);
  };

  const withParam = (url: string, id: string) => {
    const i = url.indexOf('#');
    const base = i < 0 ? url : url.slice(0, i);
    const hash = i < 0 ? '' : url.slice(i);
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}${encodeURIComponent(param)}=${encodeURIComponent(id)}${hash}`;
  };

  const request: PageCallback['request'] = <T>(opts: RequestOptions = {}) => {
    const id = opts.id ?? uid();
    let cancel = () => {};
    const result = new Promise<T>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const unbind = once<T>(id, (data) => {
        settled = true;
        clearTimeout(timer);
        resolve(data);
      });
      const fail = (msg: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        unbind();
        reject(new Error(`[mpa-page-callback] request "${id}" ${msg}`));
      };
      if (!settled && opts.timeout != null) {
        timer = setTimeout(() => fail('timed out'), opts.timeout);
      }
      cancel = () => fail('cancelled');
    });
    return { id, result, cancel: () => cancel(), withUrl: (url) => withParam(url, id) };
  };

  const reply: PageCallback['reply'] = (data, url) => {
    const id = getRequestId(url);
    return id ? send(id, data) : false;
  };

  return {
    on,
    once,
    send,
    request,
    reply,
    getRequestId,
    check: (key) => (key ? pull(key) : pullAll()),
    purge: () => mailbox.purge(),
    destroy() {
      stop?.();
      stop = null;
      transport?.close();
      transport = null;
      emitter.events = {};
      seen.clear();
    },
  };
}
