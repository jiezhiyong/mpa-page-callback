import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  combineOnShow,
  createPageCallback,
  type OnShowAdapter,
  type PageCallback,
} from '../src/index';

/** Manually triggerable onShow adapter. */
const manualShow = () => {
  const cbs = new Set<() => void>();
  const adapter: OnShowAdapter = (cb) => {
    cbs.add(cb);
    return () => cbs.delete(cb);
  };
  return { adapter, show: () => cbs.forEach((cb) => cb()), size: () => cbs.size };
};

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const instances: PageCallback[] = [];
const make = (...args: Parameters<typeof createPageCallback>) => {
  const pc = createPageCallback(...args);
  instances.push(pc);
  return pc;
};

beforeEach(() => localStorage.clear());
afterEach(() => {
  instances.splice(0).forEach((pc) => pc.destroy());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('mailbox pull', () => {
  it('delivers a pending result when a listener registers, then consumes it', () => {
    const b = make();
    const a = make();
    b.send('pick', { id: 1 });
    expect(localStorage.length).toBe(1);

    const fn = vi.fn();
    a.on('pick', fn);
    expect(fn).toHaveBeenCalledExactlyOnceWith({ id: 1 });
    expect(localStorage.length).toBe(0);
  });

  it('keeps the result when nobody listens yet', () => {
    const a = make();
    a.send('later', 1);
    a.check();
    expect(localStorage.length).toBe(1);
  });

  it('onShow triggers a pull exactly once (idempotent)', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const { adapter, show } = manualShow();
    const a = make({ onShow: adapter });
    const b = make();
    const fn = vi.fn();
    a.on('k', fn);

    b.send('k', 'x');
    expect(fn).not.toHaveBeenCalled(); // no realtime channel, page "frozen"
    show();
    show();
    expect(fn).toHaveBeenCalledExactlyOnceWith('x');
  });

  it('identical payloads sent twice are delivered twice', () => {
    const { adapter, show } = manualShow();
    const a = make({ onShow: adapter });
    const fn = vi.fn();
    a.on('k', fn);
    a.send('k', 'same');
    show();
    a.send('k', 'same');
    show();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('expired entries are dropped and purged', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const a = make({ ttl: 1000 });
    a.send('old', 1);
    a.send('old2', 2);
    vi.setSystemTime(Date.now() + 2000);

    a.purge();
    expect(localStorage.length).toBe(0);

    a.send('old', 1);
    vi.setSystemTime(Date.now() + 2000);
    const fn = vi.fn();
    a.on('old', fn);
    expect(fn).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });

  it('ignores corrupted entries and other namespaces', () => {
    localStorage.setItem('__mpc__:bad', '{oops');
    localStorage.setItem('unrelated', '1');
    const a = make({ namespace: 'mpc' });
    const fn = vi.fn();
    a.on('bad', fn);
    expect(fn).not.toHaveBeenCalled();
    expect(localStorage.getItem('unrelated')).toBe('1');
  });

  it('send returns false when storage is unavailable', () => {
    const a = make({ storage: () => undefined });
    expect(a.send('k', 1)).toBe(false);
  });
});

describe('transport push', () => {
  it('BroadcastChannel wakes the listener in another page', async () => {
    const a = make({ onShow: manualShow().adapter });
    const b = make();
    const fn = vi.fn();
    a.on('k', fn);
    b.send('k', 42);
    await tick();
    expect(fn).toHaveBeenCalledExactlyOnceWith(42);
    expect(localStorage.length).toBe(0);
  });

  it('falls back to the storage event without BroadcastChannel', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const a = make({ onShow: manualShow().adapter });
    const fn = vi.fn();
    a.on('k', fn);

    // simulate a write coming from another document
    localStorage.setItem('__mpc__:k', JSON.stringify({ d: 'y', e: Date.now() + 1e4, n: 'n1' }));
    window.dispatchEvent(
      new StorageEvent('storage', { key: '__mpc__:k', newValue: localStorage.getItem('__mpc__:k') }),
    );
    expect(fn).toHaveBeenCalledExactlyOnceWith('y');
  });

  it('unbind stops delivery and leaves data in the mailbox', async () => {
    const a = make({ onShow: manualShow().adapter });
    const b = make();
    const fn = vi.fn();
    const off = a.on('k', fn);
    off();
    b.send('k', 1);
    await tick();
    expect(fn).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(1);
  });

  it('once fires a single time even for a synchronously pending result', () => {
    const { adapter, show } = manualShow();
    const a = make({ onShow: adapter });
    a.send('k', 1);
    const fn = vi.fn();
    a.once('k', fn);
    a.send('k', 2);
    show();
    expect(fn).toHaveBeenCalledExactlyOnceWith(1);
  });
});

describe('request / reply', () => {
  it('round-trips through the URL param', async () => {
    const a = make();
    const b = make();
    const req = a.request<{ city: string }>();
    const url = req.withUrl('https://x.com/city.html?from=a#/list');
    expect(url).toBe(`https://x.com/city.html?from=a&_cbId=${req.id}#/list`);

    expect(b.getRequestId(url)).toBe(req.id);
    expect(b.reply({ city: 'SZ' }, url)).toBe(true);
    await expect(req.result).resolves.toEqual({ city: 'SZ' });
  });

  it('reads the id from a hash-router query', () => {
    const a = make({ param: 'cb' });
    expect(a.getRequestId('https://x.com/i.html#/p?cb=abc')).toBe('abc');
    expect(a.getRequestId('https://x.com/i.html')).toBeNull();
    expect(a.reply(1, 'https://x.com/i.html')).toBe(false);
  });

  it('times out and cancels', async () => {
    const a = make();
    await expect(a.request({ timeout: 10 }).result).rejects.toThrow(/timed out/);
    const r = a.request();
    r.cancel();
    await expect(r.result).rejects.toThrow(/cancelled/);
  });

  it('a fixed id survives an opener reload (new instance)', async () => {
    const b = make();
    b.send('fixed', 'ok');
    const reloaded = make();
    await expect(reloaded.request({ id: 'fixed' }).result).resolves.toBe('ok');
  });
});

describe('adapters', () => {
  it('combineOnShow subscribes and unsubscribes all', () => {
    const m1 = manualShow();
    const m2 = manualShow();
    const cb = vi.fn();
    const off = combineOnShow(m1.adapter, m2.adapter)(cb);
    m1.show();
    m2.show();
    expect(cb).toHaveBeenCalledTimes(2);
    off();
    expect(m1.size() + m2.size()).toBe(0);
  });

  it('default webOnShow reacts to pageshow', () => {
    const a = make();
    const fn = vi.fn();
    a.on('k', fn);
    localStorage.setItem('__mpc__:k', JSON.stringify({ d: 1, e: Date.now() + 1e4, n: 'z' }));
    window.dispatchEvent(new Event('pageshow'));
    expect(fn).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('destroy unsubscribes onShow', () => {
    const m = manualShow();
    const a = make({ onShow: m.adapter });
    a.on('k', () => {});
    expect(m.size()).toBe(1);
    a.destroy();
    expect(m.size()).toBe(0);
  });
});
