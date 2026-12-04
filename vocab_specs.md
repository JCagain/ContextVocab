# 语境生词与背词工具 - 产品规格说明书

## 0. 概述

### 0.1 一句话

一个部署在 GitHub Pages 上的极简纯静态网页：手动粘贴或输入一段英文上下文（如句子、段落、文章摘录、台词、歌词或笔记），点选其中的词或词组查韦氏词典、按自建单词本分类保存（一个词可挂多处出处，多义词也可按需拆成独立条目），并用间隔重复算法（FSRS）进行认读与拼写复习。

本工具完全独立运行，同时其核心模块（数据模型、词元切分、查词解析、多单词本管理、FSRS 复习调度与同步合并）按解耦方式设计，供外部工具（如 `web-specs.md` 中的多语对照阅读工具）直接引用。

### 0.2 使用场景与设备支持

* **全端完整可用**：手机 / 平板 / 电脑全响应式，所有功能（录入粘贴、划词查词、管理单词本、背单词、同步）均无设备限制。

* 多设备之间通过使用者自己的 **GitHub 私有数据仓库** 同步（第 4 章；是否与外部工具共用同一仓库由设置页配置决定）。

### 0.3 关键约束

* **无后端**：所有处理（词元切分、查词请求、FSRS 计算、同步）都在浏览器里完成。Node.js 仅用于本地开发、单元测试与 GitHub Actions 静态构建。

* **只存上下文，不建文章库**：粘贴的英文片段在保存生词时作为出处（`Occurrence`）随词条存入，不单独维护原文文档列表。

* **支持多单词本**：每个单词本对应独立的数据文件（不再局限于单一 `vocab.json`），支持按单词本隔离管理与选择性背词（例如只背某一本自建单词本，或勾选多本一起背）。

* **查词仅限英文 + 韦氏 Learner's 词典**：数据结构保留扩展字段，但不实现其他语言或词典源。

* **界面语言仅中文**。

* **代码仓库公开，数据与密钥不进代码仓库**：每个访客使用自己的本地存储、GitHub 私有数据仓库与韦氏密钥。

### 0.4 范围外（本规格不做）

* 整本书 / 整篇文章的导入、保存、排版阅读与多语对齐（见 `web-specs.md`）

* 非英文查词或其他词典源

* 自动抓取外部网页或机器翻译 API

* Anki（`.apkg`）导出

* 多用户协作 / 账号体系

## 1. 术语

| 术语 | 含义 | 
| ----- | ----- | 
| 单词本（Wordbook） | 独立的生词集合，对应一个独立的数据文件（如「日常摘录」「专业词汇」）。可自建、改名、删除，背词时可单选或多选 | 
| 生词条目（Entry） | 某个单词本里的一条生词，以**条目键**（默认韦氏词头）标识；同一单词本内默认按条目键聚合出处，也允许同一条目键拆存为多个独立条目（用于区分不同义项） | 
| 出处（Occurrence） | 条目在某段上下文中的一次划选记录，保存原文片段、选中词元、可选对照译文、可选来源标签及拼写答案 | 
| 上下文（Context） | 使用者手动粘贴或输入的英文片段（如一两句话、一段文章、台词或歌词等）；手动录入输入框限制上限 2000 字符，底层数据结构本身不限长 | 
| 词元（Token） | 英文上下文按词切分后的可点击单位 | 
| 认读卡 / 拼写卡 | 一个条目在复习中的两个阶段（第 7 章） | 

## 2. 技术架构与可复用分层

### 2.1 技术栈

| 层 | 选型 | 
| ----- | ----- | 
| 构建 | Vite + TypeScript（strict） | 
| UI | Preact（JSX + hooks），可用 `@preact/signals` 管状态 | 
| 路由 | Hash 路由（`#/wordbooks/:id`、`#/add`、`#/review` 等），避免 GitHub Pages 刷新 404 | 
| 本地存储 | IndexedDB，经 `idb` 小封装库访问 | 
| 间隔重复 | `ts-fsrs` | 
| PWA | `vite-plugin-pwa` | 
| 测试 | Vitest（`core/` 全覆盖单测） | 
| 部署 | GitHub Actions 构建 → GitHub Pages（`actions/deploy-pages`） | 

无重型文档解析依赖（不引入 `pdfjs-dist`、`jszip`、Web Worker），打包体积轻量。不引入其他运行时依赖；如需新增须说明理由。

### 2.2 目录结构（面向复用）

