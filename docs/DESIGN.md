# 设计文档 · 戏造 story2game

> 记录架构、模块划分与关键决策及其原因。设计一变就同步更新。

## 1. 产品定义

**一句话**：贴入/抓取小说·短剧·电影·动画文本 → 解析 → 类型推荐 → 设计案 → **后台自主开发出可玩游戏**（技术栈自主选型或用户指定）→ 输出到本机目录。

**用户决策**（2026-12-04 与用户对齐）：
- 形态：**前端 + LLM API**（本地 Node 网关代理，浏览器不直连上游，规避 CORS 与密钥暴露）。
- 交付深度：设计案 + 可玩游戏 + 可选文字原型；类型由系统推荐、用户选择，支持自定义输入。
- 技术栈（2026-12-05 再次对齐）：**通用能力而非单一路线**——注册表描述「能力」，模型按能力自主选型（stack + stackReason），或用户指定；本机检测决定可选项。Cocos 只是注册表里的一项，不是重点本身。

**刻意减法**：
- 不做用户系统、云端同步、多人协作。
- 不做浏览器执行游戏代码的沙箱逃逸审计：游戏程序运行在双隔离下（包裹遮蔽 + 试玩路由 CSP `sandbox` 不透明源），密钥所在的源读不到。

## 2. 架构

```
浏览器 (public/, ES Modules, 无构建)
  main.js ── 路由(hash) + 首访播种示例
  views/  ─ home / project(五步) / develop / jobs / games(产物) / player / settings / configurator
  pipeline.js ─ 解析→推荐→GDD→剧本 管线（与后台作业共用 prompts.js 的口径）
  llm.js/llm-core.js ─ callChat / extractJson / chatJson（同构调用核）
  engine/ ─ 文字原型：schema 校验 / 纯函数状态机 / 导出
  kernel/ ─ 可玩游戏内核：kernel.js(纯模拟+浏览器启动器)
            view-3d.js(three r128) / view-2d.js(Canvas) / kernel.css(HUD)
  store.js ─ localStorage CRUD（设置 / 工案 / 存档 / 步骤状态推导）
        │  POST /api/chat /api/probe /api/fetch /api/jobs…  GET /api/env /api/games /play/*
        ▼
本地网关 server.mjs (node:http, 零依赖)
  静态服务(no-store) + 上游代理(读响应体) + 链接抓取 +
  后台作业(队列/并发2/取消/重启恢复) + 试玩路由(CSP sandbox)
  └─ server/ 模块：
     agent.mjs 作业执行体   stacks.mjs 技术栈适配层   jobs.mjs 作业系统
     game-test.mjs 无头harness   package.mjs 打包   cocos-scaffold.mjs Cocos工程
     codegen.mjs 包裹/文档   fetcher.mjs 抓取   env.mjs/settings.mjs 环境与设置   llm.mjs 传输
        │  HTTPS
        ▼
OpenAI 兼容端点（默认 open.bigmodel.cn，用户可换）
```

**内核/壳解耦**：模拟内核（`kernel.js` 的 `[[SIM-END]]` 之前）不碰 DOM，Node / 浏览器 / Cocos 三方共用——无头测试、Web 产物、Cocos 的 `GameMain.ts` 用同一份；视图适配器只读状态渲染。`engine/*` 同理（文字原型）。

## 3. 数据模型

**工案 project**（localStorage `xizao.projects.v1`）：
`{ id, title, sourceType, source, sourceUrl?, sourceMeta?, references?[{name,url?,text?}], analysis?, recommendations?, chosenType?, customType?, genreProfile?, gdd?, script?, devStack?, lastJob?, demo?, createdAt, updatedAt }`
步骤状态由数据推导（`doneSteps` / `reachableSteps` / `doneCountOf`），不单独存进度字段——**可达 ≠ 已完成**：有原稿就能进第五步发起开发，但没做的步骤不打勾。

