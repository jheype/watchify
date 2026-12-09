'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

// Real app bootstrap, compatibility stores, portfolio/analytics models and views. The DOM
// stub only records rendered markup and registered events; it supplies no prices
// or collection records and never replaces the model's validation.
async function firstAccount(initialHash = '#portfolio', { nativePersistence = false } = {}) {
  const nodes = new Map();
  const events = { document: new Map(), window: new Map(), modal: new Map() };
  const calls = { authenticated: 0, restored: 0, synced: [], fatal: 0, focused: [], blobs: [], downloads: [], revoked: [], entrances: 0, directions: [], outgoing: [], sheets: 0, sheetExits: 0, notifications: 0, scrolls: [], historyBack: 0 };
  const delayed = new Map();
  const register = (target, name, callback) => {
    if (!events[target].has(name)) events[target].set(name, []);
    events[target].get(name).push(callback);
  };
  const node = selector => {
    if (!nodes.has(selector)) {
      const classes = new Set();
      nodes.set(selector, {
        innerHTML: '', textContent: '', open: false,
        classList: { add: (...values) => values.forEach(value => classes.add(value)), remove: value => classes.delete(value) },
        addEventListener(name,callback) { if(selector==='#modal')register('modal',name,callback); }, focus() { calls.focused.push(selector); }, close() { this.open = false; },
        showModal() { this.open = true; }, querySelector: child => node(selector + ' ' + child)
      });
    }
    return nodes.get(selector);
  };
  const experience = source('index.html').match(/data-watchify-experience="([^"]+)"/)?.[1];
  let state, activeAccount = true,commitBarrier=null,collectorResponse=()=>Promise.resolve({items:[],next:null});
  const sandbox = {
    URL: class TestURL extends URL {
      static createObjectURL(blob) { calls.blobs.push(blob); return 'blob:report-' + calls.blobs.length; }
      static revokeObjectURL(url) { calls.revoked.push(url); }
    }, Blob, TextEncoder,
    setTimeout(callback, delay, ...args) {
      if (delay < 1000) return setTimeout(callback, delay, ...args);
      const id = Symbol('ui timer'); delayed.set(id, () => callback(...args)); return id;
    },
    clearTimeout(id) { if (!delayed.delete(id)) clearTimeout(id); },
    FormData: class TestFormData { constructor(form) { this.values = form.values; } get(key) { return this.values[key] ?? null; } },
    location: { hash: initialHash },
    scrollY: 0,
    WATCHIFY_CONFIG: { mode: 'zeit-preview' },
    WatchifyMotion: {
      prepareNavigation() { calls.outgoing.push(node('#main').innerHTML); return {}; },
      cancelNavigation() {},
      navigate(element, options) { calls.entrances++; calls.directions.push(options.direction); },
      openDialog() { calls.sheets++; },
      closeDialog() { calls.sheetExits++; },
      notify() { calls.notifications++; }
    },
    WatchifyPreview: {
      async authenticate() { calls.authenticated++; return true; },
      async restoreWorkspace(value) { calls.restored++; state = value; },
      assertActive() { if (!activeAccount) throw Object.assign(new Error('The signed-in account changed.'), { code: 'AUTH_CHANGED' }); },
      startSync(options) { calls.syncHooks=options; calls.synced.push(JSON.parse(JSON.stringify(state.portfolio))); },
      securityPage() { return '<section class="preview-security">Account security</section>'; },
      collectorRequest() { return collectorResponse(); },
      fatal() { calls.fatal++; }
    },
    document: {
      documentElement: { dataset: { watchifyExperience: experience } },
      body: node('body'), activeElement: null,
      querySelector: node,
      getElementById: id => node('#' + id),
      createElement(tag) {
        assert.equal(tag, 'a');
        return { click() { calls.downloads.push({ href: this.href, download: this.download }); } };
      },
      addEventListener: (name, callback) => register('document', name, callback)
    },
    addEventListener: (name, callback) => register('window', name, callback),
    scrollTo(options) { calls.scrolls.push(options.top); sandbox.scrollY=options.top; }
  };
  // Include an unrelated browser entry: an app Back control must never use it as its fallback.
  const historyEntries=[{hash:'#outside-watchify',state:{external:true}},{hash:initialHash,state:null}];
  let historyIndex=1,delayTraversal=false;
  const pendingTraversals=[];
  function traverseHistory(delta) {
    const index=historyIndex+delta;if(index<0||index>=historyEntries.length)return;
    historyIndex=index;sandbox.location.hash=historyEntries[index].hash;
    for(const callback of events.window.get('hashchange')||[])callback();
  }
  sandbox.history={
    get state(){return historyEntries[historyIndex].state;},
    get length(){return historyEntries.length;},
    scrollRestoration:'auto',
    replaceState(state,unused,hash){
      historyEntries[historyIndex]={state,hash:hash===undefined?historyEntries[historyIndex].hash:hash};
      sandbox.location.hash=historyEntries[historyIndex].hash;
    },
    back(){calls.historyBack++;if(delayTraversal)pendingTraversals.push(-1);else traverseHistory(-1);},
    forward(){traverseHistory(1);}
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const file of ['domain', 'data', 'workspace-store', 'community', 'business', 'profile', 'member', 'portfolio-model', 'analytics-model', 'portfolio-views', 'analytics-views', 'vendor/pdf-lib.min', 'valuation-report', 'collector-offers', 'portfolio']) {
    vm.runInContext(source('src/' + file + '.js'), sandbox, { filename: file + '.js' });
  }
  if(nativePersistence){
    const mount=sandbox.WatchifyPortfolio.mount;
    sandbox.WatchifyPortfolio={mount(options){
      options.state.member||={profile:{nickname:'Collector'}};
      // Keep the real model mutation and validation; delay only its native persistence acknowledgement.
      return mount({...options,local:{async commit(operation){const result=operation();if(commitBarrier)await commitBarrier;return result;}}});
    }};
  }
  await vm.runInContext(source('src/app.js'), sandbox, { filename: 'app.js' });
  sandbox.__testState = state;
  async function navigate(hash) {
    if(historyEntries[historyIndex].hash!==hash){
      historyEntries.splice(historyIndex+1);
      historyEntries.push({hash,state:historyEntries[historyIndex].state});historyIndex++;
    }
    sandbox.location.hash = hash;
    for (const callback of events.window.get('hashchange') || []) await callback();
  }
  async function click(target) {
    const event = { target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    for (const callback of events.document.get('click') || []) await callback(event);
    return event;
  }
  return {
    sandbox, state, calls, navigate,
    html: () => node('#main').innerHTML,
    header: () => node('#header').innerHTML,
    modal: () => node('#modal').innerHTML,
    modalOpen: () => node('#modal').open,
    toast: () => node('#toast').textContent,
    setField(selector, value) { node(selector).value=value; },
    scrollTo(top) { sandbox.scrollY=top; },
    async back() { sandbox.history.back(); },
    async forward() { sandbox.history.forward(); },
    delayBack() { delayTraversal=true; },
    flushBack() { delayTraversal=false;for(const delta of pendingTraversals.splice(0))traverseHistory(delta); },
    setFocusedInput(focused) { sandbox.document.activeElement=focused?{matches:()=>true}:null; },
    setModalOpen(open) { node('#modal').open=open; },
    useNativeSharing(download) { sandbox.WatchifyNative={available:()=>true,download}; },
    addWatch(input) { return vm.runInContext('WatchifyPortfolioModel.create({state:__testState}).add(' + JSON.stringify(input) + ')', sandbox); },
    async settle() { await new Promise(setImmediate); },
    async pagehide() { for (const callback of events.window.get('pagehide') || []) await callback(); },
    async change(id, value) {
      const target = { id, value, closest: () => true };
      for (const callback of events.document.get('change') || []) await callback({ target });
    },
    async input(id,value) {
      const target={id,value,closest:()=>true};
      for(const callback of events.document.get('input')||[])await callback({target});
    },
    async cancelDialog() {
      const event={defaultPrevented:false,preventDefault(){this.defaultPrevented=true;}};
      for(const callback of events.modal.get('cancel')||[])await callback(event);
      return event;
    },
    async interact() { for(const callback of events.document.get('wheel')||[])await callback({}); },
    deferCollectorFeed() {
      let resolve;const promise=new Promise(yes=>{resolve=yes;});collectorResponse=()=>promise;
      return {resolve(value={items:[],next:null}){resolve(value);}};
    },
    deferCommit() {
      let resolve;commitBarrier=new Promise(yes=>{resolve=yes;});
      return {resolve(){commitBarrier=null;resolve();}};
    },
    async submit(id, values) {
      for (const callback of events.document.get('submit') || []) await callback({ target: { id, values }, preventDefault() {} });
    },
    flushDelayed() { for (const callback of delayed.values()) callback(); delayed.clear(); },
    deferReport() {
      let resolve, reject, count = 0;
      const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
      sandbox.WatchifyValuationReport = { generate() { count++; return promise; } };
      return { resolve, reject, calls: () => count };
    },
    expireAccount() { activeAccount = false; },
    async clickAction(pfAction, id, value) {
      const target = { dataset: { pfAction, id, value }, closest: selector => selector === '[data-pf-action]' ? target : null };
      return click(target);
    },
    async activateSkipLink() {
      const href = source('index.html').match(/<a\b[^>]*class="skip-link"[^>]*href="([^"]+)"/)?.[1];
      assert.equal(href, '#main', 'the real page exposes a skip link to its main landmark');
      const target = { closest: selector => selector === '.skip-link' ? target : null };
      const event = await click(target);
      // Model the browser's anchor default: an uncancelled click changes the hash.
      if (!event.defaultPrevented) await navigate(href);
      return event;
    }
  };
}

