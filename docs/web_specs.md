# 多语对照阅读与文本对齐工具（multialign）- 产品规格说明书（v2.1）

> **模块关系**：本规格聚焦「多语 / 多版本导入、段落与句子级对齐、人工修正、对照阅读与书内定位」。生词条目、多单词本管理、韦氏词典查询、FSRS 背单词、通用存储扩展与 GitHub 同步引擎均按**方案 A（主壳层引入 `context-vocab@2.1.0`）**直接集成 `docs/vocab_specs.md` 的导出契约，本文件定义对照阅读侧的全部算法、数据模型、扩展注册与双向集成逻辑。

## 0. 概述

### 0.1 一句话

一个部署在 GitHub Pages 上的纯静态网页：上传同一作品的多个语言 / 多个版本，自动对齐成段落 + 句子级对照；在对照中阅读；在英文原文里划词并直接唤起 `context-vocab` 的查词保存与多版本对照句插槽（存入自选单词本、详情与复习背面可折叠展开其余版本对照句并一键跳回原文）。

### 0.2 使用场景与设备分工

| 场景 | 设备 | 说明 |
| :--- | :--- | :--- |
| 上传、对齐、人工修正对齐、追加/删除版本 | 电脑（视口宽 ≥ 1024px） | 小屏上这些页面只显示提示「请在电脑上操作」 |
| 阅读、划词查词、书架元信息管理（改名、设默认对照版本、删书） | 电脑 / 平板 / 手机 | 全响应式 |
| 生词本、背单词、设置与同步（嵌入式 `vocab` 页面） | 电脑 / 平板 / 手机 | 全响应式 |

多设备之间通过使用者自己的 **GitHub 私有数据仓库** 同步（第 4 章；在设置页配置与独立版 `ContextVocab` 同一仓库时单词本、生词与复习进度双向互通，配置不同仓库时完全隔离）。

### 0.3 关键约束

* **无后端**：所有处理（文本提取、对齐、查词请求、同步）都在浏览器里完成。Node.js 仅用于本地开发、单元测试与 GitHub Actions 静态构建。
* **代码仓库公开，内容不进代码仓库**：上传的书只存在使用者本地浏览器和其私有数据仓库中。代码仓库可附一两份公版（public domain）短文作演示。
* **主要使用者是作者本人**，但网页任何人都能打开使用；每个访客各用各的本地数据和自己的 GitHub / 韦氏密钥，工具不提供任何内容。
* **第一版划词范围仅开放英文**：阅读页仅对语言代码为 `en` 或 `en-*` 的版本开放划词查词；向 `bootstrapVocab` 传入 `supportedTargetLangs: ['en']`（底层数据结构与 `context-vocab` 契约保留 `TargetLang = 'en' | 'yue'` 兼容，若同一 GitHub 仓库里已存在独立版 `ContextVocab` 同步来的粤语单词本，可正常同步、展示与复习，后续版本可直接放开 `yue` 划词）。
* **界面语言仅中文**：阅读器全站界面及内嵌 `vocab` 页面通过 `ui: { lockUiLang: 'zh' }` 锁定显示中文，同时设置合并层无损保留独立版可能同步来的 `settings.uiLang`。
* **无暗色模式、全 CSS 变量驱动**：所有配色、字号、间距、行距与桌面端容器最大宽均通过 `:root` CSS 变量参数化，不写死。

### 0.4 范围外（本规格第一版不做）

* 扫描版 PDF / OCR
* 对齐后修改正文文字（正文只读，错字请改源文件后重新导入）
* 阅读页非英文版本划词查词（如粤语划词，留待后续版本开放）
* Anki（`.apkg`）导出
* 多用户协作 / 账号体系

---

## 1. 术语

| 术语 | 含义 |
| :--- | :--- |
| 书（Book） | 一次导入得到的对照作品，含 ≥ 2 个版本 |
| 版本（Version） | 书中的一个输入文本。语言代码可重复（如一个英文原版 + 两个中文译本，或两个英文版本对照）。有两种标识：**版本 ID**（`crypto.randomUUID()`，永不改变，书外一切数据都用它引用）和**位置**（`versions` 数组下标，0 起算，删除版本后会变，只用于书内展示顺序「版本 N」） |
| 基准版本 | 位置 0 的版本。对齐时其余版本都与它两两对齐。导入时建议把原文放在第一位 |
| 默认对照版本 | 一本书中默认展开和用于 `Occurrence.translation` / CSV 导出的对照版本，默认取位置 1 的版本，可在书架修改。定义辅助规则 `resolveEffectiveRefVersionId(book, sourceVersionId)`：若 `sourceVersionId !== book.defaultRefVersionId` 则取 `book.defaultRefVersionId`，否则取 `book.versions.find(v => v.id !== sourceVersionId)?.id ?? null`（确保在默认对照版本本身上划词时不发生自引用） |
| 段落（Paragraph） | 提取后的自然段，含逐句字符偏移 `sents` |
| 组（Segment） | 段落级对齐的一个单位：每个版本对应 0 到多个段落（0 个即空位） |
| 单元（Cell） | 某组中某个版本的内容 |
| 句组（Sentence group） | 组内句子级对齐的一个单位：每个版本对应 0 到多个句子编号（基于本组本版本展平句序号） |
| 单词本 / 生词条目 / 出处 / 词元 / 认读卡 / 拼写卡 | 见 `docs/vocab_specs.md` 第 1 章 |

---

## 2. 技术架构与 `context-vocab` 宿主集成

### 2.1 技术栈

| 层 | 选型 | 说明 |
| :--- | :--- | :--- |
| 构建 | Vite + TypeScript（`strict: true`） | 通过 workspace / git submodule / 本地包依赖 `context-vocab` |
| UI | Preact（JSX + hooks）+ `@preact/signals` | 复用 `context-vocab` 导出页面与组件 |
| 路由 | Hash 路由（`#/books/:id` 等） | 适配 GitHub Pages 静态托管，防止子路径刷新 404 |
| 本地存储 | IndexedDB（`idb` ^8.0.0） | 通过 `configureDatabase({ name: 'multialign-vocab' })` + `registerStorageExtension` 扩展建表 |
| PDF 提取 | `pdfjs-dist`（附 CJK cMap 与标准字体） | 仅电脑导入时按需加载 |
| EPUB 解包 | `jszip` + 浏览器 `DOMParser` | — |
| 生词与同步核心 | `context-vocab`（`.`、`./core`、`./styles.css`） | 含分词、`ts-fsrs`、韦氏查词、多单词本合并、GitHub 批量同步引擎 |
| PWA | `vite-plugin-pwa`（`registerType: 'prompt'`） | — |
| 测试 | Vitest | `core/` 全覆盖单测 + 对接集成单测 |
| 部署 | GitHub Actions → GitHub Pages（`actions/deploy-pages`） | `base: '/<repo>/'` |

不引入其他运行时依赖；如需新增须说明理由。

### 2.2 目录结构与启动注册时序