**作业 job**（服务端内存 + `.story2game/jobs.json` 落盘，spec.llm.apiKey 落盘前清空）：
`{ id, projectId, title, stack('auto'|id), status, stageIndex, progress, log[], stages{}, result?, artifacts{}, plan?, stackResolved/Label/Reason, error? }`
执行中把 `artifacts`（解析/推荐/设计案）与 `plan` 实时挂在作业对象上——**中途失败也带回已算出的产物**（前端 mergeArtifacts 只补空不覆盖）。

**技术栈注册表 STACKS**（`prompts.js`，前后端共用）：`{ id, name, tech, brief, fit(适合什么), views, perspectives, always }`。
- 自动选型：`buildPlanPrompt({project, stacks, forced})` 把**本机可用**栈的能力表写进规划提示词，模型输出 `stack` + `stackReason`；`validatePlan` 校验 view/perspective 不越出所选栈能力，越界带错误清单回炉。
- 落定（`stacks.mjs` settleStack）：用户指定 > 模型选得对（保留理由）> 规则兜底（像素/平面且无立体视角→2D，否则 3D；兜底原因写明「为什么没用模型的」）。
- 落地适配（ADAPTERS）：`{ codeFile, pack(args, env) }`——Web 两种静态打包，Cocos 工程生成+无头构建。**新增一种技术栈四步**：STACKS 登记 → env.mjs 检测 → stacks.mjs 适配 → package.mjs 打包；规划/写码/测试/修复循环通用。

**游戏程序**（LLM 产物）：`globalThis.GAME = { meta, world, stats, init(ctx), update(ctx, dt) }`，只准用 ctx API。`wrapGame()`（codegen.mjs）以严格模式 + 遮蔽全局（window/document/fetch/计时器…）包裹；**无头测试与最终产物用同一包裹**，堆栈行号已校正。

**玩法计划 plan**（LLM 产物，过 validatePlan）：`{ stack, stackReason, title, goal, view, perspective, stylized, controls, coreLoop, mechanics, stats, entities, win, lose, art, sessionSeconds }`；`coercePlan` 按所选栈纠正视角/画面并收紧边界（art.mood 六字段同域钳制、色值须 #RRGGBB）。

**氛围 mood**（设计案美术方向 → 画面的桥）：`world.mood = { fog 雾浓度, light 光照, warm 色温, celestial 天体, mountains 远山层数, particles 氛围粒子 }`，内核解析钳制、视图渲染——3D 用一张全景背景板（天空渐变 + 天体 + 山色按雾色大气透视分层的远山剪影，周期山脊可无缝环绕）+ 参数化雾距 + 暖冷光 + 跟随玩家的粒子云 + 接地暗斑；2D 横版同口径（视差远山 + 雾柱边界 + 粒子）；HUD 主题色由 palette 派生（CSS 变量注入）。**运行时可改**：游戏代码改 `ctx.world.mood`（逐字段或整体替换都行），视图 `syncMood` 每帧做 0.01 量化对比，变了就重应用雾距/粒子/背景板/光色（`normalizeMood` 从内核导出，运行时写入同样钳制）——「恐怖与治愈交替」靠它：妖现 fog↑ light↓，治愈 warm↑ 换花瓣；天空/地面亮度吃 `light`、地平线色吃 `warm`，两个相位的画面差异主要读自这条带。**背景板以相机可见性为约束布局**：天体方位按视角映射到相机实际朝向（tp/fp 相机永远朝 +z，画在别处永不可见）；天空元素画在低空带（tp 俯视取景只见地平线上 ~12°），tp 俯角相应收敛。规划提示词要求 art 的 hex 取自设计案 artDirection.palette、mood 按美术方向填写（水墨云雾→高 fog 等）；写码规则要求 world.palette/world.mood 照 art 落地且氛围随剧情切换（不要整局一个氛围）；无头 harness 断言生成代码的 palette/mood 与 plan.art 一致（缺失判不过、偏离记警告）。旧游戏无 mood 时走缺省氛围，不回归。Cocos 视图本期未接 mood（画面接近旧版 Web，注册表 fit 已如实标注）。

**选型配置器 genreProfile / 剧本 script / 存档 save**：同前（11 维配置器、schema 校验、结局图鉴、不可变状态机）。