test('a first account renders and opens example watch values without persisting example ownership', async () => {
  const h = await firstAccount();
  assert.equal(h.calls.authenticated, 1);
  assert.equal(h.calls.restored, 1);
  assert.equal(h.calls.fatal, 0, 'the real portfolio mount must finish instead of falling into the fatal gate');
  assert.equal(h.calls.synced.length, 1, 'cloud synchronisation starts only after the home view renders');
  assert.match(h.html(), /<h1\b/);
  assert.match(h.html(), /<svg\b[^>]*role="img"/);
  assert.doesNotMatch(h.html(), /NaN|Infinity|undefined/);

  const catalogue = h.sandbox.WatchifyPortfolioModel.create({ state: h.state }).catalogue();
  const knownIds = new Set(catalogue.map(watch => watch.id));
  const links = [...h.html().matchAll(/href="(#(?:watch|collection)\/[^\"]+)"/g)].map(match => match[1]);
  assert.ok(links.length >= 5, 'the empty account gets usable reference links in its example view');
  for (const href of links) {
    assert.ok(href.startsWith('#watch/'), 'examples open reference values, not nonexistent owned records');
    assert.ok(knownIds.has(decodeURIComponent(href.slice('#watch/'.length))), href);
  }
  for (const stored of [h.state.portfolio, h.calls.synced[0]]) {
    assert.equal(stored.collection.length, 0, 'rendered examples never become this account’s possessions');
    assert.equal(stored.rules.length, 0);
    assert.equal(stored.following.length, 0);
    assert.equal(stored.nextId, 1, 'viewing examples must not consume a private record identifier');
  }

  const destination = links[0];
  await h.navigate(destination);
  const watch = catalogue.find(item => item.id === decodeURIComponent(destination.slice('#watch/'.length)));
  assert.ok(h.html().includes(watch.reference), 'an example link opens the corresponding real reference detail');
  assert.doesNotMatch(h.html(), /NaN|Infinity|undefined/);
  await h.navigate('#portfolio');
  assert.equal(h.calls.fatal, 0);
  assert.equal(h.state.portfolio.collection.length, 0, 'returning home still does not claim ownership');
  assert.equal(h.state.portfolio.nextId, 1);
});