```
<repo>/
├── src/
│   ├── core/                     对照阅读专属纯函数（零 DOM 依赖，Node + Vitest 可跑）
│   │   ├── paragraphs.ts             段落识别（6.1）
│   │   ├── titles.ts                 标题默认模式与示例推导（6.2）
│   │   ├── align-paragraphs.ts       章节锚定 + 智能对齐 + 多版本合并（6.3–6.5）
│   │   ├── sentences.ts              分句（6.6）
│   │   ├── align-sentences.ts        句子级对齐与对应句查找（6.7）
│   │   ├── checks.ts                 段落数差异等检查（6.8）
│   │   ├── edit-ops.ts               人工修正操作（7.2）
│   │   ├── append-version.ts         追加版本（6.9）
│   │   ├── delete-version.ts         删除版本（6.11）
│   │   ├── relocate.ts               书内出处重定位与默认对照句解析（6.10）
│   │   ├── lang-detect.ts            语言自动检测（5.3）
│   │   └── merge-books.ts            书 / 书架索引 / 进度 / bookPrefs 合并（4.3）
│   ├── extract/                  浏览器提取器（txt.ts / pdf.ts / epub.ts）
│   ├── workers/
│   │   └── align.worker.ts           在 Web Worker 中执行提取后对齐流程
│   ├── vocab-integration/        [对接 context-vocab] 集中注册全部扩展口
│   │   ├── storage-ext.ts            registerStorageExtension（books / bookIndex / progress）
│   │   ├── sync-ext.ts               registerSyncFileExtension + registerSettingsMerger
│   │   ├── ui-ext.tsx                renderExtraRefs / JumpToSource / renderExtraAppearance / LookupSlot
│   │   └── state.ts                  bookIndexSignal / progressMapSignal / refreshReaderState
│   ├── ui/                       Preact 页面（书架、导入、审阅、阅读、主壳层导航、嵌入 vocab 页）
│   ├── styles/reader.css         引入 'context-vocab/styles.css' 并定义版本配色与排版样式
│   └── main.tsx                  应用入口与严格初始化顺序
├── public/
│   ├── pdfjs/cmaps/  pdfjs/standard_fonts/
│   └── icons/
├── samples/                      公版演示文本
├── tests/
├── .github/workflows/deploy.yml
└── vite.config.ts
```

**`src/main.tsx` 严格初始化顺序**（必须在首次 `getDB()` 前同步注册完所有数据库与扩展）：

1. `configureDatabase({ name: 'multialign-vocab' })`：将本机库名设为 `'multialign-vocab'`（同源 GitHub Pages 下不与独立版 `ContextVocab` 的 `'context-vocab'` 库发生 `versionchange` 阻塞或本机仓库配置互覆盖）。
2. `registerStorageExtension(multialignStorageExt)`：声明 `version: 2` 及 `books`、`bookIndex`、`progress` 三个对象仓库及 `onExport`/`onImport`/`onClear`。
3. `registerSyncFileExtension(...)`：依次注册 `books/index.json`（`priority: 10`）、`books/<id>.json`（`priority: 20`，含 `onRemoteDelete`）、`progress.json`（`priority: 30`）。
4. `registerSettingsMerger(mergeReaderSettings)`：为 `bookPrefs` 注册逐书按 `BookPrefs.updatedAt` 的 LWW 合并器。
5. `onAppStateRefresh(() => refreshReaderState())`：订阅 `vocab` 的启动、远端同步合并、JSON 备份导入与清除本机数据完成事件，联动刷新 `bookIndexSignal`、`progressMapSignal` 与 `--reader-line-height`。
6. 先渲染根节点 `<Shell>`（内部挂载 `<LookupModalHost />` 与 `<Toast />`），再调用：

```ts
void bootstrapVocab({
  ensureDefaultWordbook: true,
  startSync: true,
  autoBackfill: true,
  customNavigate: mapVocabPathToReaderRoute,
  ui: {
    lockUiLang: 'zh',
    supportedTargetLangs: ['en'],
    emptyWelcomeAction: {
      title: '还没有生词',
      description: '去书架打开一本书或导入对照文本，在英文正文里划词即可收词。',
      buttonLabel: '前往书架',
      onClick: () => navigateReader('/books')
    },
    renderExtraRefs: (occ) => <ExternalBookRefs occ={occ} />,
    getJumpToSourceState: (occ) => getBookJumpState(occ),
    onJumpToSource: (occ) => jumpToBookOccurrence(occ),
    renderExtraAppearance: () => <ReaderLineHeightControl />
  }
})
```

### 2.3 Hash 路由与 `customNavigate` 映射表

阅读器主壳层顶栏提供四大导航：「书架」「生词本」「背单词」「设置」（外加全局同步状态徽标），Hash 路由与内嵌 `context-vocab` 页面映射如下：

| 阅读器 Hash 路由 | 渲染页面 / 内嵌 `vocab` 组件 | `customNavigate(vocabPath, route)` 映射 |
| :--- | :--- | :--- |
| `#/` 或 `#/books` | 书架页（Bookshelf） | — |
| `#/import` | 导入页（仅 ≥ 1024px） | — |
| `#/books/:bookId`（可带 `?seg=:segmentId`） | 对照阅读页（Reader） | — |
| `#/books/:bookId/review` | 对齐审阅与修正页（仅 ≥ 1024px） | — |
| `#/wordbooks` | `<HomePage />` | `/wordbooks` → `#/wordbooks` |
| `#/wordbooks/:id`（含 `all`） | `<WordbookPage wordbookId={id} />` | `/wordbooks/:id` → `#/wordbooks/:id` |
| `#/entries/:id` | `<EntryDetailPage entryId={id} />` | `/entries/:id` → `#/entries/:id` |
| `#/review`（可带 `?wordbook=:id`） | `<ReviewPage initialWordbookId={wb} />` | `/review` / `/review?wordbook=x` → 同路径 |
| `#/settings` | `<SettingsPage />` | `/settings` → `#/settings` |
| `#/add`（可选保留或重定向） | 重定向至 `#/books`（若未单独挂载录入页） | `/add` → `#/books` |

### 2.4 浏览器支持、断点与 CSS 变量

* **浏览器支持**：近两年 Chrome / Edge / Safari（含 iOS / iPadOS）/ Firefox。依赖：IndexedDB、Web Worker、`TextDecoder('gbk')`、`crypto.randomUUID()`、CSS 变量。**不做暗色模式**。
* **PWA 约束**：复用 `vocab_specs.md` 2.4 机制；`pdfjs-dist` 与 cMap **不预缓存**（按需加载并运行时缓存）。
* **断点与可调 CSS 变量**：
  * 手机（`< 600px`）：单列，工具栏收进抽屉，查词弹窗使用 `vocab` 底部抽屉样式。
  * 平板（`600–1023px`）：单列，边距放宽。
  * 电脑（`≥ 1024px`）：主内容区与正文最大宽由 `:root` `--container-max-width` 控制居中；导入、对齐修正与版本增删仅此可用。
  * 正文容器使用 `font-size: var(--font-size, 18px)` 与 `line-height: var(--reader-line-height, 1.7)`；各版本文字与背景使用版本位置 CSS 变量 `--fg-N` / `--bg-N` 与类名 `.vN`（第 8.5 节）。

---

## 3. 数据模型

所有 ID 用 `crypto.randomUUID()`；时间戳为毫秒数（`Date.now()`）。

### 3.1 书与书架索引

