# 发布指南（Releasing）

本文档说明如何将 `mpa-page-callback` 发布到 npm（官方源或公司私服）。

发布前会由 `package.json` 中的 `prepublishOnly` 自动执行类型检查、单元测试与构建：

```bash
npm run typecheck && npm test && npm run build
```

---

## 一、通过 GitHub Actions 自动发布（推荐）

工作流位于 [`.github/workflows/publish.yml`](.github/workflows/publish.yml)，推送 `v*` tag 或在 GitHub Actions 页面手动触发时自动发布，并附带 npm provenance 签章。

### 1. 首次配置发布凭证（二选一）

#### 方式 A：使用 `NPM_TOKEN`（首次发布新包推荐）

1. 登录 [npmjs.org](https://www.npmjs.com/) → 头像 → **Access Tokens** → **Generate New Token (Granular Access Token)**。
2. 权限选择对 `mpa-page-callback`（或 All packages）有 **Read and write**，勾选 **Bypass two-factor authentication**（若账号开启了 2FA）。
3. 复制生成的 Token，前往 GitHub 仓库的 **Settings → Secrets and variables → Actions → New repository secret**：
   - Name: `NPM_TOKEN`
   - Secret: 粘贴 Token

#### 方式 B：使用 Trusted Publishing / OIDC（首版发布后推荐切换）

1. 先完成 `0.1.0` 首次发布，使包在 npm 上存在。
2. 在 npmjs.org 打开 `mpa-page-callback` → **Settings → Publishing access → Trusted Publisher (GitHub Actions)**：
   - Organization / user: `jiezhiyong`
   - Repository: `mpa-page-callback`
   - Workflow filename: `publish.yml`
3. 绑定成功后即可删除 GitHub Secrets 中的 `NPM_TOKEN`，后续发布无需维护长效 Token。

### 2. 首次发布（`v0.1.0`）

```bash
git add .
git commit -m "feat: initial release"
git tag v0.1.0
git push origin main --follow-tags
```

推送后到 GitHub 仓库的 **Actions → Publish to npm** 查看执行结果。

### 3. 日常发版（升级版本号）

确保工作区干净（无未提交改动），按语义化版本执行对应命令：

```bash
npm version patch   # 0.1.0 -> 0.1.1（修复 Bug）
# 或
npm version minor   # 0.1.0 -> 0.2.0（向后兼容的新功能）
# 或
npm version major   # 0.1.0 -> 1.0.0（破坏性变更）

git push origin main --follow-tags
```

`npm version` 会自动更新 `package.json` 版本号、生成提交并打上对应的 `vX.Y.Z` tag；推送 tag 后 GitHub Actions 会自动完成测试、构建与发布。

---

## 二、本地手动发布到 npm

适合临时验证或未配置 CI 的情况：

```bash
# 1. 登录 npm（首次或登录过期时）
npm login

# 2. 确认当前登录账号和源地址（应为 https://registry.npmjs.org/）
npm whoami
npm config get registry

# 3. 预览将要发布的压缩包内容（只应包含 dist/、README.md、LICENSE、package.json）
npm pack --dry-run

# 4. 发布
npm publish --access public
```

---

## 三、发布到公司私有 npm 源

如需发布到内部私服（如 Verdaccio / Nexus）：

```bash
npm login --registry=https://<你的私服地址>/
npm publish --registry=https://<你的私服地址>/
```

如果私服要求带组织作用域，将 `package.json` 的 `name` 改为 `@scope/mpa-page-callback` 即可。

---

## 四、常见问题

- **CI 报 `ENEEDAUTH` / `403`**：检查 GitHub Secrets 中的 `NPM_TOKEN` 是否有效、是否过期，或是否勾选了 Bypass 2FA。
- **报 `You cannot publish over the previously published versions`**：`package.json` 中的版本号已发布过，需先执行 `npm version patch` 升级版本并推送新 tag。
- **发布前想本地完整校验**：直接运行 `pnpm run typecheck && pnpm test && pnpm run build && npm pack --dry-run`。
