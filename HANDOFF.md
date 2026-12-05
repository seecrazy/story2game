# HANDOFF · 戏造 story2game

> 面向接手者：当前状态、如何续做、未解决的问题。更新时间：2026-12-05。

## 当前状态（最新：美术落实门禁 + 真实单实证）

- **「按设计产出」有了机器断言**：无头测试（`server/game-test.mjs`）新增 `art` 检查——生成代码缺 `world.palette` / `world.mood` 直接判不过（进修复循环）；色值偏离、漏键、非法色值、mood 超容差记警告进报告。此前美术贴合只靠提示词约束，现在缺失会被拦下。
- **真实单实证（2026-12-05 08:57，用户真 Key）**：《三打白骨精·火眼金睛-20261205-085738》设计案色板 5 色 1:1 落到产物 palette 七键，水墨云雾方向落在 mood（fog 0.75 / 山 4 层 / moon / motes），核心机制落在 stats（勘破妖身 0/3），testPassed true——即旧待办「真 Key 端到端一单」已完成（该单为用户指定 Web 3D 栈；**模型自主选型**的真 Key 路径仍未采样）。
- 产出定位如实：可玩原型（1~3 分钟一局、基元几何 + 程序化氛围）——设计方向会落地，精度是原型级。

## 当前状态（前轮：产物管理闭环）

- **已开发游戏现在「管得着」**：顶栏「产物」→ `#/games` 列出输出目录所有游戏，可试玩（modal / 新标签）、**删除**（danger 二次确认 + 后端只删自家产物目录的防御）、**按工案重新开发**（build-report 记 projectId，入口在产物行与完成作业详情，明示「生成新版本目录不影响已有产物」）。改某一版玩法仍走文件级：产物 README 指引直接编辑 game.js。
- **重新开发的正确姿势**：改工案（设计案/配置/参考游戏）→ 第五步再点「开始后台开发」→ 新版本目录（时间戳后缀）；或从产物页/任务详情的入口直达。
- 旧产物（无 projectId）与跨浏览器（工案在另一浏览器 localStorage）时「重新开发」按钮自动隐藏——工案数据在浏览器侧，属预期行为。
- **用户边界（重要）**：不直接修改 games/ 下已生成的产物——优化只落在工具本身；验证用独立验证页或重新打包。

## 当前状态（前轮：美术方向贯通，ABoost 三轮闭环）

- **设计案美术方向 → 生成画面已打通并过独立评审**：`world.mood` 六字段氛围词汇（fog/light/warm/celestial/mountains/particles）由内核解析、视图渲染——3D 全景背景板（天空渐变/天体/雾色分层远山，层差平方收敛）+ **按视角基距参数化的雾距** + 光色温 + 氛围粒子云 + 接地暗斑 + 实体材质吃雾色调和 + HUD 主题色派生（accent/bar/title，覆盖层在前时 HUD 退避）；2D 横版同口径（视差远山/侧雾幕边界/伪随机植被竖纹/呼吸光晕）；规划与写码提示词要求 art hex 取自设计案 artDirection.palette、mood 按方向映射。palette 逐键校验、mood 两层同口径、资源全释放。
- **评审结论**：鉴赏官三轮 3.75→3.9→**4.0 放行**（P0/P1 清零，残留 3 条参数级 P2：暖底光晕偏软 / 竖纹变距带可再宽 / 亮天空区目标字对比度——见 `.zcode/aboost-evidence/`）；对抗 QA 三轮全 fixed 无新问题；验收 7/7；测试 **119/119**（双入口）。
- **ABoost 结项待办**：唯一剩余门禁是「验证回执指纹 ≠ 当前指纹」——已查明为插件在 Windows 的双口径缺陷（验证线程无 git 时回退目录遍历口径，多哈希 gitignored 产物），测试本身在 HEAD 实跑全绿。需用户拍板：豁免结项（force + 理由）或保留 run 待插件修复。
- **已知边界**：Cocos 视图未接 mood（注册表 fit 已注明）；旧产物目录不自动升级——重跑打包即得新视图；`games/火眼金睛·三打白骨精-*` 已刷新为当前内核并补 mood（演示效果）。
- Windows 跑测试：`scripts\test.bat`（探测系统 Node——先 `node --version` 验证防 Store 存根——或 ZCode 运行时）。

## 当前状态（前轮：四需求落地）