```ts
export interface Book {
  id: string
  title: string                 // 默认取版本 0 文件名基名，可改
  versions: Version[]           // 数组顺序即位置；位置 0 为基准版本
  defaultRefVersionId: string   // 默认对照版本的版本 ID（不可逆删光，初始取位置 1 版本 ID）
  segments: Segment[]
  chapters: Chapter[]           // 章节识别失败时为 []
  warnings: string[]            // 对齐警告（6.8 等）
  createdAt: number
  updatedAt: number
}

export interface BookIndexItem {
  id: string
  title: string
  versions: Version[]
  defaultRefVersionId: string
  updatedAt: number
  deleted?: boolean             // 墓碑（删书时写入，90 天后清理）
  deletedAt?: number
}

export interface Version {
  id: string                    // 创建时生成，永不改变；书外引用一律用 version.id
  lang: string                  // 语言代码，见 5.3
  label: string                 // 版本名，默认文件名（去后缀），可改
  sourceName: string            // 原始文件名（粘贴为 '粘贴文本'）
  sourceType: 'txt' | 'paste' | 'pdf' | 'epub'
}

export interface Segment {
  id: string                    // 稳定 ID：修正/追加中未受影响的组保持不变
  cells: Cell[]                 // 长度 = versions.length
  sentGroups: SentGroup[]       // 句子级对齐结果（6.7）
  score?: number                // 段落相似度 0–1（含空位组不记）
}

export interface Cell {
  paras: Paragraph[]            // [] 表示空位
}

export interface Paragraph {
  text: string
  sents: [number, number][]     // 句子在 text 中的 [start, end) UTF-16 字符偏移
}

// 组内句子按 cell 内全部段落依次展平编号（0..K-1）
export type SentGroup = number[][] // 长度 = versions.length，每项为参与该句组的句子下标数组

export interface Chapter {
  id: string
  title: string
  level: 1 | 2 | 3
  segmentId: string             // 章节起始组 ID
}
```

### 3.2 生词条目与出处的引用契约（对接 `vocab_specs.md` 第 3 章）

`WordbookMeta`、`Entry`、`Occurrence`、`CardState` 完全复用 `vocab_specs.md` 定义。本工具在阅读页划词生成的出处写入 `Occurrence.source`：

```ts
export interface BookOccurrencePayload {
  bookId: string
  segmentId: string | null      // null = 书已删除、版本已删除或重定位失败
  versionId: string             // 划词所在版本 ID
  sentIndex?: number | null     // [v2.1 细化] 该版本在本组 cell 内的展平句子下标（0 起算），消除同段重复短句歧义
  refs: Record<string, RefSentence> // 键为其余各版本的 version.id
}

export interface RefSentence {
  text: string                  // 对应句拼接文本（CJK 直连，其余空格连接）
  sentIdx: number[]             // 该版本对应 cell 内的展平句子下标数组
  manual: boolean               // true = 使用者手动修正过
}
```

保存时填充 `Occurrence` 通用字段：

* `context`：划词所在原句全文快照；
* `ranges` & `surface`：选中的词元在 `context` 中的 `[start, end)` 与原文词形；
* `spellingParts`：省略由 `openLookupModal` 自动按 `buildSpellingPartsFromRanges` 合并连续词元；
* `translation`：由 `resolveEffectiveRefVersionId(book, sourceVersionId)` 算得的有效默认对照版本在 `refs` 中的对应文本（若无对应句则为 `undefined`）；
* `source`：`{ kind: 'external', app: 'multialign', refId: book.id, label: book.title, payload: BookOccurrencePayload }`。

### 3.3 阅读设置与进度

```ts
// 全局行距复用 vocab 的 SyncedSettings.appearance.lineHeight（1.0–2.0，默认 1.7）
// 分书偏好挂载在 SyncedSettings.bookPrefs：
export interface BookPrefs {
  visibility: Record<string, 'show' | 'hide' | 'tap'> // 键为 version.id
  colors: Record<string, { fg: string; bg: string }>  // 键为 version.id
  updatedAt: number
}

export interface ReadingProgress {
  bookId: string
  segmentId: string
  updatedAt: number
}
```

### 3.4 IndexedDB 布局（`multialign-vocab`，`version = 2`）

通过 `configureDatabase({ name: 'multialign-vocab' })` 与 `registerStorageExtension` 在 `context-vocab` 内置 7 张表基础上扩展以下 3 张对象仓库：

| 仓库 | 主键 | 说明 |
| :--- | :--- | :--- |
| `books` | `id` | 完整 `Book` |
| `bookIndex` | `id` | `BookIndexItem`，书架列表与「跳转原文」状态判定共用（内存同步至 `bookIndexSignal`） |
| `progress` | `bookId` | `ReadingProgress` |

**备份与清空联动（`StorageExtension`）**：

* `onExport(db)`：读取 `books`、`bookIndex`、`progress` 全部记录写入 `ExportBundle.extensions.multialign`。
* `onImport(extData, _bundle, db)`：若存在 `extData` 中的 `books` / `bookIndex` / `progress`，按 4.3 合并规则写入本地并返回涉及的 `outboxPaths`（`books/index.json`、合并变更或墓碑清理的 `books/<id>.json`、`progress.json`）供 `vocab` 统一入队。
* `onClear(db)`：清空 `books`、`bookIndex`、`progress` 三张表（随 `clearAllLocalData()` 触发并在完成后回调 `onAppStateRefresh` 清空内存 `bookIndexSignal` 与 `progressMapSignal`）。

---

## 4. 存储与同步

### 4.1 权限原则

* **原始 PDF / EPUB / TXT 文件不保存、不上传**，只存提取并对齐后的结构化 JSON。
* 书的**正文提取、对齐、人工修正、追加/删除版本**仅电脑可用；书架元信息（改书名、改版本名、设默认对照版本、删书）与进度、设置、单词本、生词、复习全端可用。

### 4.2 数据仓库文件布局

```
books/index.json              { books: BookIndexItem[] }
books/<bookId>.json           Book（单本书完整 JSON；删书时远端传 null 删除该文件）
progress.json                 { items: ReadingProgress[] }
wordbooks/index.json          复用 vocab_specs.md
wordbooks/<wordbookId>.json   复用 vocab_specs.md
settings.json                 复用 vocab_specs.md（含 appearance.lineHeight 与 bookPrefs）
usage.json                    复用 vocab_specs.md
```

### 4.3 扩展合并规则（`core/merge-books.ts`，须单测）与扩展注册

| 数据 | 合并单位 | 规则 |
| :--- | :--- | :--- |
| 书（`Book`） | 整本 | `updatedAt` 大者胜；若索引中对应书墓碑生效（`deletedAt > updatedAt`）则不保留本地 `books` 实体 |
| 书架索引（`BookIndexItem`） | 每本书一项 | `updatedAt` 大者胜；`deletedAt > updatedAt` 时墓碑胜出；墓碑保留 `90` 天清理 |
| 阅读进度（`ReadingProgress`） | 每本书 | `updatedAt` 大者胜 |
| `settings.bookPrefs` | 每本书 | 通过 `registerSettingsMerger` 对每个 `bookId` 取 `BookPrefs.updatedAt` 大者胜（避免 B 书改配色覆盖 A 书可见性） |
| `settings.appearance.lineHeight` | 外观域 | 复用 `vocab` 内置 `appearance.updatedAt` LWW 合并 |

**`registerSyncFileExtension` 精确规约**：

1. **书架索引扩展（`id: 'multialign-book-index'`, `priority: 10`）**：
   * `match`: `path === 'books/index.json'`。
   * `getInitialPaths`: 本地若存在书架索引则返回 `['books/index.json']`。
   * `pullAndMerge`: 拉取远端 `{ books }` 与本地 `bookIndex` 按上表合并；对合并后生效的已删书墓碑（`item.deleted === true`），同时删除本机 `books` 仓库中对应 `item.id` 的书实体（若存在）并联动本地检查其出处的失效状态。
   * `serializeForPush`: 输出 `prettyJson({ books: await getAllBookIndex(true) })`。
