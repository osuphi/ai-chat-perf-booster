import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const rootDir = path.resolve(import.meta.dirname, '..');
const scriptPath = path.join(rootDir, 'ai-chat-perf-booster.user.js');
const source = fs.readFileSync(scriptPath, 'utf8');

// 1. 基础语法校验
new vm.Script(source, { filename: 'ai-chat-perf-booster.user.js' });
console.log('✓ Syntax check passed');

// 2. 元数据与 Trusted Types 安全校验
for (const tag of ['@name', '@version', '@match', '@downloadURL', '@updateURL', '@grant']) {
  assert.ok(source.includes(tag), `Missing userscript metadata: ${tag}`);
}
for (const forbidden of ['.innerHTML', '.outerHTML', 'insertAdjacentHTML', 'eval(']) {
  assert.ok(!source.includes(forbidden), `Forbidden Trusted Types / unsafe pattern found: ${forbidden}`);
}
console.log('✓ Metadata & Trusted Types safety checks passed');

// 3. 模拟 100 轮对话的轻量 DOM 回归测试（验证增量更新零冗余写入、状态同步与临时全展开）
class FakeClassList {
  constructor(el) {
    this.el = el;
    this.set = new Set();
  }
  add(...names) {
    for (const n of names) {
      if (!this.set.has(n)) {
        this.set.add(n);
        this.el._recordMutation('class:add:' + n);
      }
    }
  }
  remove(...names) {
    for (const n of names) {
      if (this.set.has(n)) {
        this.set.delete(n);
        this.el._recordMutation('class:remove:' + n);
      }
    }
  }
  toggle(name, force) {
    const shouldAdd = force === undefined ? !this.set.has(name) : !!force;
    if (shouldAdd) this.add(name);
    else this.remove(name);
    return shouldAdd;
  }
  contains(name) {
    return this.set.has(name);
  }
}

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.classList = new FakeClassList(this);
    this._textContent = '';
    this.id = '';
    this.type = '';
    this.checked = false;
    this.value = '';
    this.offsetHeight = 320;
    this.mutationCount = 0;
    this.style = {
      _props: new Map(),
      display: '',
      setProperty: (k, v) => {
        if (this.style._props.get(k) !== v) {
          this.style._props.set(k, v);
          this._recordMutation('style:' + k);
        }
      },
      getPropertyValue: (k) => this.style._props.get(k) || '',
    };
    if (this.tagName === 'DIV') {
      this.onbeforematch = null;
    }
  }
  _recordMutation() {
    this.mutationCount++;
  }
  get className() {
    return Array.from(this.classList.set).join(' ');
  }
  set className(val) {
    this.classList.set = new Set(String(val).split(/\s+/).filter(Boolean));
    this._recordMutation('className');
  }
  get textContent() {
    if (this._textContent) return this._textContent;
    return this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    const next = String(v);
    if (this._textContent !== next) {
      this._textContent = next;
      this._recordMutation('textContent');
    }
  }
  get isConnected() {
    return this.parentElement !== null || this === doc.body || this === doc.documentElement;
  }
  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      if (child.parentElement === this) child.parentElement = null;
    }
    return child;
  }
  replaceChild(newChild, oldChild) {
    const idx = this.children.indexOf(oldChild);
    if (idx !== -1) {
      if (oldChild.parentElement === this) oldChild.parentElement = null;
      if (newChild.parentElement && typeof newChild.parentElement.removeChild === 'function') {
        newChild.parentElement.removeChild(newChild);
      }
      newChild.parentElement = this;
      this.children[idx] = newChild;
    }
    return oldChild;
  }
  prepend(child) {
    child.parentElement = this;
    this.children.unshift(child);
    this._recordMutation('prepend');
    return child;
  }
  setAttribute(k, v) {
    const str = String(v);
    if (this.attributes.get(k) !== str) {
      this.attributes.set(k, str);
      this._recordMutation('attr:' + k);
    }
  }
  getAttribute(k) {
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }
  hasAttribute(k) {
    return this.attributes.has(k);
  }
  removeAttribute(k) {
    if (this.attributes.has(k)) {
      this.attributes.delete(k);
      this._recordMutation('removeAttr:' + k);
    }
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatchEvent(type) {
    const fns = this.listeners.get(type) || [];
    for (const fn of fns) fn({ type, target: this });
  }
  click() {
    this.dispatchEvent('click');
  }
  _walk(pred, out = []) {
    for (const c of this.children) {
      if (pred(c)) out.push(c);
      c._walk(pred, out);
    }
    return out;
  }
  querySelectorAll(sel) {
    if (sel === '*') return this._walk(() => true);
    if (sel === '.conversation-container') {
      return this._walk((e) => e.classList.contains('conversation-container'));
    }
    if (sel === '.conversation-container.gp-collapsed') {
      return this._walk(
        (e) => e.classList.contains('conversation-container') && e.classList.contains('gp-collapsed')
      );
    }
    if (sel === 'gem-nav-list-item[data-test-id="conversation"]') return [];
    if (sel === 'code-block') return [];
    if (sel === '.katex') return [];
    if (sel === '.query-text-line') {
      return this._walk((e) => e.classList.contains('query-text-line'));
    }
    return [];
  }
  querySelector(sel) {
    if (sel === ':scope > .gp-turn-bar') {
      return this.children.find((c) => c.classList.contains('gp-turn-bar')) || null;
    }
    if (sel === '.gp-turn-badge') return this._walk((e) => e.classList.contains('gp-turn-badge'))[0] || null;
    if (sel === '.gp-turn-preview') return this._walk((e) => e.classList.contains('gp-turn-preview'))[0] || null;
    if (sel === '.gp-turn-action') return this._walk((e) => e.classList.contains('gp-turn-action'))[0] || null;
    if (sel === 'user-query') return this._walk((e) => e.tagName === 'USER-QUERY')[0] || null;
    if (sel === 'bard-sidenav') return this._walk((e) => e.tagName === 'BARD-SIDENAV')[0] || null;
    if (sel === 'bard-sidenav infinite-scroller') return null;
    if (sel === 'chat-window') return this._walk((e) => e.tagName === 'CHAT-WINDOW')[0] || null;
    if (sel === 'chat-window infinite-scroller') return null;
    return this.querySelectorAll(sel)[0] || null;
  }
}

