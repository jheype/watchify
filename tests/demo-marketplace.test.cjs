'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const portfolio = require('../src/portfolio-model.js');
const demoAPI = require('../src/demo-marketplace.js');
const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

function model() {
  const state = {};
  return { state, model: portfolio.create({ state }) };
}

test('eight offline demo listings use bundled reference photos without creating private holdings', () => {
  const fixture = model(), before = JSON.stringify(fixture.state);
  const store = demoAPI.create({ catalogue: fixture.model.catalogue() });
  const response = store.request('browse');
  assert.equal(response.items.length, 8);
  assert.equal(response.next, null);
  for (const lot of response.items) {
    assert.equal(lot.demo, true);
    assert.equal(lot.owned, false);
    assert.equal(lot.offers.length, 0);
    assert.ok(demoAPI.isDemoId(lot.id));
    assert.match(lot.watch.photo, /^assets\/[a-z-]+\.jpg$/);
    assert.ok(fs.existsSync(path.join(__dirname, '../ios/Watchify/Local/Photos', path.basename(lot.watch.photo))));
    assert.equal(lot.watch.photos[0].src, lot.watch.photo);
    assert.ok(lot.watch.photos.length >= 1 && lot.watch.photos.length <= 3);
    for (const photo of lot.watch.photos) {
      assert.match(photo.src, /^assets\/[a-z-]+\.jpg$/);
      assert.ok(fs.existsSync(path.join(__dirname, '../ios/Watchify/Local/Photos', path.basename(photo.src))));
      assert.ok(photo.label);
      assert.doesNotMatch(photo.src, /papers|box/);
    }
    assert.ok(Number.isSafeInteger(lot.asking) && lot.asking > 0);
    assert.ok(lot.watch.reference && lot.watch.year && lot.watch.condition && lot.watch.set && lot.watch.polishing);
    assert.equal(lot.seller, undefined);
  }
  response.items[0].watch.model = 'Mutated caller copy';
  response.items[0].watch.photos[0].src = 'https://unrelated.example/photo.jpg';
  assert.notEqual(store.request('browse').items[0].watch.model, 'Mutated caller copy');
  assert.notEqual(store.request('browse').items[0].watch.photos[0].src, 'https://unrelated.example/photo.jpg');
  assert.deepEqual(store.request('mine').items, []);
  assert.equal(JSON.stringify(fixture.state), before);
});

test('demo reference angles require the matching catalogue reference', () => {
  const catalogue = model().model.catalogue().map(watch => ({ ...watch }));
  catalogue.find(watch => watch.id === 'submariner').reference = '124060';
  const store = demoAPI.create({ catalogue });
  const lots = store.request('browse').items;
  assert.equal(lots.find(lot => lot.id === 'demo-submariner').watch.photos.length, 1);
  for (const id of ['santos', 'speedmaster', 'gmt-pepsi']) {
    assert.equal(lots.find(lot => lot.id === 'demo-' + id).watch.photos.length, 3);
  }
});

test('demo brand, reference and maximum-price filters use the same listing data', () => {
  const store = demoAPI.create({ catalogue: model().model.catalogue() });
  assert.equal(store.request('browse', { query: ' rolex ' }).items.length, 3);
  assert.equal(store.request('browse', { query: 'WSTA0041' }).items[0].watch.model, 'Tank Must');
  assert.equal(store.request('browse', { query: 'Moonwatch' }).items[0].watch.brand, 'Omega');
  const affordable = store.request('browse', { maximum: 310000 }).items;
  assert.equal(affordable.length, 2);
  assert.ok(affordable.every(lot => lot.asking <= 310000));
  assert.equal(store.request('browse', { query: 'Rolex', maximum: 310000 }).items.length, 0);
});

test('offers, replies and withdrawals are bounded session-only simulations with no contact data', () => {
  const catalogue = model().model.catalogue();
  const store = demoAPI.create({ catalogue });
  const lot = store.request('browse').items[0];
  const first = store.request('bid', { listing: lot.id, amount: lot.asking }).offer;
  assert.equal(first.status, 'pending');
  assert.equal(first.demo, true);
  assert.equal(first.contact, undefined);
  assert.equal(store.request('sent').items.length, 1);
  assert.equal(store.request('reply', { listing: lot.id, offer: first.id }).status, 'accepted');
  assert.equal(store.request('sent').items[0].status, 'reserved');
  assert.throws(() => store.request('bid', { listing: lot.id, amount: lot.asking }));
  store.request('reset');
  const low = store.request('bid', { listing: lot.id, amount: 1 }).offer;
  assert.equal(store.request('reply', { listing: lot.id, offer: low.id }).status, 'declined');
  for (let index = 0; index < 12; index++) {
    const latest = store.request('bid', { listing: lot.id, amount: lot.asking }).offer;
    store.request('withdrawBid', { listing: lot.id, offer: latest.id });
    assert.equal(store.request('sent').items[0].offers.length, 1, 'only the latest demo offer is kept per listing');
  }
  assert.deepEqual(demoAPI.create({ catalogue }).request('sent').items, [], 'a new session has no previous demo offers');
  store.request('reset');
  assert.deepEqual(store.request('sent').items, []);
  assert.ok(store.request('browse').items.every(item => item.status === 'open'));
});