test('skip to content focuses the main landmark without changing the selected portfolio route', async () => {
  const h = await firstAccount();
  await h.navigate('#market');
  const before = h.html(), stored = JSON.stringify(h.state.portfolio);
  h.calls.focused.length = 0;
  const event = await h.activateSkipLink();
  assert.equal(event.defaultPrevented, true);
  assert.equal(h.sandbox.location.hash, '#market');
  assert.deepEqual(h.calls.focused, ['#main']);
  assert.equal(h.html(), before, 'the skip link does not reroute or replace the current screen');
  assert.equal(JSON.stringify(h.state.portfolio), stored);
});

test('the main-landmark hash left by the sign-in skip link opens the portfolio home', async () => {
  const h = await firstAccount('#main');
  assert.equal(h.calls.fatal, 0);
  assert.equal(h.calls.synced.length, 1);
  assert.equal(h.sandbox.location.hash, '#main', 'rendering the home alias does not rewrite the location');
  assert.equal(h.sandbox.document.title, 'Your collection — Watchify');
  assert.match(h.html(), /<svg\b[^>]*role="img"/);
  assert.equal(h.state.portfolio.collection.length, 0);
});

test('Commerce entrances run on changed routes, not period, currency or background refreshes', async () => {
  const h = await firstAccount();
  assert.equal(h.calls.entrances, 0, 'opening the initial collection does not delay its appearance');
  await h.navigate('#market');
  assert.equal(h.calls.entrances, 1);
  await h.navigate('#market');
  await h.clickAction('market-tab', undefined, 'falling');
  await h.change('pf-currency', 'EUR');
  h.calls.syncHooks.onRefresh();
  assert.equal(h.calls.entrances, 1, 'redrawing the current screen must not replay its transition');
  await h.navigate('#portfolio');
  await h.clickAction('period', undefined, '1M');
  assert.equal(h.calls.entrances, 2);
});