const doc = {
  hidden: false,
  documentElement: new FakeElement('html'),
  head: new FakeElement('head'),
  body: new FakeElement('body'),
  createElement: (tag) => new FakeElement(tag),
  getElementById: (id) => doc.body._walk((e) => e.id === id)[0] || null,
  querySelector: (sel) => doc.body.querySelector(sel),
  querySelectorAll: (sel) => doc.body.querySelectorAll(sel),
  addEventListener: () => {},
};
doc.documentElement.appendChild(doc.head);
doc.documentElement.appendChild(doc.body);

const chatWindow = new FakeElement('chat-window');
const turnsParent = new FakeElement('div');
chatWindow.appendChild(turnsParent);
doc.body.appendChild(chatWindow);

function createTurn(i) {
  const turn = new FakeElement('div');
  turn.className = 'conversation-container';
  const q = new FakeElement('user-query');
  if (i === 1) {
    // 模拟真实 Gemini DOM：读屏隐藏标题 + 可见 .query-text-line
    const sr = new FakeElement('h5');
    sr.className = 'cdk-visually-hidden screen-reader-user-query-label';
    sr.textContent = '你说 PC → AR是什么意思';
    const line = new FakeElement('p');
    line.className = 'query-text-line';
    line.textContent = 'PC → AR是什么意思';
    q.appendChild(sr);
    q.appendChild(line);
  } else {
    q.textContent = `Question #${i}: analyze recursion complexity`;
  }
  const r = new FakeElement('model-response');
  r.textContent = `Answer #${i}: O(n log n)`;
  turn.appendChild(q);
  turn.appendChild(r);
  return turn;
}

for (let i = 1; i <= 100; i++) {
  turnsParent.appendChild(createTurn(i));
}

const observers = [];
class FakeMutationObserver {
  constructor(cb) {
    this.cb = cb;
    this.target = null;
    this.options = null;
    this.records = [];
    observers.push(this);
  }
  observe(target, options = {}) {
    this.target = target;
    this.options = options;
  }
  takeRecords() {
    const pending = this.records.slice();
    this.records.length = 0;
    return pending;
  }
  disconnect() {
    this.options = null;
    this.records.length = 0;
    this.target = null;
  }
}

const timers = [];
const sandbox = {
  window: {
    onscrollend: null,
    addEventListener: () => {},
  },
  document: doc,
  location: { href: 'https://gemini.google.com/app/test123', pathname: '/app/test123' },
  history: { pushState: () => {}, replaceState: () => {} },
  localStorage: {
    _map: new Map(),
    getItem(k) { return this._map.get(k) ?? null; },
    setItem(k, v) { this._map.set(k, String(v)); },
  },
  performance: { now: () => Date.now() },
  MutationObserver: FakeMutationObserver,
  GM_addStyle: () => {},
  setTimeout: (fn) => {
    timers.push(fn);
    return timers.length;
  },
  clearTimeout: () => {},
  setInterval: () => 1,
  clearInterval: () => {},
  console,
};

vm.runInNewContext(source, sandbox);

// 检查初始 100 轮折叠结果（默认保留最近 6 轮 => 折叠 94 轮）
const initialTurns = doc.querySelectorAll('.conversation-container');
const initialCollapsed = doc.querySelectorAll('.conversation-container.gp-collapsed');
assert.equal(initialTurns.length, 100);
assert.equal(initialCollapsed.length, 94);
assert.ok(initialTurns[99].classList.contains('gp-last-turn'), 'Last turn should have .gp-last-turn');
assert.ok(!initialTurns[98].classList.contains('gp-last-turn'));

