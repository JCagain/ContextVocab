# 多语对照阅读工具（`web-specs.md`）与 `vocab` 对接决策及待解决问题汇总

本文档汇总当前 `web-specs.md` 与已实现的 `vocab` 模块（`vocab-specs.md` / `context-vocab`）之间已确认的架构决策、已锁定的 TypeScript 接口契约，以及待双方确认和待更新到规格书的问题清单。

## 1. 模块分工与已确认的核心决策

| 维度 | 已确认决策 |
| :--- | :--- |
| **架构拆分** | 拆分为独立的生词/背词规格（`vocab-specs.md`）与多语对照阅读规格（`web-specs.md`）。阅读侧采用方案 A（主壳层引入 `context-vocab`），复用 `vocab` 的核心逻辑、IndexedDB 扩展口、GitHub 同步引擎与 UI 页面。 |
| **仓库互通** | 是否与独立版 `vocab` 共用同一个 GitHub 私有数据仓库由设置页决定；共用时单词本、生词与复习进度互通，独立版自动忽略 `books/` 与 `progress.json`。 |
| **同步机制** | 统一复用 Git Data API 单次提交批量推送 + `git/trees` blob SHA 校验；支持空仓库首次初始化与 `DeviceLocal.github.branch`；移除了 `ReviewLog` / `reviews/`。 |
| **单词本与生词** | 不按书自动创建单词本，划词时由用户自选或新建单词本；同单词本重复条目默认追加出处并支持「作为新条目单独保存」；拼写卡按出处原文词形 `spellingParts` 比对；词典支持韦氏 Learners（英文）与手动录入，且 `vocab` 侧已额外实现粤语（`yue` / 粤典分片）。 |
| **样式与布局** | 不做暗色模式；所有配色、间距、桌面端正文最大宽均通过 CSS 变量参数化可调节，不写死。 |
| **对照阅读核心** | 引入 `defaultRefVersionId`（取代原 `mainTranslationId`）；段落对齐采用 `MATCH_BASE = 0.35` 且超过 500 段自动启用 Banded DP；打印/导出 PDF 时「点击展开（`tap`）」版本自动展开；出处通过版本 ID（而非数组下标）引用，支持追加/删除版本后的自动重定位与兜底。 |

## 2. `vocab` 侧当前锁定的 TypeScript 接口契约

统一由 `src/index.ts` 及 `package.json` exports 导出，样式从 `src/styles.css` / `context-vocab/styles.css` 引入。

### 2.1 启动与路由适配（主壳层接入）

```ts
export interface BootstrapVocabOptions {
  ensureDefaultWordbook?: boolean // 默认 true
  startSync?: boolean             // 默认 true
  autoBackfill?: boolean          // 默认 true
  dictBaseUrl?: string            // 可选：覆盖粤典分片基础路径（如指向 '/ContextVocab/dict/'）
  customNavigate?: (vocabPath: string, route: Route) => void // 拦截 vocab 内部页面跳转以适配阅读器路由
  ui?: VocabUIConfig
}

export function bootstrapVocab(options?: BootstrapVocabOptions): Promise<void>
export function setCustomNavigate(fn: ((vocabPath: string, route: Route) => void) | null): void
export function setWordshkDictBaseUrl(url: string | null): void
```

同时导出页面与状态：`HomePage`、`AddPage`、`WordbookPage`、`EntryDetailPage`、`ReviewPage`、`SettingsPage`、`Toast`、`HighlightedContext`、`wordbooksSignal`、`entriesSignal`、`settingsSignal`、`syncStatusSignal`、`refreshAppState`、`showToast`、`enqueueOutbox`、`getDB`、`syncEngine`。

### 2.2 存储与同步扩展口（需在 `bootstrapVocab` / 首次 `getDB()` 前注册）

```ts
// 1) IndexedDB 扩展表（books / bookIndex / progress）与备份/清理联动
export interface ExtraStoreSpec {
  name: string
  options?: IDBObjectStoreParameters
  indexes?: { name: string; keyPath: string | string[]; options?: IDBIndexParameters }[]
}

export interface StorageExtension {
  id: string
  version?: number // 默认 >= 2，自动取所有扩展最大版本；独立版同源打开时自动兼容高版本 DB
  stores?: ExtraStoreSpec[]
  upgrade?: (
    db: IDBPDatabase<any>,
    oldVersion: number,
    newVersion: number | null,
    tx: IDBPTransaction<any, string[], 'versionchange'>
  ) => void
  onExport?: (db: IDBPDatabase<any>) => Promise<Record<string, unknown>> // 写入 ExportBundle.extensions[id]
  onImport?: (
    extData: Record<string, unknown> | undefined,
    bundle: ExportBundle,
    db: IDBPDatabase<any>
  ) => Promise<{ outboxPaths?: string[] } | void>
  onClear?: (db: IDBPDatabase<any>) => Promise<void> // 未提供时默认清空 stores 中声明的表
}

export function registerStorageExtension(ext: StorageExtension): () => void

// 2) GitHub 同步文件扩展（books/index.json、books/<id>.json、progress.json）
export interface SyncPushResult {
  content: string | null // 传 prettyJson(data) 写入；传 null 从远端删除该文件
  summaryLabel?: string
}

export interface SyncFileExtension {
  id: string
  match: (path: string) => boolean
  getInitialPaths?: () => Promise<string[]> | string[]
  pullAndMerge: (path: string, remoteData: unknown, now: number) => Promise<void>
  serializeForPush: (
    path: string,
    ctx: { remoteExists: boolean; now: number }
  ) => Promise<SyncPushResult | undefined>
}

export function registerSyncFileExtension(ext: SyncFileExtension): () => void
export function prettyJson(data: unknown): string

// 3) settings.json 扩展字段（bookPrefs、lineHeight）
// SyncedSettings 类型开放 bookPrefs?: unknown; lineHeight?: number; [key: string]: unknown
// 默认 mergeSettings 自动保留未知字段（支持 <key>UpdatedAt 或对象内 .updatedAt LWW），也可注册自定义合并器：
export type SettingsExtensionMerger = (
  local: SyncedSettings,
  remote: SyncedSettings,
  baseMerged: SyncedSettings
) => SyncedSettings

export function registerSettingsMerger(merger: SettingsExtensionMerger): () => void
```