test('Commerce sheets animate once when opened and remain immediately usable', async () => {
  const h = await firstAccount();
  await h.clickAction('data-info');
  assert.equal(h.calls.sheets, 1);
  assert.match(h.modal(), /Illustrative|illustrative/);
  await h.clickAction('data-info');
  assert.equal(h.calls.sheets, 1, 'updating an open dialog does not replay its entrance');
  await h.clickAction('close-modal');
  await h.clickAction('data-info');
  assert.equal(h.calls.sheets, 2);
});

test('Escape dismisses a dialog immediately through its animated close lifecycle', async () => {
  const h=await firstAccount();await h.clickAction('data-info');
  assert.equal(h.modalOpen(),true);
  const event=await h.cancelDialog();
  assert.equal(event.defaultPrevented,true);
  assert.equal(h.modalOpen(),false,'the visual exit must not delay closing the real modal');
  assert.equal(h.calls.sheetExits,1);
});

test('four Commerce tabs retain the secondary collection and offer destinations', async () => {
  const h = await firstAccount();
  const mobile = h.header().match(/<nav class="pf-mobile-nav"[^>]*>(.*?)<\/nav>/s)?.[1];
  assert.ok(mobile);
  assert.deepEqual([...mobile.matchAll(/href="([^"]+)"/g)].map(match => match[1]),
    ['#portfolio', '#buy', '#add', '#settings']);
  await h.navigate('#settings');
  for (const destination of ['#market', '#analytics', '#alerts', '#buy/mine', '#buy/sent']) {
    assert.ok(h.html().includes(`href="${destination}"`), destination + ' remains reachable from Account');
  }
  assert.match(h.header(), /href="#settings" aria-current="page"/);
});

test('every inner Commerce screen has one accessible top Back control', async () => {
  const h=await firstAccount();
  const entry=h.addWatch({catalogueId:'santos'});
  assert.doesNotMatch(h.header(),/data-pf-action="nav-back"/);
  for(const route of ['#buy','#add','#settings','#market','#analytics','#alerts','#watch/submariner',
    '#collection/'+entry.id,'#edit/'+entry.id,'#buy/mine','#analytics/indices','#missing']){
    await h.navigate(route);
    assert.equal((h.header().match(/data-pf-action="nav-back"/g)||[]).length,1,route);
    assert.match(h.header(),/<button type="button" class="commerce-back"[^>]*aria-label="Back to [^"]+"/);
    assert.doesNotMatch(h.html(),/class="pf-back-link"/,'the watch detail must not repeat the top Back row');
  }
  await h.navigate('#portfolio');
  assert.doesNotMatch(h.header(),/data-pf-action="nav-back"/);
});

test('top Back restores the actual previous page and scroll, including browser forward and a new history branch', async () => {
  const h=await firstAccount();
  h.scrollTo(240);
  await h.navigate('#market');
  await h.clickAction('market-tab',undefined,'falling');
  const market=h.html();h.scrollTo(512);
  await h.navigate('#watch/submariner');
  assert.equal(h.calls.outgoing.at(-1),market,'the outgoing page is captured before replacement');
  assert.match(h.header(),/aria-label="Back to Market"/);
  await h.clickAction('nav-back');
  assert.equal(h.sandbox.location.hash,'#market');
  assert.equal(h.html(),market,'returning keeps the selected market view');
  assert.equal(h.calls.scrolls.at(-1),512);
  assert.equal(h.calls.directions.at(-1),'back');
  assert.equal(h.calls.focused.at(-1),'#main');
  await h.clickAction('nav-back');
  assert.equal(h.sandbox.location.hash,'#portfolio');
  assert.equal(h.calls.scrolls.at(-1),240);
  await h.forward();
  assert.equal(h.sandbox.location.hash,'#market');
  assert.equal(h.calls.scrolls.at(-1),512);
  assert.equal(h.calls.directions.at(-1),'forward');
  await h.navigate('#settings');
  await h.clickAction('nav-back');
  assert.equal(h.sandbox.location.hash,'#market');
  await h.forward();
  assert.equal(h.sandbox.location.hash,'#settings','a new branch cannot forward into the discarded watch detail');
});

test('a direct-link Back stays inside Watchify even when browser history includes another site', async () => {
  for(const [initial,fallback] of [['#buy','#portfolio'],['#settings','#portfolio'],['#add','#portfolio'],
    ['#watch/submariner','#market'],['#buy/sent','#buy'],['#analytics/trading/submariner','#analytics'],['#bad%XX','#portfolio']]){
    const h=await firstAccount(initial);
    assert.equal(h.sandbox.history.length,2,'the test starts with an unrelated browser entry');
    await h.clickAction('nav-back');
    assert.equal(h.sandbox.location.hash,fallback,initial);
    assert.equal(h.calls.historyBack,0,'the safe fallback must not call browser Back');
    assert.equal(h.calls.directions.at(-1),'back');
    assert.equal(h.calls.fatal,0);
  }
});

