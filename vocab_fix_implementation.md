# ContextVocab 修复与验收实现记录

原计划见 `vocab_fix_plan.md`。基线提交为 `bdf2b34674f6372bf6cc8aad8e39012f961bc80d`。

## 1. 补上干净安装所需的依赖锁文件

- **问答**　询问是否在仓库根目录新建 `vocab_fix_implementation.md`，记录每步问答、计划差异、验收结果和完整提交哈希，并在每步实现提交后单独提交记录。用户回复「同意」。
- **与原计划的差异**　无。
- **实际实施**　用 `git archive` 从基线提取两份干净副本。用 Node.js `20.20.2` 和 npm `10.8.2` 在第一份副本生成 `package-lock.json`，在第二份副本验收后，将同一文件加入仓库。
- **验收结果**　`npm install --package-lock-only` 退出码为 0。第二份副本在无 `node_modules` 时运行 `npm ci`，退出码为 0，安装前后锁文件 SHA-256 一致。`npm test` 退出码为 0，5 个测试文件、19 项用例全部通过。核对锁文件与 `package.json` 的依赖范围一致，Git 提交只包含锁文件。本步验收通过。npm 安装输出另报告 10 项依赖审计问题（7 项中等、1 项高危、2 项严重）。
- **本步实现提交**　`5eb420ce8c359b2feae74f7d08c699c28ee6c570`。

## 2. 修复正式构建的三个 TypeScript 错误

- **问答**　无。
- **与原计划的差异**　无。
- **实际实施**　移除同步引擎未使用的 `getAllEntries` 导入，将拼写框的属性改为 Preact 支持的 `spellcheck`，并为 `mergeUsage` 的两组样本标注 `UsageRecord[]`。
- **验收结果**　第一次运行 `npm test` 时，Windows 沙箱阻止 esbuild 启动，报 `spawn EPERM`。获准在沙箱外重跑后，`npm run typecheck`、`npm test`、`npm run build` 依次退出 0，5 个测试文件、19 项用例全部通过。确认 `dist/index.html`、`dist/manifest.webmanifest`、`dist/sw.js` 已生成。在独立的无头 Chrome 配置中，使用虚构的到期拼写卡，通过正式构建的 `#/review` 进入「到期复习」，读取实际输入框的 DOM 属性为 `autocapitalize="off"`、`autocorrect="off"`、`spellcheck="false"`。本步验收通过。
- **本步实现提交**　`09b0878ddebf0a5d1073cb3aa7f1005661f29304`。

## 3. 在同步入口拒绝公开数据仓库

- **问答**　无。
- **与原计划的差异**　无。
- **实际实施**　设置页的两个入口与每轮同步共用现有仓库元数据请求，只接受 `private === true`。测试连接读取默认分支，直接保存沿用原有分支行为。不完整配置仍可保存以停用本机同步。
- **验收结果**　`npm run typecheck`、`npm test`、`npm run build` 均退出 0。6 个测试文件、25 项用例全部通过。浏览器验收准备时，首次注入的模拟接口没有生效，虚构令牌的私有仓库测试请求收到 401。随后在本地验收页面中预置模拟接口并阻断外部请求，重跑全部场景。
- **浏览器验收**　「测试连接」和「保存配置」均拒绝模拟公开仓库、401 和 404，保留原有私有配置。预置旧公开配置后，启动与「立即同步」各只有 1 次元数据 GET，写请求均为 0，待传记录 ID 不变。模拟私有仓库按 `trunk` 推送，空私有仓库先初始化索引，再完成批量提交。模拟提交的请求体与导出备份均不含 GitHub 令牌，私有 `settings.json` 仍包含虚构韦氏密钥。清空令牌后，本机同步停用且无新增 GitHub 请求。本步验收通过。
- **本步实现提交**　`c269c0089c47e8bcdfa283a7613f16db037723d5`。