```
<repo>/
├── src/
│   ├── core/                零 DOM / 零浏览器 API 依赖，可直接抽为共享包供对照阅读工具引用
│   │   ├── types.ts             核心数据模型与外部来源扩展类型（第 3 章）
│   │   ├── tokenize.ts          英文词元切分与连续片段分组（5.2）
│   │   ├── review.ts            队列生成、阶段升降级、拼写比对、FSRS 序列化（第 7 章）
│   │   ├── merge.ts             多单词本与同步合并规则（4.5）
│   │   └── csv.ts               CSV 导出（6.4）
│   ├── dict/                韦氏 API 调用、解析、缓存、额度计数（5.3–5.5）
│   ├── storage/             IndexedDB 读写封装（3.5）
│   ├── sync/                GitHub Git Data API 同步引擎（第 4 章）
│   ├── ui/                  Preact 页面与组件（录入、单词本、条目详情、背词、设置）
│   └── main.tsx
├── public/
│   └── icons/               PWA 图标
├── tests/                   Vitest 单测
├── .github/workflows/deploy.yml
├── vite.config.ts           base 设为 '/<repo>/'
└── README.md


```

### 2.3 供外部工具（如 `web-specs.md`）引用的扩展契约

* `Occurrence` 通过 `source` 联合类型区分来源：

  * 本工具手动录入的出处为 `{ kind: 'manual', label?: string }`（`label` 为可选来源标签，如文章名、作品名、场景说明）。

  * 预留 `{ kind: 'external', app: string, refId: string, label: string, payload?: Record<string, unknown> }`，供外部工具（如多语对照阅读）挂载 `bookId`、`segmentId`、`versionId`、`refs` 等定位信息。

* `WordbookMeta` 含 `kind: 'manual' | 'external'`（本工具自建为 `'manual'`；外部工具可按需指定）。

* `core/`、同步层与背词界面不依赖 `external.payload` 的内部结构，只读取通用的 `context`、`ranges`、`surface`、`spellingParts`、`translation` 与 `source.label`，确保外部出处也能无缝在本工具中查看、复习和同步。

### 2.4 部署与 PWA（轻量）

* 推到 `main` 触发 Actions：`npm ci` → `npm test` → `npm run build` → 部署 GitHub Pages。

* PWA 目标：**可添加到手机主屏幕**，**离线能打开、能录入（待补查）、能背词**。

* Manifest：`name`「语境背词」、`display: standalone`、`start_url` 与 `scope` 为 base 路径、图标 192/512 + maskable、`theme_color`，iOS 另加 `apple-touch-icon`。

* Service Worker（`vite-plugin-pwa`，`registerType: 'prompt'`）：预缓存全部应用外壳；有更新时顶部轻提示「有新版本，点击刷新」。

* 首次启动调用 `navigator.storage.persist()` 申请持久存储；README 与设置页注明 iOS Safari 未添加到主屏幕时 7 天可能清理本地数据。

### 2.5 浏览器支持与断点

* 浏览器支持：近两年 Chrome / Edge / Safari（含 iOS / iPadOS）/ Firefox。依赖：IndexedDB、`crypto.randomUUID()`、CSS 变量（配色、字号、间距、容器宽度等样式与布局均通过 CSS 变量参数化，不写死）。

* 断点（与 `web-specs.md` 保持一致）：

  * 手机（`< 600px`）：单列，查词弹窗采用底部抽屉。

  * 平板（`600–1023px`）：单列，边距放宽。

  * 电脑（`≥ 1024px`）：主内容区最大宽可调节、居中显示。

## 3. 数据模型

所有 ID 用 `crypto.randomUUID()`；时间戳为毫秒数（`Date.now()`）。

### 3.1 单词本

```
interface WordbookMeta {
  id: string
  name: string                  // 单词本名，如「日常摘录」「专业阅读」
  description?: string          // 可选简介
  kind: 'manual' | 'external'   // 本工具自建固定为 'manual'
  createdAt: number
  updatedAt: number
  deleted?: boolean             // 墓碑
  deletedAt?: number
}


```

### 3.2 生词条目与出处

```
interface Entry {
  id: string
  wordbookId: string            // 所属单词本 ID
  key: string                   // 条目键：默认韦氏词头（小写、去音节标记 *），可改；同单词本内允许存在多个同 key 条目以区分不同义项
  status: 'ok' | 'pending' | 'notfound'   // pending = 待补查，notfound = 韦氏查无
  query: string                 // 实际用于查词的字符串
  dict?: DictData               // 韦氏结果精简缓存（5.4）
  metaUpdatedAt: number         // key / status / query / dict 的修改时间
  occurrences: Occurrence[]
  card: CardState
  createdAt: number
  deleted?: boolean             // 墓碑
  deletedAt?: number
}

interface Occurrence {
  id: string
  context: string               // 完整英文上下文（保留换行）
  ranges: [number, number][]    // 选中词元在 context 中的 [起, 止) 字符偏移，按位置排序，可不连续
  surface: string[]             // 各选中词元的原文形式，与 ranges 一一对应
  spellingParts: string[]       // 拼写题按原文词形切分的分段答案（5.6、7.4），可改
  translation?: string          // 可选：参考译文 / 对照句
  source: OccurrenceSource
  senses?: { entryId: string; defIndex: number; text: string }[]  // 勾选摘取的 1 到多条义项，可空（空 = 未勾选）
  note: string
  createdAt: number
  updatedAt: number
  deleted?: boolean
  deletedAt?: number            // 墓碑时间，90 天后清理
}

type OccurrenceSource =
  | { kind: 'manual'; label?: string }   // 可选来源说明，如文章标题、作品名、场景等
  | { kind: 'external'; app: string; refId: string; label: string; payload?: Record<string, unknown> }


```

