'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup(reduce = false) {
  const documentEvents = new Map(), windowEvents = new Map(), timers = new Map();
  let nextTimer = 1;
  const media = { matches: reduce, addEventListener(_name, callback) { this.change = callback; } };
  function style() { return { willChange: '', setProperty(name, value) { this[name] = value; } }; }
  class Element {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase(); this.dataset = {}; this.style = style();
      this.attributes = new Map(); this.children = []; this.animations = [];
      this.isConnected = true; this.inert = false; this.parentElement = null;
      this._scrollTop = 0; this._scrollLeft = 0; this.layoutReads = 0;
      this.rect = { left: 20, top: 88, width: 350, height: 650 };
    }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.get(name) ?? this[name] ?? null; }
    removeAttribute(name) { this.attributes.delete(name); }
    getBoundingClientRect() { this.layoutReads++; return { ...this.rect }; }
    get scrollTop() { return this._scrollTop; }
    set scrollTop(value) { this._scrollTop = this.isConnected ? value : 0; }
    get scrollLeft() { return this._scrollLeft; }
    set scrollLeft(value) { this._scrollLeft = this.isConnected ? value : 0; }
    appendChild(child) {
      child.remove(); child.parentElement = this; child.setConnected(this.isConnected);
      this.children.push(child); return child;
    }
    setConnected(value) { this.isConnected = value; for (const child of this.children) child.setConnected(value); }
    remove() {
      if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this);
      this.parentElement = null; this.setConnected(false);
    }
    querySelectorAll() { return this.children.flatMap(child => [child, ...child.querySelectorAll('*')]); }
    cloneNode(deep) {
      const clone = new Element(this.tagName); clone.className = this.className;
      clone.attributes = new Map(this.attributes); clone.dataset = { ...this.dataset };
      clone.rect = { ...this.rect }; clone.isConnected = false;
      for (const name of ['value', 'checked', 'selectedIndex', 'open']) if (name in this) clone[name] = this[name];
      if (deep) for (const child of this.children) clone.appendChild(child.cloneNode(true));
      return clone;
    }
    close() { this.open = false; }
    animate(frames, options) {
      let resolve, reject, settled = false;
      const animation = {
        frames, options, cancelled: false,
        finished: new Promise((yes, no) => { resolve = yes; reject = no; }),
        finish() { if (!settled) { settled = true; resolve(); } },
        cancel() { this.cancelled = true; if (!settled) { settled = true; reject(new Error('cancelled')); } }
      };
      this.animations.push(animation); return animation;
    }
  }
  const document = {
    documentElement: new Element('html'), body: new Element('body'), hidden: false,
    querySelectorAll: () => [], createElement: tag => new Element(tag),
    addEventListener(name, callback) { documentEvents.set(name, callback); }
  };
  const sandbox = {
    document, matchMedia: () => media,
    setTimeout(callback, delay) { const id = nextTimer++; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    getComputedStyle(element) {
      return { getPropertyValue(name) { return element.style[name] || ({ color: 'rgb(22, 32, 43)', 'font-size': '14px', 'background-color': 'rgb(255, 255, 255)' })[name] || ''; } };
    }
  };
  sandbox.window = { addEventListener(name, callback) { windowEvents.set(name, callback); } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/interaction.js'), 'utf8'), sandbox);
  const element = tag => new Element(tag);
  function page() { const host = element('main'), child = element(); host.rect.top = 64; host.appendChild(child); return child; }
  const layers = () => document.body.children.filter(child => child.dataset.commerceSnapshot);
  function runTimers() { for (const [id, timer] of [...timers]) { timers.delete(id); timer.callback(); } }
  return { motion: sandbox.WatchifyMotion, document, documentEvents, windowEvents, media, element, page, layers, timers, runTimers };
}

const flush = () => Promise.resolve();

test('route transitions are synchronous, direction-aware and settle within the native-feeling interval', () => {
  const h = setup();
  for (const direction of ['forward', 'back', 'tab']) {
    const page = h.page();
    assert.equal(h.motion.navigate(page, { direction }), undefined, 'rendering never waits for feedback');
    const animation = page.animations[0];
    assert.ok(animation.options.duration >= 260 && animation.options.duration <= 320);
    assert.equal(animation.frames.at(-1).opacity, 1);
    assert.equal(animation.options.fill, 'none', 'no stale compositor styles remain after completion');
    if (direction === 'forward') assert.match(animation.frames[0].transform, /\(22px/);
    if (direction === 'back') assert.match(animation.frames[0].transform, /\(-18px/);
    if (direction === 'tab') assert.match(animation.frames[0].transform, /\(0, 4px/);
  }
});

test('outgoing content remains visible while the new page is already live, without duplicate IDs or input capture', async () => {
  const h = setup(), old = h.page(), field = h.element('input');
  old.setAttribute('id', 'old-route'); field.setAttribute('id', 'email'); field.setAttribute('autofocus', '');
  field.value = 'edited@example.test'; old.appendChild(field);
  const previous = h.motion.prepareNavigation(old, { direction: 'forward' });
  const layer = h.layers()[0], copy = layer.children[0];
  assert.equal(layer.inert, true); assert.equal(layer.getAttribute('aria-hidden'), 'true');
  assert.equal(layer.style.pointerEvents, 'none'); assert.equal(copy.inert, true);
  assert.equal(copy.getAttribute('id'), null); assert.equal(copy.children[0].getAttribute('id'), null);
  assert.equal(copy.children[0].getAttribute('autofocus'), null);
  assert.equal(copy.children[0].value, 'edited@example.test');
  assert.equal(copy.children[0].style['font-size'], '14px', 'ID-scoped controls retain their presentation');
  assert.equal(old.getAttribute('id'), 'old-route', 'the actual app DOM is never edited by capture');
  old.remove();
  const next = h.page();
  h.motion.navigate(next, { direction: 'forward', previous });
  assert.equal(next.inert, false); assert.equal(next.style.pointerEvents, undefined);
  assert.equal(next.animations[0].frames[0].opacity, 1, 'incoming content stays opaque behind the outgoing copy');
  assert.equal(copy.animations[0].frames.at(-1).opacity, 0);
  assert.equal(h.layers().length, 1);
  next.animations[0].finish(); await flush();
  assert.equal(h.layers().length, 0); assert.equal(h.timers.size, 0);
  assert.equal(next.parentElement.dataset.commerceMotionHost, undefined);
  assert.equal(next.style.willChange, '');
});

test('capture keeps the old scroll position while clipping below the new live header', () => {
  const h = setup(), old = h.page(); old.rect.top = -250;
  const previous = h.motion.prepareNavigation(old, { direction: 'back' });
  const next = h.page(); next.parentElement.rect.top = 64;
  h.motion.navigate(next, { direction: 'back', previous });
  const layer = h.layers()[0], copy = layer.children[0];
  assert.equal(layer.style.top, '64px'); assert.equal(copy.style.top, '-314px');
  assert.match(copy.animations[0].frames.at(-1).transform, /\(22px/);
});

test('scrolled sheets and horizontal brand strips keep their internal offsets after snapshot layout', () => {
  for (const kind of ['page', 'dialog']) {
    const h = setup(), source = kind === 'dialog' ? h.element('dialog') : h.page();
    const brands = h.element(); source.appendChild(brands);
    source.rect.top = kind === 'dialog' ? 400 : -120;
    source.scrollTop = kind === 'dialog' ? 316 : 0;
    brands.scrollLeft = 147; brands.scrollTop = 19;
    if (kind === 'dialog') { source.open = true; h.motion.closeDialog(source); }
    else h.motion.prepareNavigation(source);
    const copy = h.layers()[0].children.at(-1);
    assert.equal(copy.scrollTop, source.scrollTop, kind + ' keeps its vertical viewport');
    assert.equal(copy.children[0].scrollLeft, 147, kind + ' keeps horizontal strip position');
    assert.equal(copy.children[0].scrollTop, 19, kind + ' keeps nested vertical position');
    assert.ok(copy.layoutReads > 0, 'mounted layout is resolved before restoring offsets');
    assert.equal(copy.style.top, source.rect.top + 'px', 'global position remains rect-based');
    assert.equal(brands.scrollLeft, 147, 'capturing never scrolls the original controls');
  }
});

test('a selected photo input is captured without assigning its protected file value', () => {
  const h = setup(), form = h.page(), photo = h.element('input');
  photo.setAttribute('type', 'file'); photo.type = 'file'; photo.value = 'C:\\fakepath\\watch.jpg';
  const clonePhoto = photo.cloneNode.bind(photo);
  photo.cloneNode = deep => {
    const copy = clonePhoto(deep);
    Object.defineProperty(copy, 'value', {
      get: () => '',
      set(value) {
        if (value !== '') throw Object.assign(new Error('A file input may only be cleared.'), { name: 'InvalidStateError' });
      }
    });
    return copy;
  };
  form.appendChild(photo);
  const previous = h.motion.prepareNavigation(form);
  assert.equal(h.layers().length, 1, 'a selected photograph must not prevent the outgoing copy');
  assert.equal(h.layers()[0].children[0].children[0].value, '');
  assert.equal(photo.value, 'C:\\fakepath\\watch.jpg', 'the actual selection remains untouched');
  const next = h.page(); h.motion.navigate(next, { previous });
  assert.equal(next.animations.length, 1);
});

test('capture failures fall back without blocking routes or dialog close and remove partially mounted copies', () => {
  for (const kind of ['page', 'dialog']) for (const failure of ['clone', 'property', 'mounted-scroll']) {
    const h = setup(), source = kind === 'page' ? h.page() : h.element('dialog');
    source.open = true; source.scrollTop = 89;
    let partial;
    if (failure === 'clone') source.cloneNode = () => { throw new Error('Clone is unavailable.'); };
    if (failure === 'property') Object.defineProperty(source, 'scrollLeft', { get() { throw new Error('Property is unavailable.'); } });
    if (failure === 'mounted-scroll') {
      const clone = source.cloneNode.bind(source);
      source.cloneNode = deep => {
        partial = clone(deep);
        Object.defineProperty(partial, 'scrollTop', { get: () => 0, set() { throw new Error('Scroll restoration failed.'); } });
        return partial;
      };
    }
    if (kind === 'page') {
      let previous;
      assert.doesNotThrow(() => { previous = h.motion.prepareNavigation(source); }, failure);
      const next = h.page();
      assert.doesNotThrow(() => h.motion.navigate(next, { previous }), failure);
      assert.equal(next.animations.length, 1, 'the live page still settles without a captured copy');
    } else {
      assert.doesNotThrow(() => h.motion.closeDialog(source), failure);
      source.close(); assert.equal(source.open, false);
    }
    assert.equal(h.layers().length, 0, kind + ': ' + failure);
    if (partial) assert.equal(partial.isConnected, false, 'a copy mounted before the error must be removed');
  }
});

test('filter, currency and data refresh can discard visual work without replaying an entrance', () => {
  const h = setup(), old = h.page(), next = h.page();
  const previous = h.motion.prepareNavigation(old);
  h.motion.navigate(next, { previous });
  assert.equal(next.animations.length, 1);
  h.motion.cancelNavigation();
  assert.equal(next.animations.length, 1); assert.equal(next.animations[0].cancelled, true);
  assert.equal(h.layers().length, 0); assert.equal(h.timers.size, 0);
});

test('rapid navigation supersedes the old transition and ignores stale prepared tickets', () => {
  const h = setup(), first = h.page(), second = h.page(), third = h.page();
  const stale = h.motion.prepareNavigation(first);
  h.motion.navigate(second, { previous: stale });
  const current = h.motion.prepareNavigation(second, { direction: 'back' });
  assert.equal(second.animations[0].cancelled, true);
  assert.equal(h.layers().length, 1);
  h.motion.navigate(first, { previous: stale });
  assert.equal(first.animations.length, 0, 'a stale caller cannot animate or remove the latest route');
  assert.equal(h.layers().length, 1);
  h.motion.navigate(third, { direction: 'back', previous: current });
  assert.equal(third.animations.length, 1);
});

test('a render that fails after preparation cannot leave a permanent visual cover', () => {
  const h = setup(), page = h.page();
  h.motion.prepareNavigation(page);
  assert.equal(h.layers().length, 1);
  assert.ok([...h.timers.values()].every(timer => timer.delay <= 450));
  h.runTimers();
  assert.equal(h.layers().length, 0); assert.equal(page.animations.length, 0);
});

test('dialog dismissal captures its measured position and leaves actual close/focus synchronous', async () => {
  const h = setup(), dialog = h.element('dialog'), field = h.element('input');
  dialog.open = true; dialog.setAttribute('id', 'modal');
  dialog.rect = { left: 8, top: 400, width: 374, height: 430 };
  field.value = 'current form value'; field.setAttribute('id', 'amount'); dialog.appendChild(field);
  assert.equal(h.motion.closeDialog(dialog), undefined);
  assert.equal(dialog.open, true, 'the motion module never owns dialog state');
  dialog.close();
  assert.equal(dialog.open, false, 'the application closes immediately while the visual exit continues');
  const layer = h.layers()[0], copy = layer.children[1];
  assert.equal(layer.dataset.commerceSnapshot, 'dialog');
  assert.equal(copy.style.top, '400px'); assert.equal(copy.style.left, '8px');
  assert.equal(copy.style.width, '374px'); assert.equal(copy.style.height, '430px');
  assert.equal(copy.getAttribute('id'), null); assert.equal(copy.children[0].getAttribute('id'), null);
  assert.equal(copy.children[0].value, 'current form value');
  assert.equal(copy.style['font-size'], '14px', 'captured presentation survives removing the modal ID');
  copy.animations[0].finish(); await flush();
  assert.equal(h.layers().length, 0); assert.equal(h.timers.size, 0);
});

test('opening another dialog cancels a prior dismissal without closing the new dialog', () => {
  const h = setup(), old = h.element('dialog'), next = h.element('dialog');
  old.open = next.open = true;
  h.motion.closeDialog(old); const copy = h.layers()[0].children[1]; old.close();
  h.motion.openDialog(next);
  assert.equal(h.layers().length, 0); assert.equal(copy.animations[0].cancelled, true);
  assert.equal(next.open, true); assert.equal(next.animations.length, 1);
  assert.equal(next.animations[0].options.duration, 310);
});

test('Reduce Motion skips both snapshots and all entrance or dismissal movement', () => {
  const h = setup(true), element = h.page(); element.open = true;
  assert.equal(h.motion.prepareNavigation(element), null);
  h.motion.navigate(element); h.motion.openDialog(element); h.motion.closeDialog(element);
  h.motion.notify(element); h.motion.reveal(element); h.motion.enterStep(element, 1, 2);
  assert.equal(element.animations.length, 0); assert.equal(h.layers().length, 0); assert.equal(h.timers.size, 0);
});

test('enabling Reduce Motion removes active snapshots and restores compositor state immediately', () => {
  const h = setup(), old = h.page(), next = h.page(); next.style.willChange = 'contents';
  h.motion.navigate(next, { previous: h.motion.prepareNavigation(old) });
  h.media.matches = true; h.media.change();
  assert.equal(next.animations[0].cancelled, true);
  assert.equal(next.style.willChange, 'contents'); assert.equal(h.layers().length, 0);
  assert.equal(next.parentElement.dataset.commerceMotionHost, undefined);
});

test('keyboard input cancels movement and pointer input can resume feedback', () => {
  const h = setup(), page = h.page();
  h.motion.navigate(page);
  h.documentEvents.get('keydown')({ key: 'Tab' });
  assert.equal(page.animations[0].cancelled, true);
  h.motion.navigate(page); assert.equal(page.animations.length, 1);
  h.documentEvents.get('pointerdown')();
  h.motion.navigate(page); assert.equal(page.animations.length, 2);
});

test('backgrounding, pagehide and session changes remove transient private content immediately', () => {
  for (const event of ['visibilitychange', 'pagehide', 'watchify:session-changed']) {
    const h = setup(), old = h.page(), next = h.page(), dialog = h.element('dialog');
    h.motion.navigate(next, { previous: h.motion.prepareNavigation(old) });
    dialog.open = true; h.motion.closeDialog(dialog);
    assert.equal(h.layers().length, 2);
    if (event === 'visibilitychange') { h.document.hidden = true; h.documentEvents.get(event)(); }
    else h.windowEvents.get(event)();
    assert.equal(h.layers().length, 0, event); assert.equal(h.timers.size, 0, event);
    assert.equal(next.animations[0].cancelled, true, event);
  }
});

test('missing, detached and animation-free elements remain safe to render', () => {
  const h = setup(), element = h.element(); element.isConnected = false;
  assert.doesNotThrow(() => h.motion.navigate(null));
  assert.doesNotThrow(() => h.motion.openDialog({ isConnected: true }));
  assert.equal(h.motion.prepareNavigation(null), null);
  h.motion.navigate(element); assert.equal(element.animations.length, 0);
  const next = h.page(); next.animate = undefined;
  h.motion.navigate(next, { previous: h.motion.prepareNavigation(h.page()) });
  assert.equal(h.layers().length, 0);
});

test('a stale photograph decode never animates a replaced image', async () => {
  const h = setup(), image = h.element('img'), decodes = [];
  image.src = 'initial.jpg'; image.decode = () => new Promise(resolve => decodes.push(resolve));
  h.motion.swapImage(image, 'first.jpg', 'First photograph');
  h.motion.swapImage(image, 'second.jpg', 'Second photograph');
  assert.equal(image.src, 'second.jpg'); assert.equal(image.alt, 'Second photograph');
  decodes[0](); await flush(); assert.equal(image.animations.length, 0);
  decodes[1](); await flush(); assert.equal(image.animations.length, 1);
});

test('a pending image decode cannot restart motion after a session boundary or pagehide', async () => {
  for (const event of ['pagehide', 'watchify:session-changed']) {
    const h = setup(), image = h.element('img'); let decode;
    image.src = 'old.jpg'; image.decode = () => new Promise(resolve => { decode = resolve; });
    h.motion.swapImage(image, 'new.jpg', 'New photograph');
    h.windowEvents.get(event)(); decode(); await flush();
    assert.equal(image.src, 'new.jpg'); assert.equal(image.animations.length, 0, event);
  }
});