test('a rapid second Back cannot queue another browser traversal past the first app page', async () => {
  const h=await firstAccount();await h.navigate('#market');h.delayBack();
  await h.clickAction('nav-back');await h.clickAction('nav-back');
  assert.equal(h.calls.historyBack,1,'only one traversal can be pending before the browser commits it');
  assert.equal(h.sandbox.location.hash,'#market');
  h.flushBack();
  assert.equal(h.sandbox.location.hash,'#portfolio');
  assert.doesNotMatch(h.header(),/data-pf-action="nav-back"/);
});

test('saving Add and Edit removes completed forms from the top Back path', async () => {
  const h=await firstAccount();await h.navigate('#add/santos');
  const details={year:'2023',set:'full',condition:'Excellent',serial:'SAVED-SERIAL',serviceHistory:'',purchasePriceGBP:'',purchaseDate:''};
  await h.submit('pf-add-form',details);
  assert.equal(h.state.portfolio.collection.length,1);
  const entry=h.state.portfolio.collection[0],detail='#collection/'+entry.id;
  assert.equal(h.sandbox.location.hash,detail);
  await h.clickAction('nav-back');
  assert.equal(h.sandbox.location.hash,'#portfolio','Back after Add must not reopen its completed creation form');
  await h.forward();
  assert.equal(h.sandbox.location.hash,detail,'browser Forward also returns to the saved watch rather than Add');
  await h.navigate('#edit/'+entry.id);
  await h.submit('pf-add-form',{...details,serial:'UPDATED-SERIAL'});
  assert.equal(h.sandbox.location.hash,detail);
  assert.match(h.html(),/UPDATED-SERIAL/);
  await h.clickAction('nav-back');
  assert.equal(h.sandbox.location.hash,'#portfolio','Back after editing returns to the page before the watch detail');
  assert.equal(h.state.portfolio.collection.length,1);
});

test('a delayed native Save preserves the page and draft opened while it was pending', async () => {
  for(const form of ['add','edit'])for(const destination of ['collection','new-draft']){
    const h=await firstAccount('#portfolio',{nativePersistence:true});
    const original=form==='edit'?h.addWatch({catalogueId:'santos',serial:'ORIGINAL-SERIAL'}):null;
    await h.navigate(form==='edit'?'#edit/'+original.id:'#add/santos');
    const barrier=h.deferCommit();let finished=false;
    const save=h.submit('pf-add-form',{year:'2023',set:'full',condition:'Excellent',serial:'SAVED-SERIAL',serviceHistory:'',purchasePriceGBP:'',purchaseDate:''}).then(()=>{finished=true;});
    await h.settle();assert.equal(finished,false,'the native acknowledgement is still pending');
    await h.clickAction('nav-back');
    assert.equal(h.sandbox.location.hash,'#portfolio');
    if(destination==='new-draft'){
      await h.navigate('#add/submariner');await h.input('pf-watch-serial','NEW-DRAFT');
    }
    const hash=h.sandbox.location.hash,html=h.html();
    barrier.resolve();await save;
    assert.equal(h.sandbox.location.hash,hash,form+' Save must not replace the newly opened history entry');
    assert.equal(h.html(),html,'completion must preserve the current page');
    assert.equal(h.state.portfolio.collection.length,1);
    assert.equal(h.state.portfolio.collection[0].serial,'SAVED-SERIAL');
    if(destination==='new-draft'){
      await h.navigate('#alerts');await h.clickAction('nav-back');
      assert.match(h.html(),/value="NEW-DRAFT"/,'the unrelated draft remains editable and restorable');
    }else assert.doesNotMatch(h.header(),/data-pf-action="nav-back"/,'Collection remains the first in-app entry');
  }
});

test('Cancel discards edit changes and returns without keeping a cancelled form in the Back path', async () => {
  const h=await firstAccount(),entry=h.addWatch({catalogueId:'santos',serial:'ORIGINAL-SERIAL'});
  await h.navigate('#collection/'+entry.id);await h.navigate('#edit/'+entry.id);
  await h.input('pf-watch-serial','CANCELLED-SERIAL');await h.clickAction('cancel-watch',entry.id);
  assert.equal(h.sandbox.location.hash,'#collection/'+entry.id);
  assert.match(h.html(),/ORIGINAL-SERIAL/);assert.doesNotMatch(h.html(),/CANCELLED-SERIAL/);
  assert.equal(h.state.portfolio.collection[0].serial,'ORIGINAL-SERIAL');
  await h.clickAction('nav-back');assert.equal(h.sandbox.location.hash,'#portfolio');
});

