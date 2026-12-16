/**
 * Realtime "wake-up" signal between same-origin pages / WebViews.
 *
 * Only a mailbox key travels over the wire — the payload itself lives in the
 * mailbox (storage), so the transport may lose messages without losing data.
 *
 * - Native `BroadcastChannel` when available.
 * - `storage` event is always listened to as well: the mailbox write itself
 *   fires it in other documents, so old WebViews get a free fallback.
 */
export interface Transport {
  post(key: string): void;
  listen(cb: (key: string) => void): () => void;
  close(): void;
}

export function createTransport(channel: string, prefix: string): Transport {
  const hasWindow = typeof window !== 'undefined';
  const bc =
    typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(channel) : null;

  return {
    post(key) {
      bc?.postMessage({ key });
    },
    listen(cb) {
      const onMessage = (e: MessageEvent) => {
        const key = e.data?.key;
        if (typeof key === 'string') cb(key);
      };
      const onStorage = (e: StorageEvent) => {
        if (e.key && e.newValue != null && e.key.startsWith(prefix)) {
          cb(e.key.slice(prefix.length));
        }
      };
      bc?.addEventListener('message', onMessage);
      if (hasWindow) window.addEventListener('storage', onStorage);
      return () => {
        bc?.removeEventListener('message', onMessage);
        if (hasWindow) window.removeEventListener('storage', onStorage);
      };
    },
    close() {
      bc?.close();
    },
  };
}
