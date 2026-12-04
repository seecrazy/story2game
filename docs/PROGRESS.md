# 进度 · 戏造 story2game

更新时间：2026-12-05

## 已完成（本轮：四需求落地 —— 自主游戏开发 / 链接取稿 / 参考游戏 / 后台作业）

- [x] **可玩游戏内核**（`public/app/kernel/`）：`kernel.js` 纯模拟（实体/物理/输入/音效/HUD）+ 浏览器启动器；`[[SIM-END]]` 标记切片供 Node / Cocos 共用；view-3d.js（three r128）/ view-2d.js（Canvas 2D）；游戏程序只准用 ctx API。
- [x] **无头测试 harness**（`server/game-test.mjs`）：vm 沙箱加载与产物相同的隔离包裹；违禁 API 静态检查；挂机 6s / 主动游玩 60s / 乱按 25s 三局 + 不变量（坐标/血量有限数）+ 通关探针（按 plan.entities 角色瞬移试探）；报告（checks/errors/warnings/metrics）既作门禁也展示给用户。
- [x] **写码/修复循环**：code prompt（原作+技术约束+计划+API 文档+示例程序）与独立完整的 fix prompt（另带测试报告与当前代码）；≤3 轮。
- [x] **技术栈注册表 + 模型自主选型**：STACKS 描述能力与「适合什么」；规划提示词带**本机可用**栈能力表，模型输出 stack + stackReason；view/perspective 越界带错误清单回炉；`stacks.mjs` 落定（用户指定 > 模型选对 > 规则兜底并说明原因）；新增栈四步接入（注册表→检测→适配→打包）。
- [x] **本机检测**：Web 3D/2D 恒可用；Cocos Creator 自动发现（手动/环境变量 → Dashboard 配置 → 常见目录；本机 3.8.8 非标准路径实测 5ms 命中）。
- [x] **Cocos 路线端到端**（真实编辑器验证）：官方模板合并生成工程 → 场景嫁接（Canvas 偏移坑）→ GameMain.ts（内核切片+包裹代码）→ 材质引用内置 effect → 无头构建（退出码 36=成功）→ 浏览器实玩（开始界面/移动/HUD/镜头）。
- [x] **Web 产物打包**：静态文件 + start.bat + README + GAME-DESIGN.md + build-report.json（含技术栈与选型理由）；产物隔离包裹；2D 不带 three。**走查修掉：index.html 漏引 kernel.js（真浏览器首开黑屏——测试随即补了「引用集=产物集」断言）**。
- [x] **链接抓取**（`server/fetcher.mjs`）：仅 http/https、SSRF 防护（DNS 解析含内网即拒）、5MB/20s 上限、gbk/gb18030 探测、HTML→文本；**真网址验证后修掉**：`received` 作用域必崩、ftp: 被悄悄改写成 https、脚本跳转不跟随（古诗文网换域名场景）、人机验证页被当正文。
- [x] **参考游戏**：名称 / 链接两种添加方式，注入全部提示词（借鉴玩法与美术，不照搬 IP）。
- [x] **作业系统**（`server/jobs.mjs` + `/api/jobs*`）：并发 2、八阶段进度（只进不退）、日志环形缓冲+游标增量、取消（AbortController）、原子落盘、重启恢复为「已中断」；**密钥不出内存**（视图剥 spec、落盘清 apiKey、日志脱敏）。
- [x] **作业执行体**（`server/agent.mjs`）：抓取（正文<200 字才抓）→ 解析 → 推荐并自动采用 → 设计案 → 规划（含选型落定）→ 写码+测试循环 → 打包输出；过程产物实时挂 job（失败也带回）；输出目录校验（绝对路径/非源码系统目录/写探针）。
- [x] **前端**：第一步链接行+参考游戏；第五步开发面板（技术栈卡片/输出目录/会做什么清单/无 Key 置灰）+ 可选文字原型；任务列表与进度页（阶段灯/日志/技术栈及理由/试玩弹窗 CSP iframe/取消/报告弹窗）；顶栏「开发任务」入口；步骤「可达≠完成」拆分（doneSteps/reachableSteps/doneCountOf）。
- [x] **浏览器实机走查**：Web 内核五视角（tp/top-down/side/fp/iso）渲染与四方向实测（W/S/A/D/Space 世界位移逐个对上；**修掉 fp 下 inputDir 平移反向、横版取景贴底**）；HUD 对比度与 2D 场地外压暗、玩家白描边；任务页完成/失败/中断三态；试玩弹窗。IAB 遮挡时 rAF 停摆 → timer.html 替身走查（不入库）。
- [x] **测试 109/109 绿**（三轮稳定）：新增技术栈选型、无头 harness、打包（引用集=产物集）、抓取（真行为级 mock）、作业系统、**假上游端到端整条作业**（含密钥不泄漏断言）、HTTP 路由（env/settings/fetch/jobs/play CSP）。

## 已完成（前序）

- [x] ABoost 品味校准（对标 Linear/Raycast 克制风，拉黑 AI 卡片汤）；双评审闭环 4.5 放行
- [x] 核心引擎：剧本 schema 校验器 + 纯函数玩家内核 + GDD/独立 HTML 导出；本地网关与四段管线；全套 UI；内置两部示例；浏览器实机走查与修复
- [x] 选型配置器：智能推荐/快速配置/高级配置三段；11 可叠加维度 + 玩法子类谱系；维度注入管线
- [x] 思考型模型三层修复（thinking disabled 默认 + 探活、空正文回退思维链抽 JSON、预算加大）
- [x] Windows 一键脚本（GBK+CRLF；自动探测运行时；start 轮询健康后开浏览器）

## 待办

- [ ] **真 Key 端到端实跑一单**（需用户在装有 Key 的浏览器里点「开始后台开发」；内嵌浏览器无 Key 不能代发起）——预期看到「技术栈：…（模型选择：<理由>）」与全过程日志
- [ ] 真 Key 下长文本（>3000 字）与 Cocos 栈完整作业实跑；模型选型不合预期时调 buildPlanPrompt 能力表措辞
- [ ] （可选）抓取器真实站点适配观测；代理环境支持（Node fetch 不读系统代理，需 TUN 或后续加配置）
- [ ] （可选）文字原型差异化机制模板（TD/生存/roguelike 等）