test('returning to Buy restores scroll after the real feed lifecycle finishes', async () => {
  const h=await firstAccount();await h.navigate('#buy');await h.settle();h.scrollTo(720);
  await h.navigate('#market');const feed=h.deferCollectorFeed();await h.clickAction('nav-back');
  assert.equal(h.sandbox.location.hash,'#buy');
  // A short loading placeholder can clamp the initial restore before its cards are laid out.
  h.scrollTo(0);const before=h.calls.scrolls.length;
  h.calls.syncHooks.onRefresh();
  feed.resolve();await h.settle();
  assert.equal(h.calls.scrolls.length,before+1);
  assert.equal(h.calls.scrolls.at(-1),720);
});

test('a late Buy response never overrides a new interaction or a different route', async () => {
  for(const interrupt of ['interaction','navigation']){
    const h=await firstAccount();await h.navigate('#buy');await h.settle();h.scrollTo(680);
    await h.navigate('#market');const feed=h.deferCollectorFeed();await h.clickAction('nav-back');
    if(interrupt==='interaction'){h.scrollTo(120);await h.interact();}
    else await h.navigate('#settings');
    const before=h.calls.scrolls.length;feed.resolve();await h.settle();
    assert.equal(h.calls.scrolls.length,before,interrupt);
    assert.equal(h.sandbox.location.hash,interrupt==='interaction'?'#buy':'#settings');
  }
});

test('Back restores unsaved watch and profile drafts without putting private data in browser history', async () => {
  const h=await firstAccount();
  await h.navigate('#add/santos');
  await h.input('pf-watch-serial','UNSAVED-PRIVATE-SERIAL');
  await h.change('pf-watch-year','2021');
  await h.navigate('#buy');
  await h.clickAction('nav-back');
  assert.equal(h.sandbox.location.hash,'#add/santos');
  assert.match(h.html(),/value="UNSAVED-PRIVATE-SERIAL"/);
  assert.match(h.html(),/<option value="2021" selected>/);
  assert.equal(h.state.portfolio.collection.length,0,'a restored draft is not a saved collection record');
  assert.equal(h.calls.syncHooks.canRefresh(),false,'the existing add-draft refresh guard still applies');
  assert.doesNotMatch(JSON.stringify(h.sandbox.history.state),/UNSAVED|serial|nickname|draft/);
  await h.navigate('#settings');
  h.setField('#pf-profile-form [name="nickname"]','Private unsaved name');
  h.setField('#pf-profile-form [name="currency"]','EUR');
  await h.navigate('#alerts');
  await h.clickAction('nav-back');
  assert.equal(h.sandbox.location.hash,'#settings');
  assert.equal(h.calls.syncHooks.canRefresh(),false,'returning must not drop the unsaved profile guard');
  assert.notEqual(h.state.member.profile.nickname,'Private unsaved name');
  assert.doesNotMatch(JSON.stringify(h.sandbox.history.state),/Private|nickname|currency|draft/);
});

test('an account change prevents top Back from reviving another private view', async () => {
  const h=await firstAccount();await h.navigate('#market');
  const before=h.html();h.expireAccount();
  await h.clickAction('nav-back');
  assert.equal(h.sandbox.location.hash,'#market');
  assert.equal(h.calls.historyBack,0);
  assert.equal(h.html(),before);
});

test('an account change blocks a rendered portfolio action before it can mutate private state', async () => {
  const h = await firstAccount();
  const before = JSON.stringify(h.state.portfolio);
  h.expireAccount();
  await h.clickAction('follow', 'submariner');
  assert.equal(JSON.stringify(h.state.portfolio), before);
  assert.equal(h.state.portfolio.following.length, 0);
  assert.equal(h.calls.synced.length, 1, 'the cancelled action cannot start another account lifecycle');
});

test('an empty account opens Analytics, sample indices and trading without inventing ownership', async () => {
  const h = await firstAccount('#analytics');
  assert.equal(h.calls.fatal, 0);
  assert.equal(h.sandbox.document.title, 'Analytics — Watchify');
  assert.match(h.html(), /Your collection is the starting point/);
  assert.doesNotMatch(h.html(), /data-pf-action="valuation-report"|NaN|Infinity|undefined/);
  const before = JSON.stringify(h.state.portfolio);
  await h.clickAction('analytics-tab', undefined, 'indices');
  assert.match(h.html(), /Watchify Sample Index/);
  assert.match(h.html(), /Basket weight/);
  assert.match(h.html(), /<svg\b[^>]*role="img"/);
  await h.clickAction('analytics-index', undefined, 'Rolex');
  assert.match(h.html(), /Rolex Sample Index/);
  await h.clickAction('analytics-tab', undefined, 'trading');
  assert.match(h.html(), /Typical time to sell/);
  assert.match(h.html(), /No observed sales feed is connected/);
  assert.match(h.html(), /Sample active listings/);
  await h.change('pf-analytics-watch', 'santos');
  assert.match(h.html(), /Trading context for Cartier Santos/);
  assert.doesNotMatch(h.html(), /NaN|Infinity|undefined/);
  assert.equal(JSON.stringify(h.state.portfolio), before);
});

