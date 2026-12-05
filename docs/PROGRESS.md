# 进度 · 戏造 story2game

更新时间：2026-12-05

## 已完成（本轮：产物管理闭环 —— 删除 / 重新开发 / 产物页，ABoost 打磨）

- [x] **产物页 `#/games`**（顶栏「产物」入口，`views/games.js`）：输出目录产物列表（标题/技术栈/生成时间/测试态）、试玩 modal iframe、按工案重新开发、删除（confirmBox danger 二次确认）；空态指引；页面明示「想改某一版直接编辑该目录下 game.js（README 有说明）」。
- [x] **`DELETE /api/games/<name>`**（server.mjs）：名称白名单（拒点开头/分隔符/非法字符）+ safeJoin 目录边界 + 只删「含 index.html / build-report.json / build/web-mobile/index.html」的目录；穿越与非法名 400、不存在 404、非产物目录拒绝；隔离临时目录的完整用例。
- [x] **重新开发显性化**：build-report.json 新增 `projectId/projectTitle`（package.mjs），/api/games 带回；产物行（工案仍存在时）与完成作业详情均有「按工案重新开发」入口跳工案第五步，文案明示「生成新版本目录，不影响已有产物」；旧产物无 projectId / 跨浏览器工案缺失时按钮优雅隐藏。
- [x] **实机走查**：真实产物两件 + 临时产物一件（带 projectId 验证回链）列表正确；删除闭环（确认框→磁盘目录消失→列表刷新+toast）；任务详情按钮与 title 语义；走查注入数据测后清理。
- [x] **测试 120/120**（+1：DELETE 全路径；package projectId 断言）。

## 已完成（前轮：设计案美术方向 → 生成画面贯通，ABoost 打磨）

- [x] **断点诊断**：设计案 artDirection 写得好（水墨云雾/和风配色/柔光），但渲染层没有承载词汇——旧产物是「网格地面 + 灰圆锥占位山 + 白平光」的程序员原型观感（Before 截图留证）。
- [x] **氛围词汇 world.mood**（`kernel.js`）：`{ fog, light, warm, celestial, mountains, particles }` 六字段解析钳制；旧游戏无 mood 走缺省（fog .45 / 山 2 层 / motes），不回归。
- [x] **3D 视图美术**（`view-3d.js`）：全景背景板一张搞定天空渐变 + 天体（月/日光晕）+ 分层远山剪影（周期山脊无缝环绕、山色按雾色大气透视、山脚雾带晕边）；雾距参数化；光色温插值（暖柔↔冷峻）；地面径向渐隐（**无光照材质**保证与雾逐像素融合不出色带）+ plain 去网格（voxel 保留）；跟随玩家的氛围粒子云（motes/petals/embers/snow 四气质）；非发光体接地暗斑；边界改雾墙。
- [x] **2D 视图美术**（`view-2d.js`）：横版同口径（天空渐变 + 天体 + 视差多层远山 + 山脚雾带 + 花瓣/落雪等粒子 + 色温罩光 + 渐隐雾柱边界 + 接地暗斑）；俯视保持克制（场地柔化 + 粒子）。
- [x] **HUD 主题**（`kernel.css` + boot）：强调色/标题色从游戏 palette 派生成 CSS 变量注入，开始/胜负画面与游戏世界同色系。
- [x] **管线贯通**（`prompts.js`）：规划提示词 art 结构扩 mood 六字段，要求 hex 取自设计案 artDirection.palette、mood 按美术方向映射（水墨云雾→fog 0.6~0.9、柔光→warm 高、恐怖→低光冷调…）；coercePlan 收紧 art（色值 #RRGGBB、mood 同域钳制）；KERNEL_API_DOC 与 CODE_RULES 写明 world.palette/world.mood 落地义务；示例程序带 mood 用法。
- [x] **实机验证**：既有《火眼金睛·三打白骨精》产物刷新内核后重开——远山/月/浓雾/尘光可见、游玩正常；2D 横版新验证页（落樱暖阳治愈向）同样成立，证明词汇非水墨专用；鉴赏分析三轮迭代修掉地平线色带、山脊锯齿、悬浮感。
- [x] **双独立评审与三轮返工**（ABoost 闭环）：R1 鉴赏 3.75（P1 实体色割裂）+ QA（P1 雾距只对 tp 调优）→ 返工九项；R2 鉴赏 3.9（P1×2 均在 view-2d：边界竖线像调试线、竖纹栅栏感）+ QA 8/8 fixed（新 4 P2）→ 第三修十项；**R3 终审：鉴赏四维均分 4.0 放行（P0/P1 清零，残留 3 条参数级 P2 不阻塞）、QA 无新问题、验收 7/7、测试双入口 119/119 绿**。
- [x] **已知插件边界**（不阻塞交付）：ABoost 验证线程在 Windows 下拿不到 git 时回退「遍历目录」指纹口径（多哈希 gitignored 产物），与门禁比对的 git 口径结构性不等——测试本身在 HEAD 实跑全绿（QA 独立复核），指纹记账差异待插件侧修复。
- [x] **边界如实标注**：Cocos 视图本期未接 mood（STACKS.fit 与设计文档注明）；旧产物目录不自动升级（重跑打包即得新视图）。

## 已完成（前轮：四需求落地 —— 自主游戏开发 / 链接取稿 / 参考游戏 / 后台作业）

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