// 检查折叠后使用 hidden="until-found" 与原生 <button>，且摘要不重复读屏隐藏标题
const firstBar = initialTurns[0].querySelector(':scope > .gp-turn-bar');
assert.equal(firstBar.tagName, 'BUTTON');
assert.equal(firstBar.getAttribute('aria-expanded'), 'false');
assert.equal(
  firstBar.querySelector('.gp-turn-preview').textContent,
  'PC → AR是什么意思',
  'Preview should use visible .query-text-line without screen-reader duplicate'
);
assert.equal(initialTurns[0].children[1].getAttribute('hidden'), 'until-found');

// 重置前 94 轮及其子节点的 mutation 计数，然后新增第 101 轮
function sumTreeMutations(el) {
  let total = el.mutationCount;
  for (const c of el.children) total += sumTreeMutations(c);
  return total;
}
function resetTreeMutations(el) {
  el.mutationCount = 0;
  for (const c of el.children) resetTreeMutations(c);
}

for (let i = 0; i < 94; i++) resetTreeMutations(initialTurns[i]);

turnsParent.appendChild(createTurn(101));
// 触发父容器 MutationObserver 并执行防抖回调
for (const obs of observers) {
  if (obs.target === turnsParent) obs.cb([]);
}
while (timers.length > 0) {
  const fn = timers.shift();
  fn();
}

const afterTurns = doc.querySelectorAll('.conversation-container');
const afterCollapsed = doc.querySelectorAll('.conversation-container.gp-collapsed');
assert.equal(afterTurns.length, 101);
assert.equal(afterCollapsed.length, 95);
assert.ok(afterTurns[100].classList.contains('gp-last-turn'));
assert.ok(!afterTurns[99].classList.contains('gp-last-turn'));

let existingCollapsedMutations = 0;
for (let i = 0; i < 94; i++) {
  existingCollapsedMutations += sumTreeMutations(initialTurns[i]);
}
assert.equal(
  existingCollapsedMutations,
  0,
  `Expected 0 mutations on existing 94 collapsed turns, got ${existingCollapsedMutations}`
);
console.log('✓ Incremental update test passed (0 redundant DOM mutations across 94 existing collapsed turns)');

// 测试 Ctrl+F 命中触发 beforematch 自动展开
initialTurns[10].dispatchEvent('beforematch');
assert.ok(!initialTurns[10].classList.contains('gp-collapsed'), 'beforematch should expand matched turn');
assert.equal(initialTurns[10].children[1].hasAttribute('hidden'), false);
console.log('✓ beforematch Ctrl+F auto-expand test passed');

// 测试“本会话全展开”后新增轮次不会自动重新折叠
const panel = doc.getElementById('gp-panel');
const buttons = panel._walk((e) => e.tagName === 'BUTTON');
const expandBtn = buttons.find((b) => b.textContent === '本会话全展开');
const foldBtn = buttons.find((b) => b.textContent === '收起早期轮次');
assert.ok(expandBtn && foldBtn);

expandBtn.click();
assert.equal(doc.querySelectorAll('.conversation-container.gp-collapsed').length, 0);

turnsParent.appendChild(createTurn(102));
for (const obs of observers) {
  if (obs.target === turnsParent) obs.cb([]);
}
while (timers.length > 0) timers.shift()();
assert.equal(
  doc.querySelectorAll('.conversation-container.gp-collapsed').length,
  0,
  'New turn should not collapse while sessionExpandedAll is active'
);
console.log('✓ Session expand-all persistence test passed');

// 测试设置同步：关闭自动折叠复选框后点击“收起早期轮次”，复选框应同步回到勾选状态
const checkboxes = panel._walk((e) => e.tagName === 'INPUT' && e.type === 'checkbox');
const autoCollapseCheckbox = checkboxes[checkboxes.length - 1];
autoCollapseCheckbox.checked = false;
autoCollapseCheckbox.dispatchEvent('change');
assert.equal(autoCollapseCheckbox.checked, false);

foldBtn.click();
assert.equal(autoCollapseCheckbox.checked, true, 'autoCollapse checkbox should stay synced after clicking fold button');
assert.equal(doc.querySelectorAll('.conversation-container.gp-collapsed').length, 96);
console.log('✓ Panel checkbox state synchronization test passed');

// 回归测试 1：hidden 属性所有权（不接管已有 hidden，展开仅移除仍为 until-found 的脚本属性）
function getActiveObservers(target) {
  return observers.filter((obs) => obs.target === target);
}

const attrTurn = turnsParent.children[20];
const attrBar = attrTurn.querySelector(':scope > .gp-turn-bar');
assert.ok(attrBar);

// 先手动展开，植入页面自带 hidden 与普通子节点，再重新折叠
attrBar.click();
assert.equal(attrTurn.classList.contains('gp-collapsed'), false);
assert.equal(getActiveObservers(attrTurn).length, 0);

