# 语境生词与背词工具 - 产品规格说明书

> **版本说明**：第 0–11 章为 `v1.0.0` 初始基线规格原文，完整保留未作改写；第 12 章为已发布 `v2.0.0` 版本变动，第 13 章为面向多语对照阅读（`web_specs.md`）的 `v2.1.0` 包导出与宿主扩展变动，第 14 章为 `v2.1.1` 单词本生词列表与详情页英语发音补齐变动，第 15 章为 `v2.1.2` 多端首次同步不重复建本、索引清理已删单词本与远端拉取防缓存加固变动（凡新增或调整之处均以最新对应版本章节为准）。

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

---

## 12. v2.0.0 版本变动（已发布基线增量）

本节记录 `v2.0.0`（对应提交 `c6cb97e` / Tag `v2.0.0`）相对于上述第 0–11 章 `v1.0.0` 基线规格的**实际已实现变更**。凡与前文冲突之处（如仅限英文、仅中文 UI、单词典源、仅 `mvKey` 计数等），以本节与第 13 章为准。

### 12.1 词种扩展：英语（`en`）+ 粤语（`yue`，Words.hk 离线粤典）

1. **单词本与条目严格单语种隔离**：
   * `TargetLang = 'en' | 'yue'`。`WordbookMeta.lang` 与 `Entry.lang` 缺省按 `'en'` 处理（通过 `getWordbookLang` / `getEntryLang` 兼容 v1.0 旧数据）。
   * 每个单词本创建时选定语种，不允许跨语种保存、合并或移动条目（`saveEntry` 与 `moveEntryToWordbook` 均做硬校验）。
   * **单词本卡片（`HomePage`）**：展示语种徽标（`EN` / `粵`），支持新建英文或粤语单词本；`SyncedSettings` 分别记住 `lastWordbookId`（英文）与 `lastYueWordbookId`（粤语）。
2. **离线分片版 Words.hk（粵典）**：
   * 由构建脚本 `scripts/build-wordshk.mjs`（构建期使用 `opencc-js` 生成简繁映射表 `s2t`）将 `wordpos` / `all` CSV 解析输出至 `public/dict/`：
     * `wordshk-index.json`（`maxWordLen`、`s2t: [simpStr, tradStr]`、词头映射 `hw`）
     * `wordshk-jp.json`（粤拼反查索引）
     * `shards/00.json .. 31.json`（按条目 ID 低 5 位模 32 分片）
   * 支持粤字原词查询、简体自动转繁体查询、带声调/无声调粤拼（如 `sik6` / `sik`）反查，以及前缀/子串建议；返回粤拼（复用 `DictItem.ipa`）、词性与标签中英映射（`src/core/wordshkTags.ts`）、`unreviewed` 徽标与粤英双语例句 `examples?: ({ yue: string; eng: string } | null)[]`。
   * PWA（`vite.config.ts`）通过 `globIgnores: ['**/dict/**']` 不预缓存 `dict/`，对 `dict/*.json` 采用运行时 `CacheFirst` 策略（`wordshk-dict-v2`，`maxEntries: 64`）。设置页「关于」卡片附带 Words.hk Open Data License 1.0 鸣谢声明。
3. **粤语上下文切分与查词（`src/core/tokenize.ts`）**：
   * 新增 `detectContextLang(text)`（含 `\p{Script=Han}` 汉字即判定 `'yue'`，否则 `'en'`）与 `tokenizeCantoneseContext(context, mode = 'word', matcher?)`。
   * 支持正向最大匹配词典分词（`'word'`）与单字模式（`'char'`），内嵌英文单词整词切分，完整保留代理对与 UTF-16 字符偏移；点选后同样通过 `buildSpellingPartsFromRanges` 聚合连续/不连续片段。
4. **粤语两阶段复习（无发音、无拼写输入）**：
   * Stage 1（`stage = 'recognition'`，一阶认读）：正面仅显示粤字词头（无发音按钮），「认识 / 提示 / 忘记」。
   * Stage 2（`stage = 'spelling'` 标记复用，UI 为二阶认读）：正面展示粤字词头 + 粤拼（`jyutping`），**不设拼写输入框、无 TTS/音频**，操作按钮仍为「认识 / 提示 / 忘记」，阶段升降级与 FSRS 调度规则与英文共用。

### 12.2 英文第二词典源：可选 Merriam-Webster's Collegiate Dictionary