### 3.3 复习状态

```
interface CardState {
  stage: 'recognition' | 'spelling'
  streak: number                // 认读阶段连续「认识」次数
  fsrs: SerializedFsrsCard      // ts-fsrs 的 Card 序列化形态（due / last_review 存为毫秒时间戳 number）
  updatedAt: number
}



```

> **序列化约定**：`ts-fsrs` 内部的 `due` 与 `last_review` 为 `Date` 对象。持久化到 IndexedDB 和 JSON 时统一转为毫秒时间戳（`number`），交给 `ts-fsrs` 计算前再还原为 `Date`，避免 JSON 反序列化成字符串导致索引排序或计算出错。

### 3.4 设置与本机状态

```
interface SyncedSettings {
  mwKey: string; mwKeyUpdatedAt: number
  appearance: { fontSize: number; maxWidth?: number; updatedAt: number }  // 电脑端主内容区最大宽（px），可调节
  savedLabels: { items: string[]; updatedAt: number }   // 已保存的常用来源标签列表（多端同步）
  fsrs: { requestRetention: number; maximumInterval: number; updatedAt: number }  // 默认 0.90、36500 天
  lastWordbookId?: string       // 录入时默认选中的单词本
  reviewScopeIds?: string[]     // 上次背词勾选的单词本 ID 列表（空数组或未设 = 全部）
  prefsUpdatedAt: number
}

interface DeviceLocal {         // 只在本机，不同步
  deviceId: string
  github: { owner: string; repo: string; token: string; branch: string }  // branch 在测试连接时从仓库 default_branch 自动读取
  syncedShas: Record<string, string>   // path -> 上次同步的 git blob sha
  lastPullAt: number; lastPushAt: number
}


```

### 3.5 IndexedDB 布局

库名 `context-vocab`，对象仓库：

| 仓库 | 主键 | 说明 | 
| ----- | ----- | ----- | 
| `wordbooks` | `id` | `WordbookMeta` | 
| `entries` | `id` | 索引：`wordbookId`、`[wordbookId, key]`（非唯一）、`status`、`card.fsrs.due`（number） | 
| `settings` | 固定键 `synced` | `SyncedSettings` | 
| `local` | 固定键 `device` | `DeviceLocal` | 
| `dictCache` | `query` | 韦氏原始响应，仅本机，不同步 | 
| `usage` | `date`（YYYY-MM-DD） | `{date, devices: {deviceId: count}}`，同步 | 
| `outbox` | 自增 | 待推送的变更文件路径集合 | 

## 4. 存储与同步

### 4.1 原则

* **本地优先**：一切读写先落 IndexedDB，界面不等网络。

* 同步通过使用者自己的 **GitHub 私有数据仓库**，纯浏览器调用 GitHub REST API，无需后端。

* **按单词本分文件存储**：修改某本单词本时只推送该本对应的 JSON 文件，互不干扰。

* **是否与外部工具共用仓库由配置决定**：在设置页配置同一个私有仓库即互通数据，配置不同仓库即完全隔离。

### 4.2 数据仓库准备（README + 设置页引导）

1. 在 GitHub 上新建一个**私有**仓库（建议 `context-vocab-data`，或填入已有的同步仓库），可为空。

2. 创建 **Fine-grained personal access token**：Repository access 只选该仓库；Permissions → Contents: Read and write；其余不给。

3. 在每台设备的设置页填 owner、repo、token，点「测试连接」。

令牌只存本机 `local` 仓库，**永不同步、永不写入数据仓库**。设置页注明：

* 令牌仅保存在本浏览器，换设备需重填；勿在公共电脑保存。

* Fine-grained PAT 有最长有效期（通常最长 1 年），过期后同步会报 401，届时需重新生成并更新。

### 4.3 数据仓库文件布局