test('demo store rejects real IDs, contact fields, invalid amounts and publishing/dealer actions', () => {
  const store = demoAPI.create({ catalogue: model().model.catalogue() });
  const before = JSON.stringify(store.request('browse'));
  for (const value of [0, -1, 1.5, NaN, Infinity, 1000000001, '100']) {
    assert.throws(() => store.request('bid', { listing: 'demo-submariner', amount: value }));
  }
  assert.throws(() => store.request('bid', { listing: 'live-lot', amount: 100 }));
  assert.throws(() => store.request('bid', { listing: 'demo-submariner', amount: 100, contact: 'person@example.com' }));
  for (const action of ['publish', 'accept', 'decline', 'withdrawListing', 'dealers', 'assess']) assert.throws(() => store.request(action));
  assert.equal(JSON.stringify(store.request('browse')), before);
});

function harness({ local = true, withDemo = true, service } = {}) {
  const fixture = model(), events = new Map(), nodes = new Map(), calls = { service: [], preview: [], fetch: [] }, messages = [], focused = [];
  let html = '', modalHTML = '', modalTitle = '', hash = '#buy', collector;
  const makeNode = name => ({ innerHTML: '', textContent: '', value: '', isConnected: true, querySelector: selector => node(selector), focus(options) { focused.push({ name, options }); } });
  const node = selector => { if (!nodes.has(selector)) nodes.set(selector, makeNode(selector)); return nodes.get(selector); };
  const liveLot = { id: 'real-lot', asking: 999000, status: 'open', owned: false, audience: 'collectors', offers: [],
    watch: { brand: 'Rolex', model: 'Real service listing', reference: '126610LN', year: 2023, set: 'full', condition: 'Excellent', polishing: 'unknown', wearHistory: 'worn', visibleWear: 'minor', photo: 'data:image/jpeg;base64,YQ==' } };
  const invoke = async (action, data) => service ? service(action, data) : ['browse', 'mine', 'sent'].includes(action) ? { items: [liveLot], next: null } : { ok: true };
  const render = () => { const tab = hash.replace(/^#\/?/, '').split('/')[1] || 'browse'; html = collector.page(tab); collector.enter(tab); };
  const closeModal = () => { const form = nodes.get('#co-action-form'); if (form) form.isConnected = false; modalHTML = ''; };
  const sandbox = {
    console, Intl, setTimeout, clearTimeout,
    location: { get hash() { return hash; }, set hash(value) { hash = '#' + value.replace(/^#/, ''); } },
    crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000001' },
    document: { querySelector: node, addEventListener: (event, fn) => events.set(event, fn) },
    FormData: class {
      constructor(form) { this.values = form.values || {}; }
      get(key) { return this.values[key] ?? null; }
      [Symbol.iterator]() { return Object.entries(this.values)[Symbol.iterator](); }
    },
    webkit: { messageHandlers: { watchifyCollectorService: { postMessage: async ({ action, data }) => { calls.service.push({ action, data }); return invoke(action, data); } } } },
    fetch: (...args) => { calls.fetch.push(args); throw new Error('Unexpected fetch'); }
  };
  vm.createContext(sandbox);
  if (withDemo) vm.runInContext(source('src/demo-marketplace.js'), sandbox);
  vm.runInContext(source('src/collector-offers.js'), sandbox);
  collector = sandbox.WatchifyCollector.create({
    esc: value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])),
    model: fixture.model, local: local ? {} : undefined,
    preview: local ? undefined : { collectorRequest: async (action, data) => { calls.preview.push({ action, data }); return invoke(action, data); } },
    assertActive() {}, toast: message => messages.push(message), closeModal, rerender: render,
    modal(title, body) {
      closeModal(); modalTitle = title; modalHTML = body;
      if (body.includes('id="co-action-form"')) nodes.set('#co-action-form', makeNode());
    }
  });
  return {
    calls, collector, model: fixture.model, state: fixture.state, messages, focused,
    html: () => html, feed: () => node('#co-feed').innerHTML, modal: () => modalHTML, modalTitle: () => modalTitle,
    form: () => node('#co-action-form'), hash: () => hash,
    async enter(tab = 'browse') { hash = '#buy/' + tab; render(); await tick(); },
    async click(action, data = {}) {
      const el = { dataset: { offerAction: action, ...data } };
      await events.get('click')({ target: { closest: () => el } }); await tick();
    },
    async submit(values, form = node('#co-action-form')) {
      form.id = 'co-action-form'; form.values = values;
      await events.get('submit')({ target: form, preventDefault() {} }); await tick();
    },
    async filter(values) {
      await events.get('submit')({ target: { id: 'co-filter', values }, preventDefault() {} }); await tick();
    }
  };
}

test('local Buy browses, filters, inspects and simulates offers with zero service or fetch calls', async () => {
  const h = harness(), before = JSON.stringify(h.state);
  await h.enter();
  assert.match(h.html(), /data-market-mode="demo"/);
  assert.match(h.html(), /Demonstration/);
  assert.equal((h.feed().match(/data-demo="true"/g) || []).length, 8);
  await h.click('filter-brand', { brand: 'Rolex' });
  assert.equal((h.feed().match(/class="pf-panel co-listing"/g) || []).length, 3);
  await h.filter({ query: 'Rolex', ceiling: '11000' });
  assert.equal((h.feed().match(/class="pf-panel co-listing"/g) || []).length, 1);
  await h.click('inspect', { listing: 'demo-submariner' });
  assert.match(h.modal(), /Reference photos · Demo/);
  assert.equal((h.modal().match(/class="co-inspect-photo"/g) || []).length, 3);
  assert.match(h.modal(), /aria-label="Photo 2 of 3: Dial close-up"/);
  assert.match(h.modal(), /data-trait="polishing">Declared unpolished/);
  assert.match(h.modal(), /Demo asking price/);
  await h.click('bid', { listing: 'demo-submariner' });
  assert.match(h.modal(), /Simulat|Demonstration/);
  assert.doesNotMatch(h.modal(), /name="contact"|type="email"|Send offer/);
  await h.submit({ amount: '10750' });
  assert.equal(h.hash(), '#buy/sent');
  await h.enter('sent');
  assert.match(h.feed(), /Your simulated offer/);
  assert.match(h.feed(), /Awaiting simulated reply/);
  const offer = h.feed().match(/data-offer="([^"]+)"/)[1];
  await h.click('demo-reply', { listing: 'demo-submariner', offer });
  assert.match(h.feed(), /Demo · Accepted/);
  assert.match(h.feed(), /No watch is reserved for purchase/);
  await h.click('reset-demo');
  assert.doesNotMatch(h.feed(), /co-demo-result/);
  await h.enter();
  assert.equal((h.feed().match(/class="pf-panel co-listing"/g) || []).length, 8, 'reset also clears the previous search and price ceiling');
  assert.deepEqual(h.calls, { service: [], preview: [], fetch: [] });
  assert.equal(JSON.stringify(h.state), before);
});

test('demo withdrawals and private publication controls stay offline and distinct from Live', async () => {
  const h = harness();
  await h.enter();
  const entry = h.model.add({ catalogueId: 'santos', image: 'data:image/jpeg;base64,YQ==' });
  assert.doesNotMatch(h.collector.publication(entry), /data-offer-action="publish"/);
  await h.click('publish', { entry: entry.id });
  assert.equal(h.modal(), '');
  await h.click('bid', { listing: 'demo-santos' });
  await h.submit({ amount: '6000' });
  await h.enter('sent');
  const offer = h.feed().match(/data-offer="([^"]+)"/)[1];
  await h.click('withdrawBid', { listing: 'demo-santos', offer });
  assert.match(h.modal(), /only the simulated offer/);
  await h.submit({});
  assert.match(h.feed(), /Demo · Withdrawn/);
  await assert.rejects(h.collector.request('bid', { listing: 'real-lot', amount: 100 }), /Switch Buy to Live/);
  assert.deepEqual(h.calls, { service: [], preview: [], fetch: [] });
});