**设置**（`.story2game/config.json`）：`{ gamesDir, cocosPath }`；输出目录校验拒绝相对路径/磁盘根/源码目录/系统目录并做写探针。

## 4. 关键决策

| 决策 | 原因 |
|---|---|
| 技术栈选型交给模型（能力表 + stack/stackReason） | 用户明确要求「自主选择技术」；注册表只描述能力，模型按玩法与画面匹配，理由对用户可见可审计 |
| 用户指定的栈先过本机可用门禁 | 别等模型跑完几轮才发现不可用，浪费调用量与时间 |
| 规划期校验 view/perspective 越界 | 选型与玩法矛盾在源头纠正（带错误清单回炉），而不是写码后再测崩 |
| 无头测试与产物同一包裹代码 | 「测的就是发的」；包裹本身是卫生措施，真正的边界是试玩路由的 CSP sandbox |
| 作业产物实时挂 job.artifacts | 失败也带回解析/设计案；用户不白花一次调用的钱 |
| 进度只进不退 | 修复循环回到「编写游戏程序」阶段，进度条倒退会被当成卡死 |
| 抓取跟随脚本跳转 + 反爬识别 | 真实站点换域名用 JS 跳转；人机验证页喂给模型是负资产，如实报错并引导粘贴 |
| 本地网关而非浏览器直连 LLM | 上游普遍无 CORS 头；密钥经内存转发不落盘；探活能统一读响应体 |
| 校验驱动的修复重试（chatJson） | LLM 输出不可信；错误清单回传模型自动修，比静默降级诚实 |
| 美术方向由视图层承载（mood 词汇），不靠 LLM 画贴图 | LLM 只声明意图（六个氛围参数 + 色板），渲染由确定性代码执行——同一词汇水墨/治愈/科技通吃，产物稳定不翻车 |
| mood 运行时可切换（syncMood 每帧量化对比） | 「恐怖与治愈交替」「氛围节奏」是设计案的核心要求，静态氛围表达不了；量化对比避免渐变动画每帧重绘背景板 |
| 背景板元素以相机可见性为约束（方位映射 + 低空带布局） | 天体曾画在相机背后、天空元素画在俯视取景外——画了但看不见等于没画；视图美术必须对着相机参数布局，走查要用纯色探针 + UV 解剖 + 页内投影复算取证 |
| 首访播种两部完整示例 | 无 Key 首访不是死白屏；示例数据结构与 LLM 产物完全同构 |
| 无构建、零 npm 依赖 | 工具类小体量产品，安装即用；node --test 覆盖核心 |
| tools/node shim（ELECTRON_RUN_AS_NODE） | 本机无独立 Node 时借用 ZCode 的 Electron Node，测试/服务不断档 |

## 5. 品味对标（ABoost 校准）

- 正向：Linear/Raycast 级克制——中性画布、三层文字、单一强调色、1px 细线、零厚阴影嵌套。
- 反向黑名单：AI 模板卡片汤、紫蓝渐变、Emoji 图标、Lorem ipsum、半拉子假按钮。
- 落地：`styles.css` 顶部即设计令牌；全站图标来自 `icons.js` 手绘线性 SVG。

## 6. 风险与边界

- LLM 写码质量不稳定 → 无头 harness 硬门禁（挂机/主动/乱按三局 + 不变量 + 通关探针）+ 最多 3 轮修复 + 测试报告原样展示给用户；仍未过则如实标「产物已输出（测试未过）」。
- 反爬与网络是现实约束 → 抓取器识别验证页/空页面并给人话指引（粘贴正文兜底）；本机直连境外站不通属网络环境。
- 作业无法跨进程续跑（密钥不在盘上）→ 重启标「已中断」供重新发起，刻意的安全取舍。
- localStorage 容量有限（~5MB）→ 原稿超 6000 字在提示词中截断；游戏产物不进 localStorage。
- IAB 被遮挡时 rAF 停摆 → 真浏览器不受影响；走查用 timer.html 替身（不入库）。

