# 戏造 story2game · IP 游戏改编工坊

把小说、短剧、电影、动画改编成游戏：贴入原稿或给出链接，戏造解析世界观、角色与冲突，推荐适配的游戏类型，产出完整设计案（GDD），然后**自己在后台把游戏开发出来**——规划玩法、选定技术栈、编写游戏程序、无头测试、输出到本机目录。也保留轻量的**可玩文字原型**（分支叙事剧本）。

## 特性

- **五步流水线**：原稿 → 解析 → 选型 → 设计案 → 开发；有原稿就能直接跳到最后一步发起后台开发。
- **链接取稿**：小说章节页 / 条目页的链接由服务端抓取正文（跟随 HTTP 与页面内脚本跳转、识别反爬页、gbk/gb18030 老站编码）；也可以直接粘贴正文。
- **参考游戏**：填游戏名（凭模型的了解）或商店页链接（抓取简介），玩法手感与美术风格向它靠拢。
- **后台游戏开发**（第伍步「开发」）：
  - **技术栈自主选型**：把本机可用的技术栈能力表交给模型，由它按玩法与画面挑选并说明理由（进度页与设计文档都会写明）；也可以在面板里指定。
  - **本地检查**：Web 3D / Web 2D 恒可用；Cocos Creator 自动发现（Dashboard 配置 / 常见安装位置），没装就给出指引。
  - **统一管线**：解析 → 选型 → 设计案 → 规划玩法 → 写码 → **无头测试**（Node vm 沙箱里脚本化跑几局：挂机/主动游玩/乱按/通关探针，不过关就带着报告让模型修，最多 3 轮）→ 打包输出。
  - **作业系统**：后台排队执行、页面看进度（阶段灯/日志/进度条）、可取消；中途失败时已算出的解析与设计案仍同步回工案。
  - **产物**：输出到指定目录（有默认目录），每个游戏一个子文件夹。
- **三种产物形态**：Web 静态文件（双击 `start.bat` 即玩，无需联网）/ Cocos Creator 3.x 工程（可在编辑器里继续开发，本机有编辑器时自动做无头构建验证）/ 文字原型独立 HTML。
- **多维度选型配置器**：智能推荐、快速配置、高级配置（核心玩法 9 经典+13 复合，叠加画面/视角/美术风格/题材等 11 维）。
- **LLM 网关**：本地 Node 网关代理任意 OpenAI 兼容端点（默认智谱 BigModel），连接测试读取并展示上游**真实响应体**；思考型模型三层兼容。
- **内置两部完整示例**：《三打白骨精》《替补新娘》，无 API Key 也能走通流程、直接试玩。
- **零依赖**：无 npm 依赖、无构建步骤；116 个 node --test 用例覆盖（选型落定 / 无头 harness / 打包 / 抓取 / 作业 / 端到端假上游 / 网关路由）。

## 环境要求

- Node.js ≥ 18（本机未安装独立 Node 时，可用 `tools/node` shim 借用 ZCode 的 Electron Node 运行时，见下）。
- 一个 OpenAI 兼容的 API Key（后台开发必需；不配置也能体验内置示例）。
- （可选）Cocos Creator 3.x：装了就能选「Cocos Creator」技术栈，生成工程并自动无头构建。

## 运行

### Windows 一键脚本（推荐）

`scripts/` 下提供双击即用的批处理（自动定位运行时：优先系统 Node.js，其次 ZCode 自带运行时，本机无需安装 Node）：

| 脚本 | 作用 |
| --- | --- |
| `scripts\start.bat` | 启动服务并自动打开浏览器（已在运行则提示；新开的「戏造 server」窗口即服务本体，关闭它 = 停止） |
| `scripts\stop.bat` | 停止服务（先关服务窗口，再兜底按端口清进程） |
| `scripts\status.bat` | 查看运行状态与网关健康检查（`/api/health`） |
| `scripts\restart.bat` | 重启 |
| `scripts\test.bat` | 跑全部测试（与 `npm test` 同一文件集） |

默认端口 4173，可用环境变量 `PORT` 覆盖；`start.bat` 支持 `nopause` / `nobrowser` 参数（其余脚本调用时使用，手动无需关心）。

