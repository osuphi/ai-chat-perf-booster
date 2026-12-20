# Gemini Web Performance Booster

一个用于解决 **Gemini 网页版（`gemini.google.com`）长对话卡顿与左侧会话栏滚动掉帧** 的轻量级油猴（Tampermonkey / Violentmonkey）脚本。

## 一键安装

先在浏览器安装 [Tampermonkey](https://www.tampermonkey.net/) 或 [Violentmonkey](https://violentmonkey.github.io/) 扩展，然后点击下方链接即可一键安装并支持自动更新：

👉 **[点此安装 gemini-perf-booster.user.js](https://raw.githubusercontent.com/osuphi/gemini-web-perf-booster/main/gemini-perf-booster.user.js)**

---

## 为什么 Gemini 网页版越聊越卡？

基于对真实对话页面的 DOM 与样式分析，主要瓶颈集中在以下几点：

1. **主对话区无虚拟滚动**：`<infinite-scroller>` 仅向上懒加载历史轮次，滚出屏幕数万像素的节点仍 100% 滞留在 DOM 树中（20 轮含公式/代码的对话即可超过 14,000 个 DOM 节点）。
2. **含代码块的轮次禁用了 `content-visibility: auto`**：官方为部分轮次加了 `.turn-content-visibility`，但包含 `<code-block>` 的轮次未启用该优化，且代码块顶栏使用 `position: sticky`，导致技术类对话渲染压力翻倍。
3. **KaTeX 双倍 DOM 渲染**：每个数学公式会同时挂载 `.katex-html` 与供屏幕阅读器使用的隐藏 `.katex-mathml`，在数学/算法对话中单公式节点就可能占整页一半。
4. **左侧会话栏滚动触发逐行 Hover 重排**：侧边栏无虚拟滚动且缺少 `contain` / `content-visibility` 隔离；鼠标滚轮扫过会话列表时，`:hover:has(...)` 动态改变标题右侧 `padding-inline-end` 触发高频行内重排（Reflow），并叠加粘性渐变遮罩层。
5. **高开销模糊滤镜**：底部输入框及部分玻璃菜单规则使用了大面积 `filter: blur(...)` 与 `backdrop-filter`，加重滚动合成开销。

---

## 优化功能

- **左侧会话栏加速**：固定标题右侧留白消灭 Hover 重排 + 滚动期间自动冻结子项 Hover 命中测试（停滚 140ms 后自动恢复）+ 每条会话启用 `content-visibility: auto` + 移除粘性渐变遮罩。
- **左右双区渲染隔离**：对 `bard-sidenav` 与 `chat-window` 分别应用 `contain: layout style paint`，滚动互不牵连。
- **主对话区屏外隔离**：解除代码块顶栏 `sticky`，为除最后一轮外的所有 `.conversation-container` 补齐 `content-visibility: auto`，并为块级公式添加局部 `contain`。
- **跳过隐藏 MathML 布局**：隐藏 `.katex-mathml`（不删除 Angular DOM 节点，零状态破坏）。
- **早期历史轮次自动折叠**：默认保留最近 6 轮展开，更早轮次折叠为带提问摘要的单行条，点击可单独展开或收起。
- **禁用大面积模糊滤镜**：去掉昂贵的 `backdrop-filter` 与输入框高斯模糊。
- **零侵入设计**：仅监听对话容器直接子节点的 `childList` 变化（AI 流式输出时 0 回调）；全程不使用 `innerHTML`，兼容 Google Trusted Types 安全策略。

---

## 使用说明

安装后刷新 `https://gemini.google.com`，页面右下角会出现 **`⚡ 防卡顿 v2`** 悬浮按钮，点击可展开控制面板：

- 随时独立开关各项优化
- 调整自动折叠保留的最近轮数（4 / 6 / 8 / 10 / 15 / 20 轮）
- 一键收起早期轮次 / 临时全部展开
- 查看当前页已挂载轮数、侧边栏会话条数、总 DOM 节点数、公式数与代码块数

> **提示**：如果你需要用鼠标手动拖选数学公式并依赖 MathML 复制源码，可在面板中关闭“跳过隐藏公式 MathML 布局”（使用 Gemini 自带的复制按钮不受影响）。

## License

[MIT](./LICENSE)