test('Live is an explicit choice, uses the actual service, and never receives demo IDs or stale forms', async () => {
  const h = harness();
  await h.enter();
  await h.click('bid', { listing: 'demo-submariner' });
  const oldForm = h.form();
  await h.click('market-mode', { mode: 'live' });
  assert.equal(h.focused.at(-1).name, '#co-market-mode-live');
  assert.equal(h.focused.at(-1).options.preventScroll, true);
  assert.match(h.html(), /data-mode="live" aria-pressed="true"/);
  assert.match(h.feed(), /Real service listing/);
  assert.doesNotMatch(h.feed(), /Demo listing|demo-submariner/);
  assert.equal(h.calls.service.length, 1);
  assert.equal(h.calls.service[0].action, 'browse');
  await h.submit({ amount: '10000' }, oldForm);
  assert.equal(h.calls.service.length, 1, 'an invalidated demo form cannot submit after changing mode');
  await assert.rejects(h.collector.request('bid', { listing: 'demo-submariner', amount: 100 }), /demo offer cannot be sent/);
  assert.equal(h.calls.service.length, 1);
  await h.click('bid', { listing: 'real-lot' });
  assert.match(h.modal(), /name="contact"/);
  await h.submit({ amount: '9900', contact: 'buyer@example.com' });
  assert.equal(h.calls.service.at(-1).action, 'bid');
  assert.equal(h.calls.service.at(-1).data.listing, 'real-lot');
  assert.equal(h.calls.service.at(-1).data.contact, 'buyer@example.com');
  await h.click('market-mode', { mode: 'demo' });
  await h.enter();
  assert.equal((h.feed().match(/class="pf-panel co-listing"/g) || []).length, 8);
  assert.doesNotMatch(h.feed(), /Real service listing/);
});