const pagePlainHidden = new FakeElement('div');
pagePlainHidden.setAttribute('hidden', '');
const pageUntilFound = new FakeElement('div');
pageUntilFound.setAttribute('hidden', 'until-found');
const scriptOwned = new FakeElement('div');
const manualOverwritten = new FakeElement('div');
const beforeMatchOverwritten = new FakeElement('div');
const expandAllOverwritten = new FakeElement('div');

attrTurn.appendChild(pagePlainHidden);
attrTurn.appendChild(pageUntilFound);
attrTurn.appendChild(scriptOwned);
attrTurn.appendChild(manualOverwritten);
attrTurn.appendChild(beforeMatchOverwritten);
attrTurn.appendChild(expandAllOverwritten);

resetTreeMutations(pagePlainHidden);
resetTreeMutations(pageUntilFound);

// 重新折叠：已有 hidden="" / until-found 均不碰，普通节点由脚本接管
attrBar.click();
assert.equal(attrTurn.classList.contains('gp-collapsed'), true);
assert.equal(pagePlainHidden.getAttribute('hidden'), '');
assert.equal(pagePlainHidden.dataset.gpHidden, undefined);
assert.equal(pagePlainHidden.mutationCount, 0);
assert.equal(pageUntilFound.getAttribute('hidden'), 'until-found');
assert.equal(pageUntilFound.dataset.gpHidden, undefined);
assert.equal(pageUntilFound.mutationCount, 0);
assert.equal(scriptOwned.getAttribute('hidden'), 'until-found');
assert.equal(scriptOwned.dataset.gpHidden, '1');
assert.equal(manualOverwritten.getAttribute('hidden'), 'until-found');
assert.equal(manualOverwritten.dataset.gpHidden, '1');

// 折叠期间页面将 manualOverwritten 改为普通 hidden=""，手动展开应保留 hidden="" 且撤销脚本标记
manualOverwritten.setAttribute('hidden', '');
attrBar.click();
assert.equal(attrTurn.classList.contains('gp-collapsed'), false);
assert.equal(scriptOwned.hasAttribute('hidden'), false);
assert.equal(scriptOwned.dataset.gpHidden, undefined);
assert.equal(manualOverwritten.getAttribute('hidden'), '');
assert.equal(manualOverwritten.dataset.gpHidden, undefined);
assert.equal(pagePlainHidden.getAttribute('hidden'), '');
assert.equal(pagePlainHidden.mutationCount, 0);
assert.equal(pageUntilFound.getAttribute('hidden'), 'until-found');
assert.equal(pageUntilFound.mutationCount, 0);

// 再次折叠：已变为普通 hidden 的节点不再被脚本接管
resetTreeMutations(manualOverwritten);
attrBar.click();
assert.equal(manualOverwritten.getAttribute('hidden'), '');
assert.equal(manualOverwritten.dataset.gpHidden, undefined);
assert.equal(manualOverwritten.mutationCount, 0);
assert.equal(beforeMatchOverwritten.getAttribute('hidden'), 'until-found');
assert.equal(beforeMatchOverwritten.dataset.gpHidden, '1');

// beforematch 自动展开：保留页面改写的普通 hidden=""，仅移除脚本仍为 until-found 的节点
beforeMatchOverwritten.setAttribute('hidden', '');
attrTurn.dispatchEvent('beforematch');
assert.equal(attrTurn.classList.contains('gp-collapsed'), false);
assert.equal(getActiveObservers(attrTurn).length, 0);
assert.equal(scriptOwned.hasAttribute('hidden'), false);
assert.equal(scriptOwned.dataset.gpHidden, undefined);
assert.equal(beforeMatchOverwritten.getAttribute('hidden'), '');
assert.equal(beforeMatchOverwritten.dataset.gpHidden, undefined);
assert.equal(pagePlainHidden.getAttribute('hidden'), '');
assert.equal(pagePlainHidden.mutationCount, 0);
assert.equal(pageUntilFound.getAttribute('hidden'), 'until-found');
assert.equal(pageUntilFound.mutationCount, 0);

// 重新折叠后测试“本会话全展开”与再次“收起早期轮次”
attrBar.click();
assert.equal(expandAllOverwritten.getAttribute('hidden'), 'until-found');
assert.equal(expandAllOverwritten.dataset.gpHidden, '1');
expandAllOverwritten.setAttribute('hidden', '');

expandBtn.click();
assert.equal(doc.querySelectorAll('.conversation-container.gp-collapsed').length, 0);
assert.equal(
  observers.filter((obs) => obs.target && obs.target !== turnsParent).length,
  0,
  'All per-turn observers should be disconnected after expand-all'
);
assert.equal(scriptOwned.hasAttribute('hidden'), false);
assert.equal(scriptOwned.dataset.gpHidden, undefined);
assert.equal(expandAllOverwritten.getAttribute('hidden'), '');
assert.equal(expandAllOverwritten.dataset.gpHidden, undefined);
assert.equal(pagePlainHidden.getAttribute('hidden'), '');
assert.equal(pagePlainHidden.mutationCount, 0);
assert.equal(pageUntilFound.getAttribute('hidden'), 'until-found');
assert.equal(pageUntilFound.mutationCount, 0);