```
wordbooks/index.json          单词本索引：{wordbooks: WordbookMeta[]}
wordbooks/<wordbookId>.json   单个单词本的全部条目：{wordbookId, entries: Entry[]}
settings.json                 SyncedSettings（含韦氏密钥）
usage.json                    {days: [{date, devices}]}，只保留最近 7 天


```

JSON 一律 UTF-8、2 空格缩进。仓库中若存在其他工具写入的文件（如 `books/`），本工具拉取与推送时原样保留、不做改动。

### 4.4 API 用法（统一 Git Data API 批量提交）

* **拉取（变更检测 + 下载）**：

  1. `{branch}` 在设置页「测试连接」时通过 `GET /repos/{owner}/{repo}` 读取 `default_branch` 存入本机。拉取时先调 `GET /repos/{owner}/{repo}/git/refs/heads/{branch}` 获取最新 commit SHA，再调 `GET /repos/{owner}/{repo}/git/trees/{commitSha}?recursive=1` 一次性获取所有文件路径与真实 blob `sha`（不混用 HTTP `ETag`）。

  2. 仅对 `sha` 与本地 `syncedShas` 不一致的文件，调 `GET /repos/{owner}/{repo}/contents/{path}`（请求头 `Accept: application/vnd.github.raw+json`）下载内容。

* **推送（单次 commit 打包多文件）**：

  * 使用 Git Data API：为本次受影响的每个文件创建 blob（`POST /git/blobs`）→ 基于最新远端 commit 的 tree 创建新 tree（`POST /git/trees`，删除单词本时其文件 `sha` 传 `null`）→ 创建 commit（`POST /git/commits`，提交信息如 `sync: wordbook-xxx, settings (device <短ID>)`）→ 更新分支引用（`PATCH /git/refs/heads/{branch}`）。

* **空仓库首次初始化**：

  * 首次同步检测到仓库为空（获取 ref 返回 404/409）时，先通过 Contents API `PUT /repos/{owner}/{repo}/contents/wordbooks/index.json` 写入初始文件建立默认分支，随后走正常 Git Data API 流程。

* **错误处理**：

  * 更新 ref 遇 `422`（非 fast-forward，远端有更新）：重新拉取变更文件 → 按 4.5 合并 → 重新打包 commit 并更新 ref，最多重试 3 次。

  * `401` / `403`：停止同步，提示令牌无效、已过期或权限不足。

  * 仓库 `404`：提示检查 owner/repo 与令牌授权范围。

  * 网络错误：保留 outbox，指数退避重试（30s / 2min / 10min），恢复联网（`online` 事件）立即重试。

### 4.5 合并规则（`core/merge.ts`，纯函数，须单测）

| 数据 | 合并单位 | 规则 | 
| ----- | ----- | ----- | 
| 单词本索引 | 每个单词本 | `updatedAt` 大者胜；删除用墓碑（`deletedAt` 晚于 `updatedAt` 时删除胜出） | 
| 生词条目元信息 | 每个条目的 key/status/query/dict | `metaUpdatedAt` 大者胜 | 
| 出处 | 每条出处 | 按出处 `id` 并集；同 id 取 `updatedAt` 大者；删除用墓碑 | 
| 复习状态 | 每个条目的 `card` | `card.updatedAt` 大者胜 | 
| 条目删除 | 条目 | 墓碑 `deletedAt` 晚于其余所有字段时间则删除胜出 | 
| 设置 | `mwKey` / `appearance` / `savedLabels` / `fsrs` / `prefs` 分别 | 各自 `updatedAt` 大者胜 | 
| 用量 | 每天 × 每设备 | 取较大值 | 

墓碑保留 90 天后清理。不同 `id` 的条目（即使 `key` 相同）同步层永不自动合并。跨单词本移动条目（6.3）时，原单词本文件对原 `entry.id` 写入删除墓碑，目标单词本写入新 `id` 条目（或并入目标已有条目），两份文件随同一次 commit 打包提交，避免多端同步出现重复条目。

### 4.6 同步时机与手动备份

* 打开网页时拉取一次变更文件；页面重新可见且距上次拉取 > 5 分钟时再拉取。

* 本地有改动 → 写 outbox → 防抖 5 秒后将所有受影响文件打包推送；`visibilitychange` 切后台时尽力立即推送，未完成项保留在 outbox，下次打开自动补推。

* 顶栏与设置页有「立即同步」按钮与状态指示（已同步 / 同步中 / 待同步 N 项 / 离线 / 出错 / 未配置同步）。

* 设置页提供：导出全部数据 JSON（**不含 GitHub 令牌**）、导入数据 JSON（按 4.5 合并）、清除本机数据（二次确认）。

## 5. 录入上下文与划词查词

### 5.1 粘贴 / 输入上下文

进入「+ 录入」页：