test('a late Live response cannot replace or mix with the offline demo feed', async () => {
  let resolve;
  const h = harness({ service: () => new Promise(done => { resolve = done; }) });
  await h.enter();
  await h.click('market-mode', { mode: 'live' });
  await h.click('market-mode', { mode: 'demo' });
  const before = h.feed();
  resolve({ items: [], next: null }); await tick();
  assert.equal(h.feed(), before);
  assert.equal((h.feed().match(/class="pf-panel co-listing"/g) || []).length, 8);
});

test('enter resolves after the current feed draws and returns the pending same-tab load', async () => {
  let resolve;
  const h = harness({ service: () => new Promise(done => { resolve = done; }) });
  await h.enter();
  await h.click('market-mode', { mode: 'live' });
  const first = h.collector.enter('browse'), second = h.collector.enter('browse');
  assert.equal(first, second);
  let finished = false;
  first.then(() => { finished = true; });
  await tick();
  assert.equal(finished, false);
  resolve({ items: [], next: null });
  await first;
  assert.equal(finished, true);
  assert.match(h.feed(), /No watches for sale yet/);
  assert.doesNotMatch(h.feed(), /Loading watches/);
});

test('hosted accounts keep the live connector and a missing local demo fails without a network fallback', async () => {
  const hosted = harness({ local: false });
  await hosted.enter();
  assert.doesNotMatch(hosted.html(), /id="co-market-mode"|Demonstration/);
  assert.match(hosted.feed(), /Real service listing/);
  await hosted.click('market-mode', { mode: 'demo' });
  assert.equal(hosted.calls.preview.length, 1);
  assert.equal(hosted.calls.service.length, 0);
  const missing = harness({ withDemo: false });
  await missing.enter();
  assert.match(missing.feed(), /bundled demo marketplace is unavailable/);
  assert.deepEqual(missing.calls, { service: [], preview: [], fetch: [] });
});

test('Live inspection uses only the seller photograph even if extra photo fields are returned', async () => {
  const lot = {
    id: 'real-lot', asking: 900000, status: 'open', owned: false, audience: 'collectors', offers: [],
    watch: { brand: 'Rolex', model: 'Seller watch', reference: '126610LN', year: 2023, set: 'papers',
      condition: 'Good', polishing: 'polished', wearHistory: 'worn', visibleWear: 'visible',
      photo: 'data:image/jpeg;base64,YQ==', photos: [{ src: 'assets/santos-dial.jpg', label: 'Unrelated reference' }] }
  };
  const h = harness({ local: false, service: async () => ({ items: [lot], next: null }) });
  await h.enter();
  assert.match(h.feed(), /data-trait="condition">Good/);
  assert.match(h.feed(), /data-trait="set">Papers only/);
  assert.doesNotMatch(h.feed(), /Full set|Verified|Authenticated/);
  await h.click('inspect', { listing: lot.id });
  assert.equal((h.modal().match(/class="co-inspect-photo"/g) || []).length, 1);
  assert.match(h.modal(), /src="data:image\/jpeg;base64,YQ=="/);
  assert.doesNotMatch(h.modal(), /co-gallery|santos-dial|Reference photos|Demo/);
  assert.match(h.modal(), /data-trait="polishing">Polished/);
});

test('the explicit photo-assessment action remains a real service request while Buy is in Demo', async () => {
  const h = harness();
  await h.enter();
  await h.collector.request('assess', { photo: 'data:image/jpeg;base64,YQ==' });
  assert.equal(h.calls.service.length, 1);
  assert.equal(h.calls.service[0].action, 'assess');
  assert.match(h.html(), /data-market-mode="demo"/);
});
