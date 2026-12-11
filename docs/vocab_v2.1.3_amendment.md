# v2.1.3 规格补充

适用于 [v2.1.2 产品规格第 15 章](vocab_specs.md)。

## 16. `v2.1.3` 版本变动规格（本地数据规整修复、页面错误边界与保存配置后自动同步）

### 16.1 背景

在 2.1.2 的 Chrome 测试配置中，向 IndexedDB 写入缺少 `card` 的词条，以及缺少 `fsrs` 和 `savedLabels` 的设置。刷新 Wordbooks 可见欢迎卡片与 0 条词条。切换标签时，页面读取缺失字段后抛错，正文变空，顶栏仍可操作。本补充规定应用应能读取这些旧记录，并在真正完成首次同步前显示对应的等待、同步或错误状态。

### 16.2 数据规整模块（`src/core/normalize.ts`）

* 将同步引擎内部的规整函数抽为纯函数模块并经 `src/core/index.ts` 导出：`isPlainRecord`、`normalizeTimestamp`、`normalizeFiniteNumber`、`normalizeOccurrenceSource`、`normalizeOccurrences`、`normalizeCardState`、`normalizeWordbookMeta`、`normalizeEntry`、`normalizeSettings`。
* `normalizeEntry` 对缺失 `id` 的记录返回 `null`；缺失 `key` 时回退为 `query` 或 `id`；`card`、`occurrences`、`status`、`query`、时间戳全部补齐。
* `normalizeSettings` 以 `createDefaultSettings(0)` 为基底，保留所有未知/扩展字段（如 `bookPrefs`），并强制校验内置字段类型。
* `parseRemoteWordbookIndex` / `parseRemoteWordbookData` 保持原有签名与严格校验报错，逐项构建改为委托上述函数；拉取 `settings.json` 时先校验为对象再经 `normalizeSettings` 合并；拉取单词本文件合并前先规整本机已有词条，避免 `mergeEntry` 因旧记录崩溃。

### 16.3 本机数据读取规整与启动修复（`src/storage/repo.ts`、`src/ui/bootstrap.ts`）

* `getSyncedSettings()` 读取时统一经 `normalizeSettings` 规整。
* 新增并导出 `repairLocalData()`：遍历本机 `wordbooks` 与 `entries`，与规整结果不一致的记录原地写回（不入 `outbox`），返回修复数量。
* 启动时先检查存储并修复旧记录，再发布页面数据。读取期间显示加载提示。启动失败走既有存储错误界面，远端合并后的刷新失败显示错误提示。

### 16.4 页面错误边界（`src/ui/components/PageErrorBoundary.tsx`）

* `PageErrorBoundary` 包裹正文，使用完整路由作为组件的 `key`。切换路由时重置错误状态。
* 出错时显示错误信息与堆栈、「重试」与「刷新页面」按钮及截图反馈提示（i18n 新增 `pageErrorTitle` / `pageErrorRetry` / `pageErrorReload` / `pageErrorHint`），不再出现整页空白。并经 `src/index.ts` 导出。

### 16.5 保存配置后自动同步（`SettingsPage.tsx`）

* 保存完整 GitHub 配置后，在仓库默认分支上自动同步。测试连接按钮保留连接校验与保存配置的行为。切换仓库前等待在途同步结束。
* 设备从未完成同步且上传队列为空时，显示「等待首次同步」。首次拉取和本地读取期间，单词本页显示进度。
* 单词本登记之前读取到的词条文件，须在登记后重新拉取。升级旧版同步缓存时，若本机缺少对应单词本或词条，则重新检查相应文件。
* 版本号同步更新为 `2.1.3`（`package.json`、`APP_VERSION`）。

### 16.6 `v2.1.3` 验收标准

* **`tests/sync-wordbooks.test.ts`** 新增：`repairLocalData` 修复缺字段词条；`getSyncedSettings` 规整非法设置；本机不完整词条与远端同 id 词条合并同步成功；`normalizeSettings` 保留未知字段。
* 在 Chrome 使用同一份缺字段测试数据逐项切换标签，并在全新测试配置中验证保存配置、拉取单词本、打开词条及刷新。交付状态和执行结果见 [实施记录](vocab_v2.1_implementation.md#v213-单词本空白修复)。