resetTreeMutations(expandAllOverwritten);
foldBtn.click();
assert.equal(doc.querySelectorAll('.conversation-container.gp-collapsed').length, 96);
assert.equal(scriptOwned.getAttribute('hidden'), 'until-found');
assert.equal(scriptOwned.dataset.gpHidden, '1');
assert.equal(expandAllOverwritten.getAttribute('hidden'), '');
assert.equal(expandAllOverwritten.dataset.gpHidden, undefined);
assert.equal(expandAllOverwritten.mutationCount, 0);
assert.equal(pagePlainHidden.mutationCount, 0);
assert.equal(pageUntilFound.mutationCount, 0);
console.log('✓ Hidden attribute ownership regression test passed');

// 回归测试 2：折叠轮动态直接子节点监听、跳过规则、节点移出重用、快速展开时序与监听清理
const dynTurn = turnsParent.children[30];
const dynBar = dynTurn.querySelector(':scope > .gp-turn-bar');
const otherTurn = turnsParent.children[31];
const otherBar = otherTurn.querySelector(':scope > .gp-turn-bar');
const activeTurn = turnsParent.children[turnsParent.children.length - 1];
assert.ok(dynBar && otherBar);

// 仅折叠轮绑定 childList:true, subtree:false，活跃轮不绑定，且不重复绑定
let dynObservers = getActiveObservers(dynTurn);
assert.equal(dynObservers.length, 1);
assert.equal(dynObservers[0].options.childList, true);
assert.equal(dynObservers[0].options.subtree, false);
assert.equal(getActiveObservers(activeTurn).length, 0);

foldBtn.click();
dynObservers = getActiveObservers(dynTurn);
assert.equal(dynObservers.length, 1, 'Should not bind duplicate child observers');

const dynObs = dynObservers[0];
resetTreeMutations(dynTurn);
resetTreeMutations(otherTurn);
assert.equal(timers.length, 0);

// 追加直接子节点：仅处理新增未设 hidden 的直接子元素，跳过折叠栏、文本、已离开及已有 hidden 元素
const appendedNormal = new FakeElement('div');
const appendedPageHidden = new FakeElement('div');
appendedPageHidden.setAttribute('hidden', '');
resetTreeMutations(appendedPageHidden);
const appendedPageUntilFound = new FakeElement('div');
appendedPageUntilFound.setAttribute('hidden', 'until-found');
resetTreeMutations(appendedPageUntilFound);
const textNode = { nodeType: 3, textContent: 'stream chunk', parentElement: dynTurn };
const detachedNode = new FakeElement('div');

dynTurn.appendChild(appendedNormal);
dynTurn.appendChild(appendedPageHidden);
dynTurn.appendChild(appendedPageUntilFound);

dynObs.cb([
  {
    type: 'childList',
    target: dynTurn,
    addedNodes: [appendedNormal, appendedPageHidden, appendedPageUntilFound, textNode, detachedNode, dynBar],
    removedNodes: [],
  },
]);

assert.equal(appendedNormal.getAttribute('hidden'), 'until-found');
assert.equal(appendedNormal.dataset.gpHidden, '1');
assert.equal(appendedPageHidden.getAttribute('hidden'), '');
assert.equal(appendedPageHidden.dataset.gpHidden, undefined);
assert.equal(appendedPageHidden.mutationCount, 0);
assert.equal(appendedPageUntilFound.getAttribute('hidden'), 'until-found');
assert.equal(appendedPageUntilFound.dataset.gpHidden, undefined);
assert.equal(appendedPageUntilFound.mutationCount, 0);
assert.equal(detachedNode.hasAttribute('hidden'), false);
assert.equal(detachedNode.dataset.gpHidden, undefined);
assert.equal(detachedNode.mutationCount, 0);
assert.equal(dynBar.hasAttribute('hidden'), false);
assert.equal(dynBar.mutationCount, 0);
assert.equal(dynTurn.children[1].mutationCount, 0, 'Existing sibling should not be rewritten');
assert.equal(dynTurn.children[2].mutationCount, 0, 'Existing sibling should not be rewritten');
assert.equal(sumTreeMutations(otherTurn), 0, 'Unrelated collapsed turn should remain untouched');
assert.equal(timers.length, 0, 'Dynamic child update should not schedule processTurns');

// 替换直接子节点并移出重用到活跃轮：新节点折叠，旧节点不遗留脚本 hidden
const replacementChild = new FakeElement('section');
dynTurn.replaceChild(replacementChild, appendedNormal);
activeTurn.appendChild(appendedNormal);
dynObs.cb([
  {
    type: 'childList',
    target: dynTurn,
    addedNodes: [replacementChild],
    removedNodes: [appendedNormal],
  },
]);
assert.equal(replacementChild.getAttribute('hidden'), 'until-found');
assert.equal(replacementChild.dataset.gpHidden, '1');
assert.equal(appendedNormal.hasAttribute('hidden'), false);
assert.equal(appendedNormal.dataset.gpHidden, undefined);