1. **英文上下文输入框**（多行文本域）：手动粘贴或输入一段英文（句子、段落、摘录等），自动去除首尾空行并统一换行为 `\n`，手动输入上限 2000 字符。

2. **可选辅助信息**（默认折叠，完全可选）：

   * **来源标签**（如文章名、作品名、出处说明；支持从已保存标签下拉选用，输入新标签时可一键保存进常用标签列表）；

   * **参考译文**（可选手动粘贴或填写中文翻译/释义）。

3. 粘贴完成后，下方立即渲染**点选词元区**（可随时返回修改原文；若修改了原文则清空当前已选词元）。

### 5.2 词元切分与点选（`core/tokenize.ts`）

* 英文上下文按 `/[A-Za-z]+(?:['’-][A-Za-z]+)*/g` 切出词元（`don't`、`well-known`、`mother-in-law's` 各为一个词元）；数字、标点、换行符原样展示但不可选。

* 点一个词元切换选中状态；支持不连续点选（如 `pick … up`），**允许在同一段上下文内跨行点选**。

* 最多选 20 个词元；悬浮操作条显示当前已选词（不连续处以 `…` 连接）及「查词」「清空」按钮。

* 离线或未填韦氏密钥时，操作条仍提供「直接保存（待补查）」。

### 5.3 韦氏 API

* 词典：**Merriam-Webster's Learner's Dictionary**（`https://www.dictionaryapi.com/api/v3/references/learners/json/{query}?key={key}`），支持浏览器直接跨域调用。

* 密钥：使用者在 dictionaryapi.com 免费注册订阅 Learner's 后填写，存入 `settings.json` 随私有仓库同步。**代码与公开仓库中不得出现任何密钥。**

* 条款：免费密钥仅限非商业用途，每日 1000 次请求。查词弹窗底部固定显示「Merriam-Webster's Learner's Dictionary」出处链接（指向 learnersdictionary.com）。

### 5.4 查询、解析与额度计数

* 查询词：选中词元按原文顺序以空格连接、转小写；弹窗内可编辑后重查。

* 先查本机 `dictCache`，命中不发请求、不计额度。

* 响应解析：

  1. 对象数组 → 词条：取 `meta.id`、`meta.stems`、`hwi.hw`（去 `*`）、`fl`（词性）、`shortdef[]`、`hwi.prs[0]`（`ipa`、`sound.audio`），以及 `dros` 中的 `drp` 与其释义（从 `dros[].def` 的 `sseq` 提取）。

  2. 字符串数组 → 可点击的拼写建议列表。

  3. 空数组 → 查无此词。

* 匹配排序：`meta.stems` 包含查询词的词条排前；短语查询（含空格）同时检索 `dros[].drp`，命中短语置顶。

* 发音音频 URL：`https://media.merriam-webster.com/audio/prons/en/us/mp3/{subdir}/{audio}.mp3`（`subdir` 规则：`bix` / `gg` / 数字标点开头为 `number` / 其余为首字母）。

* 精简缓存结构 `DictData`：

```
interface DictData {
  source: 'mw-learners' | 'manual'   // manual = 查无或自定义时手动录入
  fetchedAt: number
  headword: string
  items: { entryId: string; hw: string; fl: string; ipa?: string; audioUrl?: string; defs: string[] }[]
}


```

* 额度计数：每次实际请求给 `usage[今天][本设备]` +1；今日总量 = 各设备之和。达到 900 次弹窗提示，达到 1000 次或接口报额度错误后停止请求，改走「待补查」。

* 实现时须用真实密钥验证 `dros` 短语结构与字段，差异记录在 README。

### 5.5 待补查与查无

* **待补查（`status = 'pending'`）**：仅用于未完成联网查询的情况（无密钥、离线、额度用完、网络错误、未查词直接保存）。每次打开网页且联网、有密钥、额度未满时自动依次补查；生词本中也可手动「补查」。

* **查无（`status = 'notfound'`）与手动录入**：联网已查词，韦氏返回空数组或仅拼写建议时，若用户直接保存则记为 `notfound`（不再自动补查消耗额度，随时可改查询词手动重查）；也可在弹窗或条目详情中点「手动录入释义」，自填词性、音标（IPA）及一条或多条释义（写入 `dict.source = 'manual'`，`status` 变为 `'ok'`）。自动补查结果为空时同样转为 `notfound`。

### 5.6 保存与连续录入

查词弹窗（手机上为底部抽屉）内容自上而下：

1. **查询词**（可编辑重查）与释义结果（词头、词性、音标、发音、释义列表；可勾选 1 条或多条释义作为本次出处的 `senses`，也可不选；完整韦氏结果仍保留在 `entry.dict` 中，默认只展示勾选的释义；查无时提供「手动录入释义」入口，可自填词性、音标与多条释义）。

