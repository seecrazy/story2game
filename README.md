# 戏造 story2game · IP 游戏改编工坊

把小说、短剧、电影、动画改编成游戏：贴入原稿，戏造解析世界观、角色与冲突，推荐适配的游戏类型，产出完整设计案（GDD），并直接生成**可玩的分支叙事原型**——可导出 Markdown 设计案与双击即玩的独立 HTML。

## 特性

- **五步流水线**：原稿 → 解析 → 选型 → 设计案 → 可玩原型，每步产物持久保存在本机浏览器。
- **多维度选型配置器**：智能推荐（LLM 按 IP 推 3~4 个方向）、快速配置（只选核心玩法）、高级配置（核心玩法 9 经典+13 复合类型，叠加画面/联机/社交对抗/商业模式/节奏/叙事/平台八维）——维度可叠加，实时合成类型描述并驱动设计案生成。
- **类型推荐 + 自定义**：推荐含适配度与理由，不满意可直接输入自定义类型。
- **可玩原型引擎**：属性增减与钳制、分支检定（`require`）、多结局、结局图鉴、自动存档、数字键快选。
- **导出带走**：GDD 导出为 Markdown；原型导出为零依赖独立 HTML，离线双击即玩。
- **LLM 网关**：本地 Node 网关代理任意 OpenAI 兼容端点（默认智谱 BigModel），连接测试会读取并展示上游**真实响应体**。
- **内置两部完整示例**：《三打白骨精》（小说 → 文字冒险·检定制）与《替补新娘》（短剧 → 事件抉择·资源经营），无 API Key 也能走通全流程、直接试玩。
- **零依赖**：无 npm 依赖、无构建步骤；核心引擎（schema 校验 / 玩家内核 / 导出器）为同构纯函数，30 个单测覆盖。

## 环境要求

- Node.js ≥ 18（本机未安装独立 Node 时，可用 `tools/node` shim 借用 ZCode 的 Electron Node 运行时，见下）。
- 一个 OpenAI 兼容的 API Key（可选；不配置也能体验内置示例）。

## 运行

### Windows 一键脚本（推荐）

`scripts/` 下提供双击即用的批处理（自动定位运行时：优先系统 Node.js，其次 ZCode 自带运行时，本机无需安装 Node）：

| 脚本 | 作用 |
| --- | --- |
| `scripts\start.bat` | 启动服务并自动打开浏览器（已在运行则提示；新开的「戏造 server」窗口即服务本体，关闭它 = 停止） |
| `scripts\stop.bat` | 停止服务（先关服务窗口，再兜底按端口清进程） |
| `scripts\status.bat` | 查看运行状态与网关健康检查（`/api/health`） |
| `scripts\restart.bat` | 重启 |

默认端口 4173，可用环境变量 `PORT` 覆盖；`start.bat` 支持 `nopause` / `nobrowser` 参数（其余脚本调用时使用，手动无需关心）。

### 命令行方式

```bash
npm run dev        # 或 node server.mjs，默认 http://127.0.0.1:4173
npm test           # node --test，39 个用例
```

本机没有独立 Node.js 时（Git Bash）：

```bash
export PATH="$PWD/tools:$PATH"   # 借用 ZCode (Electron) 的 Node 运行时
node server.mjs
node --test "tests/*.test.mjs"
```

启动后浏览器打开 [http://127.0.0.1:4173](http://127.0.0.1:4173)，在右上角「设置」里填入 Base URL / 模型 / API Key 并做连接测试。

也可以用环境变量代替页面配置：`S2G_BASE_URL`、`S2G_MODEL`、`S2G_API_KEY`。

## 使用流程

1. **新建改编**：贴入原稿（≥50 字），选择来源类型（小说/短剧/电影/动画）。
2. **解析**：LLM 提取世界观、角色、核心冲突与「改编抓手」。
3. **选型**：从 3~4 个推荐类型中挑选，或自定义输入。
4. **设计案**：核心循环、角色表、章节、数值经济、美术方向、差异化卖点；可导出 Markdown。
5. **原型**：生成分支剧本，开始试玩；结局图鉴记录解锁进度；可导出独立 HTML。

## 目录结构

```
story2game/
├─ server.mjs              # 本地网关：静态服务 + /api/chat + /api/probe（读响应体）
├─ scripts/                # Windows 一键脚本：start / stop / status / restart / server-run
├─ public/
│  ├─ index.html           # 壳
│  ├─ styles.css           # 设计令牌与全站样式（纸感/墨色/朱砂红）
│  └─ app/
│     ├─ main.js           # 路由与首访播种
│     ├─ store.js          # 设置与工案的 localStorage CRUD
│     ├─ llm.js            # LLM 客户端：JSON 抽取 + 校验驱动修复重试
│     ├─ pipeline.js       # 解析→推荐→GDD→剧本 四段管线（中文提示词）
│     ├─ ui.js / icons.js  # 基础设施与线性 SVG 图标集
│     ├─ engine/           # 同构核心：schema 校验 / 玩家内核 / GDD与HTML导出
│     ├─ demo/demos.js     # 内置两部完整示例
│     └─ views/            # home / project(五步) / player / settings
├─ tests/                  # node --test：引擎、导出、示例、网关（30 用例）
├─ docs/                   # DESIGN.md 架构与决策 / PROGRESS.md 进度
└─ HANDOFF.md              # 交接状态
```

## 设计原则

- 视觉：剧作案头气质——暖白宣纸、墨色三层文字、唯一朱砂红强调色、1px 细线分层；拒绝紫蓝渐变、厚阴影卡片嵌套与 Emoji 图标。
- 工程：内核（纯函数、可测）与壳（UI/网关）解耦；LLM 输出一律过 schema 校验，非法输出带错误清单自动回炉。
- 隐私：工案与设置只存本机 localStorage；API Key 仅经本地网关内存转发，不落盘。