// 快速展开前移除（takeRecords 时序）与展开后停止观察、重折恢复观察
const lateAdded = new FakeElement('div');
dynTurn.removeChild(replacementChild);
dynTurn.appendChild(lateAdded);
dynObs.records.push({
  type: 'childList',
  target: dynTurn,
  addedNodes: [lateAdded],
  removedNodes: [replacementChild],
});

dynBar.click();
assert.equal(dynTurn.classList.contains('gp-collapsed'), false);
assert.equal(getActiveObservers(dynTurn).length, 0, 'Observer should stop on expand');
assert.equal(replacementChild.hasAttribute('hidden'), false, 'Node removed right before expand should be restored');
assert.equal(replacementChild.dataset.gpHidden, undefined);
assert.equal(lateAdded.hasAttribute('hidden'), false, 'Node added right before expand should stay visible');
assert.equal(lateAdded.dataset.gpHidden, undefined);

// 断开后的旧回调即使被触发也不应再修改节点
const postExpandChild = new FakeElement('div');
dynTurn.appendChild(postExpandChild);
dynObs.cb([{ type: 'childList', target: dynTurn, addedNodes: [postExpandChild], removedNodes: [] }]);
assert.equal(postExpandChild.hasAttribute('hidden'), false);
assert.equal(postExpandChild.dataset.gpHidden, undefined);

// 重新折叠应恢复观察，且能处理后续新增子节点与跨折叠轮移动
dynBar.click();
dynObservers = getActiveObservers(dynTurn);
assert.equal(dynObservers.length, 1, 'Observer should resume on re-collapse');
assert.equal(lateAdded.getAttribute('hidden'), 'until-found');
assert.equal(postExpandChild.getAttribute('hidden'), 'until-found');

const afterRefoldChild = new FakeElement('div');
dynTurn.appendChild(afterRefoldChild);
dynObservers[0].cb([
  {
    type: 'childList',
    target: dynTurn,
    addedNodes: [afterRefoldChild],
    removedNodes: [],
  },
]);
assert.equal(afterRefoldChild.getAttribute('hidden'), 'until-found');
assert.equal(afterRefoldChild.dataset.gpHidden, '1');

// 节点在两个折叠轮之间迁移时保持折叠，待目标轮展开时正确恢复
dynTurn.removeChild(afterRefoldChild);
otherTurn.appendChild(afterRefoldChild);
dynObservers[0].cb([{ type: 'childList', target: dynTurn, addedNodes: [], removedNodes: [afterRefoldChild] }]);
getActiveObservers(otherTurn)[0].cb([{ type: 'childList', target: otherTurn, addedNodes: [afterRefoldChild], removedNodes: [] }]);
assert.equal(afterRefoldChild.getAttribute('hidden'), 'until-found');
assert.equal(afterRefoldChild.dataset.gpHidden, '1');

otherBar.click();
assert.equal(getActiveObservers(otherTurn).length, 0);
assert.equal(afterRefoldChild.hasAttribute('hidden'), false);
assert.equal(afterRefoldChild.dataset.gpHidden, undefined);
console.log('✓ Dynamic collapsed children & observer lifecycle regression test passed');