2. **存入单词本**：下拉选择目标单词本（默认上次使用的单词本；若尚无单词本则自动预置「默认单词本」），支持弹窗内直接「+ 新建单词本」。

3. **条目键**：默认最匹配词条词头（小写，短语命中 `dros` 时为该短语），可编辑。

   * 若目标单词本中已存在相同条目键的条目：默认选中「追加到已有条目」**（显示已有条目的出处数及已勾选义项摘要；若存在多个同键条目，列出供选择），同时旁边提供**「作为新条目单独保存」选项（用于多义词不同意思需拆开单独背诵的场景）。

4. **拼写答案分段（`spellingParts`）**：默认按本次 `ranges` 在上下文中的位置，将连续选中的原文词形 `surface` 拼成一段、不连续处分段（如 `picked … up` → `['picked', 'up']`、`gave up` → `['gave up']`），支持微调。

5. **笔记**（可空）。

6. 按钮：「保存」/「取消」。

保存后：

* 写入本地、更新 `lastWordbookId`、触发同步。

* 保留当前粘贴的上下文、来源标签与参考译文，仅清空词元选中状态，并轻提示「已存入《单词本名》，可继续选下一个词」；同时提供「清空开始下一段」按钮，方便同一段摘录连续收多个词。

## 6. 单词本与生词管理

### 6.1 单词本列表（首页）

* 卡片展示每个单词本：名称、简介（如有）、总词条数、今日到期复习数、新词数。

* 快捷操作：点卡片进入该单词本生词列表；卡片上有「只背这本」快捷按钮、改名 / 编辑简介、导出 CSV、删除单词本（二次确认，写墓碑并删除对应 JSON 文件）。

* 顶部提供「+ 新建单词本」和「开始背词（多选范围）」入口。

* 首次打开为空时，自动创建一个「默认单词本」并展示「粘贴第一段上下文」引导。

### 6.2 生词列表

* 可在单个单词本内查看，也可切换「全部单词本」视图。

* 搜索（条目键、上下文原文、来源标签）、按阶段（认读 / 拼写）筛选、按状态（待补查 / 查无）筛选。

* 排序：收录时间（默认，新的在前）/ 下次复习时间 / 字母顺序。都可以切换正/倒序。

* 每行显示：条目键、词性、释义摘要（有勾选 `senses` 时仅显示已勾选义项，否则显示词典首条释义，便于区分同词头拆分的多义条目）、阶段、下次复习日期（全部视图下附所属单词本徽标）。

### 6.3 条目详情

* 条目键（可改；同单词本内若已有相同条目键，提示可选择「合并到已有条目」或「保持独立」；确认合并后出处合并，复习状态保留两者中 `due` 更早的那个，词典信息 `dict` / `query` / `status` 保留目标已有条目的）。

* 所属单词本（支持移动到另一单词本；若目标单词本已有相同条目键，同样可选合并或保持独立）。

* 词典信息：词头、词性、音标、发音；有勾选 `senses` 时默认仅展示已勾选的释义，底部提供「展开全部释义」按钮查看完整 `dict`（可改查询词重查，或点「手动录入 / 编辑释义」自定义词性、音标与释义）。

* 复习信息：阶段、连续认识次数、下次复习时间、「重置为新词」（二次确认）。

* 出处列表：来源标签（如有）、上下文原文（选中处高亮）、参考译文（如有）、该出处的 `spellingParts`（可改）、勾选的义项列表（可增删勾选）、笔记；支持编辑各字段与删除出处。

* 删除最后一条出处时询问「同时删除该词条？」；选否则保留无出处的条目（复习时「提示」不可用）。

* 删除条目：二次确认，写墓碑。

### 6.4 CSV 导出（`core/csv.ts`）

* 支持在单个单词本页或全部生词页点「导出 CSV」（带当前筛选条件）。

* 每条出处一行；无出处的条目一行（出处列为空）。

* 列：`单词本, 词条, 词性, 音标, 释义, 上下文, 参考译文, 来源标签, 笔记, 收录时间, 阶段`。释义优先取该出处勾选的 `senses`（多条以 `; ` 连接），未勾选时取首个词条全部 `shortdef` 以 `; ` 连接。

* UTF-8 带 BOM、CRLF 换行、标准 CSV 引号转义。

## 7. 背单词

### 7.1 范围选择与队列

* **范围选择**：进入「背单词」页时，可勾选 1 个、多个或全部单词本（记住上次勾选 `reviewScopeIds`）；也可从单词本卡片点「只背这本」直接进入。

* **队列生成**：在选定单词本范围内，可选**到期复习**（`card.fsrs.reps > 0` 且 `card.fsrs.due ≤ 现在`，按 `due` 升序），或**新词**（`card.fsrs.reps === 0`，随机排序）。