test('personal analytics and watch details use only recorded costs and save purchase corrections through the form', async () => {
  const h = await firstAccount();
  const entry = h.addWatch({ catalogueId: 'santos', purchasePriceGBP: 5000.25, purchaseDate: '2024-02', serial: 'PRIVATE-123' });
  h.addWatch({ catalogueId: 'submariner' });
  await h.navigate('#analytics');
  assert.match(h.html(), /1 of 2 watches with a recorded purchase price/);
  assert.match(h.html(), /Partial coverage/);
  assert.match(h.html(), /Gain on recorded purchases/);
  assert.match(h.html(), /data-pf-action="valuation-report"/);
  await h.clickAction('analytics-brand', undefined, 'Cartier');
  assert.match(h.html(), /Cartier in your collection/);
  assert.ok(h.html().includes('#collection/' + entry.id));
  await h.navigate('#collection/' + entry.id);
  assert.match(h.html(), /Since you bought it/);
  assert.match(h.html(), /2024/);
  assert.match(h.html(), /PRIVATE-123/);
  await h.clickAction('purchase-info', entry.id);
  assert.match(h.modal(), /value="5000.25"/);
  await h.submit('pf-purchase-form', { entryId: entry.id, purchasePriceGBP: '5200.50', purchaseDate: '2025-03' });
  const saved = h.state.portfolio.collection.find(item => item.id === entry.id);
  assert.equal(saved.purchasePriceGBP, 5200.5);
  assert.equal(saved.purchaseDate, '2025-03');
  assert.match(h.toast(), /purchase details have been updated/);
  await h.navigate('#analytics');
  assert.match(h.html(), /1 of 2 watches with a recorded purchase price/);
  assert.doesNotMatch(h.html(), /NaN|Infinity|undefined/);
});

