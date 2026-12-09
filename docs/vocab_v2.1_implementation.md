# ContextVocab v2.1.0 实施与验收记录

对应实施计划见 `docs/vocab_v2.1_plan.md`，规格基线见 `docs/vocab_specs.md` 第 13 章。基线提交为 `c6cb97e`（`v2.0.0`）。历史修复记录 `docs/vocab_fix_plan.md` 与 `docs/vocab_fix_implementation.md` 均原样保留。

## 1. 实施范围与与计划差异

- **计划对齐情况**：严格按 `docs/vocab_specs.md` §13.4 列出的 11 组文件及 §13.5 验收标准逐项完成实施。
- **差异说明**：
  1. `LookupModal.tsx` 导出 `resolveLookupModalDefaults` 纯函数以支撑 Node 环境下对省略 `lang` / `spellingParts` / `query` 时的默认合并与检测逻辑的直接单测。
  2. 为 `EntryDetailPage` / `ReviewPage` 上的「跳转原文」禁用原因除 `title` 属性外追加可见提示文本（`<span class="small muted">{jumpState.reason}</span>`），确保移动端无 hover 场景也能直接阅读失效原因。
  3. Vitest 运行于 Node 环境且项目未新增 `fake-indexeddb` 依赖，`tests/extensions.test.ts` 使用内存型 `idb` Mock、`navigator` 联网桩与 `fetch` Mock 覆盖完整 IndexedDB 事务、版本升级、`VersionError` 回退、同步状态机与分词/弹窗行为。

## 2. 核心实现摘要

1. **包导出与常量类型**（`package.json`、`package-lock.json`、`src/core/types.ts`、`src/styles.css`）
   - `package.json` 升级至 `2.1.0` 并导出 `.`、`./core`、`./styles.css`；`:root` 新增 `--reader-line-height: 1.7`。
   - `src/core/types.ts` 新增 `DEFAULT_LINE_HEIGHT`（`1.7`）、`MIN_LINE_HEIGHT`（`1.0`）、`MAX_LINE_HEIGHT`（`2.0`），为 `SyncedSettings` 补充 `appearance.lineHeight`、`bookPrefs`、`lineHeight` 与索引签名，为 `ExportBundle` 补充 `extensions`。
2. **核心筛选与设置合并**（`src/core/occurrences.ts`、`src/core/index.ts`、`src/core/merge.ts`）
   - `selectOccurrencesByBook` 按 `bookId`、`app`、活动单词本集合与未删除条件筛选外部出处并经 `src/core/index.ts` 统一导出。
   - `mergeSettings` 按 `<key>UpdatedAt` → 含 `.updatedAt` 对象 → `prefsUpdatedAt` 的三段优先级保留未知字段，并依次串联 `registerSettingsMerger` 注册的扩展合并器；`mergeExportBundles` 同步合并 `extensions` 分片。
3. **存储扩展、单事务按书查改与同步扩展**（`src/storage/db.ts`、`src/storage/repo.ts`、`src/sync/engine.ts`）
   - `db.ts` 实现 `configureDatabase`、`registerStorageExtension`（自动建表建索引、版本提升）、`VersionError` 无版本号重开兼容及 `resetDBForTests`。
   - `repo.ts` 打通 `exportAllDataBundle` / `importDataBundle` / `clearAllLocalData` 与扩展生命周期钩子；实现 `getOccurrencesByBook`、`updateOccurrencesByBook` 与 `batchUpdateOccurrences`（在单一 `'entries'` 读写事务内单调递增 `updatedAt`、按单词本去重入队 outbox 并通过 `registerEntryStateSync` 刷新内存 `entriesSignal`）。
   - `engine.ts` 导出 `prettyJson` 与 `registerSyncFileExtension`，实现拉取 `priority` 排序（索引先于详情）、单词本墓碑清理本地未删词条、远端已删托管文件检测（仅清理托管路径 `syncedShas` 并触发 `onRemoteDelete`）、推送 `null` 删远端及空仓库 `getInitialPaths` 合并。
4. **词典路径、国际化锁定与 UI 宿主扩展**（`src/dict/wordshk.ts`、`src/i18n/*`、`src/ui/*`、`src/index.ts`、`src/main.tsx`）
   - 支持 `setWordshkDictBaseUrl`、`lockUiLang`（`setRuntimeLocaleOverride` 不覆盖底层云端 `settings.uiLang`）、`setCustomNavigate`、`onAppStateRefresh`、`bootstrapVocab`、`LookupModalHost` / `openLookupModal` / `closeLookupModal`、`LookupModal` `renderSlot` 与防重置选区锁、`ExtraRefsHost` 独立 hooks 宿主，以及 `HomePage` / `EntryDetailPage` / `ReviewPage` / `SettingsPage` / `TopBar` 的嵌入式配置适配。

## 3. 本地验证结果

在当前工作区（Windows 沙箱内）依次执行以下命令，全部退出码为 `0`：

- `npm.cmd run typecheck`（`tsc --noEmit`）：退出码 `0`，零类型错误。
- `npm.cmd test`（`vitest run`）：退出码 `0`，**9 个测试文件、51 项测试用例全部通过**：
  - `tests/mw.test.ts`：7/7 通过
  - `tests/external-source.test.ts`：1/1 通过
  - `tests/review.test.ts`：8/8 通过
  - `tests/github.test.ts`：6/6 通过
  - `tests/csv.test.ts`：3/3 通过
  - `tests/tokenize.test.ts`：5/5 通过
  - `tests/merge.test.ts`：7/7 通过
  - `tests/extensions.test.ts`：10/10 通过（覆盖 `mergeSettings`/`registerSettingsMerger`、`selectOccurrencesByBook`/`getOccurrencesByBook`、`StorageExtension` 与 `VersionError` 回退、`updateOccurrencesByBook`/`batchUpdateOccurrences` 单事务与信号刷新、`SyncFileExtension` 优先级/删除/空仓库初始化、`resolveLookupModalDefaults`、`openLookupModal`/`closeLookupModal`、`setWordshkDictBaseUrl`、`setCustomNavigate`、`lockUiLang`、`onAppStateRefresh`）
  - `tests/wordshk.test.ts`：4/4 通过
- `npm.cmd run build`（`tsc --noEmit && vite build`）：退出码 `0`，生成 `dist/index.html`、`dist/manifest.webmanifest`、`dist/sw.js`（PWA precache 13 entries）。

## 4. 提交状态

- **v2.1.0 实现提交**：`1915f5c7024a2de23765d12f4572d107b5d56de1`。
- **版本标签**：`v2.1.0`。