### 命令行方式

```bash
npm run dev        # 或 node server.mjs，默认 http://127.0.0.1:4173
npm test           # node --test，116 个用例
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

1. **原稿**：粘贴正文，或给链接让戏造抓取；可添加参考游戏（名称或链接）。
2. **解析**：LLM 提取世界观、角色、核心冲突与「改编抓手」。
3. **选型**：从推荐中挑选、用配置器组合，或自定义输入。
4. **设计案**：核心循环、角色表、章节、数值经济、美术方向；可导出 Markdown。
5. **开发**：选技术栈（自动 = 模型自主选型）与输出目录，点「开始后台开发」；在「开发任务」里看进度，完成后可直接试玩或去输出目录拿产物。可选生成文字原型剧本。

## 目录结构

```
story2game/
├─ server.mjs                # 本地网关：静态服务 + LLM 代理 + 后台作业路由 + 试玩路由（CSP sandbox）
├─ server/                   # 服务端模块
│  ├─ agent.mjs              # 作业执行体：解析→选型→设计→规划(含技术栈选型)→写码→测试→打包
│  ├─ stacks.mjs             # 技术栈适配层：注册表→模型选型落定 / 用户指定门禁 / 规则兜底
│  ├─ jobs.mjs               # 作业系统：排队/并发/阶段进度/日志游标/取消/重启恢复
│  ├─ game-test.mjs          # 无头测试 harness：vm 沙箱 + 脚本化输入 + 不变量检查
│  ├─ package.mjs            # 打包：Web 静态产物 / Cocos 工程生成 + 无头构建
│  ├─ cocos-scaffold.mjs     # Cocos 工程：官方模板合并、场景嫁接、GameMain.ts 生成
│  ├─ codegen.mjs            # 游戏程序隔离包裹 / 内核切片 / 设计文档生成
│  ├─ fetcher.mjs            # 链接抓取：SSRF 防护、脚本跳转、反爬识别、编码探测
│  ├─ env.mjs / settings.mjs # 本机环境检测（含 Cocos 发现）/ 输出目录设置
│  └─ llm.mjs                # 服务端 LLM 传输：上游调用 / 探活 / 密钥脱敏
├─ scripts/                  # Windows 一键脚本：start / stop / status / restart / server-run
├─ public/
│  ├─ index.html / styles.css
│  └─ app/
│     ├─ main.js / store.js / ui.js / icons.js
│     ├─ llm.js / llm-core.js   # LLM 客户端与同构调用核（JSON 抽取 + 修复重试）
│     ├─ prompts.js             # 全部提示词 + 校验器 + 技术栈注册表（STACKS）
│     ├─ pipeline.js / genres.js / demo/
│     ├─ kernel/                # 可玩游戏内核：模拟核 + 浏览器启动器 + 3D/2D 视图 + HUD
│     ├─ engine/                # 文字原型：schema 校验 / 玩家内核 / 导出
│     └─ views/                 # home / project(五步) / develop / jobs / player / settings / configurator
├─ tests/                    # node --test，109 用例
├─ docs/                     # DESIGN.md 架构与决策 / PROGRESS.md 进度
└─ HANDOFF.md                # 交接状态
```

## 设计原则

- 视觉：剧作案头气质——暖白宣纸、墨色三层文字、唯一朱砂红强调色、1px 细线分层；拒绝紫蓝渐变、厚阴影卡片嵌套与 Emoji 图标。
- 工程：内核（纯函数、可测）与壳（UI/网关）解耦；LLM 输出一律过校验，非法输出带错误清单自动回炉；无头测试与最终产物用同一份包裹代码，「测的就是发的」。
- 隐私：工案与设置只存本机 localStorage；API Key 仅经本地网关内存转发，不落盘、不打印；试玩路由用 CSP `sandbox` 让游戏页运行在不透明源下，读不到主应用存储。
- 可扩展：新增一种技术栈只需四步（`prompts.js` 登记 → `env.mjs` 检测 → `stacks.mjs` 适配 → `package.mjs` 打包），规划/写码/测试/修复循环对所有技术栈通用。
