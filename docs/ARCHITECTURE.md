# 架构说明

本扩展基于 Chrome Manifest V3 编写，采用纯原生 JavaScript / HTML / CSS，无构建流程。扩展源码位于 `dafeiyu-cleaner/` 目录，直接加载该目录即可调试。Firefox 版本共用全部业务代码，仅需替换 `manifest.json` 差异字段（见文末「Firefox 适配」）。

## 目录结构

```
dafeiyu-cleaner/
├── manifest.json
├── PRIVACY.md
├── src/
│   ├── main-world.js   页面主世界脚本：读取 B 站评论 Web Component 上的 .data，通过 postMessage 转发
│   ├── icons.js        线性 SVG 图标库 DFY.icon(name)
│   ├── storage.js      chrome.storage.local 封装、默认设置、统计与跨页缓存 DFY.memory
│   ├── detector.js     离线规则识别引擎（账号特征、文本特征、头像色相分析、楼中楼指认统计）
│   ├── ui.js           页内轻量级 Shadow DOM UI 容器（通知提示、悬停依据卡、空间面板样式）
│   ├── comments.js     评论区处理：标记、悬停提示、折叠、自动隐藏、批量隐藏、@ 关联过滤、DeepSeek 复核
│   ├── space.js        空间主页检测：公开接口数据拉取、投稿节奏分析与右上角检测面板
│   ├── content.js      内容脚本入口：加载设置、挂载 UI、响应面板/快捷键消息与 SPA 路由监听
│   └── background.js   后台服务（Service Worker / 事件页）：DeepSeek API 请求与快捷键转发
├── popup/              工具栏弹出面板（深色紧凑界面，用于当前页状态、快速控制与统计）
├── options/            独立全页选项界面（左侧栏导航 + 右侧配置区，支持深/浅色主题）
└── icons/              扩展图标（SVG 与 16/32/48/128/512 PNG）
```

## 脚本加载顺序

`content_scripts` 分为两组：

1. `main-world.js` 以 `world: "MAIN"`、`document_start` 注入页面主世界，用于读取挂载在 B 站自定义元素上的 `.data` 原始评论对象。
2. 其余内容脚本在 `document_idle` 按 `manifest.json` 顺序注入隔离世界，共享全局命名空间 `DFY`：
   `icons.js` → `storage.js` → `detector.js` → `ui.js` → `comments.js` → `space.js` → `content.js`。

页面内的悬浮提示、通知条与空间检测面板均挂载在 `<dfy-host>` 的开放 Shadow DOM 内，避免与宿主页面样式冲突。

## 评论区数据流

```
B 站评论组件挂载 / 更新
  → main-world.js 读取 .data 并标记 data-dfy-rpid
  → postMessage({ source: 'dfy-main', type: 'comments', items, upMid })
  → comments.js 按账号（mid）归并评论并触发头像色相分析
  → detector.js 计算离线评分 → verdict { score, level, reasons }
  → 按设置渲染行内标签 / 折叠占位条 / 隐藏评论及顶部汇总条 <dfy-note>
```

### B 站评论 DOM 结构

B 站新版评论区为多层开放 Shadow DOM：

```
bili-comments
  └─ #shadow-root
       └─ bili-comment-thread-renderer          (.data 含完整评论 JSON)
            └─ #shadow-root
                 ├─ bili-comment-renderer
                 │    └─ #shadow-root → #body / bili-comment-user-info
                 └─ bili-comment-replies-renderer
                      └─ #shadow-root → bili-comment-reply-renderer (楼中楼)
```

DOM 选择器集中在 `main-world.js` 的 `scan` 与 `comments.js` 的 `eachRenderer` / `partsOf`。

## 空间主页检测

`space.js` 使用 B 站公开只读接口（不调用任何写操作）：

- `api.bilibili.com/x/web-interface/card?mid=`：账号资料卡
- `api.bilibili.com/x/series/recArchivesByKeywords?mid=`：近期投稿列表（接口受限时降级为仅分析资料卡）

由于空间主页为单页应用，`content.js` 通过定时检查路由变化在切换用户空间时重新检测（受 `settings.spaceAutoInspect` 控制）。