* `MwDictSource = 'mw-learners' | 'mw-collegiate'`；`DictSource = MwDictSource | 'wordshk' | 'manual'`。
* `SyncedSettings` 新增 `mwCollegiateKey?: string` 与 `mwCollegiateKeyUpdatedAt?: number`（按各自时间戳独立 LWW 合并）；`dictCache` 对 Collegiate 查询词加 `mw-collegiate:` 前缀隔离缓存。
* `UsageRecord` 新增 `collegiateDevices?: Record<string, number>`，与 Learner's 各自独立计算每日 `900` 警告与 `1000` 硬上限；`DeviceLocal` 分别记录 `mwQuotaBlockedDate` 与 `mwCollegiateQuotaBlockedDate`，收到服务端 `429` 或报文额度错误后当日不再发请求。
* 查词弹窗与条目详情重查在同时填写双密钥时支持在 Learner's 与 Collegiate 之间切换查询。

### 12.3 中 / 英双语 UI 切换（`src/i18n/`）

* `UiLang = 'zh' | 'en'`，`SyncedSettings` 新增 `uiLang?: UiLang` 与 `uiLangUpdatedAt?: number`（独立 LWW 合并）。
* 首次未配置时依据 `navigator.language` 自动选择 `'zh'` 或 `'en'`；设置页「外观」中可实时切换界面语言，联动更新 `document.documentElement.lang` 与全部页面/组件/错误提示文案（`zh.ts` / `en.ts`）。

### 12.4 安全与同步稳定性修复（`v1.x` 验收加固）

* **强制私有仓库校验**：设置页「测试连接 / 保存配置」及每次同步前读取 `GET /repos/{owner}/{repo}` 并校验 `private === true`，拒绝公开仓库作为同步目标仓库。
* **按记录 ID 精确确认 Outbox**：同一文件在推送期间被再次修改会写入新 ID，`pushPaths` 仅清除发送前捕获的 `outboxIdsToClear`，防止推送途中的本地修改被误清。
* **同轮到期复习卡严格按 `due` 回插**：`ReviewPage` 按真实时间戳比较 `card.fsrs.due <= now` 决定重学步长卡片何时重入队列。

---

## 13. v2.1.0 版本变动（面向对照阅读的包导出与宿主扩展规格）

本节定义 `context-vocab@2.1.0` 为支持外部宿主应用（如 `docs/web_specs.md` 的多语对照阅读工具 `multialign`）以**方案 A（主壳层引入 `context-vocab`）**集成而新增或调整的全部导出入口、扩展机制、数据模型字段与 UI 插槽契约。独立版 `src/main.tsx` 与全部现有 PWA 行为保持 100% 兼容。

### 13.1 包导出入口与共享 `:root` CSS 变量规范

1. **`package.json` 导出声明**（供 Monorepo / Git Submodule / 本地包直接引用）：
   ```json
   {
     "exports": {
       ".": "./src/index.ts",
       "./core": "./src/core/index.ts",
       "./styles.css": "./src/styles.css"
     }
   }
   ```
2. **新增 `:root` CSS 变量 `--reader-line-height`（无暗色模式）**：
   * `src/styles.css` 在 `:root` 中新增 `--reader-line-height: 1.7`（独立版 `html` 自身行距仍维持 `1.6`；宿主阅读器正文容器消费 `var(--reader-line-height, 1.7)`）。
   * `applyAppearanceVars(settings)` 自动同步写入 `--font-size`、`--container-max-width` 与 `--reader-line-height`（读取 `settings.appearance.lineHeight ?? settings.lineHeight ?? DEFAULT_LINE_HEIGHT`）。
3. **跨站点粤典分片共享**：`src/dict/wordshk.ts` 新增 `setWordshkDictBaseUrl(url: string | null)`，允许宿主在不复制 12MB+ 分片文件的情况下复用同源已部署路径（如 `/ContextVocab/dict/`）。

### 13.2 数据模型、存储、同步与 UI 增量变更

#### 13.2.1 `SyncedSettings`、`ExportBundle` 与常量增量（`src/core/types.ts`）

```ts
export const DEFAULT_LINE_HEIGHT = 1.7
export const MIN_LINE_HEIGHT = 1.0
export const MAX_LINE_HEIGHT = 2.0

// SyncedSettings 新增以下字段（向后兼容 v1/v2）：
// appearance: { fontSize: number; maxWidth?: number; lineHeight?: number; updatedAt: number }
// bookPrefs?: Record<string, unknown>
// lineHeight?: number // 兼容保留顶层可选字段（推荐存入 appearance.lineHeight 跟随 appearance.updatedAt 合并）
// [key: string]: unknown

// ExportBundle 新增：
// extensions?: Record<string, Record<string, unknown>>
```

#### 13.2.2 IndexedDB 命名隔离、动态升版与高版本回退（`src/storage/db.ts`）