2. **单书内容扩展（`id: 'multialign-books'`, `priority: 20`）**：
   * `match`: `/^books\/[^/]+\.json$/.test(path) && path !== 'books/index.json'`。
   * `getInitialPaths`: 返回所有本地未删除书对应的 `books/<id>.json`。
   * `pullAndMerge`: 先查本地 `bookIndex` 确认该书未被更新的墓碑删除；再与本地 `books.get(id)` 按 `updatedAt` 合并后写入 `books` 与同步更新 `bookIndex`。
   * `onRemoteDelete`: 远端某 `books/<id>.json` 被另一台设备删除时，从本地 `books` 仓库移除该书正文并确保 `bookIndex` 存在对应墓碑。
   * `serializeForPush`: 若该书已删除或不存在且 `ctx.remoteExists === true`，返回 `{ content: null, summaryLabel: 'delete-book-...' }` 从远端树删除；若存在则返回 `{ content: prettyJson(book) }`。
3. **阅读进度扩展（`id: 'multialign-progress'`, `priority: 30`）**：
   * `match`: `path === 'progress.json'`；`getInitialPaths`: `['progress.json']`；双向按 `bookId` + `updatedAt` LWW 合并。

---

## 5. 导入（仅电脑 ≥ 1024px）

导入流程：添加版本 → 设置每个版本的语言与名称 → （可选）标题示例 → 开始对齐 → 审阅与修正（第 7 章）→ 保存到书架。

### 5.1 添加版本

* 来源：上传文件（`.txt` / `.pdf` / `.epub`，支持拖放）或粘贴文本；可拖动调整顺序，提示「建议把原文放在第一位（作为对齐基准）」。
* `< 2` 个版本禁用「开始对齐」；`> 4` 个版本弹出确认框「共 N 个版本，超过建议上限 4 个，对齐质量和阅读体验可能下降，仍要继续？」。

### 5.2 文本提取

所有提取器输出 `string[]`（已 `trim`、去除纯空白段）。结果为 0 段标红「未提取到文字」。

* **段内换行合并**（TXT、粘贴、PDF 通用，在分段之后对每段执行）：
  * 行尾为「字母 + `-`」且下一行以小写字母开头：去掉连字符直接相连（断词还原）。
  * 上一行末字符或下一行首字符为 CJK 字符（汉字、假名、谚文、全角标点）：直接连接。
  * 其余：用一个空格连接。
* **TXT**：读为 `ArrayBuffer`，`new TextDecoder('utf-8', {fatal: true})` 严格解码；抛错则用 `new TextDecoder('gbk')`。不用「可读字符占比」判断编码（会把假名、全角标点多的 UTF-8 误判）。去 BOM `\uFEFF`；统一换行为 `\n`；交给段落识别（6.1）。
* **粘贴文本**：同 TXT 解码后的流程。
* **PDF**（`pdfjs-dist`，在 Worker 中解析）：
  * `getDocument({ data, cMapUrl: '<base>/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '<base>/pdfjs/standard_fonts/' })`。
  * 每页 `getTextContent()`，按文本项 `transform` 的 y 坐标聚成行（同一行 y 差 `< 行高一半`），行内按 x 排序拼接；相邻项间距大于半个字宽时补空格（CJK 之间不补）。
  * **空行判定**：相邻两行垂直间距 `> 全文行距中位数 × 1.5` → 视为段落间空行。缩进（行首 x 明显大于该页左边界中位数）保留为行首空格，供 6.1 的 fallback 使用。
  * **页眉页脚**：位于页面顶部或底部 8% 高度内的行，把其中数字替换为 `#` 后归一化；若同一归一化文本在 ≥ 50% 的页（且至少 3 页）出现 → 全部删除。纯页码行（只含数字、罗马数字、`- 1 -` 之类）一律删除。
  * **跨页衔接**：上一页最后一行不以句末标点（`。！？.!?」”"’)）`）结尾 → 与下一页第一行视为同一段落内的换行；否则视为段落间空行。
  * 全文提取不到文字 → 报错「未提取到文字，可能是扫描版 PDF（暂不支持）」。
* **EPUB**（`jszip`）：
  * 读 `META-INF/container.xml` → OPF → `spine` 顺序取各 XHTML。
  * 每个文档用 `DOMParser`（`application/xhtml+xml`，失败退 `text/html`）解析；跳过 `script` / `style` / `nav` / 图片。
  * 块级元素 `p`、`h1–h6`、`li`、`blockquote`、`pre`、`dd`/`dt`，以及只含文本的 `div` → 各成一段；块内 `<br>` 视为段内换行（按上面的规则合并）。
  * **目录**：EPUB3 取 `nav[epub:type="toc"]`，EPUB2 取 NCX `navMap`。把每个目录项的 `href#fragment` 映射到其指向的第一个段落下标；按嵌套深度记 1–3 级（更深的并入第 3 级）。得到该版本的**标题锚点**（6.2.3），优先于正则识别。
  * 无目录或目录项 `< 2` → 该版本退回正则识别标题。

### 5.3 语言与版本名

* 语言自动检测（`core/lang-detect.ts`，取前 5000 非空白字符统计）：假名 `> 5%` → `ja`；谚文 `> 20%` → `ko`；汉字 `> 20%` → 中文（不自动判简繁，预选空，须人工选 `zh-Hans` 或 `zh-Hant`）；拉丁字母 `> 50%` → `en`；其余留空。
* 常用下拉含 `en`、`zh-Hans`、`zh-Hant`、`ja`、`ko`、`fr`、`de`、`es`、`ru`，支持手填（须匹配 `^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$`）。
* 任一版本语言为空不能开始对齐。没有任何 `en` / `en-*` 版本时警告「本书没有英文版本，第一版暂不支持划词查词」，允许继续对齐阅读。

### 5.4 标题示例（可选） & 5.5 对齐执行

* 每个无目录的版本按 1/2/3 级提供可选示例输入框，按 6.2.2 推导标题正则；留空用内置默认模式；有目录的 EPUB 灰显该版本示例框。
* `align.worker.ts` 执行 6.1–6.8 并汇报阶段进度；触发段落数差异警告（6.8）时暂停供「仍然继续 / 返回修改」；完成后进审阅页。

---

## 6. 核心算法（`src/core/`，纯函数，全部单测）

### 6.1 段落识别（`core/paragraphs.ts`）

* **主策略**：统一换行 `\n`，按 `/\n(?:[ \t]*\n)+/` 切分，`trim` 并丢弃纯空白段。
* **Fallback（换行 + 缩进）**：若某版本独立判定段落数 `≤ 1` 或平均每段超过 `10` 行，逐行扫描：行首有半角空格 / Tab / 全角空格 `　` 缩进，或上一行以句末标点（`。！？.!?」”"`）结尾且长度 `< 全文非空行长度中位数 × 0.8`，则开启新段；其余行按 5.2 规则并入上段。EPUB 不走此步。

### 6.2 章节标题识别（`core/titles.ts`）

#### 6.2.1 内置默认模式（修复正交表）

仅匹配 `text.length <= 50` 的段落（英文关键字不区分大小写 `/i`）：

* **一级（章 / Chapter / Part）**：
  * 中文：`^第[0-9０-９一二三四五六七八九十百千零〇]+[章部篇卷回](?:\s|$|[：:、.\-—])`
  * 英文：`^(?:Chapter|Part)\s+(?:[0-9]+|[IVXLC]+)\b`（不区分大小写）
* **二级（节 / Section）**：
  * 中文：`^第[0-9０-９一二三四五六七八九十百千零〇]+[節节](?:\s|$|[：:、.\-—])`
  * 英文：`^Section\s+(?:[0-9]+|[IVXLC]+)\b`（不区分大小写）
* **三级（小节 / Subsection）**：
  * 中文：`^第[0-9０-９一二三四五六七八九十百千零〇]+小[節节](?:\s|$|[：:、.\-—])`
  * 英文：`^Subsection\s+(?:[0-9]+|[IVXLC]+)\b`（不区分大小写）