### 2.3 查词保存弹窗入参与插槽

```ts
export interface LookupModalSlotContext {
  translation: string
  setTranslation: (next: string) => void
  source: OccurrenceSource
  setSource: (
    next: OccurrenceSource | ((prev: OccurrenceSource) => OccurrenceSource)
  ) => void
}

export interface LookupSaveResult {
  wordbookId: string
  wordbookName: string
  entry: Entry
  occurrence: Occurrence
  mode: 'append' | 'new'
}

// 方式一：根节点挂一次 <LookupModalHost />，阅读页任意位置命令式唤起
export interface OpenLookupModalParams {
  context: string
  ranges: [number, number][]
  surface: string[]
  spellingParts?: string[] // 省略时默认取 surface
  translation?: string
  source: OccurrenceSource // { kind: 'external', app, refId: bookId, label, payload }
  lang?: TargetLang        // 省略时按 context 自动识别 'en' | 'yue'
  query?: string           // 省略时由 surface 自动生成
  mode?: 'lookup' | 'direct-pending'
  renderSlot?: (ctx: LookupModalSlotContext) => ComponentChildren
  onSaved?: (result: LookupSaveResult) => void
  onClose?: () => void
}

export function LookupModalHost(): VNode | null
export function openLookupModal(params: OpenLookupModalParams): void
export function closeLookupModal(): void
// 方式二：直接挂载 <LookupModal ... />，同样支持 source、spellingParts、renderSlot、onSaved(wbName, result)
```

### 2.4 条目详情与复习背面回调

```ts
export interface VocabUIConfig {
  // source.kind === 'external' 时挂载（外层包有独立组件边界，内部可安全使用 Preact hooks，返回 null 不占位）
  renderExtraRefs?: (occurrence: Occurrence) => ComponentChildren
  // source.kind === 'external' 时在出处卡片头部渲染「跳转原文 / Jump to Source」按钮
  onJumpToSource?: (occurrence: Occurrence) => void
}

export function configureVocabUI(config: VocabUIConfig): void
// EntryDetailPage 与 ReviewPage 的 Props 也支持直接传入同名回调覆盖全局配置
```

### 2.5 按书查/改出处的读写方法

```ts
export interface BookOccurrenceRecord {
  entryId: string
  wordbookId: string
  key: string
  lang: TargetLang
  status: EntryStatus
  entry: Entry
  occurrence: Occurrence
}

export function selectOccurrencesByBook(
  entries: Entry[],
  bookId: string,
  options?: { app?: string; includeDeleted?: boolean }
): BookOccurrenceRecord[]

export function getOccurrencesByBook(
  bookId: string,
  options?: { app?: string; includeDeleted?: boolean }
): Promise<BookOccurrenceRecord[]>

export type OccurrencePatch = Partial<
  Pick<
    Occurrence,
    | 'context' | 'ranges' | 'surface' | 'spellingParts' | 'translation'
    | 'source' | 'senses' | 'note' | 'deleted' | 'deletedAt'
  >
>

export interface BatchUpdateOccurrencesResult {
  updatedOccurrenceCount: number
  updatedEntryIds: string[]
}

export function updateOccurrencesByBook(
  bookId: string,
  updater: (occurrence: Occurrence, entry: Entry) => OccurrencePatch | null | undefined,
  options?: { app?: string; syncOutbox?: boolean }
): Promise<BatchUpdateOccurrencesResult>

export interface OccurrenceUpdateItem {
  occurrenceId: string
  entryId?: string
  patch: OccurrencePatch
}

export function batchUpdateOccurrences(
  updates: OccurrenceUpdateItem[],
  options?: { syncOutbox?: boolean }
): Promise<BatchUpdateOccurrencesResult>
```

