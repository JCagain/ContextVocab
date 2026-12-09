# ContextVocab v2.1.0 包导出与宿主扩展实施计划

基线版本为 `v2.0.0`（提交 `c6cb97e`）。本计划依据同目录的 `vocab_specs.md` 第 13 章（`§13.1–§13.5`）及 `web_specs_decisions_and_issues.md` 制定；历史修复计划 `vocab_fix_plan.md` 与实施记录 `vocab_fix_implementation.md` 保持原样留存。

**完成条件**：完成全部 11 项文件级改动、`tests/extensions.test.ts` 扩展口单元测试覆盖、保持既有 `v1.0.0` / `v2.0.0` 用例零回归，并在本地通过 `npm.cmd run typecheck`、`npm.cmd test` 与 `npm.cmd run build`（生成 `dist/index.html`、`dist/manifest.webmanifest`、`dist/sw.js`）。

| 步骤 | 交付内容 | 对应文件 / 入口 | 规格依据 |
| --- | --- | --- | --- |
| 1 | 包版本升级与子路径导出 | `package.json`、`package-lock.json` | §13.1.1 |
| 2 | 行距常量与设置/备份扩展类型 | `src/core/types.ts` | §13.2.1 |
| 3 | 按书筛选出处纯函数与核心导出桶 | `src/core/occurrences.ts`、`src/core/index.ts` | §13.3.4 |
| 4 | 设置未知字段 LWW 与扩展合并链 | `src/core/merge.ts` | §13.2.4 |
| 5 | IndexedDB 命名隔离、动态升版与高版本回退 | `src/storage/db.ts` | §13.2.2 |
| 6 | 存储扩展备份联动与单事务按书查/改出处 | `src/storage/repo.ts` | §13.2.2、§13.3.4 |
| 7 | 同步文件扩展、优先级拉取、单词本墓碑清理与远端删除 | `src/sync/engine.ts` | §13.2.3 |
| 8 | 粤典分片基地址与运行时语言锁定 i18n | `src/dict/wordshk.ts`、`src/i18n/*` | §13.1.3、§13.2.5 |
| 9 | 路由拦截、`VocabUIConfig`、刷新事件与启动抽取 | `src/ui/router.ts`、`config.ts`、`state.ts`、`bootstrap.ts`、`main.tsx` | §13.2.5、§13.3.1 |
| 10 | CSS 行距变量、弹窗插槽/宿主与页面扩展点 | `src/styles.css`、`LookupModal.tsx`、`LookupModalHost.tsx`、`ExtraRefsHost.tsx`、`EntryDetailPage.tsx`、`ReviewPage.tsx`、`HomePage.tsx`、`SettingsPage.tsx`、`AddPage.tsx`、`TopBar.tsx` | §13.1.2、§13.2.5、§13.3.3 |
| 11 | 完整公共包入口导出 | `src/index.ts` | §13.3 |
| 12 | 扩展口全链路单元测试与构建回归 | `tests/extensions.test.ts` | §13.5 |

## 约束与边界

1. **严格锁定的公共契约**：`src/index.ts` 与 `src/core/index.ts` 的导出符号、类型定义与参数名称必须与 `docs/vocab_specs.md` 第 13.3 节一致，以便宿主对照阅读项目直接对接。
2. **零新增第三方依赖**：沿用既有 `package.json` 依赖，Vitest 单元测试在 Node 环境下使用内存 `idb` 与 `fetch` Mock 验证。
3. **PWA 隔离边界**：`virtual:pwa-register` 仅留在独立版入口 `src/main.tsx`，不得进入 `src/index.ts` 导出链路。
4. **独立版零回退**：所有扩展配置均带安全默认值；未注入任何扩展配置时，独立 PWA 的双语（英文/粤语）、双词典、FSRS 复习与 GitHub 同步行为保持不变。
