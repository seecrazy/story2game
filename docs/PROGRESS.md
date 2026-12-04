# 进度 · 戏造 story2game

更新时间：2026-12-04

## 已完成

- [x] ABoost 品味校准（对标 Linear/Raycast 克制风，拉黑 AI 卡片汤）
- [x] 核心引擎：剧本 schema 校验器（引用完整性/可达性/结局数）+ 纯函数玩家内核（效果钳制/require 检定/结局图鉴/存档）+ GDD Markdown 导出 + 独立 HTML 导出
- [x] 本地网关 server.mjs：静态服务（no-store）+ /api/chat 代理 + /api/probe 探活（必读响应体）+ 路径穿越防护
- [x] LLM 客户端与四段管线：解析 → 类型推荐 → 设计案 → 剧本；JSON 抽取 + 校验驱动修复重试
- [x] 全套 UI：首页工案列表 / 五步工作区 / 试玩器（打字机/属性条/结局印章/数字键快选）/ 设置弹窗（连接测试）
- [x] 内置示例：《三打白骨精》《替补新娘》全五步产物（首访自动播种）
- [x] 测试 30/30 全绿（引擎 12 / 导出 2×2 / 示例 2×2 / 网关 8）
- [x] 本机无独立 Node：tools/node shim（ELECTRON_RUN_AS_NODE 走 ZCode 运行时）
- [x] 浏览器实机走查（IAB）：首屏/五步全页/试玩通关（慧眼线 →「三棒定乾坤」）/结局图鉴解锁/存档恢复/新建校验（<50 字禁用）/无 Key 与错 Key 探活均给人话错误（错 Key 实测上游 401 带回原文）/窄屏 390px 无横向溢出/导出独立 HTML 端到端可玩
- [x] 走查修复：试玩器 typing 句柄作用域 bug（严格模式 ReferenceError 打断渲染）+ 打字机改时间戳追赶式（后台节流可补齐）+ 段落间隙 finish 失效（2925ba7）

## 进行中

（无）

## 已完成（续）

- [x] ABoost 双评审闭环：对抗 QA 7 项全修（0e16cb0）；taste-critic 首轮 4.0 → 修磨（a32f864）→ 复审 4.5 放行；复审后追加修复 3 个 P2（顶栏标题冗余 / LLM 取消入口 AbortController / 锚条分隔符悬挂）

## 待办

- [x] Windows 一键脚本 scripts/（start/stop/status/restart/server-run，GBK+CRLF，全矩阵实测通过）
- [ ] （可选）真 API Key 实测四段管线长文本表现
- [ ] （可选）打字机全局速度开关（当前点击舞台可立即放完）
- [ ] （可选）导出 HTML 的分享页尾部加水印与版本号