两个批量更新方法均在单个 IDB 事务内完成写入、自动递增 `occurrence.updatedAt`、自动将受影响的 `wordbooks/<id>.json` 入队 outbox 并同步更新内存 `entriesSignal`。

## 3. 待解决的问题清单

### 3.1 `vocab` 接口契约侧建议补充与确认（5 项）

| 优先级 | 问题 | 现状与风险 | 建议方案 |
| :--- | :--- | :--- | :--- |
| **高** | **缺少词元切分函数导出** | `web-specs.md` 9.1 依赖 `vocab` 的 `tokenize` 切分阅读页正文，但导出清单未包含；且 `spellingParts` 省略时默认取 `surface`，会把连续多词短语（如 `gave up`）拆成多个拼写空。 | 在 `src/index.ts` 补导出 `tokenize`（及粤语分词函数、由 `ranges` 生成 `spellingParts` 的 helper）；或让 `openLookupModal` 在省略 `spellingParts` 时按 `ranges` 连续性自动合并。 |
| **高** | **`SettingsPage` 缺少扩展插槽** | `web-specs.md` 8.5 和第 11 章需要在设置页「外观」中补充全局行距（`lineHeight`: 1.0–2.0），目前无插槽，会导致阅读侧被迫重写整个设置页。 | 在 `VocabUIConfig` 或 `SettingsPage` props 中增加 `renderExtraAppearance?: () => ComponentChildren`（或 `renderExtraSettings`）。 |
| **高** | **「跳转原文」按钮无法表达禁用态与原因** | `web-specs.md` 6.10 与第 10 章要求当 `payload.segmentId === null`（书已删、版本已删、重定位失败）时按钮禁用并展示原因，目前仅有 `onJumpToSource?: (occ) => void`。 | 增加可选回调 `getJumpToSourceState?: (occ: Occurrence) => { disabled?: boolean; reason?: string } | null`（返回 `null` 隐藏按钮）。 |
| **中** | **远端删除文件与同步后刷新约定不明确** | 远端删除 `books/<id>.json` 时 `pullAndMerge` 是否以 `remoteData = null` 触发未说明；同步 / `onImport` / `onClear` 后阅读侧如何刷新书架与进度 signals 未约定。 | 在契约中明确：删书清理走 `books/index.json` 墓碑还是 `remoteData = null`；以及阅读侧是在回调内自行刷新本地 signals，还是由 `syncEngine` 提供 `onAfterSync` 订阅口。 |
| **低** | **两处小对齐与样式隔离** | 1. `<LookupModal>` 的 `onSaved(wbName, result)` 与 `openLookupModal` 的 `onSaved(result)` 签名不一致；2. `bookPrefs` 为嵌套对象需走 `registerSettingsMerger`，`lineHeight` 为原始数值缺少时间戳字段；3. 样式引入需防全局 reset 冲突。 | 统一 `onSaved` 为 `(result: LookupSaveResult) => void`；为 `lineHeight` 增加 `lineHeightUpdatedAt?: number`（或并入 `appearance`）；确认 `context-vocab/styles.css` 不覆写主壳层全局样式。 |

### 3.2 `web-specs.md` 待决策与待同步修改（3 类）

| 类别 | 对应章节 / 位置 | 待决策或待修改内容 |
| :--- | :--- | :--- |
| **产品决策：粤语划词** | 0.1、0.3、0.4、5.3、9.1 | `vocab` 已支持 `TargetLang = 'en' | 'yue'` 与粤典分片，但 `web-specs.md` 仍写死「仅英文查词」。需决策：阅读侧现在一并支持 `yue` 划词（5.3 语言下拉加 `yue`、9.1 放开 `en`/`en-*`/`yue`/`yue-*`），还是第一版阅读侧仍只做英文。 |
| **写入接口契约映射** | 第 2、3.3、3.4、4.2、4.3、6.10、6.11、8.1、8.6、9.2、10 章 | 将 `bootstrapVocab`、`registerStorageExtension`、`registerSyncFileExtension`、`registerSettingsMerger`、`openLookupModal` + `renderSlot`、`configureVocabUI`、`selectOccurrencesByBook`、`updateOccurrencesByBook`、`lineHeightUpdatedAt` 写入对应章节，替换泛泛的「引用 `vocab-specs.md`」。 |
| **修复 4 处规格偏差/笔误** | 2.4（第 124 行）、8.8（第 751 行） | 移除残留的 `prefers-color-scheme` 与「打印始终用浅色背景配色」，与「无暗色模式、CSS 变量参数化」保持一致。 |
| **修复 4 处规格偏差/笔误** | 9.1（第 769 行） | 划词上限从「最多 8 个词元」同步为「最多 20 个词元」（对齐 `vocab-specs.md` 5.2）。 |
| **修复 4 处规格偏差/笔误** | 8.2（第 697–705 行） | 补上章节识别失败（`book.chapters = []`）时的兜底分页规则（例如每 100 组一页）。 |
| **修复 4 处规格偏差/笔误** | 6.2.1（第 413–415 行） | 修复表格中因 Markdown `|` 转义断开而被截断的三行英文标题正则。 |