1. 新增 `configureDatabase({ name })`：允许宿主在首次 `getDB()` 前指定独立数据库名（如对照阅读工具使用 `'multialign-vocab'`），避免同一 GitHub Pages 域名下两个应用对同一个 DB 做 `versionchange` 升级阻塞，也防止各自 `local/device` 中的 GitHub 仓库配置互相覆写；两应用是否互通数据完全由设置页配置的 GitHub 私有仓库决定。
2. `registerStorageExtension(ext)`：在升级回调中自动创建内置 7 个仓库及所有扩展的 `stores`（含 `indexes`）与 `ext.upgrade(...)`，目标版本号取 `Math.max(DB_VERSION, ...extensions.map(e => e.version ?? 2))`。
3. **`VersionError` 高版本兼容回退**：若因为同源其他应用曾经升级过同一数据库名导致 `openDB(dbName, targetVersion)` 抛出 `VersionError`，自动捕获并以不传版本号的 `openDB(dbName)` 重试打开，确保独立版打开高版本共享库时不崩溃。
4. **备份导出/导入/清空联动（`src/storage/repo.ts`）**：
   * `exportAllDataBundle()` 写入 `bundle.extensions[ext.id] = await ext.onExport(db)`；
   * `importDataBundle(bundle)` 依次调用 `ext.onImport?.(bundle.extensions?.[ext.id], bundle, db)` 并将其返回的 `outboxPaths` 并入 `enqueueOutbox`；
   * `clearAllLocalData()` 清空内置 7 表后调用 `ext.onClear(db)`（未提供时默认清空该扩展 `stores` 中声明的所有对象仓库）。

#### 13.2.3 同步扩展、拉取排序、单词本墓碑清理与远端删除（`src/sync/engine.ts`）

1. **拉取排序（`priority`）**：`pullChangedFiles` 将待拉取路径按优先级排序执行（`wordbooks/index.json` 为 `10`，其余内置路径为 `15`，扩展路径取 `ext.priority ?? 100`），确保索引墓碑永远先于详情文件合并。
2. **单词本墓碑联动清理本地词条**：拉取并合并 `wordbooks/index.json` 后，对所有生效的已删单词本（`wb.deleted === true`），同时将本机 `entries` 中对应 `wordbookId` 尚未删除的词条补标 `deleted: true, deletedAt`，防止跨端删本后旧词条继续在宿主（阅读器）中下划线回显或参与统计。
3. **远端删除文件检测**：拉取远端 `tree.blobShas` 后，扫描 `Object.keys(local.syncedShas)` 中满足 `isManagedPath(path) && !(path in tree.blobShas)` 的路径：
   * 内置 `wordbooks/<id>.json`：若对应单词本已墓碑化则清理本地未删词条；
   * 扩展路径：调用 `ext.onRemoteDelete?.(path, now)`；
   * 最终移除 `delete current.syncedShas[path]` 并触发 `notifyDataChanged()`。
4. **推送与空仓库初始化**：空仓库初始化 `allPaths` 合并各扩展 `getInitialPaths?.()`；`serializeForPush` 返回 `{ content: null }` 且远端存在文件时向 Git tree 提交 `sha: null` 执行远端删除，返回 `undefined` 或 `{ content: undefined }` 时跳过。

#### 13.2.4 `mergeSettings` 未知字段保留与自定义合并链（`src/core/merge.ts`）

* `mergeSettings(local, remote)` 先保留双方所有非内置已知字段：存在同名 `<key>UpdatedAt` 数值按其 LWW；否则双方皆为含数值 `.updatedAt` 的对象按 `.updatedAt` LWW；否则按 `prefsUpdatedAt` LWW。
* 再依次执行 `registerSettingsMerger(merger)` 注册的全部自定义合并器（如 `multialign` 对 `bookPrefs` 按每个 `bookId` 的 `BookPrefs.updatedAt` 合并）。
* `SettingsPage` 保存字号与最大宽时必须展开保留 `{ ...current.appearance, fontSize, maxWidth, updatedAt }`，不可覆盖 `appearance.lineHeight`。

#### 13.2.5 页面与弹窗嵌入式适配（`src/ui/` & `src/i18n/`）

