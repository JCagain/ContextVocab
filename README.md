# 语境背词 · ContextVocab (v2.0.0)

一个部署在 GitHub Pages 上的极简纯静态网页：粘贴英文或粤语上下文，点选词或词组查词、按语种分本保存（支持多出处与多义词拆分），并使用 FSRS 间隔重复算法进行复习；支持**简体中文 / English 双语界面**一键切换与多端同步。

## 功能概览

- **无后端纯静态**：词元切分、查词、FSRS 调度、GitHub 同步全部在浏览器内完成。
- **双语界面（v2.0.0）**：支持简体中文与 English 界面切换（顶栏快捷切换 + 设置页选择，按浏览器语言初始化并随设置同步），Words.hk 词性与标签随当前界面语言自动切换中英文显示。
- **多语种分本管理**：每个单词本绑定单一目标语言（`English` 或 `Cantonese / 粵語`，不可混装），支持自建、改名/编辑简介、删除、同语种跨本移动、同本合并与单本/全部 CSV 导出。
- **英语语境与韦氏词典**：支持不连续点选（最多 20 词）、韦氏 Learner's / Collegiate 词典查词与短语匹配、待补查离线队列、认读卡与拼写输入卡（连对 3 次认读升拼写卡）。
- **粤语语境与 Words.hk 粤→英词典（v2.0.0）**：
  - 支持词典正向最大匹配（FMM）自动分词与「按单字切分」一键切换，兼容简繁互通、异体字与粤拼（Jyutping）反查。
  - 按需懒加载静态分片词库（收录 ~53,208 条含英文释义词条及每义项 1 条粤英双语例句，Workbox `CacheFirst` 缓存）。
  - 两阶段 FSRS 认读复习：阶段 1 看「汉字 + 粤拼」认读，连对 3 次进入阶段 2「仅显示粤拼」认读（点提示看挖空原句，无需打字或 TTS）。
- **多端同步与 PWA 离线**：通过个人 GitHub 私有数据仓库使用 Git Data API 单次 commit 打包提交，支持 JSON 导入导出、清除本机数据与 PWA 添加到主屏幕。

## 目录结构

```
ContextVocab/
├── scripts/
│   └── build-wordshk.mjs    构建期脚本：将根目录 all-*.csv.gz 编译为静态分片词库
├── public/dict/             编译产物：wordshk-index.json、wordshk-jp.json 与 32 个分片
├── src/
│   ├── core/                零 DOM / 零浏览器 API 依赖，可直接抽为共享包
│   │   ├── types.ts             核心数据模型、语种扩展与外部来源契约
│   │   ├── tokenize.ts          英文与粤语词元切分（FMM / 单字 / 代理对安全）
│   │   ├── review.ts            FSRS 队列生成、阶段升降级、拼写比对与粤拼提取
│   │   ├── merge.ts             多单词本与同步合并规则（含 90 天墓碑清理）
│   │   ├── csv.ts               中英文 CSV 导出（UTF-8 BOM + CRLF）
│   │   └── wordshkTags.ts       Words.hk 词性与标签中英映射
│   ├── dict/                韦氏 API 调用、Words.hk DSL 解析与分片查词、补查
│   ├── i18n/                中/英双语词典与语言状态管理
│   ├── storage/             IndexedDB（context-vocab）读写与语种隔离校验
│   ├── sync/                GitHub Git Data API 同步引擎
│   ├── ui/                  Preact 页面与组件
│   └── main.tsx
├── tests/                   Vitest 单元测试
├── .github/workflows/deploy.yml
└── vite.config.ts           base 设为 '/ContextVocab/'
```

## 本地开发、测试与部署

```bash
npm ci
npm run build:dict  # 当更新根目录 all-*.csv.gz 时重新生成 public/dict/
npm test            # 运行 Vitest 单元测试
npm run dev         # 启动本地开发服务器
npm run build       # TypeScript 类型检查 + Vite 静态构建
```

推送到 GitHub 仓库的 `main` 分支后，`.github/workflows/deploy.yml` 会自动执行 `npm ci` → `npm test` → `npm run build` 并部署到 GitHub Pages（仓库设置中需将 Pages Source 设为 **GitHub Actions**）。

## GitHub 私有数据仓库准备

1. 在 GitHub 新建一个**私有**仓库（建议 `context-vocab-data`，可为空仓库）。
2. 前往 GitHub Settings → Developer settings → Personal access tokens → **Fine-grained tokens**，新建令牌：
   - **Repository access**：仅选择上述私有数据仓库；
   - **Permissions → Repository permissions → Contents**：选择 **Read and write**；其余权限保持不给。
3. 在应用「设置」页填入 `owner`、`repo` 与令牌，点击「测试连接」自动读取默认分支，即可开启多端同步。

> **安全与有效期提示**：GitHub 令牌仅保存在本机浏览器 IndexedDB 的 `local` 仓库中，永不同步、永不写入数据仓库。换设备需重新填写，请勿在公共电脑保存。Fine-grained PAT 通常最长有效期为 1 年，过期后同步会报 401，届时请重新生成并更新。

## 韦氏词典密钥说明

1. 前往 [dictionaryapi.com](https://dictionaryapi.com/) 免费注册账号并订阅 **Merriam-Webster's Learner's Dictionary**（英语主词典，免费密钥仅限非商业用途，每日 1000 次请求）；同一账号还可同时申请 **Merriam-Webster's Collegiate® Dictionary** 作为备用词典，遇到 Learner's 查不到的文学词/生僻词（或主词典额度用尽）时自动回退补查。
2. 在应用「设置」页填入密钥即可随私有仓库同步到其他设备；本代码仓库不包含任何密钥。

## Words.hk (粵典) 数据授权与致谢

- 本项目的粤语→英语词典数据编译自 [Words.hk（粵典）](https://words.hk/) 开放数据（Copyright © Hong Kong Lexicography Limited），依照 [《非商業開放資料授權協議 1.0》(Non-Commercial Open Data License 1.0)](https://words.hk/base/hoifong/) 仅作**非商业用途**发布与使用。
- Words.hk data is provided as-is without warranty of any kind, and may not be used for commercial purposes or sublicensed. Credits to all editors and contributors listed on [words.hk](https://words.hk/base/hoifong/).

## iOS Safari 与离线存储说明

- 首次启动会自动调用 `navigator.storage.persist()` 申请持久存储。
- **iOS Safari 注意事项**：若未通过 Safari「分享 → 添加到主屏幕」安装为 PWA，iOS 在超过 7 天未访问时可能会自动清理网站本地数据。建议添加到主屏幕，并配合 GitHub 私有仓库同步使用。
