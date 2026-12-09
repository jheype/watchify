'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup(reduce = false) {
  const documentEvents = new Map(), windowEvents = new Map();
  const media = { matches: reduce, addEventListener(_name, callback) { this.change = callback; } };
  const document = {
    documentElement: { dataset: {} }, hidden: false,
    querySelectorAll: () => [],
    addEventListener(name, callback) { documentEvents.set(name, callback); }
  };
  const sandbox = { document, matchMedia: () => media };
  sandbox.window = { addEventListener(name, callback) { windowEvents.set(name, callback); } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/interaction.js'), 'utf8'), sandbox);
  function element() {
    const animations = [];
    return {
      isConnected: true, animations,
      animate(frames, options) {
        let finish, reject;
        const animation = {
          frames, options, cancelled: false,
          finished: new Promise((yes, no) => { finish = yes; reject = no; }),
          finish() { finish(); },
          cancel() { this.cancelled = true; reject(new Error('cancelled')); }
        };
        animations.push(animation);
        return animation;
      }
    };
  }
  return { motion: sandbox.WatchifyMotion, document, documentEvents, windowEvents, media, element };
}

test('Commerce entrances are short and do not require completion to return', () => {
  const h = setup();
  for (const name of ['navigate', 'openDialog', 'notify']) {
    const element = h.element();
    assert.equal(h.motion[name](element), undefined, 'feedback must not gate an application action');
    assert.equal(element.animations.length, 1);
    const animation = element.animations[0];
    assert.ok(animation.options.duration > 0 && animation.options.duration <= 220);
    assert.equal(animation.frames.at(-1).opacity, 1);
    animation.finish();
  }
});

test('Reduce Motion prevents both Commerce entrances and existing form movement', () => {
  const h = setup(true), element = h.element();
  h.motion.navigate(element);
  h.motion.openDialog(element);
  h.motion.notify(element);
  h.motion.reveal(element);
  h.motion.enterStep(element, 1, 2);
  assert.equal(element.animations.length, 0);
});

test('turning Reduce Motion on cancels an animation already in flight', () => {
  const h = setup(), element = h.element();
  h.motion.navigate(element);
  h.media.matches = true;
  h.media.change();
  assert.equal(element.animations[0].cancelled, true);
  h.motion.openDialog(element);
  assert.equal(element.animations.length, 1);
});

test('keyboard navigation cancels movement and pointer input can resume feedback', () => {
  const h = setup(), element = h.element();
  h.motion.openDialog(element);
  h.documentEvents.get('keydown')({ key: 'Tab' });
  assert.equal(element.animations[0].cancelled, true);
  h.motion.navigate(element);
  assert.equal(element.animations.length, 1);
  h.documentEvents.get('pointerdown')();
  h.motion.navigate(element);
  assert.equal(element.animations.length, 2);
});

test('a new entrance supersedes old feedback without stacking animations', () => {
  const h = setup(), element = h.element();
  h.motion.navigate(element);
  h.motion.navigate(element);
  assert.equal(element.animations[0].cancelled, true);
  assert.equal(element.animations[1].cancelled, false);
});

test('missing, detached and animation-free elements remain safe to render', () => {
  const h = setup(), element = h.element();
  element.isConnected = false;
  assert.doesNotThrow(() => h.motion.navigate(null));
  assert.doesNotThrow(() => h.motion.openDialog({ isConnected: true }));
  h.motion.navigate(element);
  assert.equal(element.animations.length, 0);
});

test('backgrounding and leaving the page cancel visual work immediately', () => {
  const h = setup(), page = h.element(), sheet = h.element();
  h.motion.navigate(page);
  h.document.hidden = true;
  h.documentEvents.get('visibilitychange')();
  assert.equal(page.animations[0].cancelled, true);
  h.document.hidden = false;
  h.motion.openDialog(sheet);
  h.windowEvents.get('pagehide')();
  assert.equal(sheet.animations[0].cancelled, true);
});

test('a stale photograph decode never animates an image that has been replaced', async () => {
  const h = setup(), image = h.element(), decodes = [];
  image.src = 'initial.jpg';
  image.getAttribute = name => image[name];
  image.decode = () => new Promise(resolve => decodes.push(resolve));
  h.motion.swapImage(image, 'first.jpg', 'First photograph');
  h.motion.swapImage(image, 'second.jpg', 'Second photograph');
  assert.equal(image.src, 'second.jpg');
  assert.equal(image.alt, 'Second photograph');
  decodes[0]();
  await Promise.resolve();
  assert.equal(image.animations.length, 0);
  decodes[1]();
  await Promise.resolve();
  assert.equal(image.animations.length, 1);
});
