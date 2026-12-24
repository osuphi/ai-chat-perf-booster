# AI Chat Web Performance Booster（Gemini & ChatGPT）

一个用于解决 **Gemini（`gemini.google.com`）与 ChatGPT（`chatgpt.com` / `chat.openai.com`）网页版长对话、数学公式及侧边栏滚动卡顿** 的轻量级油猴（Tampermonkey / Violentmonkey）脚本。

## 一键安装

先在浏览器安装 [Tampermonkey](https://www.tampermonkey.net/) 或 [Violentmonkey](https://violentmonkey.github.io/) 扩展，然后点击下方链接即可一键安装并支持自动更新：

👉 **[点此安装 gemini-perf-booster.user.js](https://raw.githubusercontent.com/osuphi/gemini-web-perf-booster/main/gemini-perf-booster.user.js)**

---

## 为什么 Gemini / ChatGPT 网页版越聊越卡？

### Gemini 网页版瓶颈
1. **主对话区无虚拟滚动**：`<infinite-scroller>` 仅向上懒加载历史轮次，滚出屏幕数万像素的节点仍 100% 滞留在 DOM 树中（20 轮含公式/代码的对话即可超过 14,000 个 DOM 节点）。
2. **含代码块的轮次禁用了 `content-visibility: auto`**：官方为部分轮次加了 `.turn-content-visibility`，但包含 `<code-block>` 的轮次未启用该优化，且代码块顶栏使用 `position: sticky`。
3. **KaTeX 双倍 DOM 渲染**：每个数学公式会同时挂载 `.katex-html` 与隐藏的 `.katex-mathml`。
4. **左侧会话栏滚动触发逐行 Hover 重排**：侧边栏无虚拟滚动且缺少 `contain` / `content-visibility` 隔离，鼠标滑过触发 `:hover:has(...)` 改写 `padding-inline-end` 引发高频重排。
5. **高开销模糊滤镜**：底部输入框及玻璃菜单规则使用了大面积 `filter: blur(...)` 与 `backdrop-filter`。

### ChatGPT 网页版瓶颈（含新版 `startup-v2 / codex-web` DIL 渲染器）
1. **单轮巨型回复缺少块级虚拟化**：ChatGPT 虽然在轮次级（`[data-virtualized-turn]`）做了虚拟滚动，但在题解/论文等长输出场景下，单条回复本身就能达到 **30,000+ px、400+ 内容块、8,000+ DOM 节点**，全部屏外块都参与样式与布局。
2. **海量 CSS 规则下的样式重算与强制重排灾难**：新版前端加载 39 份样式表、**28,000+ 条 CSS 规则（含 670+ 个 `:has()`）**，整页样式重算可达 **800–1,160 ms**，跨轮滚动时 `ResizeObserver` 同步强制重排可导致单帧卡死 1 秒以上。
3. **KaTeX 中文数学警告风暴**：中文写在公式内时 KaTeX 同步狂刷数千条 `console.warn`（`[unicodeTextInMathMode]`），持续拖慢主线程。
4. **被拦截遥测持续报错重试**：`/ces/v1/telemetry/intake` 被拦截后反复触发 `net::ERR_FAILED`。

---

## 核心特性（v3.2.0）

- **单脚本双平台自动适配**：自动识别 `gemini.google.com` 与 `chatgpt.com / chat.openai.com`，按站点加载专属优化并独立保存偏好。
- **ChatGPT GPU 合成器友好架构（默认不破坏平滑滚动）**：实测发现 ChatGPT 自带 `ResizeObserver` 轮次虚拟化，若对每个小段落启用 `content-visibility: auto`，滚动滚轮每格都会逐块解锁并反复引爆 `ResizeObserver` 造成 10 FPS 抖动；v3.2.0 默认关闭逐块 `content-visibility`，改用**一次性超长历史回复折叠（`hidden="until-found"`，支持 `Ctrl+F` 自动展开）+ 移除底部输入框 `backdrop-filter: blur(12px)` 与 `ScrollTimeline` 渐变动画**，保持高刷 GPU 合成器平滑滚动。
- **主世界提前拦截（`document-start`）**：防护 ChatGPT `Element.prototype.currentCSSZoom` 在祖先 `MutationObserver` 中引发的同步全页样式重算，静默拦截 KaTeX `[unicodeTextInMathMode]` 控制台警告风暴（实测单会话可拦截近万条），并短路失败的 `/ces/v1/telemetry/intake` 重试。
- **抗 Tailwind 重置的可视化滑动开关**：设置面板使用独立自定义胶囊开关，彻底避免 ChatGPT 页面全局重置导致原生复选框 0×0 不可见的问题。
- **增量零冗余 DOM 更新 + 支持 `Ctrl+F` 自动展开**：Gemini 早期轮次折叠与 ChatGPT 超长回复折叠均基于 `WeakMap` 增量追踪与 `hidden="until-found"` + `beforematch`，折叠后依然可被浏览器 `Ctrl+F` 命中并自动展开，且严格保留页面原有的 `hidden` 属性。
- **三档一键预设 + 面板一键测速**：提供 **兼容模式 / 均衡模式（推荐）/ 极限模式**，面板内置**「测试样式重算耗时」**按钮，随时验证开关前后效果。
- **100% 兼容 Trusted Types 安全策略**：全脚本禁止 `innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval`，支持油猴扩展菜单快捷开关。

---

## 本地校验

```bash
node scripts/verify.mjs
```

该脚本会检查：
1. JavaScript 语法正确性
2. UserScript 元数据完整性与 Trusted Types 安全性
3. Gemini 100 轮对话增量更新、零冗余 DOM 写入、`beforematch` 查找展开、`hidden` 属性所有权及动态子节点监听回归测试
4. ChatGPT 块级虚拟渲染、`IntersectionObserver` 高度缓存、KaTeX 警告与遥测拦截、超长回复折叠与 `Ctrl+F` 自动展开回归测试

## License

[MIT](./LICENSE)
