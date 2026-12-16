# mpa-page-callback

> Page return callbacks for **MPA & Hybrid WebView** — 多页应用 / Hybrid 容器下「打开页面 → 返回时拿结果」的极简方案。

- **~2 KB** gzipped（含唯一依赖 [`nanoevents`](https://github.com/ai/nanoevents)），ESM，零全局副作用
- **Push + Pull 双保险**：`BroadcastChannel` 实时唤醒（无则自动降级 `storage` 事件）+ `onShow` 主动拉取兜底
- **PendingMailbox**：`localStorage` 一次性信箱，TTL 过期 + 幂等消费（读即删，谁先到谁消费）
- **可插拔 `OnShowAdapter`**：默认浏览器 `pageshow` / `visibilitychange`，App JSBridge、小程序 `web-view` 一行接入

一次性解决三个经典坑：**WebView 后台冻结丢事件**、**返回触发多次 onShow 导致重复回调**、**连续两次写入相同值不触发 `storage` 事件**。

## 安装

```bash
pnpm add mpa-page-callback
```

## 快速上手

```ts
// shared/page-callback.ts —— 每个项目创建一个实例
import { createPageCallback } from 'mpa-page-callback';

export const pageCallback = createPageCallback();
```

### 方式一：Promise 风格（类似 `startActivityForResult`）

```ts
// A 页：打开城市选择页并等待结果
const req = pageCallback.request<{ city: string }>({ timeout: 10 * 60_000 });
location.href = req.withUrl('/city-select.html'); // → /city-select.html?_cbId=xxx
const { city } = await req.result;
```

```ts
// B 页（城市选择页）：回传并返回
pageCallback.reply({ city: '苏州' }); // 自动从当前 URL 读取 _cbId
history.back();
```

### 方式二：按 key 监听（兼容老项目 `backKey` 心智）

```ts
// A 页
const off = pageCallback.on<{ city: string }>('citySelect', (data) => {
  console.log(data.city);
});

// B 页
pageCallback.send('citySelect', { city: '苏州' });
```

> `on()` 注册时会立刻检查信箱：如果 A 页被系统回收后重建，之前写入的结果依然能在重新注册时收到（TTL 内）。

### React Hook（可选，5 行自行封装）

```ts
import { useEffect, useRef } from 'react';

export function usePageCallback<T>(key: string, handler: (data: T) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => pageCallback.on<T>(key, (d) => ref.current(d)), [key]);
}
```

## Hybrid 容器适配

`OnShowAdapter` 只有一个签名：`(cb) => unsubscribe`。

```ts
import { createPageCallback, combineOnShow, webOnShow, miniHashOnShow, type OnShowAdapter } from 'mpa-page-callback';

// App JSBridge
const appOnShow: OnShowAdapter = (cb) => bridge.subscribe('pageShow', cb); // 返回取消函数

export const pageCallback = createPageCallback({
  onShow: isApp()
    ? combineOnShow(webOnShow, appOnShow)
    : isMiniProgram()
      ? combineOnShow(webOnShow, miniHashOnShow())
      : webOnShow,
});
```

拉取是幂等的，多个适配器同时触发、或同一次返回触发多次 onShow 都不会重复回调。

### 微信小程序 `web-view`：`miniHashOnShow`

微信没有「小程序 → H5」的通信 API，只能由小程序改写 `web-view` 的 src hash（不会刷新页面）。`miniHashOnShow` 把每次 `hashchange` 视为一次 onShow；如果 hash 中带有数据（`mpc=<json>`），会先写入 H5 本地信箱，再从 URL 中移除该片段，后续消费与普通 `send` 完全一致。

```js
// 小程序端（可直接 import { encodeMiniHash } from 'mpa-page-callback'，纯函数无 DOM 依赖）

// ① 仅通知「页面显示」：web-view 所在页面的 onShow
onShow() {
  this.setData({ src: `${this.baseUrl}#${encodeMiniHash()}` });
}

// ② 小程序原生页带数据返回给 H5（cbId 由 H5 通过 request().id 传过来）
const pages = getCurrentPages();
const webviewPage = pages[pages.length - 2];
webviewPage.setData({ src: `${webviewPage.baseUrl}#${encodeMiniHash(cbId, { city: '苏州' })}` });
wx.navigateBack();
```

注意事项：

- `encodeMiniHash` 内置时间戳，保证每次 hash 都不同，`hashchange` 必定触发。
- H5 使用 hash 路由时，把片段拼在路由 query 上即可：`#/list?a=1&mpc=...`，移除后路由保持 `#/list?a=1`。
- `miniHashOnShow({ namespace, ttl })` 需与 `createPageCallback` 保持一致；参数名可通过 `param` 修改（默认 `mpc`）。
- hash 有长度限制，数据较大时只传 id，由 H5 收到后自行请求后端。

## API

### `createPageCallback(options?)`

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `namespace` | `'mpc'` | storage key 前缀（`__mpc__:`）与 `BroadcastChannel` 名称 |
| `ttl` | `300000` | 信箱条目有效期（ms） |
| `onShow` | `webOnShow` | 页面重新可见的触发源 |
| `storage` | `() => localStorage` | 存储后端（返回 `undefined` 视为不可用） |
| `param` | `'_cbId'` | `request` / `reply` 使用的 URL 参数名 |

### 实例方法

| 方法 | 说明 |
| --- | --- |
| `on(key, handler) => unbind` | 监听结果；有待消费结果时立即投递 |
| `once(key, handler) => unbind` | 只接收一次 |
| `send(key, data) => boolean` | 写入信箱 + 实时唤醒；存储不可用时返回 `false` |
| `request({ id?, timeout? })` | 返回 `{ id, withUrl(url), result, cancel() }` |
| `reply(data, url?) => boolean` | 回复 URL（默认当前页）中的请求 id |
| `getRequestId(url?)` | 依次从 search、hash 中的 query 读取请求 id |
| `check(key?)` | 手动拉取（全部已监听 key 或指定 key） |
| `purge()` | 清理当前命名空间下过期 / 损坏的条目（首次 `on` 时自动执行） |
| `destroy()` | 解绑所有监听、关闭通道 |

底层积木同样导出：`createMailbox`、`createTransport`、`webOnShow`、`combineOnShow`、`miniHashOnShow`、`encodeMiniHash`。

## 工作原理

```text
B 页 send(key, data)
  ├─ localStorage['__mpc__:key'] = { d: data, e: expiresAt, n: nonce }   ← 信箱（持久）
  └─ BroadcastChannel.postMessage({ key })                               ← 唤醒（可丢）

A 页在以下任一时机执行 pull(key)：读取 → 删除 → 未过期且 nonce 未见过 → emit
  ① BroadcastChannel 消息   ② storage 事件（降级）   ③ onShow   ④ on() 注册时
```

- 只有当前页面存在该 key 的监听者时才会消费，否则条目保留给后续监听者。
- 通道只传 key，不传数据：即使实时消息丢失，数据也不会丢。

## 兼容性

- `BroadcastChannel`：iOS 15.4+ / Android WebView 54+；更低版本自动走 `storage` 事件 + onShow 拉取。
- 产物为 ES2018 ESM；依赖 `nanoevents` 使用了 `||=` / `?.`，如需支持更老的 WebView，请让构建工具转译 `node_modules/nanoevents`。
- 要求 A、B 页**同源**并共享 `localStorage`（同一 App 内多个 WebView 一般满足；部分 App 未共享 `WKProcessPool` 时请由容器侧确认）。

## License

MIT