test('the real valuation action downloads a PDF and releases its temporary object URL', async () => {
  const h = await firstAccount();
  h.addWatch({ catalogueId: 'santos', serial: 'OWN-123' });
  await h.navigate('#analytics');
  await h.clickAction('valuation-report');
  await h.settle();
  assert.equal(h.calls.downloads.length, 1);
  assert.match(h.calls.downloads[0].download, /^watchify-collection-valuation-\d{4}-\d{2}-\d{2}\.pdf$/);
  assert.equal(h.calls.blobs[0].type, 'application/pdf');
  const bytes = Buffer.from(await h.calls.blobs[0].arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  assert.match(h.toast(), /PDF has been downloaded/);
  h.flushDelayed();
  assert.deepEqual(h.calls.revoked, [h.calls.downloads[0].href]);
});

test('a pending valuation cancels on account, collection, currency, name or page lifecycle changes', async () => {
  for (const changed of ['account', 'collection', 'currency', 'name', 'pagehide']) {
    const h = await firstAccount();
    h.addWatch({ catalogueId: 'santos' });
    await h.navigate('#analytics');
    const pending = h.deferReport();
    await h.clickAction('valuation-report');
    assert.match(h.html(), /data-pf-action="valuation-report" disabled aria-busy="true"/);
    await h.clickAction('valuation-report');
    assert.equal(pending.calls(), 1, 'a second click cannot start a parallel report');
    if (changed === 'account') h.expireAccount();
    if (changed === 'collection') h.addWatch({ catalogueId: 'submariner' });
    if (changed === 'currency') await h.change('pf-currency', 'EUR');
    if (changed === 'name') h.state.member.profile.nickname = 'Another name';
    if (changed === 'pagehide') await h.pagehide();
    const before = h.html(), toastBefore = h.toast();
    pending.resolve(new Uint8Array([37, 80, 68, 70, 45]));
    await h.settle();
    assert.equal(h.calls.downloads.length, 0, changed);
    assert.equal(h.calls.blobs.length, 0, changed + ': no temporary object URL is created');
    if (changed === 'account' || changed === 'pagehide') {
      assert.equal(h.html(), before, changed + ': no late render');
      assert.equal(h.toast(), toastBefore, changed + ': no late notification');
    } else assert.match(h.toast(), /collection changed while the PDF was prepared/);
  }
});

test('a failed report cannot notify or rerender an account that ended while it was being generated', async () => {
  for (const changed of ['account', 'pagehide']) {
    const h = await firstAccount();
    h.addWatch({ catalogueId: 'santos' });
    await h.navigate('#analytics');
    const pending = h.deferReport();
    await h.clickAction('valuation-report');
    if (changed === 'account') h.expireAccount();
    else await h.pagehide();
    const before = h.html(), toastBefore = h.toast();
    pending.reject(new Error('The old account report failed.'));
    await h.settle();
    assert.equal(h.calls.downloads.length, 0);
    assert.equal(h.html(), before);
    assert.equal(h.toast(), toastBefore);
  }
});

test('live refresh preserves focused fields, add drafts, open dialogs and blurred profile drafts', async () => {
  const h=await firstAccount();
  assert.equal(h.calls.syncHooks.canRefresh(),true);
  h.setFocusedInput(true);assert.equal(h.calls.syncHooks.canRefresh(),false);
  h.setFocusedInput(false);h.setModalOpen(true);assert.equal(h.calls.syncHooks.canRefresh(),false);
  h.setModalOpen(false);await h.navigate('#add');assert.equal(h.calls.syncHooks.canRefresh(),false);
  await h.navigate('#settings');
  h.setField('#pf-profile-form [name="nickname"]',h.state.member.profile.nickname);
  h.setField('#pf-profile-form [name="currency"]',h.state.currency);
  assert.equal(h.calls.syncHooks.canRefresh(),true);
  h.setField('#pf-profile-form [name="nickname"]','An unsaved name');
  assert.equal(h.calls.syncHooks.canRefresh(),false,'a blurred name edit must not be lost');
  h.setField('#pf-profile-form [name="nickname"]',h.state.member.profile.nickname);
  h.setField('#pf-profile-form [name="currency"]','EUR');
  assert.equal(h.calls.syncHooks.canRefresh(),false,'a changed form selection remains a draft until submit');
});

test('an adopted collection rerenders Analytics on the current route using the new state object', async () => {
  const h=await firstAccount('#analytics');
  const entry=h.addWatch({catalogueId:'santos',purchasePriceGBP:5000});
  const original=h.state.portfolio;
  vm.runInContext('__testState.portfolio=JSON.parse(JSON.stringify(__testState.portfolio))',h.sandbox);
  assert.notEqual(h.state.portfolio,original);
  h.calls.syncHooks.onRefresh();
  assert.equal(h.sandbox.location.hash,'#analytics');
  assert.match(h.html(),/1 of 1 watch with a recorded purchase price/);
  assert.ok(h.html().includes('#collection/'+entry.id));
  assert.doesNotMatch(h.html(),/Your collection is the starting point/);
});

test('native PDF sharing awaits completion, blocks refresh and never starts a browser download', async () => {
  const h=await firstAccount('#analytics');h.addWatch({catalogueId:'santos'});
  const sent=[];let complete;
  h.useNativeSharing(payload=>{sent.push(payload);return new Promise(resolve=>{complete=resolve;});});
  await h.clickAction('valuation-report');await h.settle();
  assert.equal(sent.length,1);assert.equal(sent[0].mimeType,'application/pdf');
  assert.equal(Buffer.from(sent[0].data).subarray(0,5).toString(),'%PDF-');
  assert.equal(h.calls.syncHooks.canRefresh(),false);
  assert.equal(h.calls.downloads.length,0);assert.equal(h.toast(),'');
  complete({shared:true});await h.settle();
  assert.match(h.toast(),/PDF has been shared/);assert.equal(h.calls.syncHooks.canRefresh(),true);
  assert.equal(h.calls.downloads.length,0);
});

test('native CSV cancellation preserves data and never claims export success', async () => {
  const h=await firstAccount();h.addWatch({catalogueId:'santos'});
  const before=JSON.stringify(h.state.portfolio);
  const sent=[];
  h.useNativeSharing(payload=>{sent.push(payload);return Promise.reject(Object.assign(new Error('cancelled'),{code:'DOWNLOAD_CANCELLED'}));});
  await h.clickAction('export');await h.settle();
  assert.equal(sent.length,1);assert.equal(sent[0].mimeType,'text/csv');
  assert.match(new TextDecoder().decode(sent[0].data),/Cartier/);
  assert.equal(JSON.stringify(h.state.portfolio),before);assert.equal(h.calls.downloads.length,0);
  assert.equal(h.toast(),'');assert.equal(h.calls.syncHooks.canRefresh(),true);
});