* **新词不设上限，复习不设上限**。

* FSRS 短期学习步骤由 `ts-fsrs` 决定；本次会话中再次到期的卡片插回队列。

* 顶部显示当前剩余数量（全部范围时角标显示当前卡片所属单词本名）；随时可退出，进度即时保存。

* 已删除单词本或已删除条目不进队列。待补查 / 查无条目照常进队列，背面释义处显示「待补查」或「查无此词」。

### 7.2 FSRS 设置

* `ts-fsrs` 默认参数；`enable_fuzz = true`；`request_retention`（目标记忆保留率，默认 `0.90`，可在设置页 0.75–0.97 间调节）与 `maximum_interval`（最大复习间隔天数，默认 `36500` 天，可在设置页自定义上限）读取自 `settings.fsrs`。

* 评分映射：

| 四档 | FSRS 评分 | 
| ----- | ----- | 
| 完全掌握 | Easy (4) | 
| 认识 | Good (3) | 
| 需要提示 | Hard (2) | 
| 遗忘 | Again (1) | 

### 7.3 认读卡（`stage = 'recognition'`）

* **正面**：只显示条目键（大字）和发音按钮。按钮「认识」「提示」。

* 点「**提示**」：正面下方展示一条出处的**英文上下文**（选中处高亮，附来源标签如有）。每次复习随机轮换出处，尽量不与上次相同。按钮变为「想起来了」「忘记」。

  * 「想起来了」→ 拟评「需要提示」，翻到背面。

  * 「忘记」→ 拟评「遗忘」，翻到背面。

* 点「**认识**」→ 拟评「认识」，翻到背面。

* **背面**：条目键、音标、发音、韦氏释义（本次出处有勾选 `senses` 时默认只展示勾选的释义，可点「展开全部释义」查看完整 `dict`；未勾选时展示完整释义）、本次出处的英文上下文、参考译文（如有）、来源标签与笔记，以及「全部出处」（折叠，展开后列出该条目全部出处）。

* 背面按钮：

  * 拟评为「认识」或「需要提示」时：「下一个」（按拟评提交）和「改为遗忘」。

  * 拟评为「遗忘」时：「下一个」。

* 条目没有出处时「提示」按钮不可用。

### 7.4 拼写卡（`stage = 'spelling'`）

* **正面（题面，不出现答案本身）**：

  * 本次出处的参考译文（如有）；

  * 本次出处的英文上下文，选中词元替换为 `____`（附来源标签如有）；

  * 释义（有勾选 `senses` 时仅展示勾选的释义，否则展示首条释义），释义中出现的条目键与答案各词替换为 `____`；

  * 发音按钮。

* **答案来源**：取**本次出处的 `spellingParts`**（按原文词形比对）；条目无出处时题面只用释义与发音，答案退回 `[entry.key]`。

* 输入框：数量 = 答案段数，每框对应一段；手机端关闭自动纠错与自动大写（`autocapitalize="off" autocorrect="off" spellcheck="false"`）。

* 按钮「提交」「忘记」。

* 比对：去首尾空白、大小写不敏感、`’` 视同 `'`，各段与答案逐段相等才算拼对。

  * **拼对** → 评「完全掌握」，翻到背面（显示「拼写正确」），按钮「下一个」。

  * **拼错** → 背面显示正确答案与你的输入（差异处标红），拟评「认识」；按钮「下一个」（按「认识」提交）和「改为遗忘」。

  * 点「**忘记**」→ 评「遗忘」，翻到背面，按钮「下一个」。

* 背面内容同认读卡背面。

### 7.5 阶段升降级（`core/review.ts`，须单测）

| 当前阶段 | 本次评分 | 结果 | 
| ----- | ----- | ----- | 
| 认读 | 认识 | `streak += 1`；`streak ≥ 3` → 升为拼写卡 | 
| 认读 | 需要提示 / 遗忘 | `streak = 0` | 
| 拼写 | 完全掌握 | 保持拼写卡 | 
| 拼写 | 认识（拼错） | 保持拼写卡，不降级 | 
| 拼写 | 遗忘 | 降为认读卡，`streak = 1`（再「认识」2 次即重新升级） | 

* 阶段变化与 FSRS 调度相互独立；每次提交更新 `card`（含 `updatedAt`）、触发同步。

## 8. 设置页

