// ==UserScript==
// @name         Gemini 长对话与侧边栏防卡顿优化器
// @name:en      Gemini Web Performance Booster
// @namespace    https://github.com/osuphi/gemini-web-perf-booster
// @version      2.0.0
// @description  深度优化 Gemini 网页版长对话与左侧会话栏滚动卡顿：侧边栏滚动冻结 Hover 重排 + 屏外隔离、左右分区隔离、补齐代码块轮次 content-visibility、跳过公式隐藏 MathML、自动折叠早期轮次、禁用高开销模糊滤镜
// @description:en Fix Gemini web lag in long conversations and sidebar scrolling: prevent hover reflow while scrolling, apply CSS containment and content-visibility to turns & sidebar items, skip hidden KaTeX MathML layout, auto-collapse older turns, and disable heavy blur filters.
// @author       osuphi
// @license      MIT
// @match        https://gemini.google.com/*
// @homepageURL  https://github.com/osuphi/gemini-web-perf-booster
// @supportURL   https://github.com/osuphi/gemini-web-perf-booster/issues
// @downloadURL  https://raw.githubusercontent.com/osuphi/gemini-web-perf-booster/main/gemini-perf-booster.user.js
// @updateURL    https://raw.githubusercontent.com/osuphi/gemini-web-perf-booster/main/gemini-perf-booster.user.js
// @grant        GM_addStyle
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const STORAGE_KEY = 'gemini_perf_booster_cfg_v2';
  const DEFAULT_CFG = {
    optimizeSidenav: true,
    enableContentVisibility: true,
    hideKatexMathml: true,
    disableHeavyFx: true,
    autoCollapse: true,
    keepRecent: 6,
  };

  let cfg = loadConfig();
  let containerParent = null;
  let parentObserver = null;
  let scheduleTimer = null;
  let lastUrl = location.href;
  let panelOpen = false;

  const boundScrollers = new WeakSet();
  let sidenavScrollTimer = null;
  let mainScrollTimer = null;

  // UI 引用
  let fabBtn = null;
  let panelEl = null;
  let statsEl = null;

  function loadConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('gemini_perf_booster_cfg_v1');
      if (!raw) return { ...DEFAULT_CFG };
      return { ...DEFAULT_CFG, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULT_CFG };
    }
  }

  function saveConfig() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch {
      // ignore
    }
  }

  function addStyle(css) {
    if (typeof GM_addStyle === 'function') {
      GM_addStyle(css);
    } else {
      const style = document.createElement('style');
      style.textContent = css;
      (document.head || document.documentElement).appendChild(style);
    }
  }

  function injectStyles() {
    addStyle(`
      /* ================= 1. 左侧会话栏深度防卡顿 ================= */
      /* 双向隔离侧边栏与主对话区，滚动互不牵连 */
      html.gp-opt-sidenav bard-sidenav,
      html.gp-opt-sidenav bard-sidenav infinite-scroller {
        contain: layout style paint !important;
      }
      html.gp-opt-sidenav bard-sidenav infinite-scroller {
        will-change: scroll-position;
      }

      /* 去掉侧边栏粘性渐变遮罩层 */
      html.gp-opt-sidenav bard-sidenav .top-gradient-container,
      html.gp-opt-sidenav bard-sidenav .bottom-gradient-container {
        display: none !important;
      }

      /* 每条历史会话启用屏外渲染跳过（桌面端固定约 36px 高度） */
      html.gp-opt-sidenav conversations-list gem-nav-list-item[data-test-id="conversation"] {
        content-visibility: auto !important;
        contain-intrinsic-size: auto 36px !important;
        contain: layout style !important;
      }

      /* 固定标题右侧留白，彻底消灭 :hover:has(...) 动态改 padding 导致的逐行重排 */
      html.gp-opt-sidenav gem-nav-list-item[data-test-id="conversation"] .label-and-badge {
        padding-inline-end: 28px !important;
      }

      /* 侧边栏滚动期间冻结子项 hover 命中测试与过渡动画（滚轮事件直接穿透给滚动容器） */
      html.gp-opt-sidenav bard-sidenav.gp-scrolling conversations-list,
      html.gp-opt-sidenav bard-sidenav.gp-scrolling conversations-list * {
        pointer-events: none !important;
        transition: none !important;
      }

      /* ================= 2. 主对话区屏外隔离与代码块优化 ================= */
      html.gp-opt-cv chat-window,
      html.gp-opt-cv chat-window infinite-scroller {
        contain: layout style paint !important;
      }
      html.gp-opt-cv chat-window infinite-scroller {
        will-change: scroll-position;
      }

      /* 解除代码块顶栏 sticky，让含代码块的轮次也能安全享受 content-visibility: auto */
      html.gp-opt-cv code-block .code-block-decoration {
        position: static !important;
      }

      /* 补齐所有非最后一轮（含代码块轮次）的屏外渲染隔离 */
      html.gp-opt-cv .conversation-container:not(:last-of-type):not(.gp-collapsed) {
        content-visibility: auto !important;
        contain-intrinsic-size: auto 600px !important;
        contain: layout style !important;
      }

      /* 主对话区滚动期间同样冻结内部 hover 与过渡，减少掉帧 */
      html.gp-opt-cv chat-window.gp-scrolling .conversation-container {
        pointer-events: none !important;
      }
      html.gp-opt-cv chat-window.gp-scrolling .conversation-container * {
        transition: none !important;
      }

      /* 块级数学公式局部隔离 */
      html.gp-opt-cv .math-block,
      html.gp-opt-cv .katex-display {
        contain: layout style paint !important;
      }

      /* ================= 3. 跳过 KaTeX 隐藏 MathML 布局 ================= */
      html.gp-opt-mathml .katex-mathml {
        display: none !important;
      }

      /* ================= 4. 禁用高开销大面积模糊与玻璃滤镜 ================= */
      html.gp-opt-fx input-container,
      html.gp-opt-fx input-container *,
      html.gp-opt-fx .glass-theme,
      html.gp-opt-fx .glass-theme *,
      html.gp-opt-fx .glass-menu {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
      }
      html.gp-opt-fx input-container .input-gradient,
      html.gp-opt-fx input-container.input-gradient,
      html.gp-opt-fx input-container.input-gradient-overlay {
        filter: none !important;
      }
      html.gp-opt-fx input-area-v2.input-box-shadow,
      html.gp-opt-fx .input-box-shadow {
        transition: none !important;
      }

      /* ================= 5. 早期轮次折叠机制 ================= */
      .conversation-container.gp-collapsed > :not(.gp-turn-bar) {
        display: none !important;
      }

      .gp-turn-bar {
        display: none;
        align-items: center;
        gap: 8px;
        width: 100%;
        box-sizing: border-box;
        margin: 6px 0;
        padding: 8px 12px;
        border-radius: 10px;
        border: 1px solid rgba(128, 128, 128, 0.28);
        background: rgba(128, 128, 128, 0.10);
        color: inherit;
        font-size: 13px;
        line-height: 1.4;
        cursor: pointer;
        user-select: none;
      }
      .gp-turn-bar:hover {
        background: rgba(128, 128, 128, 0.18);
      }
      .conversation-container.gp-older > .gp-turn-bar {
        display: flex;
      }
      .conversation-container.gp-older:not(.gp-collapsed) > .gp-turn-bar {
        padding: 4px 10px;
        font-size: 12px;
        opacity: 0.72;
        margin-bottom: 8px;
      }
      .gp-turn-badge {
        flex-shrink: 0;
        font-weight: 600;
        opacity: 0.88;
      }
      .gp-turn-preview {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        opacity: 0.85;
      }
      .gp-turn-action {
        flex-shrink: 0;
        font-size: 12px;
        opacity: 0.75;
      }

      /* ================= 6. 右下角零负担控制胶囊（无 blur） ================= */
      #gp-fab {
        position: fixed;
        right: 18px;
        bottom: 18px;
        z-index: 99999;
        padding: 6px 12px;
        border-radius: 999px;
        border: 1px solid rgba(128, 128, 128, 0.38);
        background: #1e1f22;
        color: #f1f3f4;
        font-size: 12px;
        font-family: system-ui, -apple-system, sans-serif;
        cursor: pointer;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.28);
        user-select: none;
      }
      #gp-fab:hover {
        background: #2b2d31;
      }

      #gp-panel {
        position: fixed;
        right: 18px;
        bottom: 54px;
        z-index: 99999;
        width: 288px;
        padding: 14px;
        border-radius: 14px;
        border: 1px solid rgba(128, 128, 128, 0.35);
        background: #1a1b1e;
        color: #f1f3f4;
        font-size: 13px;
        font-family: system-ui, -apple-system, sans-serif;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42);
        display: none;
        flex-direction: column;
        gap: 9px;
      }
      #gp-panel.gp-open {
        display: flex;
      }
      .gp-panel-title {
        font-weight: 600;
        font-size: 14px;
        display: flex;
        justify-content: space-between;
        align-items: center;
      }
      .gp-stats {
        font-size: 12px;
        color: #b8bec6;
        background: rgba(255, 255, 255, 0.06);
        padding: 7px 9px;
        border-radius: 8px;
        line-height: 1.5;
        white-space: pre-line;
      }
      .gp-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        cursor: pointer;
      }
      .gp-row select {
        background: #2c2e33;
        color: #f1f3f4;
        border: 1px solid rgba(255, 255, 255, 0.2);
        border-radius: 6px;
        padding: 2px 6px;
        font-size: 12px;
      }
      .gp-btn-group {
        display: flex;
        gap: 8px;
        margin-top: 2px;
      }
      .gp-btn {
        flex: 1;
        padding: 6px 8px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.18);
        background: rgba(255, 255, 255, 0.08);
        color: #f1f3f4;
        font-size: 12px;
        cursor: pointer;
      }
      .gp-btn:hover {
        background: rgba(255, 255, 255, 0.16);
      }
    `);
  }

  function applyRootClasses() {
    const root = document.documentElement;
    root.classList.toggle('gp-opt-sidenav', !!cfg.optimizeSidenav);
    root.classList.toggle('gp-opt-cv', !!cfg.enableContentVisibility);
    root.classList.toggle('gp-opt-mathml', !!cfg.hideKatexMathml);
    root.classList.toggle('gp-opt-fx', !!cfg.disableHeavyFx);
  }

  function bindScrollFreezers() {
    // 1. 左侧会话栏滚动冻结 hover
    const sidenav = document.querySelector('bard-sidenav');
    const sidenavScroller = sidenav ? sidenav.querySelector('infinite-scroller') : null;
    if (sidenavScroller && !boundScrollers.has(sidenavScroller)) {
      boundScrollers.add(sidenavScroller);
      sidenavScroller.addEventListener(
        'scroll',
        () => {
          if (!cfg.optimizeSidenav) return;
          if (!sidenav.classList.contains('gp-scrolling')) {
            sidenav.classList.add('gp-scrolling');
          }
          if (sidenavScrollTimer) clearTimeout(sidenavScrollTimer);
          sidenavScrollTimer = setTimeout(() => {
            sidenav.classList.remove('gp-scrolling');
            sidenavScrollTimer = null;
          }, 140);
        },
        { passive: true }
      );
    }

    // 2. 主对话区滚动冻结 hover
    const chatWindow = document.querySelector('chat-window');
    const mainScroller = chatWindow ? chatWindow.querySelector('infinite-scroller') : null;
    if (mainScroller && !boundScrollers.has(mainScroller)) {
      boundScrollers.add(mainScroller);
      mainScroller.addEventListener(
        'scroll',
        () => {
          if (!cfg.enableContentVisibility) return;
          if (!chatWindow.classList.contains('gp-scrolling')) {
            chatWindow.classList.add('gp-scrolling');
          }
          if (mainScrollTimer) clearTimeout(mainScrollTimer);
          mainScrollTimer = setTimeout(() => {
            chatWindow.classList.remove('gp-scrolling');
            mainScrollTimer = null;
          }, 140);
        },
        { passive: true }
      );
    }
  }

  function getTurnPreview(turnEl) {
    const q = turnEl.querySelector('user-query');
    const raw = (q ? q.textContent : '') || '';
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (!cleaned) return '历史对话轮次';
    return cleaned.length > 42 ? cleaned.slice(0, 42) + '…' : cleaned;
  }

  function ensureTurnBar(turnEl, index1Based) {
    let bar = turnEl.querySelector(':scope > .gp-turn-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'gp-turn-bar';

      const badge = document.createElement('span');
      badge.className = 'gp-turn-badge';

      const preview = document.createElement('span');
      preview.className = 'gp-turn-preview';

      const action = document.createElement('span');
      action.className = 'gp-turn-action';

      bar.appendChild(badge);
      bar.appendChild(preview);
      bar.appendChild(action);

      bar.addEventListener('click', () => {
        const isCollapsed = turnEl.classList.contains('gp-collapsed');
        if (isCollapsed) {
          turnEl.classList.remove('gp-collapsed');
          turnEl.dataset.gpPinned = 'expanded';
        } else {
          turnEl.classList.add('gp-collapsed');
          turnEl.dataset.gpPinned = 'collapsed';
        }
        updateTurnBarText(turnEl, bar);
        updateFabAndStats();
      });

      turnEl.prepend(bar);
    }

    bar.dataset.turnIdx = String(index1Based);
    updateTurnBarText(turnEl, bar);
    return bar;
  }

  function updateTurnBarText(turnEl, bar) {
    const idx = bar.dataset.turnIdx || '?';
    const isCollapsed = turnEl.classList.contains('gp-collapsed');
    const badge = bar.querySelector('.gp-turn-badge');
    const preview = bar.querySelector('.gp-turn-preview');
    const action = bar.querySelector('.gp-turn-action');

    if (isCollapsed) {
      badge.textContent = `▸ 第 ${idx} 轮`;
      if (!preview.dataset.loaded) {
        preview.textContent = getTurnPreview(turnEl);
        preview.dataset.loaded = '1';
      }
      preview.style.display = '';
      action.textContent = '点击展开';
    } else {
      badge.textContent = `▾ 第 ${idx} 轮已展开`;
      preview.style.display = 'none';
      action.textContent = '点击收起';
    }
  }

  function processTurns(resetPins = false) {
    const turns = Array.from(document.querySelectorAll('.conversation-container'));
    const total = turns.length;
    const cutoff = cfg.autoCollapse ? Math.max(0, total - cfg.keepRecent) : 0;

    turns.forEach((turnEl, idx) => {
      if (resetPins) {
        delete turnEl.dataset.gpPinned;
      }

      const isOlder = cfg.autoCollapse && idx < cutoff;
      if (isOlder) {
        turnEl.classList.add('gp-older');
        const pin = turnEl.dataset.gpPinned;
        if (pin === 'expanded') {
          turnEl.classList.remove('gp-collapsed');
        } else {
          turnEl.classList.add('gp-collapsed');
        }
        ensureTurnBar(turnEl, idx + 1);
      } else {
        turnEl.classList.remove('gp-older', 'gp-collapsed');
        delete turnEl.dataset.gpPinned;
      }
    });

    updateFabAndStats();
  }

  function expandAllTurns() {
    const turns = document.querySelectorAll('.conversation-container');
    turns.forEach((turnEl) => {
      turnEl.classList.remove('gp-collapsed');
      if (turnEl.classList.contains('gp-older')) {
        turnEl.dataset.gpPinned = 'expanded';
        const bar = turnEl.querySelector(':scope > .gp-turn-bar');
        if (bar) updateTurnBarText(turnEl, bar);
      }
    });
    updateFabAndStats();
  }

  function scheduleProcess() {
    if (scheduleTimer) clearTimeout(scheduleTimer);
    scheduleTimer = setTimeout(() => {
      scheduleTimer = null;
      processTurns(false);
    }, 250);
  }

  function attachObserverIfNeeded() {
    bindScrollFreezers();

    const firstTurn = document.querySelector('.conversation-container');
    const parent = firstTurn ? firstTurn.parentElement : null;

    if (parent && parent === containerParent && containerParent.isConnected) {
      return;
    }

    if (parentObserver) {
      parentObserver.disconnect();
      parentObserver = null;
    }
    containerParent = parent;

    if (containerParent) {
      parentObserver = new MutationObserver(() => {
        scheduleProcess();
      });
      parentObserver.observe(containerParent, { childList: true, subtree: false });
      processTurns(false);
    } else {
      updateFabAndStats();
    }
  }

  function updateFabAndStats() {
    if (!fabBtn) return;
    const total = document.querySelectorAll('.conversation-container').length;
    const collapsed = document.querySelectorAll('.conversation-container.gp-collapsed').length;

    if (total === 0) {
      fabBtn.textContent = '⚡ 防卡顿 v2';
    } else if (collapsed > 0) {
      fabBtn.textContent = `⚡ 已折叠 ${collapsed}/${total} 轮`;
    } else {
      fabBtn.textContent = `⚡ ${total} 轮`;
    }

    if (panelOpen && statsEl) {
      const domCount = document.querySelectorAll('*').length;
      const sidenavItems = document.querySelectorAll('gem-nav-list-item[data-test-id="conversation"]').length;
      const codeBlocks = document.querySelectorAll('code-block').length;
      const katexCount = document.querySelectorAll('.katex').length;
      statsEl.textContent =
        `当前对话：${total} 轮（已折叠 ${collapsed} 轮）\n` +
        `左侧栏会话：${sidenavItems} 条 | 总 DOM：${domCount.toLocaleString()}\n` +
        `公式：${katexCount} | 代码块：${codeBlocks}`;
    }
  }

  function createToggleRow(labelText, checked, onChange) {
    const label = document.createElement('label');
    label.className = 'gp-row';

    const span = document.createElement('span');
    span.textContent = labelText;

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));

    label.appendChild(span);
    label.appendChild(input);
    return label;
  }

  function createUI() {
    if (document.getElementById('gp-fab')) return;

    fabBtn = document.createElement('button');
    fabBtn.id = 'gp-fab';
    fabBtn.type = 'button';
    fabBtn.textContent = '⚡ 防卡顿 v2';
    fabBtn.addEventListener('click', () => {
      panelOpen = !panelOpen;
      panelEl.classList.toggle('gp-open', panelOpen);
      if (panelOpen) updateFabAndStats();
    });

    panelEl = document.createElement('div');
    panelEl.id = 'gp-panel';

    const title = document.createElement('div');
    title.className = 'gp-panel-title';
    const titleSpan = document.createElement('span');
    titleSpan.textContent = 'Gemini 防卡顿优化 v2.0';
    const closeBtn = document.createElement('span');
    closeBtn.textContent = '✕';
    closeBtn.style.cursor = 'pointer';
    closeBtn.addEventListener('click', () => {
      panelOpen = false;
      panelEl.classList.remove('gp-open');
    });
    title.appendChild(titleSpan);
    title.appendChild(closeBtn);

    statsEl = document.createElement('div');
    statsEl.className = 'gp-stats';
    statsEl.textContent = '统计加载中…';

    const rowSidenav = createToggleRow(
      '左侧会话栏加速 (防 Hover 重排)',
      cfg.optimizeSidenav,
      (val) => {
        cfg.optimizeSidenav = val;
        saveConfig();
        applyRootClasses();
      }
    );

    const rowCV = createToggleRow(
      '主对话区隔离 (含代码块/公式)',
      cfg.enableContentVisibility,
      (val) => {
        cfg.enableContentVisibility = val;
        saveConfig();
        applyRootClasses();
      }
    );

    const rowMath = createToggleRow(
      '跳过隐藏公式 MathML 布局',
      cfg.hideKatexMathml,
      (val) => {
        cfg.hideKatexMathml = val;
        saveConfig();
        applyRootClasses();
      }
    );

    const rowFx = createToggleRow(
      '禁用大面积模糊与玻璃滤镜',
      cfg.disableHeavyFx,
      (val) => {
        cfg.disableHeavyFx = val;
        saveConfig();
        applyRootClasses();
      }
    );

    const rowCollapse = createToggleRow(
      '自动折叠早期历史轮次',
      cfg.autoCollapse,
      (val) => {
        cfg.autoCollapse = val;
        saveConfig();
        processTurns(true);
      }
    );

    const rowKeep = document.createElement('label');
    rowKeep.className = 'gp-row';
    const keepSpan = document.createElement('span');
    keepSpan.textContent = '保留最近展开轮数';
    const keepSelect = document.createElement('select');
    [4, 6, 8, 10, 15, 20].forEach((n) => {
      const opt = document.createElement('option');
      opt.value = String(n);
      opt.textContent = `最近 ${n} 轮`;
      if (n === cfg.keepRecent) opt.selected = true;
      keepSelect.appendChild(opt);
    });
    keepSelect.addEventListener('change', () => {
      cfg.keepRecent = Number(keepSelect.value) || 6;
      saveConfig();
      processTurns(true);
    });
    rowKeep.appendChild(keepSpan);
    rowKeep.appendChild(keepSelect);

    const btnGroup = document.createElement('div');
    btnGroup.className = 'gp-btn-group';

    const btnFold = document.createElement('button');
    btnFold.className = 'gp-btn';
    btnFold.type = 'button';
    btnFold.textContent = '收起早期轮次';
    btnFold.addEventListener('click', () => {
      cfg.autoCollapse = true;
      saveConfig();
      processTurns(true);
    });

    const btnExpand = document.createElement('button');
    btnExpand.className = 'gp-btn';
    btnExpand.type = 'button';
    btnExpand.textContent = '临时全部展开';
    btnExpand.addEventListener('click', () => {
      expandAllTurns();
    });

    btnGroup.appendChild(btnFold);
    btnGroup.appendChild(btnExpand);

    panelEl.appendChild(title);
    panelEl.appendChild(statsEl);
    panelEl.appendChild(rowSidenav);
    panelEl.appendChild(rowCV);
    panelEl.appendChild(rowMath);
    panelEl.appendChild(rowFx);
    panelEl.appendChild(rowCollapse);
    panelEl.appendChild(rowKeep);
    panelEl.appendChild(btnGroup);

    document.body.appendChild(fabBtn);
    document.body.appendChild(panelEl);
  }

  function init() {
    injectStyles();
    applyRootClasses();
    createUI();
    attachObserverIfNeeded();

    setInterval(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        containerParent = null;
      }
      if (!document.getElementById('gp-fab')) {
        createUI();
      }
      attachObserverIfNeeded();
    }, 800);
  }

  init();
})();