#### 6.2.2 示例推导（`derivePatterns(examples)`）

识别示例中的阿拉伯数字 `[0-9]+`、全角数字 `[０-９]+`、中文数字 `[一二三四五六七八九十百千零〇]+`、独立词罗马数字 `[IVXLC]+` 并替换为对应字符类；其余非数字字符转义；数字后紧跟中文量词/标点（`章/节/節/部/篇/卷/回/. /:/：/、`）保留该字符后截断，紧跟空白或行尾直接补 `\b` 截断；锚定 `^`，匹配段落长度 `≤ 50`，去重返回。

#### 6.2.3 标题来源

按版本数组下标索引：`titleAnchors[versionIndex]`。有目录 EPUB 用目录，否则有示例用推导正则，否则用内置默认模式。

### 6.3 段落级对齐总流程

1. 尝试章节锚定对齐（6.3.1）：同级按出现顺序配对（不等长按最小值截断并记警告）；任一版本一级锚点为 `0` 或一级配对数 `< 2` 则判定章节识别失败。前置段落作为前置章节一同对齐；标题自成独立组；相邻锚点间正文段数相等时 1:1 对应，不等时走智能对齐（6.4）；生成 `book.chapters`。
2. 章节识别失败：记警告「章节识别失败，已改用智能对齐」，`book.chapters = []`，对全书直接走智能对齐（6.4）。

### 6.4 智能对齐（两版本）

**特征预计算**：每段预先算 `len`（字符数，不含空白）、`numbers`（提取的所有数字串组成的 `Set`）、`punct`（标点数）。合并两段（`⊕`）时特征相加 / 取并集，不拼接字符串重算。

**相似度**（A 为版本 0，B 为另一版本，`total*` 为当前对齐范围内的总量）：

```
normLenA   = lenA × totalLenB / totalLenA
lenRatio   = min(normLenA, lenB) / max(normLenA, lenB)
numOverlap = Jaccard(numbersA, numbersB)，两边都无数字记 0
normPunctA = punctA × totalPunctB / totalPunctA
punctDiff  = clamp(| normPunctA / lenA − punctB / lenB |, 0, 1)
similarity = 0.6 × lenRatio + 0.3 × numOverlap + 0.1 × (1 − punctDiff)
```

分母为 0 时该项记 `0`。

**动态规划**（引入基准阈值 `MATCH_BASE = 0.35`，使低相似度强行配对为负分，从而让空位与 1:2 / 2:1 能正常触发）：

```
n = |A|, m = |B|；dp 为 (n+1)×(m+1)，初始 −∞，dp[0][0] = 0
pairScore(s) = s − MATCH_BASE
对每个有效格 (i, j) ≠ (0,0)：
  1:1  dp[i-1][j-1] + pairScore(sim(A[i-1], B[j-1]))
  1:2  dp[i-1][j-2] + pairScore(sim(A[i-1], B[j-2]⊕B[j-1]))
  2:1  dp[i-2][j-1] + pairScore(sim(A[i-2]⊕A[i-1], B[j-1]))
  1:0  dp[i-1][j]   + GAP
  0:1  dp[i][j-1]   + GAP
  取最大值，记录操作到 back[i][j]
从 back[n][m] 回溯得到对齐序列
```

* `MATCH_BASE = 0.35`、`GAP = 0`（常量集中定义，便于调参）。
* 同分优先级：`1:1 > 1:2 / 2:1 > 1:0 / 0:1`。
* 有 `1:0 / 0:1`，任何段数组合下 `dp[n][m]` 均可达。
* `1:2 / 2:1` 的两段进入同一组的同一 `cell`（`paras` 有 2 项），不拼接文本。
* 每组记录原始 `score = similarity`（`0–1`；`1:1 / 1:2 / 2:1` 时记录，含空位的组不记）。
* **带状约束与内存优化（Banded DP）**：当 `max(n, m) > 500` 时启用带状约束，仅计算满足 `|i / n − j / m| ≤ 0.2` 或 `|i − j × n / m| ≤ 200`（取较宽者）的状态格，避免全书降级对齐时内存溢出或卡顿；`dp` 可用滚动数组，`back` 按带状紧凑存储（`Int8Array`），并在 Worker 内完成。

### 6.5 三个及以上版本

以版本 0 为基准两两运行 6.4；对版本 0 被 2:1 合并的下标分组反复取并集直到无交集形成 Segment；各版本间隙内的 `0:1` 插入段按版本顺序各自独立成组；合并组 `score` 取各配对相似度最小值。

### 6.6 分句（`core/sentences.ts`）

对每个 Paragraph 计算 `sents` 偏移。段落边界一定是句子边界。

**英文及其他拉丁字母语言**

* 候选断点：`[.!?]+` 后跟可选的闭合引号 / 括号（`"'”’)]`），再跟空白，且下一个非空白字符为大写字母、数字、开引号或开括号。
* 以下情况不断：
  * 断点前的词在缩写表中（大小写不敏感）：`Mr Mrs Ms Dr Prof St Jr Sr vs etc e.g i.e cf No Vol pp p Fig Inc Ltd Co Mt Gen Col Lt Sgt Capt Rev U.S U.K a.m p.m`；
  * 断点前为单个大写字母（姓名首字母，如 `J. K.`）；
  * 数字中的小数点。
* 省略号 `...` / `…` 后跟小写字母不断。

**中日韩（`zh*`、`yue*`、`ja*`、`ko*`）**

* 断点：`。！？!?…`（含连续多个，如 `……`、`！？`）后跟可选闭合符 `」』”’）》"']`，在闭合符之后断。
* 分号、逗号不断。

返回去掉首尾空白后的 `[起, 止)` UTF-16 字符偏移；空句丢弃。

### 6.7 句子级对齐（`core/align-sentences.ts`）

对每个 Segment 计算 `sentGroups`：

* 组内按各段 `sents` 依次展平编号后（第 1 段的句子 `0..k`，第 2 段接着编号），完全复用 6.4 同一套 DP（`MATCH_BASE`、`GAP`、同分优先级相同；`total*` 取本组内该版本的总量；不启用带状约束）与 6.5 多版本并集规则计算 `Segment.sentGroups`。
* 版本 0 为空位的组：其余版本之间以第一个非空版本为基准做同样处理。
* 只有一个版本非空的组：每句单独成句组。
* **对应句查找**：给定版本 `v` 与展平句子下标 `s`，定位包含 `s` 的 `sentGroup`，其余版本 `u` 的对应句 = `g[u]` 中的句子下标按顺序拼接（CJK 直连，其余以单个空格拼接；`g[u]` 为空即无对应句）。

### 6.8 检查与警告（`core/checks.ts`）

任意两版本段数满足 `|a − b| / max(a, b) > 0.3` 时生成带版本位置与名称的差异警告。

### 6.9 追加版本（`core/append-version.ts`）

已有书在电脑上追加新版本：以现有每组基准 cell 为单位与新版本段落序列做 6.4 DP；`2:1` 合并两组时生成新 `segment.id` 并更新相关 `book.chapters.segmentId`；新版本获新 `version.id` 排末尾；重算全部 `sentGroups` 并调用 6.10 重定位出处（自动为未手动锁定者补入新版本对应句，`manual: true` 者保留不变）。

### 6.10 出处重定位（`core/relocate.ts`）

当书发生结构变化（人工修正、追加/删除版本）或收到更晚版本的远端书数据时，通过 `vocab` 导出的 `updateOccurrencesByBook(book.id, updater, { app: 'multialign' })` 扫描该书全部未删出处（`source.kind === 'external' && source.app === 'multialign' && source.refId === book.id`）：