* **路由接管与启动流抽取**：`src/ui/router.ts` 增加 `setCustomNavigate`；`src/ui/bootstrap.ts` 抽取 `bootstrapVocab(options?)`；`src/main.tsx` 简化为调用 `bootstrapVocab()` 与 `render(<App />)`。
* **状态刷新事件**：`src/ui/state.ts` 新增 `onAppStateRefresh(fn)`，每次 `refreshAppState()` 执行（启动、远端同步合并、导入备份、清空数据）后触发全部已注册回调。
* **`VocabUIConfig` 全局/页面配置**：
  * `lockUiLang?: UiLang`：锁定运行时 UI 语言（不覆盖仓库内已有 `settings.uiLang`），锁定后隐藏 `SettingsPage` 界面语言下拉框。
  * `supportedTargetLangs?: TargetLang[]`（默认 `['en', 'yue']`）：仅传 `['en']` 时，`HomePage` 新建单词本隐藏语种选择并固定 `'en'`；若本地也无粤语词条，自动隐藏 `SettingsPage` 粤典声明（同步层与复习页对已存在云端的粤语单词本仍无损兼容）。
  * `emptyWelcomeAction`：允许宿主自定义 0 词条时的首页引导卡片文案与跳转动作。
  * `renderExtraAppearance` / `renderExtraSettings`：在 `SettingsPage`「外观」卡片末尾与「数据」卡片前后注入宿主设置控件（如阅读行距滑块）。
  * `renderExtraRefs`、`onJumpToSource`、`getJumpToSourceState`：在 `EntryDetailPage` 和 `ReviewPage` 背面（当前出处卡片 + 展开的「全部出处」列表）对 `occ.source.kind === 'external'` 渲染由独立 `<ExtraRefsHost />` 隔离 hooks 边界的多版本对照句折叠区与带禁用态/原因的「跳转原文 / Jump to Source」按钮（i18n 新增 `jumpToSourceBtn`）。
* **`LookupModal` & `LookupModalHost`**：
  * `openLookupModal` 与 `<LookupModal>` 均支持 `source`、`renderSlot`（传入 `{ translation, setTranslation, source, setSource }`，位于拼写分段/条目键区之后、笔记输入框之前），省略 `lang` 时按 `detectContextLang` 自动识别、省略 `spellingParts` 时按 `buildSpellingPartsFromRanges` 自动合并连续词组、省略 `query` 时由 `surface` 生成；统一 `onSaved?: (result: LookupSaveResult) => void` 回调签名；增加草稿防重置锁（同一选区开窗期间父组件普通重渲染不重置草稿）。

---

### 13.3 锁定的 TypeScript 接口契约（由 `src/index.ts` 与 `src/core/index.ts` 导出）

#### 13.3.1 启动、数据库命名、路由、词典路径与状态订阅

```ts
export interface VocabEmptyWelcomeAction {
  title?: string
  description?: string
  buttonLabel: string
  onClick: () => void
}

export interface JumpToSourceState {
  disabled?: boolean
  reason?: string
}

export interface VocabUIConfig {
  lockUiLang?: UiLang
  supportedTargetLangs?: TargetLang[] // 默认 ['en', 'yue']
  emptyWelcomeAction?: VocabEmptyWelcomeAction
  renderExtraRefs?: (occurrence: Occurrence) => ComponentChildren
  onJumpToSource?: (occurrence: Occurrence) => void
  getJumpToSourceState?: (occurrence: Occurrence) => JumpToSourceState | null
  renderExtraAppearance?: () => ComponentChildren
  renderExtraSettings?: () => ComponentChildren
}

export interface BootstrapVocabOptions {
  ensureDefaultWordbook?: boolean // 默认 true
  startSync?: boolean             // 默认 true
  autoBackfill?: boolean          // 默认 true
  dictBaseUrl?: string
  customNavigate?: (vocabPath: string, route: Route) => void
  ui?: VocabUIConfig
}

export function configureDatabase(options: { name?: string }): void
export function configureVocabUI(config: VocabUIConfig): void
export function bootstrapVocab(options?: BootstrapVocabOptions): Promise<void>
export function setCustomNavigate(fn: ((vocabPath: string, route: Route) => void) | null): void
export function setWordshkDictBaseUrl(url: string | null): void
export function onAppStateRefresh(fn: () => void | Promise<void>): () => void
```

> **调用时序约束**：`configureDatabase`、`registerStorageExtension`、`registerSyncFileExtension`、`registerSettingsMerger` 必须在 `bootstrapVocab()` 或首次 `getDB()` 之前同步注册完毕。

#### 13.3.2 存储扩展、文件同步扩展与设置自定义合并

