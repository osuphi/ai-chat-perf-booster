import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const rootDir = path.resolve(import.meta.dirname, '..');
const scriptPath = path.join(rootDir, 'gemini-perf-booster.user.js');
const source = fs.readFileSync(scriptPath, 'utf8');

// 1. 基础语法校验
new vm.Script(source, { filename: 'gemini-perf-booster.user.js' });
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
  q.textContent = `Question #${i}: analyze recursion complexity`;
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
    observers.push(this);
  }
  observe(target) {
    this.target = target;
  }
  disconnect() {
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

// 检查折叠后使用 hidden="until-found" 与原生 <button>
const firstBar = initialTurns[0].querySelector(':scope > .gp-turn-bar');
assert.equal(firstBar.tagName, 'BUTTON');
assert.equal(firstBar.getAttribute('aria-expanded'), 'false');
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

console.log('\nAll checks passed successfully!');
