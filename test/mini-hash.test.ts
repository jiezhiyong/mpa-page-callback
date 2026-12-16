import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPageCallback, encodeMiniHash, miniHashOnShow, type PageCallback } from '../src/index';

let pc: PageCallback | undefined;
const setHash = (hash: string) => {
  history.replaceState(null, '', `/page.html?x=1${hash}`);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
};

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/page.html?x=1');
});
afterEach(() => {
  pc?.destroy();
  pc = undefined;
});

describe('miniHashOnShow', () => {
  it('ingests a hash payload into the mailbox and delivers it', () => {
    pc = createPageCallback({ onShow: miniHashOnShow() });
    const fn = vi.fn();
    pc.on('city', fn);

    setHash(`#${encodeMiniHash('city', { name: '苏州' })}`);
    expect(fn).toHaveBeenCalledExactlyOnceWith({ name: '苏州' });
    expect(location.hash).toBe('');
    expect(location.search).toBe('?x=1');
    expect(localStorage.length).toBe(0);
  });

  it('keeps the hash route and other params intact', () => {
    pc = createPageCallback({ onShow: miniHashOnShow() });
    const fn = vi.fn();
    pc.on('k', fn);

    setHash(`#/list?a=1&${encodeMiniHash('k', 1)}`);
    expect(fn).toHaveBeenCalledWith(1);
    expect(location.hash).toBe('#/list?a=1');

    setHash(`#/list?${encodeMiniHash('k', 2)}&b=2`);
    expect(fn).toHaveBeenLastCalledWith(2);
    expect(location.hash).toBe('#/list?b=2');
  });

  it('signal-only hash triggers a pull of pending results', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    pc = createPageCallback({ onShow: miniHashOnShow() });
    const fn = vi.fn();
    pc.on('k', fn);
    createPageCallback().send('k', 'from-another-webview');
    expect(fn).not.toHaveBeenCalled();

    setHash(`#${encodeMiniHash()}`);
    expect(fn).toHaveBeenCalledExactlyOnceWith('from-another-webview');
    vi.unstubAllGlobals();
  });

  it('picks up a payload already present on first load', () => {
    history.replaceState(null, '', `/page.html#${encodeMiniHash('k', 'boot')}`);
    pc = createPageCallback({ onShow: miniHashOnShow() });
    const fn = vi.fn();
    pc.on('k', fn);
    expect(fn).toHaveBeenCalledExactlyOnceWith('boot');
    expect(location.hash).toBe('');
  });

  it('works with request/reply ids and custom namespace/param', async () => {
    pc = createPageCallback({ namespace: 'app', onShow: miniHashOnShow({ namespace: 'app', param: 'r' }) });
    const req = pc.request<string>();
    setHash(`#${encodeMiniHash(req.id, 'ok', 'r')}`);
    await expect(req.result).resolves.toBe('ok');
  });

  it('strips malformed payloads without throwing', () => {
    pc = createPageCallback({ onShow: miniHashOnShow() });
    pc.on('k', () => {});
    expect(() => setHash('#mpc=%7Bbad')).not.toThrow();
    expect(location.hash).toBe('');
  });
});
