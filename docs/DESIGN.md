# 设计文档 · 戏造 story2game

> 记录架构、模块划分与关键决策及其原因。设计一变就同步更新。

## 1. 产品定义

**一句话**：贴入小说/短剧/电影/动画文本 → 解析 → 类型推荐 → 设计案 → 可玩原型 → 导出。

**用户决策**（2026-12-04 与用户对齐）：
- 形态：**前端 + LLM API**（本地 Node 网关代理，浏览器不直连上游，规避 CORS 与密钥暴露）。
- 交付深度：**设计案 + 可玩原型 + 导出**；类型由系统推荐、用户选择，支持自定义输入（不堆多玩法引擎）。

**刻意减法**：
- 只做一个原型引擎：分支叙事 + 属性/检定/多结局。题材差异交给「属性/资源命名 + 剧本内容」表达，不做卡牌/经营等独立玩法模板。
- 不做用户系统、云端同步、多人协作。

## 2. 架构

```
浏览器 (public/, ES Modules, 无构建)
  main.js ── 路由(hash) + 首访播种示例
  views/  ─ home / project(五步) / player / settings   ← 壳
  pipeline.js ─ 四段 LLM 管线（提示词 + JSON 校验 + 修复重试）
  llm.js ── callChat / extractJson / chatJson
  engine/ ─ schema.js(剧本校验) / player-core.js(纯函数状态机)
            gdd-export.js / standalone-export.js        ← 内核（同构、可测）
  store.js ─ localStorage CRUD（设置 / 工案 / 存档）
        │  POST /api/chat, /api/probe
        ▼
本地网关 server.mjs (node:http, 零依赖)
  静态服务(public, no-store) + 上游代理(读响应体) + 探活
        │  HTTPS
        ▼
OpenAI 兼容端点（默认 open.bigmodel.cn，用户可换）
```

**内核/壳解耦**：`public/app/engine/*` 不碰 DOM、不碰 fetch，node --test 直接 import；`views/*` 只做渲染与事件。独立 HTML 导出内嵌一份紧凑运行时（同视觉语言），保证 file:// 双击可玩。

## 3. 数据模型

**工案 project**（localStorage `xizao.projects.v1`）：
`{ id, title, sourceType(novel|drama|movie|anime|other), source, analysis?, recommendations?, chosenType?, customType?, genreProfile?, gdd?, script?, demo?, createdAt, updatedAt }`
步骤可达性由数据推导（`maxStepOf`），不单独存进度字段——单一事实源。

**选型配置器 genreProfile**（`public/app/genres.js`）：11 个可叠加维度（核心玩法/画面/视角/美术风格/题材世界观/联机/社交对抗/商业模式/节奏/叙事/平台）+ 补充说明。核心玩法=经典 9 类（各带子类谱系，如 RPG→ARPG/JRPG/CRPG/SRPG）+ 复合 13 类（roguelike/card/interactive-narrative 带子类）；子类存 `profile.subtypes[玩法id]`，合成串以「玩法（子类·简称）」呈现，未选玩法的子类自动剔除。快速配置=仅核心玩法；高级配置=全维度；草稿在模块级 Map，两档共享。旧工案无 profile 字段由 normalizeProfile 兼容为空骨架。

**可玩 3D 游戏原型层**（game-template.js / gamegen.js / server /api/game/write）：
- 产物：`public/games/<工案id>/index.html + three.min.js`（three r128 UMD 本地化），**file:// 双击即玩**（引擎代码无 module/无 CDN）。
- 维度真实映射：视角→相机系统（fp/tp/top-down/side/iso 五模式运动学各异）；画面 pixel/2d→体素化（低 pixelRatio+全 Box 几何）；题材→世界色板/雾/命名（14 题材表）；GDD 或剧本 stats→HUD 属性条；主角名取剧本 protagonist。
- 机制原型层：WASD 移动/跳跃、F 能量弹、敌人巡逻 AI、踩踏/射击击溃、收集目标计数、接触伤害+击退+无敌闪烁、胜利/失败覆盖层、WebAudio 合成音效。
- 边界诚实声明：这是「可玩原型」非成品——多人/经营/TD 等差异化玩法模板为后续迭代；产出目录已 gitignore。
- 写入 API 严格校验 projectId（^[A-Za-z0-9_-]{1,40}$）与内容（DOCTYPE 前缀、≤2MB），杜绝路径注入。

**思考型模型兼容**（llm.js/server.mjs）：三层——① /api/chat 请求默认携带 `thinking:{type:'disabled'}`（智谱系原生支持禁思考，其他 OpenAI 兼容端点忽略未知字段），探活同；② 正文为空时 callChat 回退返回 reasoning_content，交由 chatJson 的 extractJson 从思维链里抽 JSON（推理模型常在思维链中写好完整答案）；③ 管线 maxTokens 加大（3~6.5k）并保持多次修复重试；最终失败文案带换非思考模型指引。

**剧本 script**（LLM 产物，必须过 `validateScript`）：
`{ title, protagonist, stats[{id,name,init,min,max}], start, scenes[{id,speaker?,text[],choices[]|next, ending?}] }`
校验内容：id 唯一、next 引用存在且非自指、结局场景终端化、≥2 结局、全场景与全结局从 start 可达（BFS）、属性引用合法、init∈[min,max]。

**存档 save**（`xizao.save.<projectId>`）：`{ v, savedAt, state }`，state 即 player-core 的不可变状态。

## 4. 关键决策

| 决策 | 原因 |
|---|---|
| 本地网关而非浏览器直连 LLM | 上游普遍无 CORS 头；密钥经内存转发不落盘；探活能统一读响应体 |
| 校验驱动的修复重试（chatJson） | LLM 输出不可信；错误清单回传模型自动修，比静默降级诚实 |
| 首访播种两部完整示例 | 无 Key 首访不是死白屏；示例数据结构与 LLM 产物完全同构 |
| 玩家内核纯函数（不可变 state） | 试玩器/独立导出/测试三方共用；回归风险小 |
| 无构建、零 npm 依赖 | 工具类小体量产品，安装即用；node --test 覆盖核心 |
| standalone 导出内嵌紧凑运行时 | 而非 import map 引源文件——导出物必须单文件离线可玩 |
| tools/node shim（ELECTRON_RUN_AS_NODE） | 本机无独立 Node 时借用 ZCode 的 Electron Node，测试/服务不断档 |

## 5. 品味对标（ABoost 校准）

- 正向：Linear/Raycast 级克制——中性画布、三层文字、单一强调色、1px 细线、零厚阴影嵌套。
- 反向黑名单：AI 模板卡片汤、紫蓝渐变、Emoji 图标、Lorem ipsum、半拉子假按钮。
- 落地：`styles.css` 顶部即设计令牌；全站图标来自 `icons.js` 手绘线性 SVG。

## 6. 风险与边界

- LLM 剧本质量不稳定 → schema 硬校验 + 最多 3 次修复重试 + 失败展示人话错误与重试入口。
- 上游错误形态多样 → 网关永远读响应体原样带回，前端优先展示 `body.error.message`。
- localStorage 容量有限（~5MB）→ 原稿超 6000 字在提示词中截断；导出物不依赖 localStorage。