```ts
export interface ExtraStoreSpec {
  name: string
  options?: IDBObjectStoreParameters
  indexes?: {
    name: string
    keyPath: string | string[]
    options?: IDBIndexParameters
  }[]
}

export interface StorageExtension {
  id: string
  version?: number
  stores?: ExtraStoreSpec[]
  upgrade?: (
    db: IDBPDatabase<any>,
    oldVersion: number,
    newVersion: number | null,
    tx: IDBPTransaction<any, string[], 'versionchange'>
  ) => void
  onExport?: (db: IDBPDatabase<any>) => Promise<Record<string, unknown>>
  onImport?: (
    extData: Record<string, unknown> | undefined,
    bundle: ExportBundle,
    db: IDBPDatabase<any>
  ) => Promise<{ outboxPaths?: string[] } | void>
  onClear?: (db: IDBPDatabase<any>) => Promise<void>
}

export function registerStorageExtension(ext: StorageExtension): () => void

export interface SyncPushResult {
  content: string | null // 非 null 写入/更新文件；null 从远端 tree 删除该文件
  summaryLabel?: string
}

export interface SyncFileExtension {
  id: string
  priority?: number // 默认 100；数字小者优先拉取执行（books/index.json 用 10，books/<id>.json 用 20）
  match: (path: string) => boolean
  getInitialPaths?: () => Promise<string[]> | string[]
  pullAndMerge: (path: string, remoteData: unknown, now: number) => Promise<void>
  onRemoteDelete?: (path: string, now: number) => Promise<void>
  serializeForPush: (
    path: string,
    ctx: { remoteExists: boolean; now: number }
  ) => Promise<SyncPushResult | undefined>
}

export function registerSyncFileExtension(ext: SyncFileExtension): () => void
export function prettyJson(data: unknown): string

export type SettingsExtensionMerger = (
  local: SyncedSettings,
  remote: SyncedSettings,
  baseMerged: SyncedSettings
) => SyncedSettings

export function registerSettingsMerger(merger: SettingsExtensionMerger): () => void
```

#### 13.3.3 查词弹窗、宿主与分词纯函数导出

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

export interface OpenLookupModalParams {
  context: string
  ranges: [number, number][]
  surface: string[]
  spellingParts?: string[]
  translation?: string
  source: OccurrenceSource
  lang?: TargetLang
  query?: string
  mode?: 'lookup' | 'direct-pending'
  renderSlot?: (ctx: LookupModalSlotContext) => ComponentChildren
  onSaved?: (result: LookupSaveResult) => void
  onClose?: () => void
}

