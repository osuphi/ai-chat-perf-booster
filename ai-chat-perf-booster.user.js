// ==UserScript==
// @name         AI 网页版长对话防卡顿优化器（Gemini & ChatGPT）
// @name:en      AI Chat Web Performance Booster (Gemini & ChatGPT)
// @namespace    https://github.com/osuphi/ai-chat-perf-booster
// @version      3.2.2
// @description  深度优化 Gemini 与 ChatGPT 网页版长对话、数学公式及侧边栏滚动卡顿：Gemini 增量零冗余轮次虚拟化与侧边栏防重排；ChatGPT 拦截 OpenAI currentCSSZoom 强制重排与 KaTeX 警告风暴、移除滚动区模糊与 ScrollTimeline 动画、支持 Ctrl+F 自动展开的超长回复折叠（hidden="until-found"）及三档优化预设
// @description:en Fix Gemini & ChatGPT web lag in long conversations, heavy KaTeX math threads, and sidebar scrolling with currentCSSZoom reflow guard, KaTeX warning storm suppression, compositor-friendly scrolling, Ctrl+F searchable folding (hidden="until-found"), and preset modes.
// @author       osuphi
// @license      MIT
// @match        https://gemini.google.com/*
// @match        https://chatgpt.com/*
// @match        https://chat.openai.com/*
// @homepageURL  https://github.com/osuphi/ai-chat-perf-booster
// @supportURL   https://github.com/osuphi/ai-chat-perf-booster/issues
// @downloadURL  https://raw.githubusercontent.com/osuphi/ai-chat-perf-booster/main/ai-chat-perf-booster.user.js
// @updateURL    https://raw.githubusercontent.com/osuphi/ai-chat-perf-booster/main/ai-chat-perf-booster.user.js
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  const pageWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  if (pageWin.__aiPerfBoosterInstalled) return;
  pageWin.__aiPerfBoosterInstalled = true;

  const HOST_STR = String(
    (typeof location !== 'undefined' && (location.hostname || location.href)) || ''
  );
  const IS_CHATGPT = /(?:^|\.|\/\/)(?:chatgpt\.com|chat\.openai\.com)(?:\/|$|:)/i.test(HOST_STR);
  const SITE = IS_CHATGPT ? 'chatgpt' : 'gemini';

  const STORAGE_KEY = IS_CHATGPT ? 'chatgpt_perf_booster_cfg_v4' : 'gemini_perf_booster_cfg_v2';

  // 集中管理各站点选择器，便于前端改版时快速适配与诊断
  const GEMINI_SELECTORS = {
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

  const CHATGPT_SELECTORS = {
    sidenav: 'nav',
    sidenavItem: 'nav a',
    mainScroller: '.thread-scroll-container',
    fallbackMainScroller: 'main',
    dilResponse: '[data-dil-response]',
    classicMarkdown:
      '.markdown.prose, [data-markdown-text-style] .markdown, article[data-testid^="conversation-turn"] .markdown',
    virtualTurn: '[data-virtualized-turn]',
    codeBlock: 'pre',
    katex: '.katex',
  };

  const PRESETS = IS_CHATGPT
    ? {
        compat: {
          optimizeSidenav: true,
          freezeSidenavHoverOnScroll: true, // ChatGPT 下表示拦截 currentCSSZoom 强制重排
          enableContentVisibility: false, // ChatGPT 默认关闭逐块 content-visibility，避免滚动解锁触发 518617.js ResizeObserver 掉帧
          autoCollapse: false,
          keepRecent: 60, // ChatGPT 下表示超长回复折叠阈值（块数）
          hideKatexMathml: false,
          disableHeavyFx: true,
          suppressKatexWarn: true,
          blockTelemetry: true,
        },
        balanced: {
          optimizeSidenav: true,
          freezeSidenavHoverOnScroll: true,
          enableContentVisibility: false,
          autoCollapse: true,
          keepRecent: 60,
          hideKatexMathml: false,
          disableHeavyFx: true,
          suppressKatexWarn: true,
          blockTelemetry: true,
        },
        extreme: {
          optimizeSidenav: true,
          freezeSidenavHoverOnScroll: true,
          enableContentVisibility: false,
          autoCollapse: true,
          keepRecent: 36,
          hideKatexMathml: true,
          disableHeavyFx: true,
          suppressKatexWarn: true,
          blockTelemetry: true,
        },
      }
    : {
        compat: {
          optimizeSidenav: true,
          freezeSidenavHoverOnScroll: false,
          enableContentVisibility: true,
          autoCollapse: false,
          keepRecent: 10,
          hideKatexMathml: false,
          disableHeavyFx: false,
          suppressKatexWarn: true,
          blockTelemetry: false,
        },
        balanced: {
          optimizeSidenav: true,
          freezeSidenavHoverOnScroll: false,
          enableContentVisibility: true,
          autoCollapse: true,
          keepRecent: 6,
          hideKatexMathml: false,
          disableHeavyFx: true,
          suppressKatexWarn: true,
          blockTelemetry: false,
        },
        extreme: {
          optimizeSidenav: true,
          freezeSidenavHoverOnScroll: true,
          enableContentVisibility: true,
          autoCollapse: true,
          keepRecent: 4,
          hideKatexMathml: true,
          disableHeavyFx: true,
          suppressKatexWarn: true,
          blockTelemetry: false,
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
  let chatgptScrollObserver = null;
  let chatgptObservedRoot = null;
  let scheduleTimer = null;
  let lastUrl = location.href;
  let panelOpen = false;
  let sessionExpandedAll = false;
  let lastProcessMs = 0;
  let styleInjected = false;

  const runtimeStats = {
    suppressedWarns: 0,
    blockedTelemetry: 0,
    guardedZoomReads: 0,
  };

  const boundScrollers = new WeakSet();
  const boundBeforeMatch = new WeakSet();
  const collapsedTurnObservers = new WeakMap();
  const turnStateMap = new WeakMap();
  const cgResponseStateMap = new WeakMap();

  let sidenavScrollTimer = null;
  let mainScrollTimer = null;

  // UI 引用（用于保持设置与控件严格同步）
  const ui = {
    fabBtn: null,
    panelEl: null,
    statsEl: null,
    diagEl: null,
    benchResEl: null,
    modeSelect: null,
    chkSidenav: null,
    chkSidenavFreeze: null,
    chkCV: null,
    chkMath: null,
    chkFx: null,
    chkWarn: null,
    chkTelemetry: null,
    chkCollapse: null,
    keepSelect: null,
  };

  function loadConfig() {
    try {
      const raw =
        localStorage.getItem(STORAGE_KEY) ||
        (!IS_CHATGPT ? localStorage.getItem('gemini_perf_booster_cfg_v1') : null);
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
    processCurrentSite({ resetPins: true });
    if (IS_CHATGPT) syncChatGptObserver();
  }

  // =========================================================================
  // 0. document-start 主世界拦截
  //    - KaTeX [unicodeTextInMathMode] 控制台警告风暴拦截
  //    - ChatGPT /ces/v1/telemetry/intake 失败重试短路
  //    - ChatGPT Element.prototype.currentCSSZoom 强制重排防护
  // =========================================================================
  function installEarlyMainHooks() {
    const pageConsole = pageWin && pageWin.console;
    if (pageConsole && typeof pageConsole.warn === 'function' && !pageConsole.__gpWarnHooked) {
      const origWarn = pageConsole.warn;
      pageConsole.__gpWarnHooked = true;
      pageConsole.warn = function (...args) {
        if (cfg.suppressKatexWarn && args.length > 0) {
          const first = args[0];
          if (
            typeof first === 'string' &&
            (first.includes('unicodeTextInMathMode') ||
              first.includes('LaTeX-incompatible input and strict mode'))
          ) {
            runtimeStats.suppressedWarns++;
            return;
          }
        }
        return origWarn.apply(this, args);
      };
    }

    if (!IS_CHATGPT) return;

    // 防护 OpenAI 652047.js 中 MutationObserver 监听全部祖先 class/style 并读取 O.currentCSSZoom
    // 导致的同步全页样式重算（实测可引发 6,900+ ms 强制重排）
    const PageElement = pageWin && pageWin.Element;
    if (PageElement && PageElement.prototype && !PageElement.prototype.__gpZoomHooked) {
      const desc = Object.getOwnPropertyDescriptor(PageElement.prototype, 'currentCSSZoom');
      if (desc && desc.configurable && typeof desc.get === 'function') {
        const origGet = desc.get;
        PageElement.prototype.__gpZoomHooked = true;
        Object.defineProperty(PageElement.prototype, 'currentCSSZoom', {
          configurable: true,
          enumerable: desc.enumerable,
          get() {
            if (cfg.freezeSidenavHoverOnScroll) {
              runtimeStats.guardedZoomReads++;
              return 1;
            }
            return origGet.call(this);
          },
        });
      }
    }

    const isTelemetryUrl = (url) =>
      typeof url === 'string' && url.includes('/ces/v1/telemetry/intake');

    if (typeof pageWin.fetch === 'function' && !pageWin.__gpFetchHooked) {
      const origFetch = pageWin.fetch;
      pageWin.__gpFetchHooked = true;
      pageWin.fetch = function (input) {
        if (cfg.blockTelemetry) {
          const url = typeof input === 'string' ? input : input && input.url;
          if (isTelemetryUrl(url) && typeof pageWin.Response === 'function') {
            runtimeStats.blockedTelemetry++;
            return Promise.resolve(
              new pageWin.Response(null, { status: 204, statusText: 'No Content' })
            );
          }
        }
        return origFetch.apply(this, arguments);
      };
    }

    if (
      pageWin.navigator &&
      typeof pageWin.navigator.sendBeacon === 'function' &&
      !pageWin.navigator.__gpBeaconHooked
    ) {
      const origSendBeacon = pageWin.navigator.sendBeacon;
      pageWin.navigator.__gpBeaconHooked = true;
      pageWin.navigator.sendBeacon = function (url, data) {
        if (cfg.blockTelemetry && isTelemetryUrl(url)) {
          runtimeStats.blockedTelemetry++;
          return true;
        }
        return origSendBeacon.call(this, url, data);
      };
    }
  }

  function addStyle(css) {
    if (typeof GM_addStyle === 'function') {
      GM_addStyle(css);
    } else {
      const style = document.createElement('style');
      style.id = 'gp-booster-style';
      style.textContent = css;
      (document.head || document.documentElement).appendChild(style);
    }
  }

  function injectStyles() {
    if (styleInjected) return;
    styleInjected = true;

    const sharedUiCss = `
      /* ================= 共用：折叠栏与右下角零负担控制胶囊 ================= */
      .gp-turn-bar {
        display: none;
        align-items: center;
        gap: 8px;
        width: 100%;
        box-sizing: border-box;
        margin: 8px 0;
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
        content-visibility: visible !important;
        contain: layout style !important;
      }
      .gp-turn-bar:hover {
        background: rgba(128, 128, 128, 0.18);
      }
      .gp-turn-bar:focus-visible {
        outline: 2px solid #8ab4f8;
        outline-offset: 2px;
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

      #gp-fab {
        position: fixed !important;
        right: 18px !important;
        bottom: 18px !important;
        z-index: 99999 !important;
        padding: 6px 12px !important;
        border-radius: 999px !important;
        border: 1px solid rgba(128, 128, 128, 0.38) !important;
        background: #1e1f22 !important;
        color: #f1f3f4 !important;
        font-size: 12px !important;
        line-height: 1.3 !important;
        font-family: system-ui, -apple-system, sans-serif !important;
        cursor: pointer !important;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.28) !important;
        user-select: none !important;
      }
      #gp-fab:hover {
        background: #2b2d31 !important;
      }

      #gp-panel {
        position: fixed !important;
        right: 18px !important;
        bottom: 54px !important;
        z-index: 99999 !important;
        width: 326px !important;
        max-height: calc(100vh - 80px) !important;
        overflow-y: auto !important;
        padding: 14px !important;
        border-radius: 14px !important;
        border: 1px solid rgba(128, 128, 128, 0.35) !important;
        background: #1a1b1e !important;
        color: #f1f3f4 !important;
        font-size: 13px !important;
        line-height: 1.4 !important;
        font-family: system-ui, -apple-system, sans-serif !important;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42) !important;
        display: none !important;
        flex-direction: column !important;
        gap: 9px !important;
        box-sizing: border-box !important;
      }
      #gp-panel.gp-open {
        display: flex !important;
      }
      #gp-panel * {
        box-sizing: border-box !important;
      }
      .gp-panel-title {
        font-weight: 600 !important;
        font-size: 14px !important;
        display: flex !important;
        justify-content: space-between !important;
        align-items: center !important;
      }
      .gp-close-btn {
        background: none !important;
        border: none !important;
        color: #f1f3f4 !important;
        font-size: 14px !important;
        cursor: pointer !important;
        padding: 2px 6px !important;
        border-radius: 6px !important;
      }
      .gp-close-btn:hover {
        background: rgba(255, 255, 255, 0.12) !important;
      }
      .gp-stats {
        font-size: 12px !important;
        color: #b8bec6 !important;
        background: rgba(255, 255, 255, 0.06) !important;
        padding: 7px 9px !important;
        border-radius: 8px !important;
        line-height: 1.5 !important;
        white-space: pre-line !important;
      }
      .gp-bench-row {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 8px !important;
        background: rgba(255, 255, 255, 0.05) !important;
        padding: 6px 9px !important;
        border-radius: 8px !important;
      }
      .gp-bench-btn {
        padding: 4px 10px !important;
        border-radius: 6px !important;
        border: 1px solid rgba(96, 165, 250, 0.45) !important;
        background: rgba(37, 99, 235, 0.32) !important;
        color: #e0f2fe !important;
        font-size: 12px !important;
        cursor: pointer !important;
      }
      .gp-bench-btn:hover {
        background: rgba(37, 99, 235, 0.48) !important;
      }
      .gp-bench-res {
        font-size: 12px !important;
        font-weight: 600 !important;
        color: #93c5fd !important;
      }
      .gp-diag {
        display: none;
        font-size: 11px !important;
        color: #f6c177 !important;
        background: rgba(246, 193, 119, 0.12) !important;
        border: 1px solid rgba(246, 193, 119, 0.3) !important;
        padding: 6px 8px !important;
        border-radius: 8px !important;
        line-height: 1.4 !important;
      }
      .gp-row {
        display: flex !important;
        justify-content: space-between !important;
        align-items: center !important;
        gap: 10px !important;
        cursor: pointer !important;
        min-height: 24px !important;
      }
      .gp-row select {
        background: #2c2e33 !important;
        color: #f1f3f4 !important;
        border: 1px solid rgba(255, 255, 255, 0.22) !important;
        border-radius: 6px !important;
        padding: 3px 8px !important;
        font-size: 12px !important;
        appearance: auto !important;
      }

      /* 抗 Tailwind Preflight 重置的自定义可视化滑动开关（解决 ChatGPT 页面复选框 0x0 不可见问题） */
      .gp-switch {
        position: relative !important;
        display: inline-flex !important;
        align-items: center !important;
        width: 36px !important;
        height: 20px !important;
        flex-shrink: 0 !important;
        cursor: pointer !important;
      }
      .gp-switch-input {
        position: absolute !important;
        inset: 0 !important;
        width: 36px !important;
        height: 20px !important;
        margin: 0 !important;
        opacity: 0 !important;
        cursor: pointer !important;
        z-index: 2 !important;
      }
      .gp-switch-track {
        position: relative !important;
        display: block !important;
        width: 36px !important;
        height: 20px !important;
        border-radius: 999px !important;
        background: #3f434d !important;
        border: 1px solid rgba(255, 255, 255, 0.18) !important;
        transition: background-color 0.15s ease !important;
      }
      .gp-switch-track::after {
        content: "" !important;
        position: absolute !important;
        top: 2px !important;
        left: 2px !important;
        width: 14px !important;
        height: 14px !important;
        border-radius: 50% !important;
        background: #ffffff !important;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35) !important;
        transition: transform 0.15s ease !important;
      }
      .gp-switch-input:checked + .gp-switch-track {
        background: #10b981 !important;
        border-color: #34d399 !important;
      }
      .gp-switch-input:checked + .gp-switch-track::after {
        transform: translateX(16px) !important;
      }
      .gp-switch-input:focus-visible + .gp-switch-track {
        outline: 2px solid #8ab4f8 !important;
        outline-offset: 2px !important;
      }

      .gp-btn-group {
        display: flex !important;
        gap: 8px !important;
        margin-top: 2px !important;
      }
      .gp-btn {
        flex: 1 !important;
        padding: 6px 8px !important;
        border-radius: 8px !important;
        border: 1px solid rgba(255, 255, 255, 0.18) !important;
        background: rgba(255, 255, 255, 0.08) !important;
        color: #f1f3f4 !important;
        font-size: 12px !important;
        cursor: pointer !important;
      }
      .gp-btn:hover {
        background: rgba(255, 255, 255, 0.16) !important;
      }
    `;

    if (IS_CHATGPT) {
      // 重要：ChatGPT 中绝不在滚动时动态增删祖先 class 或写入行内 style，
      // 避免触发 OpenAI 652047.js / 204932.js 的祖先 MutationObserver 导致每帧 500ms 强制重排！
      // 完全依赖浏览器原生 C++ 的 `content-visibility: auto` + `contain-intrinsic-block-size: auto <est>`。
      addStyle(`
        /* ================= ChatGPT 1. 纯 CSS 零重排块级虚拟渲染 ================= */
        html.gp-opt-cv [data-dil-response] > *:not(.gp-turn-bar),
        html.gp-opt-cv [data-markdown-text-style] .markdown > *:not(.gp-turn-bar),
        html.gp-opt-cv .markdown.prose > *:not(.gp-turn-bar),
        html.gp-opt-cv article[data-testid^="conversation-turn"] .markdown > *:not(.gp-turn-bar) {
          content-visibility: auto !important;
          contain-intrinsic-block-size: auto 72px !important;
        }
        html.gp-opt-cv [data-dil-response] > h1,
        html.gp-opt-cv [data-dil-response] > h2,
        html.gp-opt-cv [data-dil-response] > h3,
        html.gp-opt-cv [data-dil-response] > h4,
        html.gp-opt-cv .markdown > h1,
        html.gp-opt-cv .markdown > h2,
        html.gp-opt-cv .markdown > h3 {
          contain-intrinsic-block-size: auto 38px !important;
        }
        html.gp-opt-cv [data-dil-response] > hr,
        html.gp-opt-cv .markdown > hr {
          contain-intrinsic-block-size: auto 24px !important;
        }
        html.gp-opt-cv [data-dil-response] > pre,
        html.gp-opt-cv [data-dil-response] > table,
        html.gp-opt-cv [data-dil-response] > blockquote,
        html.gp-opt-cv .markdown > pre,
        html.gp-opt-cv .markdown > table {
          contain-intrinsic-block-size: auto 180px !important;
        }

        /* ================= ChatGPT 2. 侧边栏会话屏外隔离 ================= */
        html.gp-opt-sidenav nav a {
          content-visibility: auto !important;
          contain-intrinsic-block-size: auto 36px !important;
          contain: layout style !important;
        }

        /* ================= ChatGPT 3. 可选跳过 KaTeX 隐藏 MathML ================= */
        html.gp-opt-mathml .katex-mathml {
          display: none !important;
        }

        /* ================= ChatGPT 4. 精简高开销模糊滤镜、ScrollTimeline 动画与平滑滚动 ================= */
        html.gp-opt-fx [data-dil-response] *,
        html.gp-opt-fx [data-virtualized-turn] * {
          scroll-behavior: auto !important;
        }
        html.gp-opt-fx .thread-scroll-container *,
        html.gp-opt-fx [data-thread-scroll-footer],
        html.gp-opt-fx [data-thread-scroll-footer] * {
          backdrop-filter: none !important;
          -webkit-backdrop-filter: none !important;
        }
        html.gp-opt-fx .vertical-scroll-fade-mask,
        html.gp-opt-fx .vertical-scroll-fade-mask-top,
        html.gp-opt-fx .vertical-scroll-fade-mask-bottom,
        html.gp-opt-fx .horizontal-scroll-fade-mask {
          animation: none !important;
          animation-timeline: auto !important;
          mask: none !important;
          -webkit-mask: none !important;
        }
        html.gp-opt-fx .katex-display {
          contain: layout style !important;
        }

        /* ================= ChatGPT 5. 超长回复折叠机制 ================= */
        html.gp-no-until-found [data-gp-cg-hidden="1"] {
          display: none !important;
        }
        [data-dil-response].gp-cg-foldable > .gp-turn-bar,
        .markdown.gp-cg-foldable > .gp-turn-bar {
          display: flex;
        }
        [data-dil-response].gp-cg-foldable:not(.gp-collapsed) > .gp-turn-bar,
        .markdown.gp-cg-foldable:not(.gp-collapsed) > .gp-turn-bar {
          padding: 4px 10px;
          font-size: 12px;
          opacity: 0.78;
        }
        ${sharedUiCss}
      `);
      return;
    }

    // Gemini 样式（完整保留 v2.1.0 全部优化）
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
      html.gp-no-until-found .conversation-container.gp-collapsed > :not(.gp-turn-bar) {
        display: none !important;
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
      ${sharedUiCss}
    `);
  }

  function applyRootClasses() {
    const root = document.documentElement;
    if (!root) return;
    root.classList.toggle('gp-opt-sidenav', !!cfg.optimizeSidenav);
    root.classList.toggle('gp-opt-sidenav-freeze', !!cfg.freezeSidenavHoverOnScroll);
    root.classList.toggle('gp-opt-cv', !!cfg.enableContentVisibility);
    root.classList.toggle('gp-opt-mathml', !!cfg.hideKatexMathml);
    root.classList.toggle('gp-opt-fx', !!cfg.disableHeavyFx);
    root.classList.toggle('gp-no-until-found', !SUPPORTS_UNTIL_FOUND);
  }

  function bindScrollFreezers() {
    // ChatGPT 禁止在滚动时向祖先容器增删 class，避免触发 652047.js 全祖先 MutationObserver 重排！
    if (IS_CHATGPT) return;

    // Gemini 滚动状态标记
    const sidenav = document.querySelector(GEMINI_SELECTORS.sidenav);
    const sidenavScroller = document.querySelector(GEMINI_SELECTORS.sidenavScroller);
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

    const chatWindow = document.querySelector(GEMINI_SELECTORS.chatWindow);
    const mainScroller = document.querySelector(GEMINI_SELECTORS.mainScroller);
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

  // =========================================================================
  // 1. 共用安全折叠引擎（严格 hidden 属性所有权 + Ctrl+F beforematch 自动展开）
  // =========================================================================
  function isManagedTurnChild(node) {
    if (!node || typeof node !== 'object') return false;
    if (typeof node.nodeType === 'number' && node.nodeType !== 1) return false;
    return !!(
      node.classList &&
      typeof node.classList.contains === 'function' &&
      !node.classList.contains('gp-turn-bar') &&
      typeof node.hasAttribute === 'function' &&
      typeof node.getAttribute === 'function' &&
      typeof node.setAttribute === 'function' &&
      typeof node.removeAttribute === 'function' &&
      node.dataset
    );
  }

  function collapseTurnChild(child) {
    if (!isManagedTurnChild(child)) return;
    if (SUPPORTS_UNTIL_FOUND) {
      if (child.hasAttribute('hidden')) return;
      child.dataset.gpHidden = '1';
      child.setAttribute('hidden', 'until-found');
    } else if (IS_CHATGPT) {
      child.dataset.gpHidden = '1';
      child.setAttribute('data-gp-cg-hidden', '1');
    }
  }

  function restoreTurnChild(child) {
    if (!isManagedTurnChild(child)) return;
    if (child.dataset.gpHidden !== '1') return;
    if (SUPPORTS_UNTIL_FOUND) {
      if (child.getAttribute('hidden') === 'until-found') {
        child.removeAttribute('hidden');
      }
    } else if (IS_CHATGPT) {
      child.removeAttribute('data-gp-cg-hidden');
    }
    delete child.dataset.gpHidden;
  }

  function cleanupRemovedTurnNodes(turnEl, records) {
    if (!records || records.length === 0) return;
    for (let i = 0; i < records.length; i++) {
      const removedNodes = records[i] && records[i].removedNodes;
      if (!removedNodes || removedNodes.length === 0) continue;
      for (let j = 0; j < removedNodes.length; j++) {
        const node = removedNodes[j];
        if (!isManagedTurnChild(node)) continue;
        const nextParent = node.parentElement;
        if (nextParent === turnEl) continue;
        if (nextParent && collapsedTurnObservers.has(nextParent)) continue;
        restoreTurnChild(node);
      }
    }
  }

  function stopTurnChildObserver(turnEl, extraRecords = null) {
    const observer = collapsedTurnObservers.get(turnEl);
    let pending = null;
    if (observer) {
      collapsedTurnObservers.delete(turnEl);
      if (typeof observer.takeRecords === 'function') {
        pending = observer.takeRecords();
      }
      observer.disconnect();
    }
    if (extraRecords && extraRecords.length > 0) {
      cleanupRemovedTurnNodes(turnEl, extraRecords);
    }
    if (pending && pending.length > 0) {
      cleanupRemovedTurnNodes(turnEl, pending);
    }
  }

  function ensureTurnChildObserver(turnEl) {
    if (!SUPPORTS_UNTIL_FOUND || typeof MutationObserver !== 'function') return;
    if (collapsedTurnObservers.has(turnEl)) return;

    const observer = new MutationObserver((records) => {
      if (collapsedTurnObservers.get(turnEl) !== observer) return;
      if (!turnEl.classList.contains('gp-collapsed')) {
        stopTurnChildObserver(turnEl, records);
        return;
      }
      if (!records || records.length === 0) return;
      cleanupRemovedTurnNodes(turnEl, records);
      for (let i = 0; i < records.length; i++) {
        const addedNodes = records[i] && records[i].addedNodes;
        if (!addedNodes || addedNodes.length === 0) continue;
        for (let j = 0; j < addedNodes.length; j++) {
          const node = addedNodes[j];
          if (!isManagedTurnChild(node)) continue;
          if (node.parentElement !== turnEl) continue;
          collapseTurnChild(node);
        }
      }
    });

    collapsedTurnObservers.set(turnEl, observer);
    observer.observe(turnEl, { childList: true, subtree: false });
  }

  function setChildrenCollapsed(turnEl, collapsed) {
    if (!SUPPORTS_UNTIL_FOUND) return;
    if (collapsed) {
      const children = turnEl.children;
      for (let i = 0; i < children.length; i++) {
        collapseTurnChild(children[i]);
      }
      ensureTurnChildObserver(turnEl);
    } else {
      stopTurnChildObserver(turnEl);
      const children = turnEl.children;
      for (let i = 0; i < children.length; i++) {
        restoreTurnChild(children[i]);
      }
    }
  }

  // =========================================================================
  // 2. Gemini 轮次增量折叠引擎（完整保留 v2.1.0 零冗余行为）
  // =========================================================================
  function getTurnPreview(turnEl) {
    const q = turnEl.querySelector(GEMINI_SELECTORS.userQuery);
    if (!q) return '历史对话轮次';

    // 优先读取可见的 .query-text-line，避免混入 Gemini 读屏专用的
    // <h5 class="cdk-visually-hidden screen-reader-user-query-label">你说 ...</h5> 导致文本重复
    let raw = '';
    if (typeof q.querySelectorAll === 'function') {
      const lines = Array.from(q.querySelectorAll('.query-text-line'));
      if (lines.length > 0) {
        raw = lines.map((el) => el.textContent || '').join(' ');
      }
    }
    if (!raw) {
      raw = q.textContent || '';
    }
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (!cleaned) return '历史对话轮次';
    return cleaned.length > 42 ? cleaned.slice(0, 42) + '…' : cleaned;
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

  function createBarButton(onClick) {
    const bar = document.createElement('button');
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
    bar.addEventListener('click', onClick);
    return bar;
  }

  function ensureTurnBar(turnEl) {
    let bar = turnEl.querySelector(':scope > .gp-turn-bar');
    if (bar) return bar;
    bar = createBarButton(() => {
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

  function processGeminiTurns(options = {}) {
    const t0 = performance.now();
    const { resetPins = false } = options;

    const turns = Array.from(document.querySelectorAll(GEMINI_SELECTORS.turn));
    const total = turns.length;
    const lastIdx = total - 1;
    const effectiveAutoCollapse = cfg.autoCollapse && !sessionExpandedAll;
    const cutoff = effectiveAutoCollapse ? Math.max(0, total - cfg.keepRecent) : 0;

    // 读阶段：批量记录离开最新状态但尚未缓存高度的轮次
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

    // 写阶段 2：增量同步每轮状态，未变化旧轮次 0 DOM 写入
    let collapsedCount = 0;

    for (let idx = 0; idx < total; idx++) {
      const turnEl = turns[idx];
      const prev = turnStateMap.get(turnEl);
      const isLast = idx === lastIdx;
      const isOlder = effectiveAutoCollapse && idx < cutoff;
      const pinned = resetPins ? null : prev ? prev.pinned : null;
      const isCollapsed = isOlder && pinned !== 'expanded';

      if (isCollapsed) collapsedCount++;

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

      if (!prev || prev.isLast !== isLast) {
        turnEl.classList.toggle('gp-last-turn', isLast);
      }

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

  // =========================================================================
  // 3. ChatGPT 超长回复安全折叠引擎（纯 CSS 零重排虚拟化 + 按需折叠，支持 Ctrl+F）
  // =========================================================================
  const CG_PREVIEW_BLOCKS = 6;

  function getActiveChatGptScrollContainer() {
    const all = Array.from(document.querySelectorAll(CHATGPT_SELECTORS.mainScroller));
    for (let i = 0; i < all.length; i++) {
      if (all[i].scrollHeight > 0 || all[i].clientHeight > 0) return all[i];
    }
    return all[0] || document.querySelector(CHATGPT_SELECTORS.fallbackMainScroller);
  }

  function getChatGptResponseContainers() {
    const sc = getActiveChatGptScrollContainer();
    const root = sc || document;
    const dil = Array.from(root.querySelectorAll(CHATGPT_SELECTORS.dilResponse));
    if (dil.length > 0) return dil;
    return Array.from(root.querySelectorAll(CHATGPT_SELECTORS.classicMarkdown));
  }

  function ensureChatGptBeforeMatch(container) {
    if (!SUPPORTS_UNTIL_FOUND || boundBeforeMatch.has(container)) return;
    boundBeforeMatch.add(container);
    container.addEventListener('beforematch', () => {
      if (!container.classList.contains('gp-collapsed')) return;
      expandChatGptResponse(container, true);
    });
  }

  function setChatGptBlocksCollapsed(container, realChildren, collapsed) {
    for (let j = 0; j < realChildren.length; j++) {
      if (collapsed && j >= CG_PREVIEW_BLOCKS) {
        collapseTurnChild(realChildren[j]);
      } else {
        restoreTurnChild(realChildren[j]);
      }
    }
  }

  function updateChatGptBarUI(bar, totalBlocks, hiddenBlocks, isCollapsed, fromSearch) {
    const badge = bar.querySelector('.gp-turn-badge');
    const preview = bar.querySelector('.gp-turn-preview');
    const action = bar.querySelector('.gp-turn-action');

    const targetExpanded = isCollapsed ? 'false' : 'true';
    if (bar.getAttribute('aria-expanded') !== targetExpanded) {
      bar.setAttribute('aria-expanded', targetExpanded);
    }

    if (isCollapsed) {
      const bText = `▸ 已折叠 ${hiddenBlocks}/${totalBlocks} 个内容块`;
      const pText = SUPPORTS_UNTIL_FOUND ? '支持 Ctrl+F 查找自动展开' : '已折叠以减少样式重算';
      if (badge.textContent !== bText) badge.textContent = bText;
      if (preview.textContent !== pText) preview.textContent = pText;
      if (preview.style.display !== '') preview.style.display = '';
      if (action.textContent !== '展开全文') action.textContent = '展开全文';
    } else {
      const bText = fromSearch
        ? `▾ 超长回复（共 ${totalBlocks} 块 · 查找自动展开）`
        : `▾ 超长回复（共 ${totalBlocks} 块已展开）`;
      if (badge.textContent !== bText) badge.textContent = bText;
      if (preview.style.display !== 'none') preview.style.display = 'none';
      if (action.textContent !== '点击折叠') action.textContent = '点击折叠';
    }
  }

  function ensureChatGptBar(container) {
    let bar = container.querySelector(':scope > .gp-turn-bar');
    if (bar) return bar;
    bar = createBarButton(() => {
      if (container.classList.contains('gp-collapsed')) {
        expandChatGptResponse(container, false);
      } else {
        collapseChatGptResponse(container);
      }
    });
    return bar;
  }

  function expandChatGptResponse(container, fromSearch = false) {
    const realChildren = Array.from(container.children).filter(isManagedTurnChild);
    const state = cgResponseStateMap.get(container) || {};
    container.classList.remove('gp-collapsed');
    setChatGptBlocksCollapsed(container, realChildren, false);
    state.isCollapsed = false;
    state.pinned = 'expanded';
    state.childCount = realChildren.length;
    cgResponseStateMap.set(container, state);

    const bar = ensureChatGptBar(container);
    if (bar.parentElement !== container || container.children[0] !== bar) {
      container.prepend(bar);
    }
    updateChatGptBarUI(bar, realChildren.length, 0, false, fromSearch);
    updateFabAndStats();
  }

  function collapseChatGptResponse(container) {
    const realChildren = Array.from(container.children).filter(isManagedTurnChild);
    const state = cgResponseStateMap.get(container) || {};
    container.classList.add('gp-cg-foldable', 'gp-collapsed');
    ensureChatGptBeforeMatch(container);
    setChatGptBlocksCollapsed(container, realChildren, true);
    state.isCollapsed = true;
    state.pinned = 'collapsed';
    state.childCount = realChildren.length;
    cgResponseStateMap.set(container, state);

    const bar = ensureChatGptBar(container);
    const anchor = realChildren[CG_PREVIEW_BLOCKS];
    if (anchor && typeof container.insertBefore === 'function') {
      if (bar.nextSibling !== anchor) container.insertBefore(bar, anchor);
    } else if (bar.parentElement !== container) {
      container.appendChild(bar);
    }
    const hiddenBlocks = Math.max(0, realChildren.length - CG_PREVIEW_BLOCKS);
    updateChatGptBarUI(bar, realChildren.length, hiddenBlocks, true, false);
    updateFabAndStats();
  }

  function processChatGptResponses(options = {}) {
    const t0 = performance.now();
    const { resetPins = false, forceCollapse = null } = options;

    const containers = getChatGptResponseContainers();
    const threshold = Math.max(12, Number(cfg.keepRecent) || 48);
    const effectiveAutoCollapse = cfg.autoCollapse && !sessionExpandedAll;

    let lastBigIdx = -1;
    for (let i = containers.length - 1; i >= 0; i--) {
      if (containers[i].children.length >= 3) {
        lastBigIdx = i;
        break;
      }
    }

    let totalBlocks = 0;
    let collapsedResponses = 0;
    let hiddenBlocksTotal = 0;

    for (let i = 0; i < containers.length; i++) {
      const container = containers[i];
      const realChildren = Array.from(container.children).filter(isManagedTurnChild);
      const count = realChildren.length;
      totalBlocks += count;

      const isLong = count >= threshold;
      const prev = cgResponseStateMap.get(container);
      let pinned = resetPins ? null : prev ? prev.pinned : null;
      if (forceCollapse === true && isLong) pinned = 'collapsed';
      if (forceCollapse === false && isLong) pinned = 'expanded';

      const shouldCollapse =
        isLong &&
        (pinned === 'collapsed' ||
          (pinned !== 'expanded' && effectiveAutoCollapse && i !== lastBigIdx));

      const showBar = isLong && (shouldCollapse || effectiveAutoCollapse || pinned === 'expanded');

      if (shouldCollapse) {
        collapsedResponses++;
        hiddenBlocksTotal += Math.max(0, count - CG_PREVIEW_BLOCKS);
      }

      if (
        prev &&
        prev.childCount === count &&
        prev.isLong === isLong &&
        prev.isCollapsed === shouldCollapse &&
        prev.showBar === showBar &&
        prev.pinned === pinned
      ) {
        continue;
      }

      if (showBar) {
        ensureChatGptBeforeMatch(container);
        container.classList.add('gp-cg-foldable');
        container.classList.toggle('gp-collapsed', shouldCollapse);
        setChatGptBlocksCollapsed(container, realChildren, shouldCollapse);
        const bar = ensureChatGptBar(container);
        if (shouldCollapse) {
          const anchor = realChildren[CG_PREVIEW_BLOCKS];
          if (anchor && typeof container.insertBefore === 'function') {
            if (bar.nextSibling !== anchor) container.insertBefore(bar, anchor);
          } else if (bar.parentElement !== container) {
            container.appendChild(bar);
          }
          updateChatGptBarUI(bar, count, Math.max(0, count - CG_PREVIEW_BLOCKS), true, false);
        } else {
          if (bar.parentElement !== container || container.children[0] !== bar) {
            container.prepend(bar);
          }
          updateChatGptBarUI(bar, count, 0, false, false);
        }
      } else {
        container.classList.remove('gp-cg-foldable', 'gp-collapsed');
        setChatGptBlocksCollapsed(container, realChildren, false);
        const existingBar = container.querySelector(':scope > .gp-turn-bar');
        if (existingBar && existingBar.parentElement) {
          existingBar.parentElement.removeChild(existingBar);
        }
      }

      cgResponseStateMap.set(container, {
        childCount: count,
        isLong,
        isCollapsed: shouldCollapse,
        showBar,
        pinned: isLong ? pinned : null,
      });
    }

    lastProcessMs = performance.now() - t0;
    updateFabAndStats(totalBlocks, collapsedResponses, hiddenBlocksTotal);
  }

  // 仅当开启自动折叠时才挂载轻量 MutationObserver，平时滚动与流式输出 0 JS 回调！
  function syncChatGptObserver() {
    if (!IS_CHATGPT) return;
    const needObserver = cfg.autoCollapse && !sessionExpandedAll;
    if (!needObserver) {
      if (chatgptScrollObserver) {
        chatgptScrollObserver.disconnect();
        chatgptScrollObserver = null;
        chatgptObservedRoot = null;
      }
      return;
    }
    const target = getActiveChatGptScrollContainer() || document.body;
    if (!target || typeof MutationObserver !== 'function') return;
    if (chatgptScrollObserver && chatgptObservedRoot === target && target.isConnected) return;

    if (chatgptScrollObserver) chatgptScrollObserver.disconnect();
    chatgptObservedRoot = target;
    chatgptScrollObserver = new MutationObserver((records) => {
      for (let i = 0; i < records.length; i++) {
        if (records[i].addedNodes && records[i].addedNodes.length > 0) {
          scheduleProcess();
          return;
        }
      }
    });
    chatgptScrollObserver.observe(target, { childList: true, subtree: true });
  }

  function processCurrentSite(options = {}) {
    if (IS_CHATGPT) {
      processChatGptResponses(options);
    } else {
      processGeminiTurns(options);
    }
  }

  function expandAllTurns() {
    sessionExpandedAll = true;
    processCurrentSite({ resetPins: true, forceCollapse: false });
    if (IS_CHATGPT) syncChatGptObserver();
  }

  function collapseOlderTurns() {
    sessionExpandedAll = false;
    if (!cfg.autoCollapse) {
      cfg.autoCollapse = true;
      cfg.mode = detectPresetMode();
      saveConfig();
      syncPanelUI();
    }
    processCurrentSite({ resetPins: true, forceCollapse: IS_CHATGPT ? true : null });
    if (IS_CHATGPT) syncChatGptObserver();
  }

  function scheduleProcess() {
    if (scheduleTimer) clearTimeout(scheduleTimer);
    scheduleTimer = setTimeout(() => {
      scheduleTimer = null;
      processCurrentSite();
    }, 220);
  }

  function attachObserversIfNeeded() {
    bindScrollFreezers();

    if (IS_CHATGPT) {
      syncChatGptObserver();
      processChatGptResponses();
      return;
    }

    const firstTurn = document.querySelector(GEMINI_SELECTORS.turn);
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
      processGeminiTurns();
    } else {
      updateFabAndStats(0, 0);
    }
  }

  // =========================================================================
  // 4. 统一样式重算测速（安全、即时还原）
  // =========================================================================
  function runStyleRecalcBench() {
    const root = document.documentElement;
    const body = document.body;
    if (!root || !body || !body.style || typeof body.style.setProperty !== 'function') return 0;
    void root.offsetHeight;
    const t0 = performance.now();
    body.style.setProperty('--__gp_bench_probe', String(Math.random()));
    void body.offsetHeight;
    const t1 = performance.now();
    if (typeof body.style.removeProperty === 'function') {
      body.style.removeProperty('--__gp_bench_probe');
    } else {
      body.style.setProperty('--__gp_bench_probe', '');
    }
    void body.offsetHeight;
    return Math.round((t1 - t0) * 10) / 10;
  }

  // =========================================================================
  // 5. 统一悬浮胶囊与设置面板（零 innerHTML，自定义可视化滑动开关）
  // =========================================================================
  function updateFabAndStats(knownTotal, knownCollapsed, knownHiddenBlocks) {
    if (!ui.fabBtn) return;

    if (IS_CHATGPT) {
      let totalBlocks = knownTotal;
      let collapsedResp = knownCollapsed;
      let hiddenBlocks = knownHiddenBlocks;
      if (typeof totalBlocks !== 'number') {
        const containers = getChatGptResponseContainers();
        totalBlocks = 0;
        collapsedResp = 0;
        hiddenBlocks = 0;
        for (let i = 0; i < containers.length; i++) {
          const c = containers[i];
          const kids = Array.from(c.children).filter(isManagedTurnChild);
          totalBlocks += kids.length;
          if (c.classList.contains('gp-collapsed')) {
            collapsedResp++;
            hiddenBlocks += Math.max(0, kids.length - CG_PREVIEW_BLOCKS);
          }
        }
      }
      const fabText =
        collapsedResp > 0
          ? `⚡ 已折叠 ${collapsedResp} 条长文 (${hiddenBlocks || 0} 块)`
          : runtimeStats.suppressedWarns > 0 || runtimeStats.guardedZoomReads > 0
            ? `⚡ 护航中 · 拦 ${runtimeStats.suppressedWarns} 警`
            : '⚡ 防卡顿 v3.2';
      if (ui.fabBtn.textContent !== fabText) ui.fabBtn.textContent = fabText;

      if (panelOpen && ui.statsEl) {
        const domCount = document.querySelectorAll('*').length;
        const katexCount = document.querySelectorAll(CHATGPT_SELECTORS.katex).length;
        const sc = getActiveChatGptScrollContainer();
        const hInfo = sc && sc.scrollHeight ? `${Math.round(sc.scrollHeight / 1000)}k px` : '--';
        const searchHint = SUPPORTS_UNTIL_FOUND ? '支持 Ctrl+F 自动展开' : '降级隐藏模式';
        ui.statsEl.textContent =
          `ChatGPT 模式 | ${searchHint}\n` +
          `当前视图块：${totalBlocks}（已折叠 ${hiddenBlocks || 0}）| 总高 ${hInfo}\n` +
          `DOM：${domCount.toLocaleString()} | KaTeX：${katexCount} | 拦截警告：${runtimeStats.suppressedWarns}\n` +
          `防护重排：${runtimeStats.guardedZoomReads} 次 | 上次处理：${lastProcessMs.toFixed(1)} ms`;

        if (ui.diagEl) {
          const warnings = [];
          if (/\/c\//.test(location.pathname || '') && totalBlocks === 0) {
            warnings.push('未检测到回复块容器（页面加载中或选择器已变化）');
          }
          if (warnings.length > 0) {
            ui.diagEl.textContent = `⚠ 兼容性提示：${warnings.join('；')}`;
            ui.diagEl.style.display = 'block';
          } else {
            ui.diagEl.style.display = 'none';
          }
        }
      }
      return;
    }

    // Gemini 统计与胶囊
    const total =
      typeof knownTotal === 'number'
        ? knownTotal
        : document.querySelectorAll(GEMINI_SELECTORS.turn).length;
    const collapsed =
      typeof knownCollapsed === 'number'
        ? knownCollapsed
        : document.querySelectorAll(`${GEMINI_SELECTORS.turn}.gp-collapsed`).length;

    let fabText;
    if (total === 0) {
      fabText = '⚡ 防卡顿 v3.2';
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
      const sidenavItems = document.querySelectorAll(GEMINI_SELECTORS.sidenavItem).length;
      const codeBlocks = document.querySelectorAll(GEMINI_SELECTORS.codeBlock).length;
      const katexCount = document.querySelectorAll(GEMINI_SELECTORS.katex).length;
      const searchHint = SUPPORTS_UNTIL_FOUND ? '支持 Ctrl+F 自动展开' : '降级隐藏模式';
      ui.statsEl.textContent =
        `Gemini 模式 | ${total} 轮（已折叠 ${collapsed} 轮）| ${searchHint}\n` +
        `左侧会话：${sidenavItems} 条 | 总 DOM：${domCount.toLocaleString()}\n` +
        `公式：${katexCount} | 代码块：${codeBlocks} | 上次处理：${lastProcessMs.toFixed(1)} ms`;

      if (ui.diagEl) {
        const warnings = [];
        const isChatDetailUrl = /\/app\/[a-zA-Z0-9_-]+/.test(location.pathname || '');
        if (isChatDetailUrl && total === 0) {
          warnings.push('未检测到对话容器（页面加载中或选择器已变化）');
        }
        if (!document.querySelector(GEMINI_SELECTORS.sidenav)) {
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
    if (ui.chkWarn) ui.chkWarn.checked = !!cfg.suppressKatexWarn;
    if (ui.chkTelemetry) ui.chkTelemetry.checked = !!cfg.blockTelemetry;
    if (ui.chkCollapse) ui.chkCollapse.checked = !!cfg.autoCollapse;
    if (ui.keepSelect) ui.keepSelect.value = String(cfg.keepRecent);
  }

  function createToggleRow(labelText, checked, onChange) {
    const label = document.createElement('label');
    label.className = 'gp-row';

    const span = document.createElement('span');
    span.textContent = labelText;

    const switchWrap = document.createElement('span');
    switchWrap.className = 'gp-switch';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'gp-switch-input';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));

    const track = document.createElement('span');
    track.className = 'gp-switch-track';

    switchWrap.appendChild(input);
    switchWrap.appendChild(track);
    label.appendChild(span);
    label.appendChild(switchWrap);
    return { row: label, input };
  }

  function onOptionChanged() {
    cfg.mode = detectPresetMode();
    saveConfig();
    applyRootClasses();
    syncPanelUI();
  }

  function togglePanel(forceOpen) {
    if (!ui.panelEl) createUI();
    if (!ui.panelEl) return;
    panelOpen = typeof forceOpen === 'boolean' ? forceOpen : !panelOpen;
    ui.panelEl.classList.toggle('gp-open', panelOpen);
    if (panelOpen) {
      syncPanelUI();
      updateFabAndStats();
    }
  }

  function createUI() {
    if (!document.body || document.getElementById('gp-fab')) return;

    const fabBtn = document.createElement('button');
    fabBtn.id = 'gp-fab';
    fabBtn.type = 'button';
    fabBtn.textContent = '⚡ 防卡顿 v3.2';
    fabBtn.addEventListener('click', () => togglePanel());

    const panelEl = document.createElement('div');
    panelEl.id = 'gp-panel';

    const title = document.createElement('div');
    title.className = 'gp-panel-title';
    const titleSpan = document.createElement('span');
    titleSpan.textContent = IS_CHATGPT ? 'ChatGPT 防卡顿优化 v3.2' : 'Gemini 防卡顿优化 v3.2';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'gp-close-btn';
    closeBtn.setAttribute('aria-label', '关闭面板');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => togglePanel(false));
    title.appendChild(titleSpan);
    title.appendChild(closeBtn);

    const statsEl = document.createElement('div');
    statsEl.className = 'gp-stats';
    statsEl.textContent = '统计加载中…';

    // 一键样式重算测速栏
    const benchRow = document.createElement('div');
    benchRow.className = 'gp-bench-row';
    const benchBtn = document.createElement('button');
    benchBtn.type = 'button';
    benchBtn.className = 'gp-bench-btn';
    benchBtn.textContent = '测试样式重算耗时';
    const benchResEl = document.createElement('span');
    benchResEl.className = 'gp-bench-res';
    benchResEl.textContent = '--';
    benchBtn.addEventListener('click', () => {
      const ms = runStyleRecalcBench();
      benchResEl.textContent = `${ms} ms`;
    });
    benchRow.appendChild(benchBtn);
    benchRow.appendChild(benchResEl);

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
      IS_CHATGPT ? '侧边栏会话屏外隔离' : '左侧会话栏加速 (防 Hover 重排)',
      cfg.optimizeSidenav,
      (val) => {
        cfg.optimizeSidenav = val;
        onOptionChanged();
      }
    );

    const sidenavFreezeToggle = createToggleRow(
      IS_CHATGPT ? '拦截 currentCSSZoom 强制重排' : '侧边栏滚动时冻结指针 (极限)',
      cfg.freezeSidenavHoverOnScroll,
      (val) => {
        cfg.freezeSidenavHoverOnScroll = val;
        onOptionChanged();
      }
    );

    const cvToggle = createToggleRow(
      IS_CHATGPT ? '逐块 content-visibility (实验，滚动易抖)' : '主对话区隔离 (含代码块/公式)',
      cfg.enableContentVisibility,
      (val) => {
        cfg.enableContentVisibility = val;
        onOptionChanged();
        if (IS_CHATGPT) processChatGptResponses();
      }
    );

    const fxToggle = createToggleRow(
      '禁用高开销模糊滤镜与平滑滚动',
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

    const warnToggle = createToggleRow(
      '屏蔽 KaTeX 控制台警告风暴',
      cfg.suppressKatexWarn,
      (val) => {
        cfg.suppressKatexWarn = val;
        onOptionChanged();
      }
    );

    const telemetryToggle = IS_CHATGPT
      ? createToggleRow('拦截失败的遥测错误重试', cfg.blockTelemetry, (val) => {
          cfg.blockTelemetry = val;
          onOptionChanged();
        })
      : null;

    // 保持自动折叠复选框为最后一个 checkbox（兼容既有回归测试定位逻辑）
    const collapseToggle = createToggleRow(
      IS_CHATGPT ? '自动折叠超长历史回复' : '自动折叠早期历史轮次',
      cfg.autoCollapse,
      (val) => {
        cfg.autoCollapse = val;
        sessionExpandedAll = false;
        onOptionChanged();
        processCurrentSite({ resetPins: true });
        if (IS_CHATGPT) syncChatGptObserver();
      }
    );

    const rowKeep = document.createElement('label');
    rowKeep.className = 'gp-row';
    const keepSpan = document.createElement('span');
    keepSpan.textContent = IS_CHATGPT ? '超长回复折叠阈值' : '保留最近展开轮数';
    const keepSelect = document.createElement('select');
    const keepValues = IS_CHATGPT ? [24, 36, 48, 60, 80, 120] : [4, 6, 8, 10, 15, 20];
    keepValues.forEach((n) => {
      const opt = document.createElement('option');
      opt.value = String(n);
      opt.textContent = IS_CHATGPT ? `≥ ${n} 块` : `最近 ${n} 轮`;
      keepSelect.appendChild(opt);
    });
    keepSelect.addEventListener('change', () => {
      cfg.keepRecent = Number(keepSelect.value) || (IS_CHATGPT ? 60 : 6);
      sessionExpandedAll = false;
      onOptionChanged();
      processCurrentSite({ resetPins: true });
    });
    rowKeep.appendChild(keepSpan);
    rowKeep.appendChild(keepSelect);

    const btnGroup = document.createElement('div');
    btnGroup.className = 'gp-btn-group';

    const btnFold = document.createElement('button');
    btnFold.className = 'gp-btn';
    btnFold.type = 'button';
    btnFold.textContent = IS_CHATGPT ? '折叠超长回复' : '收起早期轮次';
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
    panelEl.appendChild(benchRow);
    panelEl.appendChild(diagEl);
    panelEl.appendChild(rowMode);
    panelEl.appendChild(sidenavToggle.row);
    panelEl.appendChild(sidenavFreezeToggle.row);
    panelEl.appendChild(cvToggle.row);
    panelEl.appendChild(fxToggle.row);
    panelEl.appendChild(mathToggle.row);
    panelEl.appendChild(warnToggle.row);
    if (telemetryToggle) panelEl.appendChild(telemetryToggle.row);
    panelEl.appendChild(collapseToggle.row);
    panelEl.appendChild(rowKeep);
    panelEl.appendChild(btnGroup);

    document.body.appendChild(fabBtn);
    document.body.appendChild(panelEl);

    ui.fabBtn = fabBtn;
    ui.panelEl = panelEl;
    ui.statsEl = statsEl;
    ui.diagEl = diagEl;
    ui.benchResEl = benchResEl;
    ui.modeSelect = modeSelect;
    ui.chkSidenav = sidenavToggle.input;
    ui.chkSidenavFreeze = sidenavFreezeToggle.input;
    ui.chkCV = cvToggle.input;
    ui.chkMath = mathToggle.input;
    ui.chkFx = fxToggle.input;
    ui.chkWarn = warnToggle.input;
    ui.chkTelemetry = telemetryToggle ? telemetryToggle.input : null;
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

  function registerMenuCommands() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    GM_registerMenuCommand(
      `⚙️ 打开 / 关闭优化面板 (${SITE === 'chatgpt' ? 'ChatGPT' : 'Gemini'})`,
      () => togglePanel()
    );
    GM_registerMenuCommand('📦 一键折叠长对话', () => collapseOlderTurns());
    GM_registerMenuCommand('📖 本会话全部展开', () => expandAllTurns());
  }

  function initDom() {
    injectStyles();
    applyRootClasses();
    createUI();
    hookHistoryNavigation();
    attachObserversIfNeeded();
    registerMenuCommands();

    // 低频兜底检查（3.5s），页面在后台时完全暂停；ChatGPT 仅在开启折叠时执行检查，平时 0 DOM 写入
    setInterval(() => {
      if (document.hidden) return;
      if (location.href !== lastUrl) {
        handleRouteChange();
      }
      if (!document.getElementById('gp-fab')) {
        createUI();
      }
      if (IS_CHATGPT) {
        if (cfg.autoCollapse && !sessionExpandedAll) {
          syncChatGptObserver();
          processChatGptResponses();
        }
      } else if (!containerParent || !containerParent.isConnected) {
        attachObserversIfNeeded();
      } else {
        bindScrollFreezers();
      }
    }, 3500);
  }

  // document-start 阶段立即安装主世界拦截与根样式
  installEarlyMainHooks();
  applyRootClasses();
  if (document.head || document.documentElement) {
    injectStyles();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDom, { once: true });
  } else {
    initDom();
  }
})();