0. 按 `payload.versionId` 在当前 `book.versions` 中查找版本位置 `vPos`；查不到（版本已删）→ 设 `payload.segmentId = null`、`payload.sentIndex = null`，从 `payload.refs` 中清除已不存在版本的键，保留 `context` 与剩余版本对照句（不抹除 `translation`），跳过后续。
1. 若 `payload.segmentId` 仍存在于 `book.segments`：
   * 先用 `payload.sentIndex` 校验该组该版本展平句数组，若存在且文本 `=== occurrence.context` → 原位命中；
   * 否则扫描该组该版本全部展平句子中文本 `=== occurrence.context` 的项，若命中 → 保持 `segmentId` 并修正 `sentIndex`。
2. 若当前组未命中：在该书该版本的全部组中搜索文本 `=== occurrence.context` 的句子；唯一命中 → 更新 `payload.segmentId` 与 `sentIndex`；多处命中 → 取组数组下标距原组位置最近者（原位置不可查时取首次命中）。
3. 全书均找不到 → `payload.segmentId = null`、`payload.sentIndex = null`，保留原文与既有对照句，界面展示「原文位置已失效」。
4. 定位成功后更新对照句：
   * 记录重定位前生效默认对照版本在旧 `payload.refs` 中的文本 `prevAutoTranslation`；
   * 移除 `payload.refs` 中已不存在的 `versionId` 键；
   * 重新计算所在 `sentGroup` 对各现存版本的对应句：对 `manual !== true` 或尚不存在的 `versionId` 写入新对应句；`manual === true` 的键保持原值；
   * 计算新的 `effRefId = resolveEffectiveRefVersionId(book, payload.versionId)` 与新默认对照句 `nextAutoTranslation = effRefId ? nextRefs[effRefId]?.text : undefined`。仅当原 `occurrence.translation` 为空或等于 `prevAutoTranslation`（即用户未在条目详情手工覆写译文）时，将 `occurrence.translation` 同步刷新为 `nextAutoTranslation`。

### 6.11 删除版本（`core/delete-version.ts`）

* 仅剩 2 个版本时拒绝删除（「至少保留 2 个版本，如需删除请删除整本书」）。
* 确认框精确统计：先调用 `getOccurrencesByBook(book.id, { app: 'multialign' })`，列出将在该版本失效原文定位的出处数 `N`（`payload.versionId === targetVer.id`）与将移除对应句的出处数 `M`（`targetVer.id in payload.refs`）。
* 执行删除后保持剩余版本的 `version.id` 不变；若删去位置 0，原位置 1 升为新基准版本；若 `book.defaultRefVersionId === targetVer.id`，自动重设为剩余位置 1 的版本 ID；清理 `bookPrefs` 中该版本 ID；对全书出处执行 6.10 重定位；更新书 `updatedAt` 并入队 `books/<id>.json`、`settings.json` 与受影响单词本 `wordbooks/*.json`。

---

## 7. 对齐审阅与人工修正（仅电脑 ≥ 1024px）

### 7.1 审阅页

* 对导入刚完成的书，以及书架上任何已有的书（「编辑对齐」入口）可用。
* 布局：每组一个卡片，组内各版本上下堆叠（与阅读页一致），左侧显示组序号（仅本页显示）。
* **可疑标记**：`score < 0.5` 的组、含空位的组，左侧显示橙色标记；顶部「只看可疑」开关和「上一个 / 下一个可疑」按钮。
* 顶部显示 `book.warnings`。
* 章节标题组加粗显示，可在此页修改 `book.chapters`：把某组设为 / 取消章节起点，修改章节标题与级别。

### 7.2 修正操作（`core/edit-ops.ts`，纯函数，输入旧 segments 输出新 segments）

| 操作 | 作用对象 | 效果 |
| :--- | :--- | :--- |
| 与下一组合并 | 组 | 两组每个版本的 cell 段落按顺序拼成一组 |
| 拆分组 | 组 | 为每个版本指定一个段落边界作为切点（某版本可选「全部归上 / 全部归下」），一组变两组 |
| 首段移到上一组 | 某版本的 cell | 该 cell 第一段移到上一组同版本 cell 末尾 |
| 末段移到下一组 | 某版本的 cell | 该 cell 最后一段移到下一组同版本 cell 开头 |
| 整格下移 | 某版本的 cell | 该版本从本组起的全部内容依次后移一组（本组该版本变空位，末尾必要时新增一组） |
| 整格上移 | 某版本的 cell | 仅当上一组该版本为空位时可用：该版本从本组起的全部内容依次前移一组 |
| 在句子处拆段 | 某版本的某段 | 在选定句子边界处把一段拆成两段（不改文字），之后可配合上面的移动操作 |
| 与下一段合并 | 某版本 cell 内相邻两段 | 合并为一段 |

* 任何操作后，所有版本都为空位的组自动删除。
* 未受影响的组保持原 `id`；新生成或内容变化的组用新 `id`。章节的 `segmentId` 若指向被合并掉的组，改指向合并后的组。
* 受影响的组重算句子级对齐（6.7），并调用 6.10 对该书出处做重定位。
* 撤销 / 重做：本页内保留操作栈（至少 50 步），离开页面时清空。
* 「保存」写入本地并触发同步；未保存离开时提示。

---

## 8. 阅读

### 8.1 书架

* 卡片展示：书名、各版本（语言 + 版本名）、阅读进度（当前章节 / 百分比）、该书有效生词数（基于 `selectOccurrencesByBook(entriesSignal.value, book.id, { app: 'multialign' })` 按 `entryId` 去重计数）。
* 全端操作：
  * **继续阅读**：打开 `#/books/:id`。
  * **改书名 / 改版本名**：改书名时同时调用 `updateOccurrencesByBook` 将该书所有未删出处的 `source.label` 同步更新为新书名。
  * **设默认对照版本**：更新 `book.defaultRefVersionId` 与 `updatedAt`，同时调用 `updateOccurrencesByBook`（对未手动改过译文的出处按 `resolveEffectiveRefVersionId` 刷新 `occurrence.translation`）。
  * **删除整本书**：二次确认后在 `bookIndex` 写 `deleted: true, deletedAt` 墓碑、删除本地 `books` 实体（同步推送时 `books/<id>.json` 传 `content: null` 删除远端文件），并调用 `updateOccurrencesByBook` 将该书所有出处的 `payload.segmentId` 与 `payload.sentIndex` 置 `null`（保留原文、对照句与 `source.label`，界面提示「来源已删除」）。
* 仅电脑操作：编辑对齐、追加版本、删除版本（6.11）。
* 空书架展示「打开演示文本」（`samples/`）与电脑端「导入文本」入口。

### 8.2 分页与目录

* 当 `book.chapters.length > 0`：以一级章节分页；某一级章节超过 `300` 组时按二级章节拆页，仍超过 `300` 组时再按每 `100` 组拆页；前置章节（首个一级锚点前非空部分）独立一页。
* 当 `book.chapters.length === 0`（章节识别失败或无章节）：按每 **100 组**一页自动分页；目录抽屉列出分段导航项（如「第 1–100 组」「第 101–200 组」…）。
* 每次仅渲染当前页组列表；页底提供「上一页 / 下一页」。

### 8.3 布局 & 8.4 三态版本显示控制 & 8.5 配色/字号/行距