- **四条需求已全部落地**（2026-12-04 用户提出）：
  1. story2game 自己设计并开发游戏：技术栈注册表（Web 3D / Web 2D / Cocos Creator），**自动 = 模型自主选型**（规划提示词带本机可用技术栈能力表，模型选 `stack` 并给 `stackReason`，进度页与设计文档写明）；**指定 = 用户在开发面板选定**（本机不可用在花调用量之前就拦住）；本地检测（`server/env.mjs`，Cocos 经 Dashboard 配置 / 常见目录发现）；统一管线：解析 → 选型 → 设计案 → 规划 → 写码 → **无头测试**（不过关带报告修，≤3 轮）→ 打包。
  2. 链接取稿：`/api/fetch` + 作业内自动抓取（正文 <200 字才抓）。已用真实网址验证：古诗文网（脚本跳转到新域名后能抓到）、ctext（人机验证页被正确识别为反爬）。**边界**：本机网络直连境外站（Steam / 维基 / Gutenberg）超时；百度百科 403 反爬——反爬与网络是现实约束，页面会给出人话原因并引导粘贴正文。
  3. 参考游戏：名称（凭模型了解）或链接（抓简介）；注入解析 / 推荐 / 设计案 / 规划 / 写码全部提示词。
  4. 后台执行 + 进度 + 输出目录：作业系统（并发 2、阶段灯、日志游标、取消、重启恢复为「已中断」）；输出目录可指定且有默认（`<项目>/games`，`.story2game/config.json` 持久化）。
- 测试 **109/109 绿**：`node --test "tests/*.test.mjs"`（无独立 Node 时先 `export PATH="$PWD/tools:$PATH"`）。新增覆盖：技术栈选型落定、无头 harness、打包、抓取（脚本跳转/反爬/编码）、作业系统、**假上游端到端整条作业**、HTTP 路由。
- **浏览器实机已验证**：Web 内核五种视角（tp/top-down/side/fp/iso）渲染与四方向实测（W/S/A/D/跳跃的世界坐标位移逐个对上）；任务列表 / 进度页（完成·失败·中断三态）/ 试玩弹窗（CSP iframe）；抓取与参考游戏的真实操作。Cocos 路线此前已真实构建 + 实玩通过（详见 PROGRESS）。
- 本地服务：`node server.mjs` → http://127.0.0.1:4173；Windows 双击 `scripts\start.bat`（**bat 是 GBK+CRLF，勿用 UTF-8 工具直接编辑**）。
- 密钥安全：API Key 只在浏览器 localStorage 与服务端内存；作业视图 / jobs.json 落盘 / 日志全部脱敏。

## 待办（按优先级）

1. ~~真 Key 端到端实跑一单~~ **已完成**（2026-12-05 08:57 用户真实单，指定 Web 3D 栈，全流程走通且美术落实）。剩余采样：**模型自主选型**（不指定栈）一单；治愈日常等非志怪题材一单（验 mood 词汇非水墨专用）。
2. 真 Key 下长文本（>3000 字原稿）与 Cocos 栈的完整作业实跑。
3. （可选）抓取器对更多真实站点的适配观测；境外站需代理的场景目前不支持（Node fetch 不读系统代理，需用户开 TUN 模式或后续加代理配置）。
4. （可选）文字原型差异化机制模板（TD/生存/roguelike 等）。

## 未解决的问题

- 本机无独立 Node.js：`tools/node`（ELECTRON_RUN_AS_NODE 借 ZCode 运行时）顶上；正式使用建议装 Node ≥18。
- `node --test tests/`（目录形式）在 Electron-Node 下不展开，npm test 用 glob 形式；换标准 Node 后可改回。
- 无头 harness 与真实浏览器的差异已尽量抹平（同一包裹、同一内核模拟），但「渲染正确性」仍只能浏览器验证——IAB 被遮挡时 rAF 停摆，走查需 timer.html 替身或前台窗口。
- 作业无法跨进程续跑（密钥不在盘上）：重启后标「已中断」，由用户重新发起——这是刻意的安全取舍。

## 关键入口

- 技术栈注册表与提示词：`public/app/prompts.js`（STACKS / buildPlanPrompt / KERNEL_API_DOC）
- 选型落定与门禁：`server/stacks.mjs`（settleStack / forcedStack / fallbackStack）
- 作业执行体：`server/agent.mjs`（runAgent）；作业系统：`server/jobs.mjs`
- 无头测试：`server/game-test.mjs`（testGame）；打包：`server/package.mjs` + `cocos-scaffold.mjs`
- 游戏内核：`public/app/kernel/`（kernel.js 纯模拟 / view-3d.js / view-2d.js / kernel.css）
- 新增技术栈四步：`prompts.js` 登记 → `env.mjs` 检测 → `stacks.mjs` 适配 → `package.mjs` 打包
