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

---

## v2.1.1 增量实施与验收记录

对应增量计划见 `docs/vocab_v2.1_plan.md` 末尾「v2.1.1 增量计划」，规格基线见 `docs/vocab_specs.md` 第 14 章。基线提交为 `0c386a8`（`v2.1.0`）。

### 1. 需求确认决策

- **发音音源**：仅使用韦氏词典 `audioUrl`（有音频才显示发音按钮，不启用浏览器 `speechSynthesis` TTS 回退）。
- **详情页范围**：仅英语单词/词组本身（条目顶部与词典义项），不对出处上下文句子朗读。
- **语种边界**：仅英语词条显示发音，粤语词条与无音频条目不显示。

### 2. 核心实现摘要

1. **`src/core/types.ts`**：新增并导出 `getEntryAudioUrl(entry)`（自动经 `src/core/index.ts` 与 `src/index.ts` 导出），排除粤语词条，优先匹配未删除出处中已选 `senses[].entryId` 对应的 `DictItem.audioUrl`，未命中则回退首个可用 `audioUrl`。
2. **`src/dict/mw.ts`**：在 `parseMwResponse` 中补充解析韦氏 `uros` / `vrs` / `dros` 的 `prs` 音标与 `sound.audio`，精确匹配派生词/变体或补齐缺失音频，保持既有条目排序与释义结构不变。
3. **`src/ui/pages/WordbookPage.tsx`**：在英语生词列表行标题区渲染 `{m.pronounce}` 按钮（`e.stopPropagation()` 避免误触进入详情页），调用 `playAudioUrl(audioUrl)`。
4. **`src/ui/pages/EntryDetailPage.tsx`**：顶部音频改用 `getEntryAudioUrl(entry)`（在修改条目键编辑态也保留右侧发音按钮）；提取共享的 `renderDictItemHeader` 渲染词典头，使「已勾选义项折叠视图」与「全部释义视图」均能直接展示词头、词性、音标与对应 `{m.pronounce}` 按钮（并保留 `orphanSenses` 文本兜底）。
5. **版本更新**：`package.json`、`package-lock.json` 与 `src/ui/pages/SettingsPage.tsx`（`APP_VERSION`）同步升至 `2.1.1`。

### 3. 本地验证结果

在 `d:\Dev\ContextVocab` 依次执行以下命令，全部退出码为 `0`：

- `npm.cmd run typecheck`（`tsc --noEmit`）：退出码 `0`。
- `npm.cmd test`（`vitest run`）：退出码 `0`，**9 个测试文件、57 项测试用例全部通过**：
  - `tests/mw.test.ts`：13/13 通过（含新增 `getEntryAudioUrl` 4 项及 `parseMwResponse` `uros`/`vrs` 音频提取 2 项）
  - 其余 8 个测试文件（`github` 6、`tokenize` 5、`review` 8、`merge` 7、`csv` 3、`external-source` 1、`extensions` 10、`wordshk` 4）全部保持通过。
- `npm.cmd run build`（`tsc --noEmit && vite build`）：退出码 `0`，生成 `dist/index.html`、`dist/manifest.webmanifest`、`dist/sw.js`（PWA precache 13 entries）。

### 4. 提交状态

- **v2.1.1 实现提交**：`7860e0c059eb6259e4d76a674c9b926f1ef45d1b`。
- **版本标签**：`v2.1.1`。

## v2.1.3 单词本空白修复

对应 [v2.1.3 规格补充](vocab_v2.1.3_amendment.md)。修复位于本地工作区，版本号为 2.1.3。

| 验证对象 | 条件 | 结果 |
| --- | --- | --- |
| 2.1.2 生产构建 | Chrome 独立配置，设置缺少 `fsrs` 和 `savedLabels`，一条词条缺少 `card` | Wordbooks 刷新显示 Welcome 和 0 条。连续切换标签后正文变空，控制台记录字段读取异常。 |
| 2.1.3 生产构建 | 相同本机数据 | Wordbooks 显示原有单词本和 1 条词条，可打开词条列表。Wordbooks、Review、Settings 和 Add 均可切换。 |
| 2.1.3 首次同步 | 全新 Chrome 配置，模拟私有仓库返回索引和缺省字段的词条文件，直接点击 Save Config | 顶栏显示同步中，随后自动出现 Bartender Interview。打开可见 garnish，刷新仍可见，模拟端收到零次写请求。 |
| 自动回归 | 类型检查、Vitest 和生产构建 | 10 个测试文件、70 项用例通过，生成静态站点与 PWA 资源。 |

对应的存储及同步回归用例在 [sync-wordbooks.test.ts](../tests/sync-wordbooks.test.ts)。浏览器验证使用隔离样例，用户设备中的具体记录与私有仓库内容尚未核实。

## 单词本浏览、背词入口与选本操作

[单词本浏览与背词入口](wordbook_review_amendment.md)及[选择按钮调整](wordbook_selection_amendment.md)已在本地实现。类型检查、73 项 Vitest 测试和生产构建通过。

隔离 Chrome 使用虚构词条验证了两处「单独选中」均停留在原页，选本计数随操作更新，全选与全部取消可切换，刷新后保留选择。390 像素宽的视口下，三个工具栏按钮同高并排。跨词本前后翻页后返回列表保留搜索条件。学习七个新词时，第一张在中途到期，实际在七个词全部出现后才再次展示。