* **上下堆叠**：每组内可见版本依次纵向排列；空位显示 `—`；每个版本块带 HTML `lang={version.lang}` 属性；不显示段落号或额外语言角标。
* **三态显示**（按书存于 `settings.bookPrefs[bookId].visibility`）：`show` / `hide` / `tap`（默认隐藏、点该组除划词外任意位置展开或收起）。
* **配色**：按 `bookPrefs[bookId].colors`（键为 `version.id`）映射到渲染时的位置类名 `.vN` 与 `--fg-N` / `--bg-N`；默认版本 0 用正文色无背景，其余版本选用与背景对比度 `≥ 4.5:1` 的区分色板。
* **字号与行距**：字号（`8–24px`，默认 `18`）由 `vocab` 设置页控制写入 `settings.appearance.fontSize`（`--font-size`）；行距（`1.0–2.0`，步长 `0.05`，默认 `1.7`）通过 `renderExtraAppearance` 注入设置页「外观」分组并写入 `settings.appearance.lineHeight`（`--reader-line-height`），同步后由 `vocab` 的 `applyAppearanceVars` 自动生效。阅读页工具栏亦提供快捷调节入口，最终落盘同一 `settings.appearance`。

### 8.6 生词回显

* 响应式获取当前本书关联出处：`selectOccurrencesByBook(entriesSignal.value, book.id, { app: 'multialign' })`（已自动排除已删条目、已删单词本与已删出处）。
* 仅回显 `payload.segmentId` 存在、对应版本仍存在于 `book.versions` 且 `context` 仍匹配目标句的出处：
  1. 优先按 `payload.sentIndex` 定位目标 `cell` 内展平句并校验句文本 `=== occ.context`，不匹配时回退按原文精确匹配所在句；
  2. 将句内字符偏移 `occ.ranges` 加上该句在所在段落内的起始偏移 `sent[0]`，在正文中合并区间并渲染下划线；
  3. 同一词元被多条词条收藏时均可点击弹出简要浮卡（列出命中条目键、释义摘要、当前出处笔记，及「查看详情 / 跳转生词本」跳转到 `#/entries/:entryId`）。

### 8.7 阅读进度

* 使用 `IntersectionObserver` 记录视口顶部第一个可见组的 `segmentId`，防抖 2 秒写入 IndexedDB `progress` 并调用 `enqueueOutbox(['progress.json'])` 触发同步。
* 打开书（非指定 `?seg=` 跳转）时自动定位到记录所在页并滚动至该组。

### 8.8 打印（导出 PDF / 纸质打印）

* `@media print`：隐藏顶栏、工具栏、目录与翻页按钮；保留各版本配色（`print-color-adjust: exact; -webkit-print-color-adjust: exact`）；组内不跨页断开（`break-inside: avoid`）；生词下划线与划词高亮在打印态移除，保持纯净版面。
* **版本显隐规则**：`hide` 版本不打印；`tap` 版本在打印态统一自动展开输出。
* 工具栏提供「打印本页」与「打印全书」（大书渲染全量前弹确认提示），并附提示：浏览器打印对话框需勾选「背景图形」方能印出背景底色。

---

## 9. 阅读内划词与生词模块集成（对接 `vocab_specs.md` 第 5 章 & 第 13.3.3 节）

### 9.1 划词模式与单句限制（对齐 `MAX_SELECTED_TOKENS = 20`）

* 阅读页工具栏提供「划词」切换按钮（手机端为右下角浮动按钮），仅当本书存在至少一个 `lang` 为 `en` 或 `en-*` 的版本时启用（可划词版本）。
* 划词模式下：
  * `en*` 版本的每句正文按需调用 `vocab` 导出的 `tokenizeContext(sentenceText)` 切分为可点词元；
  * 非英文版本与「点击展开（`tap`）」暂不响应点击；顶部出现选择条（预览 `buildSelectionFromTokens` 产物 + 「查词」「取消」；无可用联网条件时可经弹窗内「直接保存（待补查）」落库）。
  * **单句内选择**：阅读页划词限定在同一句（同一个 `segmentId + versionId + sentIndex`）内点选，最多选中 **`MAX_SELECTED_TOKENS = 20`** 个词元（超出轻提示「最多选择 20 个词」，可不连续）。若已有选中词时点击另一句的词元 → 自动清空前一句选区并以新词元开始，轻提示「只能在同一句内选择」。

### 9.2 对照句预选与 `LookupModalHost` 插槽交互

点「查词」（或未填密钥/离线直接进待补查）时，调用 `openLookupModal(...)`：

```ts
const effRefId = resolveEffectiveRefVersionId(book, version.id)
const initialRefs = buildInitialRefsForSentence(book, segment, versionPos, sentIndex)
const initialTranslation = effRefId ? initialRefs[effRefId]?.text : undefined

openLookupModal({
  lang: 'en',
  context: sentenceText,
  ranges: selection.ranges,
  surface: selection.surface,
  spellingParts: selection.spellingParts,
  query: selection.query,
  translation: initialTranslation,
  source: {
    kind: 'external',
    app: 'multialign',
    refId: book.id,
    label: book.title,
    payload: {
      bookId: book.id,
      segmentId: segment.id,
      versionId: version.id,
      sentIndex,
      refs: initialRefs
    } satisfies BookOccurrencePayload
  },
  renderSlot: (slotCtx) => (
    <LookupParallelRefsSlot
      book={book}
      segment={segment}
      sourceVersionId={version.id}
      effRefId={effRefId}
      slotCtx={slotCtx}
    />
  ),
  onSaved: (result) => {
    clearSelection()
    showToast(`已存入《${result.wordbookName}》`)
    // entriesSignal 已由 saveEntry / refreshAppState 刷新，阅读页下划线自动响应式重绘
  }
})
```

`LookupParallelRefsSlot` 通过 `slotCtx`（`translation`、`setTranslation`、`source`、`setSource`）提供多版本对照句交互：

1. 默认只展开 `effRefId`（默认对照版本；若划词发生在默认对照版本自身则为另一首个版本），提供「展开全部版本」按钮列出本书除当前划词版本外的所有版本对应句。
2. 对每个其他版本，点「修改」展示该版本在本组 `cell` 内的全部句子列表，允许点选 **1 到多句（须相邻）** 或选「无对应句」，确认后更新 `payload.refs[verId]` 并标 `manual: true`；若修改的是 `effRefId`，同步调用 `slotCtx.setTranslation(newText)`，确保通用 `Occurrence.translation` 随默认对照版本实时同步。

### 9.3 单词本归属

* 复用 `vocab_specs.md` 5.6 与 13.2.5 的「默认上次英文单词本 / 当场新建 / 同键追加或拆存新条目」规则，**不按书自动创建单词本**。

---

## 10. 生词本与背单词（对接 `vocab_specs.md` 第 6–7 章）

阅读器通过 `#/wordbooks`、`#/wordbooks/:id`、`#/entries/:id`、`#/review` 直接渲染 `context-vocab` 的 `<HomePage />`、`<WordbookPage />`、`<EntryDetailPage />`、`<ReviewPage />`，并通过 `configureVocabUI` 注册以下针对 `source.kind === 'external' && source.app === 'multialign'` 的两项增强：

1. **`renderExtraRefs(occurrence)`（条目详情与复习背面均生效）**：
   * 组件内部可安全使用 `hooks` 响应式读取 `bookIndexSignal` 并按需异步读取 IndexedDB `books.get(payload.bookId)`。
   * 复习背面与详情卡默认已展示通用字段 `occurrence.translation`；此处展示一个自控折叠块（「展开全部版本对照 (N)」/ 收起）。
   * **读取期兜底**：过滤 `payload.refs` 中已不存在于当前 `book.versions` 的版本键；若无其他有效版本对照句或书已删时若仅有单句无其余版本则直接返回 `null`（不占布局空间）。若版本存在且有对照句，按当前 `book.versions` 顺序展示各版本名与对照句文本（不展示划词来源版本自己）。
