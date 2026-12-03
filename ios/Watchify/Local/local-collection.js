/* The Debug app supplies this file and the two native handlers from its own bundle. */
(async function openLocalCollection(root) {
  'use strict';
  const bridge = root.webkit.messageHandlers.watchifyLocalWorkspace;
  const modelAPI = root.WatchifyPortfolioModel;
  const state = { currency: 'GBP', member: { profile: { nickname: 'Collector' } } };
  let revision = null;
  let saving = false;

  function snapshot() {
    return {
      version: 1, portfolio: modelAPI.validate(state.portfolio),
      currency: state.currency, nickname: state.member.profile.nickname
    };
  }

  function restore(value) {
    if (value?.version !== 1 || !['GBP', 'USD', 'EUR'].includes(value.currency)
        || typeof value.nickname !== 'string' || !value.nickname.trim() || value.nickname.length > 60) {
      throw new Error('The saved collection could not be read.');
    }
    state.portfolio = modelAPI.validate(value.portfolio);
    state.currency = value.currency;
    state.member.profile.nickname = value.nickname;
  }

  function seed() {
    delete state.portfolio;
    const model = modelAPI.create({ state });
    model.add({ catalogueId: 'submariner', purchasePriceGBP: 8900, purchaseDate: '2023-08' });
    model.add({ catalogueId: 'santos', purchasePriceGBP: 5800, purchaseDate: '2021-05' });
    model.add({ catalogueId: 'speedmaster', purchasePriceGBP: 6100, purchaseDate: '2022-10' });
    model.toggleFollow('gmt-pepsi');
  }

  async function commit(change) {
    if (saving) throw new Error('A change is being saved. Try again in a moment.');
    saving = true;
    let before;
    try {
      before = JSON.stringify(snapshot());
      const result = change();
      const payload = JSON.stringify(snapshot());
      const receipt = await bridge.postMessage({ operation: 'save', revision, payload });
      if (receipt?.ok !== true || typeof receipt.revision !== 'string') {
        throw new Error(receipt?.message || 'The change could not be saved on this device.');
      }
      revision = receipt.revision;
      return result;
    } catch (error) {
      if (before) restore(JSON.parse(before));
      throw error;
    } finally {
      saving = false;
    }
  }

  const saved = await bridge.postMessage({ operation: 'read' });
  if (saved?.ok !== true) throw new Error('The saved collection could not be opened.');
  if (saved.payload === null && saved.revision === null) {
    modelAPI.create({ state });
    await commit(seed);
  } else {
    if (typeof saved.revision !== 'string' || typeof saved.payload !== 'string') throw new Error('Invalid local collection.');
    restore(JSON.parse(saved.payload));
    revision = saved.revision;
  }
  document.documentElement.classList.add('watchify-local');
  await root.WatchifyPortfolio.mount({ state, local: { commit, seed } });
})(globalThis).catch(() => {
  const main = document.getElementById('main');
  main.innerHTML = '<section class="pf-empty"><h1>Collection unavailable</h1><p>Unlock your iPhone and try opening your saved collection again.</p><button class="pf-btn pf-btn-primary" type="button">Try again</button></section>';
  main.querySelector('button').addEventListener('click', () => location.reload());
});
