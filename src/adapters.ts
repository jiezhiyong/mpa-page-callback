/**
 * OnShowAdapter: "this page became visible again" for a given container.
 * Returns an unsubscribe function.
 *
 * Plug in your own for App JSBridge / mini-program web-view, e.g.
 *   const jsbridgeOnShow: OnShowAdapter = (cb) => bridge.on('pageShow', cb);
 */
export type OnShowAdapter = (cb: () => void) => () => void;

/** Standard browser: bfcache restore (`pageshow`) + tab/WebView visible again. */
export const webOnShow: OnShowAdapter = (cb) => {
  if (typeof window === 'undefined') return () => {};
  const onPageShow = () => cb();
  const onVisible = () => {
    if (document.visibilityState === 'visible') cb();
  };
  window.addEventListener('pageshow', onPageShow);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    window.removeEventListener('pageshow', onPageShow);
    document.removeEventListener('visibilitychange', onVisible);
  };
};

/** Run several adapters at once (e.g. web + JSBridge). Pulls are idempotent. */
export const combineOnShow =
  (...adapters: OnShowAdapter[]): OnShowAdapter =>
  (cb) => {
    const offs = adapters.map((a) => a(cb));
    return () => offs.forEach((off) => off());
  };