2. **`getJumpToSourceState(occurrence)` & `onJumpToSource(occurrence)`（「跳转原文」按钮）**：
   * `getJumpToSourceState(occ)` 同步检查 `bookIndexSignal` 与 `occ.source.payload`：
     * `bookIndex` 中查不到该书或 `bookItem.deleted === true` → `{ disabled: true, reason: '来源已删除' }`；
     * `!payload.segmentId` 或 `bookItem.versions` 中找不到 `payload.versionId` → `{ disabled: true, reason: '原文位置已失效（版本已删除）' }`（`versionId` 不存在）或 `{ disabled: true, reason: '原文位置已失效' }`；
     * 其余情况 → `{ disabled: false }`。
   * 点击激活的「跳转原文」按钮触发 `onJumpToSource(occ)` → 导航至 `#/books/${payload.bookId}?seg=${payload.segmentId}`；打开阅读页定位该 `segmentId` 并高亮提示对应组（若遇到跨端离线同步竞态导致本地最新书中已找不到该组或句，按 6.10 即时就地重定位或轻提示「原文位置已失效」）。

---

## 11. 设置页与错误处理

### 11.1 设置页集成

* 直接嵌入 `context-vocab` 的 `<SettingsPage />`。
* `lockUiLang: 'zh'` 自动隐藏界面语言下拉框，仅以中文展示。
* `renderExtraAppearance` 在「外观」分组的字号与最大宽之后渲染「全局阅读行距（1.0–2.0，步长 0.05，默认 1.7）」滑块，改动后保留 `...settingsSignal.value.appearance` 调用 `saveSyncedSettings({ ...current, appearance: { ...current.appearance, lineHeight, updatedAt: Date.now() } }, true)`，立即更新 `:root --reader-line-height` 并随 `settings.json` 同步。
* `settings.json` 的备份导出/导入/清除本机数据自动覆盖 `books`、`bookIndex` 与 `progress`（3.4 节）。

### 11.2 错误处理

通用生词/词典/同步/存储错误复用 `vocab_specs.md` 第 9 章；对照阅读专属处理如下：

| 场景 | 处理 |
| :--- | :--- |
| 文件扩展名不支持 | 拒绝添加，提示支持 `.txt` / `.pdf` / `.epub` |
| 文件读取失败 / EPUB 结构损坏 | 该版本标红并显示具体异常原因 |
| 提取结果为 0 段 | 该版本标红「未提取到文字」；PDF 另提示可能是扫描版 |
| 版本数 `< 2` / 语言未选 / 语言代码无效 | 「开始对齐」按钮禁用，并明确提示原因 |
| 版本数 `> 4` 或段落数差异 `> 30%` | 列出警告列表，提供「仍然继续 / 返回修改」 |
| 章节识别失败 | 自动降级全书智能对齐并写入 `book.warnings` |
| 对齐 Worker 异常 | 展示错误信息并保留已上传/粘贴版本供重试 |
| 小屏打开导入 / 审阅修正 / 版本增删 | 显示「请在电脑上操作（需视口宽 ≥ 1024px）」 |
| 阅读页跨端竞态下 `segmentId` / `versionId` 失效 | 不崩溃，跳转提示失效原因；阅读与复习均降级保留原句与剩余对照句 |

---

## 12. 验收标准

### 12.1 core 单元测试（Vitest，全部通过）

生词、词元、双语种（如启用）、复习、合并、CSV 与扩展口单测见 `docs/vocab_specs.md` 10.1 与 13.5；对照阅读补充以下单测：

* 段落识别：空行分段；无空行触发 fallback（缩进 / 段末短行）；段内换行合并（CJK 直连、英文空格、断词还原）。
* 标题：修复后的 6.2.1 正则完整识别各类中英文一二三级标题且「第一小节」不命中二级；`derivePatterns` 覆盖四类数字与空格/标点截断。
* 章节锚定：多级配对、数量不等截断并警告、一级 `< 2` 失败降级及 `chapters = []`。
* 智能对齐：`MATCH_BASE = 0.35` / `GAP = 0`；段数差超过 2 倍有解并留空位；`1:2 / 2:1`；同分优先级；`> 500` 段自动开启 Banded DP 且回溯一致。
* 三版本以上：重叠集合并 `{2,3} + {3,4} → {2,3,4}`；同间隙多版本 `0:1` 插入按版本顺序成组。
* 分句、句级对齐、`sentIndex` 精确对应与 `resolveEffectiveRefVersionId`（包含在默认对照版本本身上划词不自引用的边界）。
* 8 种人工修正操作、未改动组 `id` 保持、章节指针转移。
* 追加版本与删除版本：`version.id` 不变、位置 0 删除后基准切换、`defaultRefVersionId` 重设、仅剩 2 版拒绝。
* 出处重定位 3 种结局、同句重复文本下 `sentIndex` 消歧、`manual: true` 对照句不被覆写、手工修改过的 `translation` 不被覆写，以及离线竞态读取兜底。
* 多设备合并（`merge-books.ts` + `mergeReaderSettings` `bookPrefs` 逐书合并 + 墓碑清理）。

### 12.2 端到端（真机 / 浏览器手测）

* 电脑导入：英文 TXT + 中文 GBK TXT；英文 EPUB + 双中文 EPUB；中英 PDF（页眉页脚过滤、跨页段落）；繁简中文识别。
* 审阅页完成修正保存；手机同步后打开书跳至进度并可改书名、改默认对照版本，验证详情页来源标签与译文同步。
* 电脑在无章节书上验证每 100 组分页与目录跳页。
* 阅读页划选跨词 / 不连续英文短语（最多 20 词，跨句切换轻提示）、修改默认与辅助对照句后存入词本；详情与复习背面可折叠查看其余版本对照句、禁用/有效「跳转原文」状态准确，点击跳回原组。
* 同一私有仓库与独立版 `ContextVocab`（`https://jcagain.github.io/ContextVocab/`）互通：两处互改单词本、生词与 FSRS 进度相互同步且互不删改扩展文件/设置字段（包括独立版英文 UI 与阅读器全局 `lineHeight`）。
* 打印 / 另存 PDF：隐藏版本不输出、点击展开版本自动展开、保留配色、隐藏工具栏与生词下划线。

---

## 13. 建议实现顺序（参考）

1. 先在 `ContextVocab` 仓库按 `docs/vocab_specs.md` 第 13.4 节完成 `v2.1.0` 包导出与 4 类扩展口实施并跑通全部单测。
2. 搭建对照阅读脚手架：Vite + TS + Preact + Vitest + Actions 部署，引入 `context-vocab` 并按 2.2 节完成启动注册与 `<LookupModalHost />` 挂载。
3. 对齐 `src/core/`：段落识别、标题、章节与带状智能对齐、多版本合并、分句、句级对齐、检查与合并规则（先测后写）。
4. 导入与阅读：TXT / 粘贴 → Worker 对齐 → 书架 → 阅读页（章节/百组分页、三态显隐、配色、行距、进度、打印）。
5. PDF 与 EPUB 提取器。
6. 审阅页与修正操作、出处重定位；追加版本、删除版本。
7. 阅读页划词（`MAX_SELECTED_TOKENS = 20`）、`openLookupModal` + `LookupParallelRefsSlot`、下划线回显（`selectOccurrencesByBook`）、详情/复习背面 `renderExtraRefs` 与「跳转原文」闭环集成，按第 12 章完整走查验收。