// =========================================================================
// 4. ChatGPT 模式回归测试（站点识别、KaTeX 警告拦截、遥测短路、块级高度缓存、超长回复折叠与 Ctrl+F 自动展开）
// =========================================================================
{
  const cgDoc = {
    hidden: false,
    readyState: 'complete',
    documentElement: new FakeElement('html'),
    head: new FakeElement('head'),
    body: new FakeElement('body'),
    createElement: (tag) => new FakeElement(tag),
    getElementById: (id) => cgDoc.body._walk((e) => e.id === id)[0] || null,
    querySelector: (sel) => cgDoc.body.querySelector(sel),
    querySelectorAll: (sel) => cgDoc.body.querySelectorAll(sel),
    addEventListener: () => {},
  };
  cgDoc.documentElement.appendChild(cgDoc.head);
  cgDoc.documentElement.appendChild(cgDoc.body);

  // Enhance FakeElement with insertBefore and ChatGPT selector support on cgDoc
  const origQueryAll = FakeElement.prototype.querySelectorAll;
  const origQuery = FakeElement.prototype.querySelector;
  FakeElement.prototype.insertBefore = function (newChild, refChild) {
    if (newChild.parentElement && typeof newChild.parentElement.removeChild === 'function') {
      newChild.parentElement.removeChild(newChild);
    }
    const idx = this.children.indexOf(refChild);
    newChild.parentElement = this;
    if (idx === -1) this.children.push(newChild);
    else this.children.splice(idx, 0, newChild);
    this._recordMutation('insertBefore');
    return newChild;
  };
  Object.defineProperty(FakeElement.prototype, 'nextSibling', {
    configurable: true,
    get() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentElement.children.length
        ? this.parentElement.children[idx + 1]
        : null;
    },
  });
  FakeElement.prototype.querySelectorAll = function (sel) {
    if (sel === '[data-dil-response]') {
      return this._walk((e) => e.hasAttribute('data-dil-response'));
    }
    if (sel === '.thread-scroll-container') {
      return this._walk((e) => e.classList.contains('thread-scroll-container'));
    }
    return origQueryAll.call(this, sel);
  };
  FakeElement.prototype.querySelector = function (sel) {
    if (sel === '.thread-scroll-container') {
      return this._walk((e) => e.classList.contains('thread-scroll-container'))[0] || null;
    }
    if (sel === 'nav') return this._walk((e) => e.tagName === 'NAV')[0] || null;
    if (sel === 'main') return this._walk((e) => e.tagName === 'MAIN')[0] || null;
    return origQuery.call(this, sel);
  };

  // 模拟 ChatGPT 的双容器结构：第 0 个为 0x0 隐藏缓存容器，第 1 个为当前可见主滚动容器
  const ghostSc = new FakeElement('div');
  ghostSc.className = 'thread-scroll-container';
  ghostSc.scrollHeight = 0;
  ghostSc.clientHeight = 0;
  const ghostResp = new FakeElement('div');
  ghostResp.setAttribute('data-dil-response', '');
  for (let i = 0; i < 80; i++) ghostResp.appendChild(new FakeElement('p'));
  ghostSc.appendChild(ghostResp);
  cgDoc.body.appendChild(ghostSc);

  const sc = new FakeElement('div');
  sc.className = 'thread-scroll-container';
  sc.scrollHeight = 118000;
  sc.clientHeight = 960;
  cgDoc.body.appendChild(sc);

  // 构造 2 条回复：第 1 条为 60 块超长回复（含 1 个页面自带 hidden="" 节点），第 2 条为最新回复（10 块）
  const longResp = new FakeElement('div');
  longResp.setAttribute('data-dil-response', '');
  for (let i = 0; i < 60; i++) {
    const p = new FakeElement('p');
    p.textContent = `Block #${i}`;
    if (i === 12) p.setAttribute('hidden', ''); // 页面自带 hidden，不应被脚本改写
    longResp.appendChild(p);
  }
  const latestResp = new FakeElement('div');
  latestResp.setAttribute('data-dil-response', '');
  for (let i = 0; i < 10; i++) {
    const p = new FakeElement('p');
    p.textContent = `Latest #${i}`;
    latestResp.appendChild(p);
  }
  sc.appendChild(longResp);
  sc.appendChild(latestResp);

  let passedWarns = 0;
  const cgConsole = {
    warn: () => { passedWarns++; },
    log: () => {},
  };
  let passedFetches = 0;
  let passedBeacons = 0;
  let origZoomReads = 0;
  class FakePageElement {}
  Object.defineProperty(FakePageElement.prototype, 'currentCSSZoom', {
    configurable: true,
    enumerable: true,
    get() {
      origZoomReads++;
      return 1;
    },
  });
  const cgWin = {
    onscrollend: null,
    addEventListener: () => {},
    console: cgConsole,
    Element: FakePageElement,
    Response: class FakeResponse {
      constructor(_body, init) {
        this.status = init?.status ?? 200;
      }
    },
    fetch: () => {
      passedFetches++;
      return Promise.resolve({ status: 200 });
    },
    navigator: {
      sendBeacon: () => {
        passedBeacons++;
        return true;
      },
    },
  };

  const cgStyles = [];
  const cgSandbox = {
    window: cgWin,
    unsafeWindow: cgWin,
    document: cgDoc,
    location: {
      hostname: 'chatgpt.com',
      href: 'https://chatgpt.com/c/6b2ccd06-1a5c-83ee-a328-2d338a622625',
      pathname: '/c/6b2ccd06-1a5c-83ee-a328-2d338a622625',
    },
    history: { pushState: () => {}, replaceState: () => {} },
    localStorage: {
      _map: new Map(),
      getItem(k) { return this._map.get(k) ?? null; },
      setItem(k, v) { this._map.set(k, String(v)); },
    },
    performance: { now: () => Date.now() },
    MutationObserver: FakeMutationObserver,
    GM_addStyle: (css) => cgStyles.push(css),
    GM_registerMenuCommand: () => {},
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    console: cgConsole,
  };

  vm.runInNewContext(source, cgSandbox);

  // 4a. 默认均衡模式下 ChatGPT 不自动开启逐块 gp-opt-cv（避免滚动逐块解锁引发 518617.js ResizeObserver 掉帧），
  //     但启用了 gp-opt-fx（消除输入框 backdrop-filter 与 ScrollTimeline）与自动折叠
  assert.ok(
    cgStyles.some(
      (css) =>
        css.includes('backdrop-filter: none !important') &&
        css.includes('animation-timeline: auto !important')
    ),
    'ChatGPT CSS should disable composer backdrop-filter and ScrollTimeline masks'
  );
  assert.equal(cgDoc.documentElement.classList.contains('gp-opt-cv'), false, 'ChatGPT balanced preset should keep per-block content-visibility off to preserve GPU compositor scrolling');
  assert.ok(cgDoc.documentElement.classList.contains('gp-opt-fx'));

  // 4b. 验证正确选中可见主容器 sc 而忽略 0x0 隐藏缓存容器 ghostSc，且 60 块超长历史回复自动折叠
  assert.equal(ghostResp.classList.contains('gp-collapsed'), false, 'Hidden 0x0 cached pane should be ignored');
  assert.ok(longResp.classList.contains('gp-collapsed'), 'Active pane 60-block historical reply should auto-collapse in balanced mode');
  assert.equal(latestResp.classList.contains('gp-collapsed'), false, 'Latest reply should stay expanded');

  // 4c. 验证滚动 .thread-scroll-container 不会向其添加 .gp-scrolling class
  sc.dispatchEvent('scroll');
  assert.equal(sc.classList.contains('gp-scrolling'), false, 'ChatGPT scroller must not toggle .gp-scrolling');

  // 4d. 验证 currentCSSZoom 强制重排防护（默认均衡模式下直接返回 1，不触发原始 getter）
  const sampleZoomEl = new FakePageElement();
  assert.equal(sampleZoomEl.currentCSSZoom, 1);
  assert.equal(origZoomReads, 0, 'currentCSSZoom getter should be guarded to prevent forced style recalc');

  // 4e. 验证面板开关使用自定义 .gp-switch-track（防止 Tailwind 重置导致 0x0 不可见）
  const cgPanel = cgDoc.getElementById('gp-panel');
  const switchTracks = cgPanel._walk((e) => e.classList.contains('gp-switch-track'));
  assert.ok(switchTracks.length >= 7, 'Panel should render custom visible toggle switches');

  // 4f. 验证 KaTeX 警告拦截与正常警告放行
  cgWin.console.warn('LaTeX-incompatible input and strict mode is set to \'warn\': Unicode text character "原" [unicodeTextInMathMode]');
  cgWin.console.warn('Real app warning');
  assert.equal(passedWarns, 1, 'KaTeX unicodeTextInMathMode warning should be suppressed while real warnings pass');

  // 4g. 验证失败遥测请求被短路为 204，普通接口放行
  const telRes = await cgWin.fetch('https://chatgpt.com/ces/v1/telemetry/intake?ddforward=1');
  assert.equal(telRes.status, 204);
  assert.equal(passedFetches, 0);
  await cgWin.fetch('https://chatgpt.com/backend-api/conversation');
  assert.equal(passedFetches, 1);
  assert.equal(cgWin.navigator.sendBeacon('https://chatgpt.com/ces/v1/telemetry/intake', '{}'), true);
  assert.equal(passedBeacons, 0);

  // 4h. 验证折叠结构：保留前 6 块预览、第 6..59 块用 hidden="until-found" 折叠，页面自带 hidden="" 不被接管
  assert.equal(longResp.children[0].hasAttribute('hidden'), false, 'Preview blocks should stay visible');
  assert.equal(longResp.children[5].hasAttribute('hidden'), false, 'Preview block #6 should stay visible');
  const cgBar = longResp.querySelector(':scope > .gp-turn-bar');
  assert.ok(cgBar && cgBar.tagName === 'BUTTON');
  assert.equal(cgBar.getAttribute('aria-expanded'), 'false');

  // 找出所有原始 P 节点检查 hidden 状态
  const pNodes = longResp.children.filter((c) => c.tagName === 'P');
  assert.equal(pNodes[6].getAttribute('hidden'), 'until-found');
  assert.equal(pNodes[6].dataset.gpHidden, '1');
  assert.equal(pNodes[12].getAttribute('hidden'), '', 'Page-owned hidden="" must not be overwritten');
  assert.equal(pNodes[12].dataset.gpHidden, undefined);

  // 4i. 模拟 Ctrl+F beforematch 自动展开，保留页面自带 hidden=""
  longResp.dispatchEvent('beforematch');
  assert.equal(longResp.classList.contains('gp-collapsed'), false);
  assert.equal(pNodes[6].hasAttribute('hidden'), false);
  assert.equal(pNodes[12].getAttribute('hidden'), '');

  // Restore prototypes
  FakeElement.prototype.querySelectorAll = origQueryAll;
  FakeElement.prototype.querySelector = origQuery;
  console.log('✓ ChatGPT mode regression tests passed (compositor-safe defaults, active pane detection, currentCSSZoom guard, blur/ScrollTimeline off, visible toggle switches, KaTeX warn & telemetry filter, until-found fold & Ctrl+F expand)');
}

console.log('\nAll checks passed successfully!');