## 识别与复核机制

### 离线引擎（`detector.js`）

`DFY.judge(acc, texts, ctx)` 返回 `{ score, raw, reasons }`：

- `scoreAccount`：昵称、个人签名、账号等级、UID 位数（新号段长 UID 加权）、官方认证、大会员状态及头像深蓝像素占比（`DFY.avatarBlue`）。
- `scoreText`：取账号本页最高分评论，结合 AI 自称、括号拟人动作、`@` 关联主号（`ownerLink`）、结构化总结、弹幕频次统计、Markdown 残留与真人减分项。
- 行为与上下文：本页顶层刷评数、多条命中一致性、UP 主本人减分、楼中楼指认统计（`DFY.callouts`）与跨页历史记录（`priorPages`）。
- 仅当不含历史加分的 `raw` 达到阈值时才写入跨页记录，避免自我强化。

### DeepSeek 复核（`background.js`）

- 评论区：对离线分处于 `20–85` 的疑似账号按批（最多 8 个）请求 `api.deepseek.com`，综合分 `= 离线 45% + DeepSeek 55%`。
- 空间主页：综合分 `= 离线 30% + DeepSeek 70%`，`deepseek-flash` 模型在开启视觉分析时附带头像链接。
- 复核结果写入 `llmCache`，本地缓存 7 天。

## 本地存储（`chrome.storage.local`）

| 键 | 说明 |
| --- | --- |
| `settings` | 总开关、处理方式 `mode`（`mark` / `fold` / `auto`）、阈值、隐藏 `@` 关联评论、空间自动检测、主题、DeepSeek 配置 |
| `stats` | 过滤统计（今日/累计条数、过滤字数、批量清理次数、检测次数、复核调用次数） |
| `blocklist` | 屏蔽名单 `mid → { n, a, t, s }` |
| `whitelist` | 人类白名单 `mid → { n, t }` |
| `seen` | 跨页历史记录 `mid → { n, c, k, t }` |
| `llmCache` | DeepSeek 复核缓存 `mid → { ai, r, t }` |

`DFY.memory` 采用增量合并写入，避免多标签页同时写入造成数据覆盖。

## 消息协议

| 方向 | 消息类型 | 用途 |
| --- | --- | --- |
| 主世界 → 内容脚本 | `{ source: 'dfy-main', type: 'comments' }` | 推送新扫描到的评论数据 |
| 内容脚本 → 主世界 | `{ source: 'dfy-iso', type: 'rescan' }` | 请求重新扫描页面评论 |
| 内容脚本 / 选项页 → 后台 | `llm-judge` / `llm-space` / `llm-test` / `open-options` | DeepSeek 请求与打开设置页 |
| 弹窗 / 后台 → 内容脚本 | `{ dfy: 'status' \| 'clean' \| 'rescan' \| 'llm' \| 'report' }` | 状态查询、批量隐藏、重新扫描与空间报告 |

## Firefox 适配

代码统一使用 `chrome.*` 回调接口，Firefox 原生兼容。打包 Firefox 版本时仅需将 `manifest.json` 中的 `background` 替换为事件页并补充 `browser_specific_settings`：

```json
{
  "background": { "scripts": ["src/background.js"] },
  "browser_specific_settings": {
    "gecko": {
      "id": "dafeiyu-cleaner@liyupi.github.io",
      "strict_min_version": "140.0",
      "data_collection_permissions": { "required": ["none"], "optional": ["websiteContent"] }
    },
    "gecko_android": { "strict_min_version": "142.0" }
  }
}
```

Firefox 专属兼容分支位于：

1. `detector.js` 的 `DFY.avatarBlue`：检测 `window.wrappedJSObject` 后改用 `fetch` + `createImageBitmap` 读取头像，规避隔离世界 `crossOrigin` 请求缺少 `Origin` 头导致的拦截。
2. `options.js` 与 `background.js`：检测 `moz-extension:` 协议，开启 DeepSeek 复核前请求并检查 `websiteContent` 数据发送授权。
