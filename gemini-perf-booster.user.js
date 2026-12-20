// ==UserScript==
// @name         Gemini 长对话与侧边栏防卡顿优化器
// @name:en      Gemini Web Performance Booster
// @namespace    https://github.com/osuphi/gemini-web-perf-booster
// @version      2.1.0
// @description  深度优化 Gemini 网页版长对话与左侧会话栏滚动卡顿：增量零冗余 DOM 更新、支持 Ctrl+F 查找自动展开（hidden="until-found"）、侧边栏防 Hover 重排与屏外隔离、左右分区隔离、动态高度记录与三档优化预设
// @description:en Fix Gemini web lag in long conversations and sidebar scrolling with incremental DOM updates, Ctrl+F searchable folding (hidden="until-found"), hover reflow elimination, CSS containment, dynamic intrinsic height tracking, and preset modes.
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

  // 集中管理选择器，便于 Gemini 前端改版时快速适配与诊断
  const SELECTORS = {
    sidenav: 'bard-sidenav',
    sidenavScroller: 'bard-sidenav infinite-scroller',
    sidenavItem: 'gem-nav-list-item[data-test-id="conversation"]',
    chatWindow: 'chat-window',
    mainScroller: 'chat-window infinite-scroller',
    turn: '.conversation-container',
    userQuery: 'user-query',
    codeBlock: 'code-block',
    katex: '.katex',
  };

  const PRESETS = {
    compat: {
      optimizeSidenav: true,
      freezeSidenavHoverOnScroll: false,
      enableContentVisibility: true,
      autoCollapse: false,
      keepRecent: 10,
      hideKatexMathml: false,
      disableHeavyFx: false,
    },
    balanced: {
      optimizeSidenav: true,
      freezeSidenavHoverOnScroll: false,
      enableContentVisibility: true,
      autoCollapse: true,
      keepRecent: 6,
      hideKatexMathml: false,
      disableHeavyFx: true,
    },
    extreme: {
      optimizeSidenav: true,
      freezeSidenavHoverOnScroll: true,
      enableContentVisibility: true,
      autoCollapse: true,
      keepRecent: 4,
      hideKatexMathml: true,
      disableHeavyFx: true,
    },
  };

  const DEFAULT_CFG = {
    mode: 'balanced',
    ...PRESETS.balanced,
  };

  const SUPPORTS_UNTIL_FOUND =
    typeof document !== 'undefined' && 'onbeforematch' in document.createElement('div');
  const SUPPORTS_SCROLLEND =
    typeof window !== 'undefined' && 'onscrollend' in window;

  let cfg = loadConfig();
  let containerParent = null;
  let parentObserver = null;
  let scheduleTimer = null;
  let lastUrl = location.href;
  let panelOpen = false;
  let sessionExpandedAll = false;
  let lastProcessMs = 0;

  const boundScrollers = new WeakSet();
  const boundBeforeMatch = new WeakSet();
  const turnStateMap = new WeakMap();

  let sidenavScrollTimer = null;
  let mainScrollTimer = null;

  // UI 引用（用于保持设置与控件严格同步）
  const ui = {
    fabBtn: null,
    panelEl: null,
    statsEl: null,
    diagEl: null,
    modeSelect: null,
    chkSidenav: null,
    chkSidenavFreeze: null,
    chkCV: null,
    chkMath: null,
    chkFx: null,
    chkCollapse: null,
    keepSelect: null,
  };

  function loadConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('gemini_perf_booster_cfg_v1');
      if (!raw) return { ...DEFAULT_CFG };
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_CFG, ...parsed };
    } catch {
      return { ...DEFAULT_CFG };
    }
  }

  function saveConfig() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch {
      // ignore storage errors
    }
  }

  function detectPresetMode() {
    for (const [modeName, preset] of Object.entries(PRESETS)) {
      const matched = Object.keys(preset).every((k) => cfg[k] === preset[k]);
      if (matched) return modeName;
    }
    return 'custom';
  }

  function applyPreset(modeName) {
    const preset = PRESETS[modeName];
    if (!preset) return;
    cfg = { ...cfg, ...preset, mode: modeName };
    sessionExpandedAll = false;
    saveConfig();
    applyRootClasses();
    syncPanelUI();
    processTurns({ resetPins: true });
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

      /* 侧边栏滚动期间默认仅禁用过渡动画，保留正常点击能力 */
      html.gp-opt-sidenav bard-sidenav.gp-scrolling conversations-list * {
        transition: none !important;
      }

      /* 极限可选项：侧边栏滚动期间额外冻结指针命中测试 */
      html.gp-opt-sidenav.gp-opt-sidenav-freeze bard-sidenav.gp-scrolling conversations-list,
      html.gp-opt-sidenav.gp-opt-sidenav-freeze bard-sidenav.gp-scrolling conversations-list * {
        pointer-events: none !important;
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

      /* 使用脚本精准维护的 .gp-last-turn 替代不可靠的 :last-of-type，并支持动态实测高度 */
      html.gp-opt-cv .conversation-container:not(.gp-last-turn):not(.gp-collapsed) {
        content-visibility: auto !important;
        contain-intrinsic-size: auto var(--gp-turn-h, 600px) !important;
        contain: layout style !important;
      }

      /* 主对话区滚动期间仅禁用过渡动画，不阻止鼠标点击与拖选 */
      html.gp-opt-cv chat-window.gp-scrolling .conversation-container * {
        transition: none !important;
      }

      /* 块级数学公式局部隔离 */
      html.gp-opt-cv .math-block,
      html.gp-opt-cv .katex-display {
        contain: layout style paint !important;
      }

      /* ================= 3. 可选跳过 KaTeX 隐藏 MathML 布局 ================= */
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
      /* 仅当浏览器不支持 hidden="until-found" 时降级使用 display: none */
      html.gp-no-until-found .conversation-container.gp-collapsed > :not(.gp-turn-bar) {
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
        font: inherit;
        font-size: 13px;
        line-height: 1.4;
        text-align: left;
        cursor: pointer;
        user-select: none;
      }
      .gp-turn-bar:hover {
        background: rgba(128, 128, 128, 0.18);
      }
      .gp-turn-bar:focus-visible {
        outline: 2px solid #8ab4f8;
        outline-offset: 2px;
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

      /* ================= 6. 右下角零负担控制胶囊 ================= */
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
        width: 300px;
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
      .gp-close-btn {
        background: none;
        border: none;
        color: inherit;
        font-size: 14px;
        cursor: pointer;
        padding: 2px 6px;
        border-radius: 6px;
      }
      .gp-close-btn:hover {
        background: rgba(255, 255, 255, 0.12);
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
      .gp-diag {
        display: none;
        font-size: 11px;
        color: #f6c177;
        background: rgba(246, 193, 119, 0.12);
        border: 1px solid rgba(246, 193, 119, 0.3);
        padding: 6px 8px;
        border-radius: 8px;
        line-height: 1.4;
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
    root.classList.toggle('gp-opt-sidenav-freeze', !!cfg.freezeSidenavHoverOnScroll);
    root.classList.toggle('gp-opt-cv', !!cfg.enableContentVisibility);
    root.classList.toggle('gp-opt-mathml', !!cfg.hideKatexMathml);
    root.classList.toggle('gp-opt-fx', !!cfg.disableHeavyFx);
    root.classList.toggle('gp-no-until-found', !SUPPORTS_UNTIL_FOUND);
  }

  function bindScrollFreezers() {
    // 1. 左侧会话栏滚动状态标记
    const sidenav = document.querySelector(SELECTORS.sidenav);
    const sidenavScroller = document.querySelector(SELECTORS.sidenavScroller);
    if (sidenav && sidenavScroller && !boundScrollers.has(sidenavScroller)) {
      boundScrollers.add(sidenavScroller);
      const endSidenavScroll = () => {
        if (sidenavScrollTimer) {
          clearTimeout(sidenavScrollTimer);
          sidenavScrollTimer = null;
        }
        sidenav.classList.remove('gp-scrolling');
      };

      sidenavScroller.addEventListener(
        'scroll',
        () => {
          if (!cfg.optimizeSidenav) return;
          if (!sidenav.classList.contains('gp-scrolling')) {
            sidenav.classList.add('gp-scrolling');
          }
          if (sidenavScrollTimer) clearTimeout(sidenavScrollTimer);
          sidenavScrollTimer = setTimeout(endSidenavScroll, SUPPORTS_SCROLLEND ? 180 : 110);
        },
        { passive: true }
      );

      if (SUPPORTS_SCROLLEND) {
        sidenavScroller.addEventListener('scrollend', endSidenavScroll, { passive: true });
      }
    }

    // 2. 主对话区滚动状态标记（仅停过渡，不禁点击）
    const chatWindow = document.querySelector(SELECTORS.chatWindow);
    const mainScroller = document.querySelector(SELECTORS.mainScroller);
    if (chatWindow && mainScroller && !boundScrollers.has(mainScroller)) {
      boundScrollers.add(mainScroller);
      const endMainScroll = () => {
        if (mainScrollTimer) {
          clearTimeout(mainScrollTimer);
          mainScrollTimer = null;
        }
        chatWindow.classList.remove('gp-scrolling');
      };

      mainScroller.addEventListener(
        'scroll',
        () => {
          if (!cfg.enableContentVisibility) return;
          if (!chatWindow.classList.contains('gp-scrolling')) {
            chatWindow.classList.add('gp-scrolling');
          }
          if (mainScrollTimer) clearTimeout(mainScrollTimer);
          mainScrollTimer = setTimeout(endMainScroll, SUPPORTS_SCROLLEND ? 180 : 110);
        },
        { passive: true }
      );

      if (SUPPORTS_SCROLLEND) {
        mainScroller.addEventListener('scrollend', endMainScroll, { passive: true });
      }
    }
  }

  function getTurnPreview(turnEl) {
    const q = turnEl.querySelector(SELECTORS.userQuery);
    const raw = (q ? q.textContent : '') || '';
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (!cleaned) return '历史对话轮次';
    return cleaned.length > 42 ? cleaned.slice(0, 42) + '…' : cleaned;
  }

  function setChildrenCollapsed(turnEl, collapsed) {
    if (!SUPPORTS_UNTIL_FOUND) return;
    const children = turnEl.children;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.classList.contains('gp-turn-bar')) continue;
      if (collapsed) {
        if (child.getAttribute('hidden') !== 'until-found') {
          if (!child.hasAttribute('hidden')) {
            child.dataset.gpHidden = '1';
          }
          child.setAttribute('hidden', 'until-found');
        }
      } else if (child.dataset.gpHidden === '1') {
        child.removeAttribute('hidden');
        delete child.dataset.gpHidden;
      }
    }
  }

  function ensureBeforeMatchListener(turnEl) {
    if (!SUPPORTS_UNTIL_FOUND || boundBeforeMatch.has(turnEl)) return;
    boundBeforeMatch.add(turnEl);
    turnEl.addEventListener('beforematch', () => {
      if (!turnEl.classList.contains('gp-collapsed')) return;
      expandSingleTurn(turnEl, true);
    });
  }

  function expandSingleTurn(turnEl, fromSearch = false) {
    const state = turnStateMap.get(turnEl) || {};
    turnEl.classList.remove('gp-collapsed');
    setChildrenCollapsed(turnEl, false);
    state.isCollapsed = false;
    state.pinned = 'expanded';
    turnStateMap.set(turnEl, state);

    const bar = turnEl.querySelector(':scope > .gp-turn-bar');
    if (bar) {
      updateTurnBarUI(bar, state.idx + 1, false, state.previewText || '', fromSearch);
    }
    updateFabAndStats();
  }

  function collapseSingleTurn(turnEl) {
    const state = turnStateMap.get(turnEl) || {};
    // 折叠前先记录一次实测高度，提升后续展开/滚出视口时的占位精度
    if (!turnEl.style.getPropertyValue('--gp-turn-h')) {
      const h = turnEl.offsetHeight;
      if (h > 80) turnEl.style.setProperty('--gp-turn-h', `${h}px`);
    }
    turnEl.classList.add('gp-collapsed');
    setChildrenCollapsed(turnEl, true);
    state.isCollapsed = true;
    state.pinned = 'collapsed';
    const freshPreview = getTurnPreview(turnEl);
    state.previewText = freshPreview;
    turnStateMap.set(turnEl, state);

    const bar = turnEl.querySelector(':scope > .gp-turn-bar');
    if (bar) {
      updateTurnBarUI(bar, state.idx + 1, true, freshPreview, false);
    }
    updateFabAndStats();
  }

  function ensureTurnBar(turnEl) {
    let bar = turnEl.querySelector(':scope > .gp-turn-bar');
    if (bar) return bar;

    bar = document.createElement('button');
    bar.type = 'button';
    bar.className = 'gp-turn-bar';
    bar.setAttribute('aria-expanded', 'false');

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
      if (turnEl.classList.contains('gp-collapsed')) {
        expandSingleTurn(turnEl, false);
      } else {
        collapseSingleTurn(turnEl);
      }
    });

    turnEl.prepend(bar);
    return bar;
  }

  function updateTurnBarUI(bar, index1Based, isCollapsed, previewText, fromSearch) {
    const badge = bar.querySelector('.gp-turn-badge');
    const preview = bar.querySelector('.gp-turn-preview');
    const action = bar.querySelector('.gp-turn-action');

    const targetExpanded = isCollapsed ? 'false' : 'true';
    if (bar.getAttribute('aria-expanded') !== targetExpanded) {
      bar.setAttribute('aria-expanded', targetExpanded);
    }

    if (isCollapsed) {
      const nextBadge = `▸ 第 ${index1Based} 轮`;
      if (badge.textContent !== nextBadge) badge.textContent = nextBadge;
      if (preview.textContent !== previewText) preview.textContent = previewText;
      if (preview.style.display !== '') preview.style.display = '';
      if (action.textContent !== '点击展开') action.textContent = '点击展开';
    } else {
      const nextBadge = fromSearch
        ? `▾ 第 ${index1Based} 轮（查找自动展开）`
        : `▾ 第 ${index1Based} 轮已展开`;
      if (badge.textContent !== nextBadge) badge.textContent = nextBadge;
      if (preview.style.display !== 'none') preview.style.display = 'none';
      if (action.textContent !== '点击收起') action.textContent = '点击收起';
    }
  }

  function processTurns(options = {}) {
    const t0 = performance.now();
    const { resetPins = false } = options;

    const turns = Array.from(document.querySelectorAll(SELECTORS.turn));
    const total = turns.length;
    const lastIdx = total - 1;
    const effectiveAutoCollapse = cfg.autoCollapse && !sessionExpandedAll;
    const cutoff = effectiveAutoCollapse ? Math.max(0, total - cfg.keepRecent) : 0;

    // 读阶段：先批量记录将要离开最新状态但尚未缓存高度的轮次（避免读写交错重排）
    const measuredHeights = [];
    for (let idx = 0; idx < total; idx++) {
      const turnEl = turns[idx];
      const prev = turnStateMap.get(turnEl);
      const willBeNonLast = idx !== lastIdx;
      if (
        willBeNonLast &&
        (!prev || prev.isLast) &&
        !turnEl.classList.contains('gp-collapsed') &&
        !turnEl.style.getPropertyValue('--gp-turn-h')
      ) {
        const h = turnEl.offsetHeight;
        if (h > 80) measuredHeights.push([turnEl, h]);
      }
    }

    // 写阶段 1：写入实测高度变量
    for (let i = 0; i < measuredHeights.length; i++) {
      measuredHeights[i][0].style.setProperty('--gp-turn-h', `${measuredHeights[i][1]}px`);
    }

    // 写阶段 2：增量同步每轮状态，未发生变化的旧轮次 0 DOM 写入
    let collapsedCount = 0;

    for (let idx = 0; idx < total; idx++) {
      const turnEl = turns[idx];
      const prev = turnStateMap.get(turnEl);
      const isLast = idx === lastIdx;
      const isOlder = effectiveAutoCollapse && idx < cutoff;
      const pinned = resetPins ? null : prev ? prev.pinned : null;
      const isCollapsed = isOlder && pinned !== 'expanded';

      if (isCollapsed) collapsedCount++;

      // 快速路径：状态完全一致，跳过全部 DOM 读写
      if (
        prev &&
        prev.idx === idx &&
        prev.isLast === isLast &&
        prev.isOlder === isOlder &&
        prev.isCollapsed === isCollapsed &&
        prev.pinned === pinned
      ) {
        continue;
      }

      // 1. 维护精准的最后一轮标记
      if (!prev || prev.isLast !== isLast) {
        turnEl.classList.toggle('gp-last-turn', isLast);
      }

      // 2. 维护早期轮次标记与折叠状态
      let previewText = prev ? prev.previewText : '';
      if (isOlder) {
        ensureBeforeMatchListener(turnEl);
        if (!prev || !prev.isOlder) {
          turnEl.classList.add('gp-older');
        }
        if (!prev || prev.isCollapsed !== isCollapsed) {
          turnEl.classList.toggle('gp-collapsed', isCollapsed);
          setChildrenCollapsed(turnEl, isCollapsed);
        }
        // 仅在首次折叠或提问变更时刷新摘要（避免脏缓存，也避免重复扫描）
        if (isCollapsed && (!prev || !prev.isCollapsed || !previewText)) {
          previewText = getTurnPreview(turnEl);
        }
        const bar = ensureTurnBar(turnEl);
        updateTurnBarUI(bar, idx + 1, isCollapsed, previewText, false);
      } else if (prev && prev.isOlder) {
        turnEl.classList.remove('gp-older', 'gp-collapsed');
        setChildrenCollapsed(turnEl, false);
      }

      turnStateMap.set(turnEl, {
        idx,
        isLast,
        isOlder,
        isCollapsed,
        pinned: isOlder ? pinned : null,
        previewText,
      });
    }

    lastProcessMs = performance.now() - t0;
    updateFabAndStats(total, collapsedCount);
  }

  function expandAllTurns() {
    sessionExpandedAll = true;
    processTurns({ resetPins: true });
  }

  function collapseOlderTurns() {
    sessionExpandedAll = false;
    if (!cfg.autoCollapse) {
      cfg.autoCollapse = true;
      cfg.mode = detectPresetMode();
      saveConfig();
      syncPanelUI();
    }
    processTurns({ resetPins: true });
  }

  function scheduleProcess() {
    if (scheduleTimer) clearTimeout(scheduleTimer);
    scheduleTimer = setTimeout(() => {
      scheduleTimer = null;
      processTurns();
    }, 200);
  }

  function attachObserversIfNeeded() {
    bindScrollFreezers();

    const firstTurn = document.querySelector(SELECTORS.turn);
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
      // 仅监听直接子节点增减，AI 流式输出文本期间 0 回调
      parentObserver = new MutationObserver(() => {
        scheduleProcess();
      });
      parentObserver.observe(containerParent, { childList: true, subtree: false });
      processTurns();
    } else {
      updateFabAndStats(0, 0);
    }
  }

  function updateFabAndStats(knownTotal, knownCollapsed) {
    if (!ui.fabBtn) return;

    const total =
      typeof knownTotal === 'number'
        ? knownTotal
        : document.querySelectorAll(SELECTORS.turn).length;
    const collapsed =
      typeof knownCollapsed === 'number'
        ? knownCollapsed
        : document.querySelectorAll(`${SELECTORS.turn}.gp-collapsed`).length;

    let fabText;
    if (total === 0) {
      fabText = '⚡ 防卡顿 v2.1';
    } else if (sessionExpandedAll) {
      fabText = `⚡ 全展开 (${total} 轮)`;
    } else if (collapsed > 0) {
      fabText = `⚡ 已折叠 ${collapsed}/${total} 轮`;
    } else {
      fabText = `⚡ ${total} 轮`;
    }
    if (ui.fabBtn.textContent !== fabText) {
      ui.fabBtn.textContent = fabText;
    }

    if (panelOpen && ui.statsEl) {
      const domCount = document.querySelectorAll('*').length;
      const sidenavItems = document.querySelectorAll(SELECTORS.sidenavItem).length;
      const codeBlocks = document.querySelectorAll(SELECTORS.codeBlock).length;
      const katexCount = document.querySelectorAll(SELECTORS.katex).length;
      const searchHint = SUPPORTS_UNTIL_FOUND ? '支持 Ctrl+F 自动展开' : '降级隐藏模式';
      ui.statsEl.textContent =
        `对话：${total} 轮（已折叠 ${collapsed} 轮）| ${searchHint}\n` +
        `左侧会话：${sidenavItems} 条 | 总 DOM：${domCount.toLocaleString()}\n` +
        `公式：${katexCount} | 代码块：${codeBlocks} | 上次处理：${lastProcessMs.toFixed(1)} ms`;

      // 兼容性诊断
      if (ui.diagEl) {
        const warnings = [];
        const isChatDetailUrl = /\/app\/[a-zA-Z0-9_-]+/.test(location.pathname);
        if (isChatDetailUrl && total === 0) {
          warnings.push('未检测到对话容器（页面加载中或选择器已变化）');
        }
        if (!document.querySelector(SELECTORS.sidenav)) {
          warnings.push('未检测到左侧栏节点（可能处于窄屏或已改版）');
        }
        if (warnings.length > 0) {
          ui.diagEl.textContent = `⚠ 兼容性提示：${warnings.join('；')}`;
          ui.diagEl.style.display = 'block';
        } else {
          ui.diagEl.style.display = 'none';
        }
      }
    }
  }

  function syncPanelUI() {
    if (!ui.panelEl) return;
    if (ui.modeSelect) ui.modeSelect.value = cfg.mode || detectPresetMode();
    if (ui.chkSidenav) ui.chkSidenav.checked = !!cfg.optimizeSidenav;
    if (ui.chkSidenavFreeze) ui.chkSidenavFreeze.checked = !!cfg.freezeSidenavHoverOnScroll;
    if (ui.chkCV) ui.chkCV.checked = !!cfg.enableContentVisibility;
    if (ui.chkMath) ui.chkMath.checked = !!cfg.hideKatexMathml;
    if (ui.chkFx) ui.chkFx.checked = !!cfg.disableHeavyFx;
    if (ui.chkCollapse) ui.chkCollapse.checked = !!cfg.autoCollapse;
    if (ui.keepSelect) ui.keepSelect.value = String(cfg.keepRecent);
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
    return { row: label, input };
  }

  function onOptionChanged() {
    cfg.mode = detectPresetMode();
    saveConfig();
    applyRootClasses();
    syncPanelUI();
  }

  function createUI() {
    if (document.getElementById('gp-fab')) return;

    const fabBtn = document.createElement('button');
    fabBtn.id = 'gp-fab';
    fabBtn.type = 'button';
    fabBtn.textContent = '⚡ 防卡顿 v2.1';
    fabBtn.addEventListener('click', () => {
      panelOpen = !panelOpen;
      panelEl.classList.toggle('gp-open', panelOpen);
      if (panelOpen) {
        syncPanelUI();
        updateFabAndStats();
      }
    });

    const panelEl = document.createElement('div');
    panelEl.id = 'gp-panel';

    const title = document.createElement('div');
    title.className = 'gp-panel-title';
    const titleSpan = document.createElement('span');
    titleSpan.textContent = 'Gemini 防卡顿优化 v2.1';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'gp-close-btn';
    closeBtn.setAttribute('aria-label', '关闭面板');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => {
      panelOpen = false;
      panelEl.classList.remove('gp-open');
    });
    title.appendChild(titleSpan);
    title.appendChild(closeBtn);

    const statsEl = document.createElement('div');
    statsEl.className = 'gp-stats';
    statsEl.textContent = '统计加载中…';

    const diagEl = document.createElement('div');
    diagEl.className = 'gp-diag';

    // 预设模式选择
    const rowMode = document.createElement('label');
    rowMode.className = 'gp-row';
    const modeSpan = document.createElement('span');
    modeSpan.textContent = '优化预设模式';
    const modeSelect = document.createElement('select');
    [
      ['compat', '兼容模式（不折叠）'],
      ['balanced', '均衡模式（推荐）'],
      ['extreme', '极限模式（更激进）'],
      ['custom', '自定义'],
    ].forEach(([val, text]) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = text;
      modeSelect.appendChild(opt);
    });
    modeSelect.addEventListener('change', () => {
      if (PRESETS[modeSelect.value]) {
        applyPreset(modeSelect.value);
      }
    });
    rowMode.appendChild(modeSpan);
    rowMode.appendChild(modeSelect);

    const sidenavToggle = createToggleRow(
      '左侧会话栏加速 (防 Hover 重排)',
      cfg.optimizeSidenav,
      (val) => {
        cfg.optimizeSidenav = val;
        onOptionChanged();
      }
    );

    const sidenavFreezeToggle = createToggleRow(
      '侧边栏滚动时冻结指针 (极限)',
      cfg.freezeSidenavHoverOnScroll,
      (val) => {
        cfg.freezeSidenavHoverOnScroll = val;
        onOptionChanged();
      }
    );

    const cvToggle = createToggleRow(
      '主对话区隔离 (含代码块/公式)',
      cfg.enableContentVisibility,
      (val) => {
        cfg.enableContentVisibility = val;
        onOptionChanged();
      }
    );

    const fxToggle = createToggleRow(
      '禁用大面积模糊与玻璃滤镜',
      cfg.disableHeavyFx,
      (val) => {
        cfg.disableHeavyFx = val;
        onOptionChanged();
      }
    );

    const mathToggle = createToggleRow(
      '跳过隐藏公式 MathML (激进)',
      cfg.hideKatexMathml,
      (val) => {
        cfg.hideKatexMathml = val;
        onOptionChanged();
      }
    );

    const collapseToggle = createToggleRow(
      '自动折叠早期历史轮次',
      cfg.autoCollapse,
      (val) => {
        cfg.autoCollapse = val;
        sessionExpandedAll = false;
        onOptionChanged();
        processTurns({ resetPins: true });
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
      keepSelect.appendChild(opt);
    });
    keepSelect.addEventListener('change', () => {
      cfg.keepRecent = Number(keepSelect.value) || 6;
      sessionExpandedAll = false;
      onOptionChanged();
      processTurns({ resetPins: true });
    });
    rowKeep.appendChild(keepSpan);
    rowKeep.appendChild(keepSelect);

    const btnGroup = document.createElement('div');
    btnGroup.className = 'gp-btn-group';

    const btnFold = document.createElement('button');
    btnFold.className = 'gp-btn';
    btnFold.type = 'button';
    btnFold.textContent = '收起早期轮次';
    btnFold.addEventListener('click', collapseOlderTurns);

    const btnExpand = document.createElement('button');
    btnExpand.className = 'gp-btn';
    btnExpand.type = 'button';
    btnExpand.textContent = '本会话全展开';
    btnExpand.addEventListener('click', expandAllTurns);

    btnGroup.appendChild(btnFold);
    btnGroup.appendChild(btnExpand);

    panelEl.appendChild(title);
    panelEl.appendChild(statsEl);
    panelEl.appendChild(diagEl);
    panelEl.appendChild(rowMode);
    panelEl.appendChild(sidenavToggle.row);
    panelEl.appendChild(sidenavFreezeToggle.row);
    panelEl.appendChild(cvToggle.row);
    panelEl.appendChild(fxToggle.row);
    panelEl.appendChild(mathToggle.row);
    panelEl.appendChild(collapseToggle.row);
    panelEl.appendChild(rowKeep);
    panelEl.appendChild(btnGroup);

    document.body.appendChild(fabBtn);
    document.body.appendChild(panelEl);

    ui.fabBtn = fabBtn;
    ui.panelEl = panelEl;
    ui.statsEl = statsEl;
    ui.diagEl = diagEl;
    ui.modeSelect = modeSelect;
    ui.chkSidenav = sidenavToggle.input;
    ui.chkSidenavFreeze = sidenavFreezeToggle.input;
    ui.chkCV = cvToggle.input;
    ui.chkMath = mathToggle.input;
    ui.chkFx = fxToggle.input;
    ui.chkCollapse = collapseToggle.input;
    ui.keepSelect = keepSelect;

    syncPanelUI();
  }

  function handleRouteChange() {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    sessionExpandedAll = false;
    containerParent = null;
    setTimeout(() => {
      attachObserversIfNeeded();
    }, 150);
  }

  function hookHistoryNavigation() {
    const origPush = history.pushState;
    const origReplace = history.replaceState;
    if (typeof origPush === 'function') {
      history.pushState = function (...args) {
        const ret = origPush.apply(this, args);
        handleRouteChange();
        return ret;
      };
    }
    if (typeof origReplace === 'function') {
      history.replaceState = function (...args) {
        const ret = origReplace.apply(this, args);
        handleRouteChange();
        return ret;
      };
    }
    window.addEventListener('popstate', handleRouteChange);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        handleRouteChange();
        attachObserversIfNeeded();
      }
    });
  }

  function init() {
    injectStyles();
    applyRootClasses();
    createUI();
    hookHistoryNavigation();
    attachObserversIfNeeded();

    // 低频兜底检查（3.5s），页面在后台时完全暂停，仅做 O(1) 连接状态确认
    setInterval(() => {
      if (document.hidden) return;
      if (location.href !== lastUrl) {
        handleRouteChange();
      }
      if (!document.getElementById('gp-fab')) {
        createUI();
      }
      if (!containerParent || !containerParent.isConnected) {
        attachObserversIfNeeded();
      } else {
        bindScrollFreezers();
      }
    }, 3500);
  }

  init();
})();
