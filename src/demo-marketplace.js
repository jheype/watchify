/* Offline demonstration listings for the Debug iPhone app.
 * This module has no transport, credentials or persistence. Its eight listings
 * and latest offer per listing live only in this web-view session. Catalogue
 * photographs are bundled references, never photographs from private holdings.
 */
(function attachDemoMarketplace(root) {
  'use strict';

  const SEEDS = Object.freeze([
    ['submariner', 10950, 'full', 'Excellent', 'unpolished', 'worn', 'minor'],
    ['santos', 6250, 'full', 'Very good', 'polished', 'worn', 'visible'],
    ['datejust', 11750, 'full', 'Unworn', 'unpolished', 'unworn', 'none'],
    ['speedmaster', 5500, 'full', 'Excellent', 'unknown', 'worn', 'minor'],
    ['black-bay', 2950, 'full', 'Very good', 'unpolished', 'worn', 'minor'],
    ['gmt-pepsi', 17450, 'full', 'Excellent', 'unpolished', 'worn', 'minor'],
    ['cartier-tank', 3050, 'papers', 'Excellent', 'unknown', 'worn', 'minor'],
    ['royal-oak', 29500, 'full', 'Very good', 'polished', 'worn', 'visible']
  ].map(seed => Object.freeze(seed)));
  // These are catalogue reference views, never evidence of the sample listing's
  // condition or included documents. Only known model/reference pairs get angles.
  const REFERENCE_VIEWS = Object.freeze({
    submariner: { reference: '126610LN', views: [['submariner-dial', 'Dial close-up'], ['submariner-detail', 'Case detail']] },
    santos: { reference: 'WSSA0010', views: [['santos-dial', 'Dial close-up'], ['santos-back', 'Case back and bracelet']] },
    speedmaster: { reference: '310.30.42.50.01.002', views: [['speedmaster-angle', 'Front angle'], ['speedmaster-side', 'Crown and pushers']] },
    'gmt-pepsi': { reference: '126710BLRO', views: [['gmt-dial', 'Dial close-up'], ['gmt-side', 'Side profile']] }
  });
  const clone = value => JSON.parse(JSON.stringify(value));
  const fail = message => { throw new Error(message); };
  const isDemoId = value => typeof value === 'string' && value.startsWith('demo-');

  function create({ catalogue }) {
    let sequence = 0;
    const listings = SEEDS.map(([catalogueId, askingGBP, set, condition, polishing, wearHistory, visibleWear]) => {
      const watch = catalogue.find(item => item.id === catalogueId);
      if (!watch || !/^assets\/[a-z-]+\.webp$/.test(watch.image)) fail('The bundled demo catalogue is unavailable.');
      const reference = REFERENCE_VIEWS[catalogueId];
      const photos = [{ src: watch.image.replace(/\.webp$/, '.jpg'), label: 'Front view' }];
      if (reference?.reference === watch.reference) {
        photos.push(...reference.views.map(([name, label]) => ({ src: 'assets/' + name + '.jpg', label })));
      }
      return {
        id: 'demo-' + catalogueId, demo: true, owned: false, audience: 'collectors',
        asking: askingGBP * 100, status: 'open', offers: [],
        watch: {
          brand: watch.brand, model: watch.model, reference: watch.reference,
          year: watch.year, photo: photos[0].src, photos,
          set, condition, polishing, wearHistory, visibleWear
        }
      };
    });

    function fields(data, allowed) {
      if (!data || typeof data !== 'object' || Array.isArray(data)
          || Object.keys(data).some(key => !allowed.includes(key))) fail('This action is not part of the demonstration.');
    }
    function listing(id) {
      const lot = listings.find(item => item.id === id);
      if (!lot) fail('Choose a watch from the demo marketplace.');
      return lot;
    }
    function amount(value) {
      if (!Number.isSafeInteger(value) || value < 1 || value > 1000000000) fail('Enter a valid demo offer in GBP.');
      return value;
    }
    function pending(data) {
      const lot = listing(data.listing), offer = lot.offers.find(item => item.id === data.offer);
      if (!offer || offer.status !== 'pending') fail('This demo offer is no longer awaiting a reply.');
      return { lot, offer };
    }
    function request(action, data = {}) {
      if (action === 'browse') {
        fields(data, ['query', 'maximum']);
        if (data.query !== undefined && (typeof data.query !== 'string' || data.query.length > 100)) fail('Use a shorter demo search.');
        if (data.maximum !== undefined) amount(data.maximum);
        const query = (data.query || '').trim().toLocaleLowerCase('en-GB');
        const visible = listings.filter(lot => (!query || [lot.watch.brand, lot.watch.model, lot.watch.reference].join(' ').toLocaleLowerCase('en-GB').includes(query))
          && (data.maximum === undefined || lot.asking <= data.maximum));
        return { items: clone(visible), next: null, demo: true };
      }
      if (action === 'mine' || action === 'sent') {
        fields(data, []);
        return { items: action === 'mine' ? [] : clone(listings.filter(lot => lot.offers.length)), next: null, demo: true };
      }
      if (action === 'bid') {
        fields(data, ['listing', 'amount']);
        const lot = listing(data.listing), value = amount(data.amount);
        if (lot.status !== 'open' || lot.offers.some(offer => offer.status === 'pending')) fail('Finish the existing demo offer first.');
        const offer = { id: 'demo-offer-' + (++sequence), amount: value, status: 'pending', label: 'Your simulated offer', demo: true };
        lot.offers = [offer];
        return { ok: true, demo: true, offer: clone(offer) };
      }
      if (action === 'reply') {
        fields(data, ['listing', 'offer']);
        const { lot, offer } = pending(data);
        // A deterministic demo outcome, never a seller decision or live quote.
        offer.status = offer.amount >= Math.round(lot.asking * .95) ? 'accepted' : 'declined';
        lot.status = offer.status === 'accepted' ? 'reserved' : 'open';
        return { ok: true, demo: true, status: offer.status };
      }
      if (action === 'withdrawBid') {
        fields(data, ['listing', 'offer']);
        const { offer } = pending(data);
        offer.status = 'withdrawn';
        return { ok: true, demo: true };
      }
      if (action === 'reset') {
        fields(data, []);
        listings.forEach(lot => { lot.status = 'open'; lot.offers = []; });
        return { ok: true, demo: true };
      }
      fail('Demo actions cannot publish a watch or contact a seller.');
    }
    return Object.freeze({ request });
  }

  const api = Object.freeze({ create, isDemoId });
  root.WatchifyDemoMarketplace = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