export function LookupModalHost(): VNode | null
export function openLookupModal(params: OpenLookupModalParams): void
export function closeLookupModal(): void
```

同步导出核心分词与选词纯函数（`.` 与 `./core` 均导出）：
* `TOKEN_REGEX`、`normalizeContext`、`tokenizeContext`、`tokenizeCantoneseContext`、`extractTokens`、`areTokensContiguous`、`buildSpellingPartsFromRanges`、`buildSelectionFromTokens`、`detectContextLang`（主入口 `.` 另导出 `ensureWordshkIndex`）。

#### 13.3.4 按书查/改出处的读写方法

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

export interface QueryBookOccurrencesOptions {
  app?: string
  includeDeleted?: boolean
  activeWordbookIds?: ReadonlySet<string>
}

export function selectOccurrencesByBook(
  entries: Entry[],
  bookId: string,
  options?: QueryBookOccurrencesOptions
): BookOccurrenceRecord[]

export function getOccurrencesByBook(
  bookId: string,
  options?: Omit<QueryBookOccurrencesOptions, 'activeWordbookIds'>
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

**批量更新事务不变量**：
1. 两个写入方法均在**单一 IndexedDB `'entries'` 读写事务**内完成变更写入；
2. 每条被修改的 `occurrence` 自动递增 `updatedAt = Math.max(now, occ.updatedAt + 1)`；
3. 按受影响条目的 `wordbookId` 去重，若 `options.syncOutbox !== false` 则自动调用 `enqueueOutbox(['wordbooks/<wbId>.json', ...])`；
4. 自动通过内部监听器同步刷新内存 `entriesSignal.value`。

#### 13.3.5 UI 页面、组件与响应式状态导出清单

* **页面组件**：`HomePage`、`AddPage`、`WordbookPage`、`EntryDetailPage`（支持可选覆盖 props：`renderExtraRefs`、`onJumpToSource`、`getJumpToSourceState`）、`ReviewPage`（同上覆盖 props）、`SettingsPage`（支持可选覆盖 props：`renderExtraAppearance`、`renderExtraSettings`）。
* **公共 UI 组件**：`LookupModal`、`LookupModalHost`、`Toast`、`TopBar`、`HighlightedContext`、`ConfirmDialog`、`ManualDictEditor`。
* **状态与存储同步导出**：`wordbooksSignal`、`entriesSignal`、`settingsSignal`、`todayUsageSignal`、`todayCollegiateUsageSignal`、`syncStatusSignal`、`toastSignal`、`fatalStorageErrorSignal`、`refreshAppState`、`applyAppearanceVars`、`showToast`、`getDB`、`verifyStorageReady`、`enqueueOutbox`、`getDeviceLocal`、`getSyncedSettings`、`saveSyncedSettings`、`syncEngine`、`runPendingBackfill`、`useI18n`、`getMessages`。

### 13.4 `v2.0.0 → v2.1.0` 代码改动清单（11 项文件级修改指南）

1. **`package.json`**：增加 `"exports"`（`.`、`./core`、`./styles.css`），版本号升至 `2.1.0`。
2. **`src/core/types.ts`**：增加 `DEFAULT_LINE_HEIGHT` / `MIN_LINE_HEIGHT` / `MAX_LINE_HEIGHT`、`SyncedSettings.appearance.lineHeight`、`bookPrefs`、`[key: string]: unknown`、`ExportBundle.extensions`。
3. **`src/core/occurrences.ts` & `src/core/index.ts`**：实现 `BookOccurrenceRecord`、`QueryBookOccurrencesOptions`、`selectOccurrencesByBook`，在 `src/core/index.ts` 完整导出核心纯函数与类型。
4. **`src/core/merge.ts`**：更新 `mergeSettings` 未知字段保留逻辑 + 实现 `registerSettingsMerger` 与 `applySettingsExtensionMergers`并在 `mergeExportBundles` 中串联。
5. **`src/storage/db.ts`**：实现 `configureDatabase`、`ExtraStoreSpec`、`StorageExtension`、`registerStorageExtension`、`getRegisteredStorageExtensions`、`VersionError` 无版本号重开兼容、测试辅助重置 `resetDBForTests`。
6. **`src/storage/repo.ts`**：扩展 `exportAllDataBundle` / `importDataBundle` / `clearAllLocalData` 联动 `StorageExtension`；实现 `getOccurrencesByBook`、`updateOccurrencesByBook`、`batchUpdateOccurrences` 与 `registerEntryStateSync`。
7. **`src/sync/engine.ts`**：导出 `prettyJson`、`SyncPushResult`、`SyncFileExtension`、`registerSyncFileExtension`；实现拉取 `priority` 排序、单词本墓碑联动清理本地词条、远端已删文件检测与 `onRemoteDelete`、空仓库初始化集成 `getInitialPaths`。
8. **`src/dict/wordshk.ts` & `src/i18n/*`**：添加 `setWordshkDictBaseUrl`、`setRuntimeLocaleOverride`（`lockUiLang` 生效时不覆盖底层设置）；新增 `jumpToSourceBtn`（`'跳转原文'` / `'Jump to Source'`）。
9. **`src/ui/router.ts`、`src/ui/config.ts`、`src/ui/state.ts`、`src/ui/bootstrap.ts`、`src/main.tsx`**：`setCustomNavigate`、`configureVocabUI`、`applyAppearanceVars` 写 `--reader-line-height`、`onAppStateRefresh`、`bootstrapVocab` 提取。
10. **`src/styles.css` & UI 组件/页面**：`:root` 新增 `--reader-line-height: 1.7`；更新 `LookupModal.tsx`（含 `renderSlot`、统一 `onSaved(result)`、防草稿重置锁）；新增 `LookupModalHost.tsx` 与 `ExtraRefsHost.tsx`；更新 `EntryDetailPage.tsx`、`ReviewPage.tsx`、`HomePage.tsx`、`SettingsPage.tsx`、`AddPage.tsx`。
11. **`src/index.ts`**：导出第 13.3 节全部公共 API、页面、组件与类型。

### 13.5 `v2.1.0` 新增验收标准

* **`tests/extensions.test.ts`（Vitest 全覆盖）**：`mergeSettings` 未知字段保留与 `registerSettingsMerger`；`selectOccurrencesByBook`；`StorageExtension` 建表/高版本回退/`extensions` 备份导入清空；`updateOccurrencesByBook` 与 `batchUpdateOccurrences`（单事务递增时间戳、outbox 入队、`entriesSignal` 刷新）；`SyncFileExtension`（`priority` 拉取排序、`serializeForPush` 与 `null` 删远端、`onRemoteDelete`、单词本墓碑清理）；`LookupModal` 省略 `spellingParts` 合并与 `openLookupModal` 兼容。
* **独立模式回归**：`npm run typecheck`、`npm test`、`npm run build` 全过；独立 PWA 与既有双语/双词典功能零回退。

---

## 14. `v2.1.1` 版本变动规格（单词本生词列表与详情页英语发音补齐）

### 14.1 范围与明确边界

* **音源限制**：英语发音仅使用韦氏词典（Merriam-Webster）条目中已缓存/存储的 `audioUrl`（`DictItem.audioUrl`）；**不启用浏览器 `speechSynthesis` TTS 回退**。无 `audioUrl` 的英文条目（如待补查、查无、未含音频的手动词条）不显示发音按钮。
* **语种边界**：仅限英语（`getEntryLang(entry) === 'en'`）；粤语（`lang === 'yue'`）条目严禁显示发音按钮，维持第 12 章边界。
* **详情页发音范围**：仅对单词/词组本身（详情页顶部条目栏及词典信息条目头）提供发音按钮，不对出处卡片中的英文上下文例句做朗读。

### 14.2 音频选择规则与韦氏解析扩展

1. **义项优先音频解析（`core/types.ts` `getEntryAudioUrl`）**：
   * 由 `src/core/types.ts` 导出并经 `src/core/index.ts`、`src/index.ts` 对外暴露 `getEntryAudioUrl(entry)`：
     * 对 `null`/`undefined` 或粤语词条返回 `undefined`；
     * 若条目存在未删除出处且勾选了 `occurrences[].senses`，优先返回与已选 `senses[].entryId` 匹配且带 `audioUrl` 的 `DictItem.audioUrl`（区分多音多义词头）；
     * 若未勾选义项或匹配项无音频，则回退至 `entry.dict.items` 中首个含 `audioUrl` 的条目；无任何音频则返回 `undefined`。
2. **韦氏派生词与变体发音提取（`dict/mw.ts` `parseMwResponse`）**：
   * 解析韦氏响应时补充读取 `uros`（undefined run-ons）与 `vrs`（variants）中的 `prs`（`ipa` / `mw` 与 `sound.audio`）：
     * 当 `hw` 与查询词不完全一致且 `uros[].ure` 或 `vrs[].va` 去音节标记后精确匹配查询词时，优先选用对应派生/变体的 `prs` 音标与音频；
     * 若主词头 `hwi.prs` 缺少 `sound.audio`，则继续回退尝试 `vrs[].prs` / `uros[].prs` 中的音频；
     * 对 `dros` 短语词条，优先提取 `dro.prs` 与 `dro.vrs` 自带音标/音频，缺失时沿用所属主词条音频。

### 14.3 界面交互改动

1. **单词本生词列表（`WordbookPage.tsx`）**：
   * 在每条生词标题行（词条键与词性徽标右侧）调用 `getEntryAudioUrl(entry)`；当存在 `audioUrl` 时渲染紧凑 `{m.pronounce}` 按钮（`onClick` 调用 `e.stopPropagation()` 阻止触发 `.entry-row` 跳转详情页，再调用 `playAudioUrl(audioUrl)`）。
2. **条目详情页（`EntryDetailPage.tsx`）**：
   * 顶部条目音频改用 `getEntryAudioUrl(entry)` 解析；处于修改条目键（`editingKey === true`）状态时仍在右侧保留 `{m.pronounce}` 按钮。
   * 在「词典信息」区域处于**已勾选义项折叠视图**（`selectedSensesAll.length > 0 && !expandAllDefs`）时，不再仅展示纯义项文本列表，而是按归属的 `DictItem` 分组展示词头、词性徽标、未覆核徽标、音标与该项对应的 `{m.pronounce}` 按钮（若存在与现有 `dict.items` 不匹配的残留 `senses`，仍以列表兜底显示文本），并保留「展开全部释义」按钮。
3. **版本显示与包版本**：`package.json`、`package-lock.json` 与 `SettingsPage.tsx`（`APP_VERSION`）同步更新为 `2.1.1`。

### 14.4 `v2.1.1` 验收标准

* **`tests/mw.test.ts`**：覆盖 `getEntryAudioUrl`（无义项回退首条、按未删除 `occurrences[].senses` 优先匹配、匹配项无音频回退、粤语及无音频词条返回 `undefined`）与 `parseMwResponse` `uros`/`vrs` 音频提取。
* **构建与回归**：`npm run typecheck`、`npm test`、`npm run build` 全部通过；既有多语对照阅读（`v2.1.0`）扩展口与独立 PWA 功能零回归。

---

## 15. `v2.1.2` 版本变动规格（多端首次同步不重复建本、索引清理已删单词本与远端拉取防缓存加固）

### 15.1 本机默认单词本占位符生命周期（`core/types.ts`、`storage/repo.ts`、`HomePage.tsx`、`SettingsPage.tsx`）

1. **`DeviceLocal` 新增本地状态字段**：
   * `autoWordbookIds?: string[]`：记录由 `ensureDefaultWordbook` 自动生成的空白默认单词本占位 ID；
   * `syncedWordbookIds?: string[]`：记录上次与远端 `wordbooks/index.json` 同步时已确认的活动单词本 ID 集合；
   * `syncSchemaVersion?: number`（当前常量 `CURRENT_SYNC_SCHEMA_VERSION = 2`）：用于旧版浏览器一次性迁移。
2. **空白占位本不入库同步队列**：
   * `ensureDefaultWordbook()` 仅写本机 `wordbooks` 并登记至 `DeviceLocal.autoWordbookIds`，**不再写入 `outbox`**；
   * 仅当用户对占位本执行**保存词条（`saveEntry` / `moveEntryToWordbook`）**、**重命名/编辑描述（`updateWordbook`）**或**空仓库首次初始化**时，占位本才晋升为正式单词本并入队同步；
   * 新设备在未产生实质内容前配置同一 GitHub 仓库并同步时，拉取远端非空 `wordbooks/index.json`（或导入备份 `importDataBundle`）自动丢弃未晋升的空白占位本，不向远端回推空「默认单词本」；
   * 删除未晋升且无词条的占位本时直接从本地硬删除，不产生墓碑与 `outbox`；`HomePage` 删本与 `SettingsPage` 清空本机数据后调用 `refreshAppState(false)`，避免立即重建默认本。

### 15.2 `wordbooks/index.json` 清理已删单词本与同步删本感知（`sync/engine.ts`）

1. **推送清理**：`pushPaths` 序列化 `wordbooks/index.json` 时仅写入**未删除且非空白占位**的活动单词本列表（不再在 `index.json` 中长期保留 `deleted: true` 墓碑对象）；提交成功且包含 `wordbooks/index.json` 时同步更新 `syncedWordbookIds` 并清理已推送完毕的本地单词本墓碑记录；同时对单本 `wordbooks/<id>.json` 在推送前通过 `mergeEntries(..., [], now)` 清理过期词条墓碑。
2. **拉取删本感知**：拉取 `wordbooks/index.json` 时，对比本机非占位单词本与 `remoteWordbooks`：
   * 若某单词本曾存在于 `syncedWordbookIds`（或旧版通过 `syncedShas` 推断已同步）但已从远端 `wordbooks/index.json` 移除，且本地未再修改/重建，则判定为远端已删除，移除本地单词本记录并将本地关联词条标为 `deleted: true`；
   * 若本机在离线期间新建了未同步的单词本（不在旧 `syncedWordbookIds` 中），仍保留并与远端合并；
   * 仍向下兼容远端历史遗留的 `deleted: true` 项（拉取时照常执行墓碑合并与词条清理，并在后续推送索引时自动剔除）。

### 15.3 远端拉取防缓存、SHA 迁移与手写 JSON 容错校验（`sync/github.ts`、`sync/engine.ts`、`SettingsPage.tsx`）

1. **禁止 GitHub API HTTP 缓存污染**：`ghFetch` 统一显式设置 `cache: 'no-store'`；`getRawFileContent(cfg, path, ref?)` 支持传入当前 `head.commitSha` 作为 `?ref=` 参数，避免分支引用缓存在 `max-age=60` 期间拉取到旧文件内容却写入新 `blobSha`。
2. **仓库配置变更重置与一次性 Schema 迁移**：
   * 在设置页切换 `owner` / `repo` / `branch` 时清空 `syncedShas`、`syncedWordbookIds`、`lastPullAt`、`lastPushAt`；
   * `syncSchemaVersion < 2` 且 `lastPullAt > 0` 的存量设备在首次同步时先基于旧状态推断 `syncedWordbookIds` 并清理内置路径 `syncedShas`（保留扩展/非托管路径 `syncedShas`），从而自动重新校验并拉取此前可能被缓存污染的 `wordbooks/index.json` 与单词本文件。
3. **严格错误上浮与手写/外部上传 JSON 兼容**：
   * 移除 `pullChangedFiles` 对 `JSON.parse` 异常及非法格式的静默跳过；`parseRemoteWordbookIndex` 与 `parseRemoteWordbookData` 校验必备数组及 `id` / `name` / `key`，格式异常时抛出明确中文错误并将同步状态置为 `error`（不写入 `syncedShas`）；
   * 对手动编写或导入的 `wordbooks/index.json` 与 `wordbooks/<id>.json` 自动补全缺省字段（`kind`、`status`、`query`、`occurrences`、`card`）并兼容毫秒时间戳与 ISO 时间字符串。

### 15.4 `v2.1.2` 验收标准

* **`tests/sync-wordbooks.test.ts`**：覆盖新设备默认占位本不重复创建、词条/编辑晋升、删本后 `index.json` 彻底移除且不复活、双端并发删本与改名合并、旧版 `deleted: true` 兼容、一次性 `syncSchemaVersion` 迁移、手动上传单词本含缺省字段/ISO 时间拉取及 `cache: 'no-store'` + `?ref=commitSha` 校验、非法 JSON 报错且不污染 `syncedShas`。
* **构建与回归**：`npm run typecheck`、`npm test`、`npm run build` 全部通过。
