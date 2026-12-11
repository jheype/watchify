/* The collection stays private until its owner submits a live listing. GBP
   amounts are integer pence. Debug's offline demonstration is a separate store;
   only live listings use personally selected photographs and the connector. */
(function attachCollector(root) {
  'use strict';
  const pounds = pence => new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP',maximumFractionDigits:2,minimumFractionDigits:pence%100?2:0}).format(pence/100);
  const audiences={collectors:'Watchify collectors',dealers:'Talia dealers',both:'Collectors and Talia dealers'};
  const labels={open:'Open for offers',pending:'Awaiting reply',declined:'Declined',withdrawn:'Withdrawn',closed:'Closed',reserved:'Offer agreed',accepted:'Accepted'};
  const finish={polished:'Polished',unpolished:'Declared unpolished',unknown:'Polishing history unknown'};
  function create({esc,model,local,preview,assertActive,modal,closeModal,toast,rerender,traitIcon=()=>''}) {
    const $=s=>document.querySelector(s);
    const button=(label,action,attrs='',primary=false)=>`<button type="button" class="pf-btn ${primary?'pf-btn-primary':'pf-btn-outline'} pf-btn-small" data-offer-action="${action}"${['bid','demo-reply'].includes(action)?' data-commerce-action="offer"':''} ${attrs}>${esc(label)}</button>`;
    const demo=local&&root.WatchifyDemoMarketplace?root.WatchifyDemoMarketplace.create({catalogue:model.catalogue()}):null;
    let marketMode=local?'demo':'live';
    const demoMode=()=>marketMode==='demo';
    const demoId=value=>typeof value==='string'&&value.startsWith('demo-');
    let feed='', generation=0, busy=false, items=[], next=null, error='', ownerForm=null, query='', ceiling='', pendingLoad=null;
    async function request(action,data={}) {
      assertActive();
      if(demoMode()&&action!=='assess')throw new Error('Switch Buy to Live to use the connected marketplace.');
      if(['listing','offer','id'].some(key=>demoId(data[key])))throw new Error('A demo offer cannot be sent to the live marketplace.');
      let result;
      try{
        if(local)result=await root.webkit.messageHandlers.watchifyCollectorService.postMessage({action,data});
        else if(preview)result=await preview.collectorRequest(action,data);
        else if(location.origin==='http://127.0.0.1:3000'||(location.hostname==='127.0.0.1'&&location.protocol==='http:')){
          let key=localStorage.getItem('watchify.localBuyer.v1');
          if(!key){key='wk_local_'+(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-','');localStorage.setItem('watchify.localBuyer.v1',key);}
          const response=await fetch('/api/collector',{method:'POST',redirect:'error',cache:'no-store',credentials:'omit',
            headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify({action,data})});
          result=await response.json();
        }else throw new Error();
      }catch(e){assertActive();throw new Error('Could not reach Watchify. Check the connection and try again.');}
      assertActive();
      if(!result||result.error||result.ok===false)throw new Error(result?.error?.message||result?.message||'The service could not complete this request.');
      return result;
    }
    async function marketRequest(action,data={},mode=marketMode){
      assertActive();
      if(mode!==marketMode)throw new Error('The marketplace mode changed. Open this action again.');
      if(mode==='demo'){
        if(!local||!demo)throw new Error('The bundled demo marketplace is unavailable.');
        return demo.request(action,data);
      }
      return request(action,data);
    }
    function pairMac() {
      return local && root.webkit?.messageHandlers?.watchifyMacPairing ?
        '<button type="button" class="pf-text-link" data-pf-action="pair-mac">Connect Mac</button>' : '';
    }
    function assessment(a) {
      if(!a)return '';
      const issues=a.issues.map(item=>`<li>${esc(item)}</li>`).join('');
      const notes=a.observations.map(o=>`<li><strong>${esc(o.component.replaceAll('_',' '))}</strong> · ${esc(o.finding)}</li>`).join('');
      return `<div class="co-review"><strong>${a.usable?(a.grade==='unknown'?'Grade undetermined':'Suggested condition · '+esc(a.grade)):'Another photograph is needed'}</strong>
        ${a.usable?`<p>Visible wear: ${esc(a.wear)}. ${a.polishing==='possible'?'Possible signs of refinishing.':'Polishing history cannot be established from this photo.'}</p>`:''}
        ${issues||notes?`<ul>${issues}${notes}</ul>`:''}<small>Photo review · ${esc(String(a.date).slice(0,10))}. Authenticity, movement and water resistance require inspection.</small></div>`;
    }
    function photoControls(draft) {
      return `<div class="co-photo-controls" aria-live="polite">${assessment(draft.assessment)}
        ${draft.image?`<p>Analyse this photograph with OpenAI for marks on the case, crystal and bracelet.</p>
        <button class="pf-btn pf-btn-outline pf-btn-small" type="button" data-pf-action="assess-photo" ${draft.reviewBusy?'disabled':''}>${draft.reviewBusy?'Analysing photograph…':draft.assessment?'Analyse again':'Analyse condition'}</button>
        ${draft.assessment?.usable&&draft.assessment.grade!=='unknown'?`<button type="button" class="pf-text-link" data-pf-action="apply-grade">Use ${esc(draft.assessment.grade)}</button>`:''}`:''}
        ${draft.reviewError?`<p class="pf-form-error" role="alert">${esc(draft.reviewError)}</p>${pairMac()}`:''}</div>`;
    }
    function publication(entry){
      if(local&&demoMode())return `<section class="pf-panel co-publish"><h2>Explore the marketplace</h2><p>Demo watches are separate from your private collection. Switch Buy to Live when you want to list your own watch.</p><a class="pf-btn pf-btn-outline" href="#buy">Open Buy</a></section>`;
      return `<section class="pf-panel co-publish"><h2>Offers for your watch</h2><p>Choose who can bid and set your asking price in GBP.</p>
        ${entry.image?.startsWith('data:image/')?button('List for offers','publish',`data-entry="${esc(entry.id)}"`,true):`<a class="pf-btn pf-btn-outline" href="#edit/${esc(entry.id)}">Add a listing photograph</a>`}
        <a class="pf-text-link" href="#buy/mine">My listings</a></section>`;
    }
    const tabs=[['browse','Browse'],['mine','My listings'],['sent','Sent offers']];
    const brands=[...new Set(model.catalogue().map(watch=>watch.brand))].sort((a,b)=>a.localeCompare(b));
    const brandButtons=()=>[['','All brands'],...brands.map(brand=>[brand,brand])].map(([value,label])=>
      `<button type="button" data-offer-action="filter-brand" data-brand="${esc(value)}" aria-pressed="${query.toLocaleLowerCase('en-GB')===value.toLocaleLowerCase('en-GB')}">${esc(label)}</button>`).join('');
    function traits(w,showPolishing=false){
      const setLabel=({full:'Full set',papers:'Papers only',watch:'Watch only'})[w.set];
      return `<div class="co-traits" aria-label="Declared watch details"><span class="co-trait" data-trait="condition">${traitIcon('condition',w.condition)}${esc(w.condition)}</span>${setLabel?`<span class="co-trait" data-trait="set">${traitIcon('set',w.set)}${esc(setLabel)}</span>`:''}${showPolishing?`<span class="co-trait" data-trait="polishing">${traitIcon('polishing',w.polishing)}${esc(finish[w.polishing]||finish.unknown)}</span>`:''}</div>`;
    }
    function gallery(lot){
      const w=lot.watch;
      // Live listings keep exactly their supplied photograph. Reference galleries
      // exist only in the separate, local demonstration store.
      if(!demoMode()||!lot.demo||!demoId(lot.id))return `<img class="co-inspect-photo" src="${esc(w.photo)}" alt="${esc(w.brand+' '+w.model)}">`;
      const photos=Array.isArray(w.photos)?w.photos:[];
      const views=photos.length&&photos.length<=3&&photos.every(photo=>/^assets\/[a-z-]+\.jpg$/.test(photo.src))?photos:[{src:w.photo,label:'Front view'}];
      if(views.length===1)return `<img class="co-inspect-photo" src="${esc(w.photo)}" alt="${esc(w.brand+' '+w.model+' — reference photograph')}"><p class="co-gallery-label">Reference photo · Demo</p>`;
      return `<section class="co-gallery" aria-label="Reference photographs"><div id="co-reference-gallery" class="co-gallery-track" tabindex="0" role="group" aria-label="Reference photographs. Swipe or use left and right arrow keys.">${views.map((photo,index)=>`<figure class="co-gallery-slide" role="group" aria-roledescription="slide" aria-label="${index+1} of ${views.length}: ${esc(photo.label)}"><img class="co-inspect-photo" src="${esc(photo.src)}" alt="${esc(w.brand+' '+w.model+' — '+photo.label+' (reference photograph)')}" width="720" height="720"><figcaption class="co-gallery-caption">${esc(photo.label)}</figcaption></figure>`).join('')}</div><div class="co-gallery-footer"><span class="co-gallery-label">Reference photos · Demo</span><span class="co-gallery-count" aria-live="polite" aria-atomic="true">1 / ${views.length}</span></div><div class="co-gallery-pagination" role="group" aria-label="Choose a reference photograph">${views.map((photo,index)=>`<button type="button" data-gallery-index="${index}" aria-controls="co-reference-gallery" aria-label="Photo ${index+1} of ${views.length}: ${esc(photo.label)}"${index===0?' aria-current="true"':''}><span aria-hidden="true"></span></button>`).join('')}</div></section>`;
    }
    function bindGallery(){
      const track=$('#co-reference-gallery');if(!track?.addEventListener)return;
      const container=track.closest('.co-gallery'),slides=[...track.querySelectorAll('.co-gallery-slide')];
      const buttons=[...container.querySelectorAll('[data-gallery-index]')],count=container.querySelector('.co-gallery-count');
      let current=0;
      const position=index=>slides[index].offsetLeft-slides[0].offsetLeft;
      function select(index){
        if(!Number.isInteger(index)||index<0||index>=slides.length)return;
        track.scrollTo({left:position(index),behavior:root.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
      }
      function sync(){
        const nearest=slides.reduce((best,_,index)=>Math.abs(position(index)-track.scrollLeft)<Math.abs(position(best)-track.scrollLeft)?index:best,0);
        if(nearest===current)return;current=nearest;
        buttons.forEach((button,index)=>index===current?button.setAttribute('aria-current','true'):button.removeAttribute('aria-current'));
        count.textContent=(current+1)+' / '+slides.length;
      }
      buttons.forEach(button=>button.addEventListener('click',()=>select(Number(button.dataset.galleryIndex))));
      track.addEventListener('scroll',sync,{passive:true});
      track.addEventListener('keydown',event=>{
        const index=event.key==='ArrowRight'?Math.min(current+1,slides.length-1):event.key==='ArrowLeft'?Math.max(current-1,0):event.key==='Home'?0:event.key==='End'?slides.length-1:null;
        if(index===null)return;event.preventDefault();select(index);
      });
    }
    function page(tab) {
      const description=demoMode()?({browse:'Find your next watch.',mine:'Your collection stays private.',sent:'Your simulated offers, in this session.'})[tab]:({browse:'Find your next watch.',mine:'Your published watches and incoming offers.',sent:'Keep track of your offers.'})[tab];
      const modes=local?`<div id="co-market-mode" role="group" aria-label="Marketplace mode">${[['demo','Demo'],['live','Live']].map(([mode,label])=>`<button type="button" id="co-market-mode-${mode}" data-offer-action="market-mode" data-mode="${mode}" aria-pressed="${marketMode===mode}">${label}</button>`).join('')}</div>`:'';
      const notice=local?`<div class="co-demo-notice" data-market-mode="${marketMode}"><span><strong>${demoMode()?'Demonstration':'Live marketplace'}</strong> · ${demoMode()?'Sample listings. Offers stay in this session.':'Connected listings and real offers.'}</span>${demoMode()?button('Reset demo','reset-demo','id="co-reset-demo"'):''}</div>`:'';
      return `<div class="co-marketplace" data-feed="${esc(tab)}" data-market-mode="${marketMode}"><div class="pf-page-heading co-market-heading"><div><p class="co-market-eyebrow">The collector marketplace</p><h1>Buy</h1><p>${description}</p></div>${modes}</div>${notice}
        <nav class="co-tabs" aria-label="Buying and selling">${tabs.map(([key,label])=>`<a href="#buy/${key}" ${tab===key?'aria-current="page"':''}>${label}</a>`).join('')}</nav>
        ${tab==='browse'?`<div class="co-search-discovery"><form id="co-filter" class="co-filter"><label class="co-find"><span class="sr-only">Search listings</span><input name="query" type="search" maxlength="100" placeholder="Brand, model or reference" value="${esc(query)}"></label>
          <button type="submit" class="pf-btn pf-btn-outline pf-btn-small">Search</button>
          <details class="co-price-filter" ${ceiling?'open':''}><summary>${ceiling?'Up to '+esc(pounds(Math.round(Number(ceiling)*100))):'Price filter'}</summary><label>Maximum price · GBP<input name="ceiling" type="number" inputmode="decimal" step="0.01" min="0.01" max="10000000" placeholder="Any price" value="${esc(ceiling)}"></label></details></form>
          <div class="co-brand-filters" id="co-brand-filters" role="group" aria-label="Search listings by brand">${brandButtons()}</div></div>`:''}
        <div id="co-feed" data-feed="${esc(tab)}" data-market-mode="${marketMode}" aria-live="polite"></div></div>`;
    }
    function offerRow(lot,b){
      const args=`data-listing="${esc(lot.id)}" data-offer="${esc(b.id)}"`;
      if(lot.demo)return `<div class="co-offer co-demo-result" data-demo="true" data-offer-status="${esc(b.status)}"><div><strong>${esc(pounds(b.amount))}</strong> · Your simulated offer<small>${b.status==='pending'?'Demo · Awaiting simulated reply':'Demo · '+esc(labels[b.status])}</small><p>${b.status==='accepted'?'Simulated acceptance. No watch is reserved for purchase.':b.status==='declined'?'Simulated decline. You can try another demo offer.':'This offer stays in this session; no seller is contacted.'}</p></div>${b.status==='pending'?button('Simulate reply','demo-reply',args,true)+button('Withdraw demo offer','withdrawBid',args):''}</div>`;
      return `<div class="co-offer" data-offer-status="${esc(b.status)}"><div><strong>${esc(pounds(b.amount))}</strong> · ${esc(b.label)}<small>${esc(labels[b.status])}</small>
        ${b.contact?`<p>Arrange collection or delivery with <strong>${esc(b.contact)}</strong>.</p>`:''}</div>
        ${b.status==='pending'?(lot.owned?button('Review offer','review',args,true):button('Withdraw offer','withdrawBid',args)):''}</div>`;
    }
    function card(lot){
      const w=lot.watch;
      const canBid=!lot.offers.length||(lot.demo&&!lot.offers.some(offer=>['pending','accepted'].includes(offer.status)));
      return `<article class="pf-panel co-listing" data-listing-status="${esc(lot.status)}"${lot.demo?' data-demo="true"':''}><div class="co-identity">
        <button type="button" class="co-open-photo" data-offer-action="inspect" data-listing="${esc(lot.id)}" aria-label="View ${esc(w.brand+' '+w.model)}">
          <img src="${esc(w.photo)}" alt="" width="360" height="345"><span class="box-year">${esc(w.year)}</span>${demoMode()&&lot.demo&&w.photos?.length>1?`<span class="co-photo-count">${w.photos.length} photos</span>`:''}</button>
        <div class="co-ident-text"><p class="pf-micro">${esc(w.brand)}</p><h2><button class="co-listing-name" type="button" data-offer-action="inspect" data-listing="${esc(lot.id)}">${esc(w.model)}</button></h2>
          <p>${esc(w.reference)}</p><span class="co-asking"><strong>${esc(pounds(lot.asking))}</strong> asking</span></div></div>
        ${traits(w)}
        <p class="co-status" data-status="${esc(lot.status)}">${lot.demo?'<span class="co-demo-label">Demo listing</span> ':''}<span class="co-status-label">${esc(labels[lot.status])}</span>${lot.owned?' · '+esc(audiences[lot.audience]):''}</p>
        ${lot.offers.map(b=>offerRow(lot,b)).join('')}
        ${lot.status==='open'?(lot.owned?button('Withdraw listing','withdrawListing',`data-listing="${esc(lot.id)}"`):
          canBid?button(lot.demo?'Simulate offer':'Make an offer','bid',`data-listing="${esc(lot.id)}"`,true):''):''}</article>`;
    }
    function draw(){
      const target=$('#co-feed');if(!target)return;
      const none=demoMode()?{browse:'No demo watches match this search.',mine:'Your private watches are not published in this demonstration. Switch to Live to manage connected listings.',sent:'Try a simulated offer from Browse. It will appear here for this session.'}:{browse:query||ceiling?'No watches match this search.':'No watches for sale yet. Pieces appear here when their owners list them for Watchify collectors.',mine:'Your published watches and incoming offers will appear here.',sent:'Offers you make appear here with the seller’s response.'};
      const filters=$('#co-brand-filters');if(filters)filters.innerHTML=brandButtons();
      target.innerHTML=`<div class="co-feed-toolbar"><strong>${(demoMode()?{browse:'Demo watches',mine:'My listings',sent:'Simulated offers'}:{browse:'Available watches',mine:'My listings',sent:'My offers'})[feed]}${items.length?` <span class="co-result-count">${items.length}${next?'+':''}</span>`:''}</strong>${button('Refresh','refresh',busy?'disabled':'')}</div>
        ${error?`<p class="pf-form-error" role="alert">${esc(error)}</p>${demoMode()?'':pairMac()}`:''}
        ${!items.length?`<div class="pf-panel co-empty"${busy?' aria-busy="true"':''}><span class="co-empty-symbol" aria-hidden="true"><svg class="icon" viewBox="0 0 24 24"><path d="M9 2h6l1 5M9 22h6l1-5M8 7l1-5M8 17l1 5M7 7h10v10H7zM12 9v3l2 2"/></svg></span><p>${busy?'Loading watches…':error?'Could not load these watches.':esc(none[feed])}</p>${!demoMode()&&!busy&&!error&&feed==='mine'?'<a class="pf-text-link" href="#portfolio">Choose a watch from your collection</a>':''}</div>`:`<div class="co-grid" data-feed="${esc(feed)}" data-market-mode="${marketMode}">${items.map(card).join('')}</div>`}
        ${next?button('Load more','more',busy?'disabled':''):''}`;
    }
    async function fetchFeed(more=false){
      const ticket=++generation,mode=marketMode;busy=true;error='';draw();
      try{const args=more&&next?{before:next}:{};
        if(feed==='browse'){if(query)args.query=query;if(ceiling)args.maximum=Math.round(Number(ceiling)*100);}
        const result=await marketRequest(feed,args,mode);
        if(ticket!==generation)return;
        items=more?[...items,...result.items]:result.items;next=result.next;
      }catch(e){if(ticket===generation)error=e.message;}
      finally{if(ticket===generation){busy=false;draw();}}
    }
    function load(more=false){
      const pending=fetchFeed(more);pendingLoad=pending;
      const finished=()=>{if(pendingLoad===pending)pendingLoad=null;};
      pending.then(finished,finished);
      return pending;
    }
    function enter(tab){
      if(!tabs.some(([key])=>key===tab))tab='browse';
      if(feed!==tab){feed=tab;items=[];next=null;return load();}
      draw();return pendingLoad||Promise.resolve();
    }
    function leave(){if(feed){++generation;feed='';items=[];next=null;error='';busy=false;pendingLoad=null;}}
    function switchMode(mode){
      if(!local||!['demo','live'].includes(mode)||mode===marketMode)return;
      if(ownerForm?.sending){toast('Finish the current action before switching marketplace.');return;}
      const tab=feed||'browse';
      ownerForm=null;closeModal();leave();marketMode=mode;query='';ceiling='';
      if(typeof rerender==='function')rerender();
      else{const container=$('.co-marketplace');if(container)container.outerHTML=page(tab);enter(tab);}
      $('#co-market-mode-'+mode)?.focus?.({preventScroll:true});
    }
    const contactField='<label>Contact email<input name="contact" type="email" autocomplete="email" maxlength="254" required></label><small>Shared with the other party only when an offer is accepted.</small>';
    const declarations='<label>Wear history<select name="wearHistory" required><option value="">Choose a history</option><option value="unknown">Unknown</option><option value="worn">Previously worn</option><option value="unworn">Never worn</option></select></label>'+
      '<label>Visible wear<select name="visibleWear" required><option value="">Choose visible wear</option><option value="none">No visible marks</option><option value="minor">Minor marks</option><option value="visible">Noticeable wear</option></select></label>'+
      '<label class="co-confirm"><input type="checkbox" name="confirmed" required> I confirm the photograph, condition and polishing declaration.</label>';
    const amountField=(label,value='')=>`<label>${label} · GBP<input name="amount" type="number" min="0.01" max="10000000" step="0.01" inputmode="decimal" required value="${esc(value)}"></label>`;
    function form(title,intro,fields,submit,operation,{commerceAction}={}){
      modal(title,`<form id="co-action-form" class="pf-modal-form" data-market-mode="${marketMode}"><p>${intro}</p>${fields}<p class="pf-form-error" id="co-error" role="alert"></p>
        <button type="submit" class="pf-btn pf-btn-primary"${commerceAction==='offer'?' data-commerce-action="offer"':''}>${esc(submit)}</button></form>`);
      ownerForm={element:$('#co-action-form'),operation,mode:marketMode,sending:false};
    }
    document.addEventListener('click',async event=>{
      const el=event.target.closest('[data-offer-action]');if(!el)return;
      const action=el.dataset.offerAction;
      try{
        assertActive();
        if(action==='market-mode'){switchMode(el.dataset.mode);return;}
        if(action==='reset-demo'){
          if(!local||!demoMode()||ownerForm?.sending)return;
          ownerForm=null;closeModal();await marketRequest('reset');query='';ceiling='';items=[];next=null;
          if(typeof rerender==='function')rerender();
          await load();$('#co-reset-demo')?.focus?.({preventScroll:true});toast('Demo reset. Sample listings restored.');return;
        }
        if(action==='refresh'||action==='more'){void load(action==='more');return;}
        if(action==='filter-brand'){
          const brand=el.dataset.brand;
          if(brand!==''&&!brands.includes(brand))return;
          query=brand;const search=$('#co-filter input[name="query"]');if(search)search.value=query;
          items=[];next=null;void load();return;
        }
        const lot=items.find(x=>x.id===el.dataset.listing),offer=lot?.offers.find(x=>x.id===el.dataset.offer);
        if(action==='publish'){
          if(demoMode()){toast('Switch Buy to Live to publish a real listing.');return;}
          const entry=model.collection().find(e=>e.id===el.dataset.entry);
          if(!entry?.image?.startsWith('data:image/'))return;
          const id=crypto.randomUUID(),w=model.find(entry.catalogueId);
          form('List for offers',`Publish the selected photo, ${esc(w.brand+' '+w.model+' '+w.reference)}, year, set, declared condition and polishing history. Check the photo for visible serials or documents.`,
            '<label>Who can bid?<select name="audience" required><option value="">Choose audience</option><option value="dealers">Talia dealers</option><option value="collectors">Watchify collectors</option><option value="both">Collectors and Talia dealers</option></select></label>'+
            amountField('Asking price')+declarations+contactField,'Publish listing',async (values,mode)=>{
              await marketRequest('publish',{id,piece:entry.id+'@'+entry.addedAt,catalogueId:entry.catalogueId,year:entry.year,set:entry.set,condition:entry.condition,
                polishing:entry.polishing||'unknown',wearHistory:values.wearHistory,visibleWear:values.visibleWear,conditionConfirmed:values.confirmed==='on',photo:entry.image,asking:values.amount,contact:values.contact,audience:values.audience},mode);
              return ['buy/mine','Listing published.'];
            });return;
        }
        if(!lot)return;
        if(action==='inspect'){
          const w=lot.watch;
          const canBid=!lot.offers.length||(lot.demo&&!lot.offers.some(b=>['pending','accepted'].includes(b.status)));
          modal(w.brand+' '+w.model,`<div class="co-inspection"${lot.demo?' data-demo="true"':''}>${lot.demo?'<p class="co-demo-label">Demonstration · Sample listing</p>':''}${gallery(lot)}<div class="co-inspect-summary"><p class="co-inspect-reference">${esc(w.reference)} · ${esc(w.year)}</p><p class="co-inspect-price"><span>${lot.demo?'Demo asking price':'Asking price'}</span><strong>${esc(pounds(lot.asking))}</strong></p><span class="co-status" data-status="${esc(lot.status)}">${lot.demo?'Demo · ':''}<span class="co-status-label">${esc(labels[lot.status])}</span></span>${traits(w,true)}</div>${!lot.owned&&canBid&&lot.status==='open'?button(lot.demo?'Simulate offer':'Make an offer','bid',`data-listing="${esc(lot.id)}"`,true):''}<dl class="pf-dl">${[
            ['Reference',w.reference],['Year',w.year],['Condition',w.condition],
            ['Set',({full:'Full set',papers:'Papers only',watch:'Watch only'})[w.set]],['Polishing',finish[w.polishing]],
            ['Wear history',({unworn:'Never worn',worn:'Previously worn',unknown:'Unknown'})[w.wearHistory]||'Unknown'],['Visible wear',w.visibleWear||'Unknown']
          ].map(([label,value])=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
            ${lot.offers.map(b=>offerRow(lot,b)).join('')}</div>`);
          bindGallery();return;
        }
        if(action==='bid'){
          if(lot.demo){
            form('Simulate an offer',`<strong>Demonstration.</strong> ${esc(lot.watch.brand+' '+lot.watch.model)} · Demo asking ${esc(pounds(lot.asking))}. This stays in the current session and does not contact a seller.`,amountField('Your demo offer',lot.asking/100),'Save demo offer',async (v,mode)=>{
              await marketRequest('bid',{listing:lot.id,amount:v.amount},mode);return ['buy/sent','Demo offer saved for this session.'];
            },{commerceAction:'offer'});return;
          }
          const id=crypto.randomUUID();
          form('Make an offer',`${esc(lot.watch.brand+' '+lot.watch.model)} · Asking ${esc(pounds(lot.asking))}.`,amountField('Your offer',lot.asking/100)+contactField,'Send offer',async (v,mode)=>{
            await marketRequest('bid',{listing:lot.id,id,amount:v.amount,contact:v.contact},mode);return ['buy/sent','Your offer was sent.'];
          },{commerceAction:'offer'});return;
        }
        const args={listing:lot.id,...offer&&{offer:offer.id}};
        if(action==='demo-reply'&&lot.demo&&offer&&demoMode()){
          const reply=await marketRequest('reply',args);await load();
          closeModal();toast(reply.status==='accepted'?'Demo reply: offer accepted in the simulation.':'Demo reply: offer declined in the simulation.');return;
        }
        if(action==='review'&&offer){
          form('Review offer',`<strong>${esc(offer.label)}</strong> offered <strong>${esc(pounds(offer.amount))}</strong> for ${esc(lot.watch.model)}. Accepting reserves this watch, closes other bids and shares contact details. You arrange payment and delivery directly.`,
            '<label>Your decision<select name="decision" required><option value="">Choose a response</option><option value="accept">Accept offer</option><option value="decline">Decline offer</option></select></label>',
            'Confirm response',async (v,mode)=>{await marketRequest(v.decision,args,mode);return ['buy/mine',v.decision==='accept'?'Offer accepted.':'Offer declined.'];});
        }else if(action==='withdrawListing'||action==='withdrawBid'){
          const listing=action==='withdrawListing';
          form(lot.demo?'Withdraw demo offer?':listing?'Withdraw listing?':'Withdraw offer?',lot.demo?'This updates only the simulated offer in this session.':listing?'This closes all pending offers for this watch.':'The seller will see that you withdrew your offer.','',
            lot.demo?'Withdraw demo offer':listing?'Withdraw listing':'Withdraw offer',async(_v,mode)=>{await marketRequest(action,args,mode);return [listing?'buy/mine':'buy/sent',lot.demo?'Demo offer withdrawn.':'Withdrawal saved.'];});
        }
      }catch(e){toast(e.message);}
    });
    document.addEventListener('submit',async event=>{
      const f=event.target;
      if(f.id==='co-filter'){
        event.preventDefault();const data=new FormData(f);query=String(data.get('query')||'').trim();ceiling=String(data.get('ceiling')||'');
        items=[];next=null;void load();return;
      }
      if(f.id!=='co-action-form')return;event.preventDefault();
      const active=ownerForm;if(active?.element!==f||active.sending)return;
      active.sending=true;const submit=f.querySelector('[type=submit]');submit.disabled=true;
      try{
        assertActive();if(active.mode!==marketMode)throw new Error('The marketplace mode changed. Open this action again.');
        const values=Object.fromEntries(new FormData(f));if(values.amount)values.amount=Math.round(Number(values.amount)*100);
        const [route,msg]=await active.operation(values,active.mode);
        if(ownerForm!==active||!f.isConnected)return;
        closeModal();toast(msg);
        if(location.hash==='#'+route)await load();else location.hash=route;
      }catch(e){if(f.isConnected)f.querySelector('#co-error').textContent=e.message;}
      finally{active.sending=false;if(submit.isConnected)submit.disabled=false;}
    });
    return {request,assessment,photoControls,publication,page,enter,leave,reload:()=>load()};
  }
  root.WatchifyCollector=Object.freeze({create});
})(globalThis);