| 分组 | 内容 | 
| ----- | ----- | 
| 同步 | owner / repo / token（仅本机）、「测试连接」、「立即同步」、上次同步时间与状态、仓库准备步骤与 PAT 有效期说明（4.2） | 
| 词典 | 韦氏密钥（同步）、今日用量（全部设备合计 / 1000）、条款与出处说明 | 
| 复习 | FSRS 目标记忆保留率（0.75–0.97，默认 0.90）、最大复习间隔天数（默认 36500，可自定义上限） | 
| 标签 | 已保存来源标签管理（新增、重命名、删除，多端同步） | 
| 外观 | 字号（8–24px，步长 1，默认 18）、电脑端主内容区最大宽（可调节） | 
| 数据 | 导出全部数据 JSON、导入数据 JSON、导出全部 CSV、清除本机数据 | 
| 关于 | 版本号、PWA 安装说明（含 iOS「添加到主屏幕」与 7 天清除说明） | 

## 9. 错误处理

| 场景 | 处理 | 
| ----- | ----- | 
| 手动输入的上下文为空或超过 2000 字符 | 提示原因，禁用选词/保存 | 
| 选中超过 20 个词元 | 轻提示「最多选择 20 个词」 | 
| 单词本名称为空或重名 | 阻止创建/改名并提示 | 
| 韦氏：无密钥 / 401 / 额度用完 / 网络错误 | 分别提示；仍可「直接保存（待补查）」 | 
| 韦氏：查无 / 只有建议 | 显示建议列表或「查无此词」，可改查询词、手动录入释义与音标，或直接保存记为 `notfound` | 
| GitHub：令牌无效 / 过期 / 无权限 / 仓库不存在 | 停止同步，顶栏红色状态，设置页显示原因 | 
| GitHub：非 fast-forward 冲突（422） | 自动拉取合并重试（4.4） | 
| IndexedDB 不可用 / 配额不足 | 全屏提示，不允许继续写入 | 

所有错误提示用中文、说明原因与下一步怎么做。

## 10. 验收标准

### 10.1 core 单元测试（Vitest，全部通过）

* 词元切分：覆盖 `don't`、`well-known`、`mother-in-law's`、多行换行偏移、跨行连续与不连续选词生成 `spellingParts`。

* 同步合并：多单词本索引与墓碑、条目元信息、同单词本内多个同 `key` 独立条目不误合并、出处并集与墓碑、复习状态、设置与用量。

* 复习队列：按选定单词本过滤；支持分别生成到期复习队列（按 `due` 升序）与新词队列（`reps === 0`，随机排序），互不混入；已删除单词本与条目不进队列。

* 复习逻辑：FSRS `Date` 与时间戳双向序列化；自定义 `requestRetention` / `maximumInterval` 参数生效；评分映射；拼写卡按出处原文词形比对（大小写、弯直引号、首尾空白）；升降级表全部分支（含拼写卡遗忘后 `streak = 1`）。

* 外部来源兼容：构造 `source.kind === 'external'` 的出处，合并、复习、CSV 导出均正常工作且完整保留 `payload`。

* CSV：多单词本列、引号、逗号、换行转义与 BOM。

### 10.2 端到端（真机手测）

* 新建两个单词本（如「日常摘录」「专业词汇」）；粘贴一段多行英文上下文，跨行点选不连续词组（如 `picked … up`），查韦氏并存入指定单词本；不清空原文继续选第二个词存入。

* 同一词条分别测试「追加到已有条目」和「作为新条目单独保存」（不同义项拆成两张卡）；测试条目详情内合并重复词条与跨单词本移动。

* 在手机上选择「只背某一本」，确认其他单词本的词不出现；认读卡提示轮换不同出处；拼写卡按原文词形判对。

* 认读连续 3 次「认识」升拼写卡；拼写「忘记」降回认读且再「认识」2 次重新升级。

* 两台设备配置同一私有仓库，在手机录入并复习后，电脑自动拉取同步且只更新对应单词本文件。

* 断网：添加到主屏幕的 PWA 正常打开、录入待补查生词、背词；联网后自动补查并打包提交同步。

* 导出单个单词本 CSV，Excel 打开中文无乱码。

## 11. 建议实现顺序（参考）

1. 脚手架：Vite + TS + Preact + Vitest + GitHub Actions 部署 + Hash 路由 + IndexedDB 封装。

2. `core/`：数据模型、词元切分与分段、复习调度与升降级、多单词本合并、CSV 导出（先测后写）。

3. 韦氏查词模块：API 调用、`dros` 短语解析、本机缓存、额度计数、待补查队列。

4. 单词本首页、录入上下文与点选词元、查词保存（含默认追加 / 拆存新条目）与连续录入。

5. 生词列表、条目详情（含移动单词本、同本合并）、CSV 导出。

6. 背单词：范围选择、认读卡、拼写卡、FSRS 调度。

7. GitHub 同步（Git Data API 批量提交 + 空仓库初始化）与手动备份导入导出。

8. PWA、移动端底部抽屉细节打磨，按 10.2 端到端走查。