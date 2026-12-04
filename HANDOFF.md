# HANDOFF · 戏造 story2game

> 面向接手者：当前状态、如何续做、未解决的问题。

## 当前状态

- 产品闭环已完整：原稿 → 解析 → 选型（可自定义）→ 设计案 → 可玩原型 → 导出（GDD.md / 独立 HTML）。
- 测试 35/35 绿：`node --test "tests/*.test.mjs"`（无独立 Node 时先 `export PATH="$PWD/tools:$PATH"`）。
- 本地服务：`node server.mjs` → http://127.0.0.1:4173（静态文件 no-store，改前端代码刷新即可）；Windows 下直接双击 `scripts\start.bat`（stop/status/restart 同目录，server-run.bat 为服务窗口本体）——**bat 是 GBK+CRLF 编码，勿用 UTF-8 工具直接编辑**，改完须 iconv 转码。
- LLM 接入：右上角「设置」填 Base URL / 模型 / API Key，或环境变量 `S2G_BASE_URL` / `S2G_MODEL` / `S2G_API_KEY`；连接测试会展示上游真实响应体；生成过程可随时「取消本次生成」。
- ABoost 闭环已完成：工程验证通过；对抗 QA 7 项（3 P1 + 4 P2）修复于 0e16cb0；taste-critic 首轮 4.0 → 修磨 a32f864 → 复审 4.5 放行，复审后追加修复 3 个 P2。评审截图存于 .review/（不入库）。

## 下一步（按优先级）

1. 用真实 Key 跑一遍四段管线的长文本（>3000 字原稿）表现，必要时调 prompt 与 max_tokens。
2. 若要扩展玩法模板：建议在 script schema 上加 `mode` 字段扩展，勿另起引擎。

## 未解决的问题

- 本机无独立 Node.js：当前用 `tools/node`（ELECTRON_RUN_AS_NODE 借 ZCode 运行时）顶上；正式使用建议安装 Node ≥18 并删除 tools/。
- `node --test tests/`（目录形式）在 Electron-Node 下不展开，故 npm test 用 glob 形式；换标准 Node 后可改回。
- 上游 API 的浏览器侧直连从未启用（CORS 风险），一切经本地网关——若未来做纯静态部署需重新评估。

## 关键入口

- 视觉令牌：`public/styles.css` 顶部 `:root`
- 剧本校验：`public/app/engine/schema.js`；玩家状态机：`public/app/engine/player-core.js`
- 提示词：`public/app/pipeline.js`（四段，全中文）
- 网关：`server.mjs`（/api/chat、/api/probe 必读响应体）
- 内置示例：`public/app/demo/demos.js`（结构 = LLM 产物同构，可作 prompt few-shot 素材）
