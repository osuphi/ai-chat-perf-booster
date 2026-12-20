# Gemini Web Performance Booster

一个用于解决 **Gemini 网页版（`gemini.google.com`）长对话卡顿与左侧会话栏滚动掉帧** 的轻量级油猴（Tampermonkey / Violentmonkey）脚本。

## 一键安装

先在浏览器安装 [Tampermonkey](https://www.tampermonkey.net/) 或 [Violentmonkey](https://violentmonkey.github.io/) 扩展，然后点击下方链接即可一键安装并支持自动更新：

👉 **[点此安装 gemini-perf-booster.user.js](https://raw.githubusercontent.com/osuphi/gemini-web-perf-booster/main/gemini-perf-booster.user.js)**

---

## 为什么 Gemini 网页版越聊越卡？

基于对真实对话页面的 DOM 与样式实测，主要瓶颈集中在以下几点：

1. **主对话区无虚拟滚动**：`<infinite-scroller>` 仅向上懒加载历史轮次，滚出屏幕数万像素的节点仍 100% 滞留在 DOM 树中（20 轮含公式/代码的对话即可超过 14,000 个 DOM 节点）。
2. **含代码块的轮次禁用了 `content-visibility: auto`**：官方为部分轮次加了 `.turn-content-visibility`，但包含 `<code-block>` 的轮次未启用该优化，且代码块顶栏使用 `position: sticky`，导致技术类对话渲染压力翻倍。
3. **KaTeX 双倍 DOM 渲染**：每个数学公式会同时挂载 `.katex-html` 与供屏幕阅读器使用的隐藏 `.katex-mathml`，在数学/算法对话中单公式节点就可能占整页一半。
4. **左侧会话栏滚动触发逐行 Hover 重排**：侧边栏无虚拟滚动且缺少 `contain` / `content-visibility` 隔离；鼠标滚轮扫过会话列表时，`:hover:has(...)` 动态改变标题右侧 `padding-inline-end` 触发高频行内重排（Reflow），并叠加粘性渐变遮罩层。
5. **高开销模糊滤镜**：底部输入框及部分玻璃菜单规则使用了大面积 `filter: blur(...)` 与 `backdrop-filter`，加重滚动合成开销。

---

## 核心特性（v2.1.0）

- **增量零冗余 DOM 更新**：基于 `WeakMap` 精确追踪每轮状态，新增回答时不对已折叠的旧轮次执行任何重复 DOM 写入；读写分离批量记录每轮实测高度（`--gp-turn-h`），减少滚动高度跳动。
- **折叠仍支持 `Ctrl+F` 全文搜索**：在 Chrome / Edge 等支持 `hidden="until-found"` 与 `beforematch` 的浏览器中，折叠轮次既跳过布局/绘制，又能直接被浏览器 `Ctrl+F` 命中并自动展开对应轮次。
- **三档一键预设模式**：
  - **兼容模式**：仅做屏外渲染隔离与侧边栏加速，不自动折叠、保留 MathML。
  - **均衡模式（默认推荐）**：侧边栏加速 + 主对话区隔离 + 自动折叠早期轮次（保留最近 6 轮、支持 `Ctrl+F` 自动展开）+ 禁用大面积模糊，默认保留 MathML 不影响公式复制与读屏。
  - **极限模式**：进一步开启侧边栏滚动期间冻结指针事件、隐藏 `.katex-mathml`、保留最近 4 轮。
- **不破坏正常点击与键盘操作**：主对话区与默认模式下的侧边栏滚动均不再禁止点击；折叠条使用原生 `<button>` 并维护 `aria-expanded`，支持 `Tab` 聚焦与键盘展开/收起。
- **左侧会话栏专属加速**：固定标题右侧留白消灭 Hover 重排 + 屏外 `content-visibility: auto` + 隐藏粘性渐变遮罩 + 左右双区 `contain: layout style paint` 隔离。
- **低开销事件驱动与兼容性诊断**：基于 History API、`popstate` 与 `visibilitychange` 响应切换（标签页切入后台自动暂停兜底检查），流式输出期间 0 回调；兼容 Google Trusted Types 安全策略；面板内置选择器兼容性提示与上次处理耗时统计。

---

## 本地校验

```bash
node scripts/verify.mjs
```

该脚本会检查：
1. JavaScript 语法正确性
2. UserScript 元数据完整性与 Trusted Types 安全性（禁止 `innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval`）
3. 模拟 100 轮对话增量更新回归测试（验证新增第 101 轮时原有 94 个已折叠轮次 DOM 变更次数为 `0`、本会话全展开不被新轮次打断、折叠按钮设置同步等）

## License

[MIT](./LICENSE)
