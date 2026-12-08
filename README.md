# 语境背词（ContextVocab）

一个部署在 GitHub Pages 上的极简纯静态网页：粘贴或输入英文上下文，点选词或词组查韦氏 Learner's 词典、按自建单词本分类保存（支持多出处与多义词拆分），并使用 FSRS 间隔重复算法进行认读与拼写复习。

## 功能概览

- **无后端纯静态**：词元切分、查词、FSRS 调度、GitHub 同步全部在浏览器内完成。
- **多单词本管理**：每个单词本对应独立数据文件，支持自建、改名/编辑简介、删除、跨本移动、同本合并与单本/全部 CSV 导出。
- **语境录入与点选查词**：支持多行与不连续点选（最多 20 词）、韦氏 Learner's 词典查词与短语匹配、勾选释义、手动录入释义、待补查离线队列与连续录入。
- **FSRS 认读与拼写复习**：支持单选/多选/全部单词本范围，区分到期复习与新词队列；认读连续 3 次「认识」升拼写卡，拼写「忘记」降回认读且 `streak = 1`。
- **多端同步与备份**：通过个人 GitHub 私有数据仓库使用 Git Data API 单次 commit 打包提交，支持 JSON 导入导出与清除本机数据。
- **PWA 离线可用**：支持添加到主屏幕，离线打开、录入待补查生词与背词。

## 目录结构

```
ContextVocab/
├── src/
│   ├── core/                零 DOM / 零浏览器 API 依赖，可直接抽为共享包
│   │   ├── types.ts             核心数据模型与外部来源扩展契约
│   │   ├── tokenize.ts          英文词元切分与连续片段分组
│   │   ├── review.ts            队列生成、阶段升降级、拼写比对、FSRS 序列化
│   │   ├── merge.ts             多单词本与同步合并规则（含 90 天墓碑清理）
│   │   └── csv.ts               CSV 导出（UTF-8 BOM + CRLF）
│   ├── dict/                韦氏 Learner's API 调用、dros 解析、本机缓存、额度计数与补查
│   ├── storage/             IndexedDB（context-vocab）读写封装
│   ├── sync/                GitHub Git Data API 同步引擎
│   ├── ui/                  Preact 页面与组件
│   └── main.tsx
├── public/icons/            PWA 图标（192 / 512 / maskable / apple-touch-icon）
├── tests/                   Vitest 核心单元测试
├── .github/workflows/deploy.yml
└── vite.config.ts           base 设为 '/ContextVocab/'
```

## 本地开发、测试与部署

```bash
npm ci
npm test          # 运行 Vitest 单元测试
npm run dev       # 启动本地开发服务器
npm run build     # TypeScript 类型检查 + Vite 静态构建
```

推送到 GitHub 仓库的 `main` 分支后，`.github/workflows/deploy.yml` 会自动执行 `npm ci` → `npm test` → `npm run build` 并部署到 GitHub Pages（仓库设置中需将 Pages Source 设为 **GitHub Actions**）。

## GitHub 私有数据仓库准备

1. 在 GitHub 新建一个**私有**仓库（建议 `context-vocab-data`，可为空仓库）。
2. 前往 GitHub Settings → Developer settings → Personal access tokens → **Fine-grained tokens**，新建令牌：
   - **Repository access**：仅选择上述私有数据仓库；
   - **Permissions → Repository permissions → Contents**：选择 **Read and write**；其余权限保持不给。
3. 在应用「设置」页填入 `owner`、`repo` 与令牌，点击「测试连接」自动读取默认分支，即可开启多端同步。

> **安全与有效期提示**：GitHub 令牌仅保存在本机浏览器 IndexedDB 的 `local` 仓库中，永不同步、永不写入数据仓库。换设备需重新填写，请勿在公共电脑保存。Fine-grained PAT 通常最长有效期为 1 年，过期后同步会报 401，届时请重新生成并更新。

## 韦氏词典密钥与 `dros` 字段说明

1. 前往 [dictionaryapi.com](https://dictionaryapi.com/) 免费注册账号并订阅 **Merriam-Webster's Learner's Dictionary**（主词典，免费密钥仅限非商业用途，每日 1000 次请求）；同一账号还可同时申请 **Merriam-Webster's Collegiate® Dictionary** 作为备用词典，遇到 Learner's 查不到的文学词/生僻词（或主词典额度用尽）时自动回退补查，也可在查词弹窗与详情页手动切换词典重查。
2. 在应用「设置」页填入密钥即可随私有仓库同步到其他设备；本代码仓库不包含任何密钥。
3. **`dros` 短语解析核对说明**：当前实现依据 Merriam-Webster Dictionary API v3 文档解析 `dros[].drp` 与 `dros[].def[].sseq` 中的 `sense` / `bs` / `sen` / `pseq` 节点 `dt` 文本，并清理 `{bc}`、`{it}`、`{sx|...}` 等格式标签。建议首次填入真实 Learner's 密钥查询短语动词（如 `pick up`、`give up`）时，在浏览器 DevTools 核对实际返回结构，如有字段差异可记录于此并微调 `src/dict/mw.ts` 中的 `extractDefsFromSseq`。

## iOS Safari 与离线存储说明

- 首次启动会自动调用 `navigator.storage.persist()` 申请持久存储。
- **iOS Safari 注意事项**：若未通过 Safari「分享 → 添加到主屏幕」安装为 PWA，iOS 在超过 7 天未访问时可能会自动清理网站本地数据。建议添加到主屏幕，并配合 GitHub 私有仓库同步使用。
