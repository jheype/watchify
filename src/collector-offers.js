/* The collection stays private until its owner submits a listing. GBP amounts
   in the connector are integer pence. Only render a personally selected photo. */
(function attachCollector(root) {
  'use strict';
  const pounds = pence => new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP',maximumFractionDigits:2,minimumFractionDigits:pence%100?2:0}).format(pence/100);
  const audiences={collectors:'Watchify collectors',dealers:'Talia dealers',both:'Collectors and Talia dealers'};
  const labels={open:'Open for offers',pending:'Awaiting reply',declined:'Declined',withdrawn:'Withdrawn',closed:'Closed',reserved:'Offer agreed',accepted:'Accepted'};
  const finish={polished:'Polished',unpolished:'Declared unpolished',unknown:'Polishing history unknown'};
  function create({esc,model,local,preview,assertActive,modal,closeModal,toast}) {
    const $=s=>document.querySelector(s);
    const button=(label,action,attrs='',primary=false)=>`<button type="button" class="pf-btn ${primary?'pf-btn-primary':'pf-btn-outline'} pf-btn-small" data-offer-action="${action}" ${attrs}>${esc(label)}</button>`;
    let feed='', generation=0, busy=false, items=[], next=null, error='', ownerForm=null, query='', ceiling='';
    async function request(action,data={}) {
      assertActive();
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
      return `<section class="pf-panel co-publish"><h2>Offers for your watch</h2><p>Choose who can bid and set your asking price in GBP.</p>
        ${entry.image?.startsWith('data:image/')?button('List for offers','publish',`data-entry="${esc(entry.id)}"`,true):`<a class="pf-btn pf-btn-outline" href="#edit/${esc(entry.id)}">Add a listing photograph</a>`}
        <a class="pf-text-link" href="#buy/mine">My listings</a></section>`;
    }
    const tabs=[['browse','Browse'],['mine','My listings'],['sent','Sent offers']];
    const brands=[...new Set(model.catalogue().map(watch=>watch.brand))].sort((a,b)=>a.localeCompare(b));
    const brandButtons=()=>[['','All brands'],...brands.map(brand=>[brand,brand])].map(([value,label])=>
      `<button type="button" data-offer-action="filter-brand" data-brand="${esc(value)}" aria-pressed="${query.toLocaleLowerCase('en-GB')===value.toLocaleLowerCase('en-GB')}">${esc(label)}</button>`).join('');
    function page(tab) {
      return `<div class="co-marketplace" data-feed="${esc(tab)}"><div class="pf-page-heading"><div><h1>Buy</h1><p>${({browse:'Watches offered by collectors.',mine:'Your published watches and incoming offers.',sent:'Keep track of your offers.'})[tab]}</p></div></div>
        <nav class="co-tabs" aria-label="Buying and selling">${tabs.map(([key,label])=>`<a href="#buy/${key}" ${tab===key?'aria-current="page"':''}>${label}</a>`).join('')}</nav>
        ${tab==='browse'?`<form id="co-filter" class="co-filter"><label class="co-find"><span class="sr-only">Search listings</span><input name="query" type="search" maxlength="100" placeholder="Brand, model or reference" value="${esc(query)}"></label>
          <button type="submit" class="pf-btn pf-btn-outline pf-btn-small">Search</button>
          <details class="co-price-filter" ${ceiling?'open':''}><summary>${ceiling?'Up to '+esc(pounds(Math.round(Number(ceiling)*100))):'Price filter'}</summary><label>Maximum price · GBP<input name="ceiling" type="number" inputmode="decimal" step="0.01" min="0.01" max="10000000" placeholder="Any price" value="${esc(ceiling)}"></label></details></form>
          <div class="co-brand-filters" id="co-brand-filters" role="group" aria-label="Search listings by brand">${brandButtons()}</div>`:''}
        <div id="co-feed" data-feed="${esc(tab)}" aria-live="polite"></div></div>`;
    }
    function offerRow(lot,b){
      const args=`data-listing="${esc(lot.id)}" data-offer="${esc(b.id)}"`;
      return `<div class="co-offer"><div><strong>${esc(pounds(b.amount))}</strong> · ${esc(b.label)}<small>${esc(labels[b.status])}</small>
        ${b.contact?`<p>Arrange collection or delivery with <strong>${esc(b.contact)}</strong>.</p>`:''}</div>
        ${b.status==='pending'?(lot.owned?button('Review offer','review',args,true):button('Withdraw offer','withdrawBid',args)):''}</div>`;
    }
    function card(lot){
      const w=lot.watch;
      const setLabel=({full:'Full set',papers:'Papers only',watch:'Watch only'})[w.set];
      return `<article class="pf-panel co-listing" data-listing-status="${esc(lot.status)}"><div class="co-identity">
        <button type="button" class="co-open-photo" data-offer-action="inspect" data-listing="${esc(lot.id)}" aria-label="View ${esc(w.brand+' '+w.model)}">
          <img src="${esc(w.photo)}" alt="" width="360" height="345"><span class="box-year">${esc(w.year)}</span></button>
        <div class="co-ident-text"><p class="pf-micro">${esc(w.brand)}</p><h2><button class="co-listing-name" type="button" data-offer-action="inspect" data-listing="${esc(lot.id)}">${esc(w.model)}</button></h2>
          <p>${esc(w.reference)}</p><span class="co-asking"><strong>${esc(pounds(lot.asking))}</strong> asking</span></div></div>
        <p class="co-listing-facts">${esc(w.condition)} · ${esc(setLabel)}</p>
        <p class="co-status">${esc(labels[lot.status])}${lot.owned?' · '+esc(audiences[lot.audience]):''}</p>
        ${lot.offers.map(b=>offerRow(lot,b)).join('')}
        ${lot.status==='open'?(lot.owned?button('Withdraw listing','withdrawListing',`data-listing="${esc(lot.id)}"`):
          !lot.offers.length?button('Make an offer','bid',`data-listing="${esc(lot.id)}"`,true):''):''}</article>`;
    }
    function draw(){
      const target=$('#co-feed');if(!target)return;
      const none={browse:query||ceiling?'No watches match this search.':'No watches for sale yet. Pieces appear here when their owners list them for Watchify collectors.',mine:'Your published watches and incoming offers will appear here.',sent:'Offers you make appear here with the seller’s response.'};
      const filters=$('#co-brand-filters');if(filters)filters.innerHTML=brandButtons();
      target.innerHTML=`<div class="co-feed-toolbar"><strong>${({browse:'Available watches',mine:'My listings',sent:'My offers'})[feed]}${items.length?` <span class="co-result-count">${items.length}${next?'+':''}</span>`:''}</strong>${button('Refresh','refresh',busy?'disabled':'')}</div>
        ${error?`<p class="pf-form-error" role="alert">${esc(error)}</p>${pairMac()}`:''}
        ${!items.length?`<div class="pf-panel co-empty"${busy?' aria-busy="true"':''}><span class="co-empty-symbol" aria-hidden="true"><svg class="icon" viewBox="0 0 24 24"><path d="M9 2h6l1 5M9 22h6l1-5M8 7l1-5M8 17l1 5M7 7h10v10H7zM12 9v3l2 2"/></svg></span><p>${busy?'Loading watches…':error?'Could not load these watches.':esc(none[feed])}</p>${!busy&&!error&&feed==='mine'?'<a class="pf-text-link" href="#portfolio">Choose a watch from your collection</a>':''}</div>`:`<div class="co-grid" data-feed="${esc(feed)}">${items.map(card).join('')}</div>`}
        ${next?button('Load more','more',busy?'disabled':''):''}`;
    }
    async function load(more=false){
      const ticket=++generation;busy=true;error='';draw();
      try{const args=more&&next?{before:next}:{};
        if(feed==='browse'){if(query)args.query=query;if(ceiling)args.maximum=Math.round(Number(ceiling)*100);}
        const result=await request(feed,args);
        if(ticket!==generation)return;
        items=more?[...items,...result.items]:result.items;next=result.next;
      }catch(e){if(ticket===generation)error=e.message;}
      finally{if(ticket===generation){busy=false;draw();}}
    }
    function enter(tab){
      if(!tabs.some(([key])=>key===tab))tab='browse';
      if(feed!==tab){feed=tab;items=[];next=null;void load();}else draw();
    }
    function leave(){if(feed){++generation;feed='';items=[];next=null;error='';busy=false;}}
    const contactField='<label>Contact email<input name="contact" type="email" autocomplete="email" maxlength="254" required></label><small>Shared with the other party only when an offer is accepted.</small>';
    const declarations='<label>Wear history<select name="wearHistory" required><option value="">Choose a history</option><option value="unknown">Unknown</option><option value="worn">Previously worn</option><option value="unworn">Never worn</option></select></label>'+
      '<label>Visible wear<select name="visibleWear" required><option value="">Choose visible wear</option><option value="none">No visible marks</option><option value="minor">Minor marks</option><option value="visible">Noticeable wear</option></select></label>'+
      '<label class="co-confirm"><input type="checkbox" name="confirmed" required> I confirm the photograph, condition and polishing declaration.</label>';
    const amountField=(label,value='')=>`<label>${label} · GBP<input name="amount" type="number" min="0.01" max="10000000" step="0.01" inputmode="decimal" required value="${esc(value)}"></label>`;
    function form(title,intro,fields,submit,operation){
      modal(title,`<form id="co-action-form" class="pf-modal-form"><p>${intro}</p>${fields}<p class="pf-form-error" id="co-error" role="alert"></p>
        <button type="submit" class="pf-btn pf-btn-primary">${esc(submit)}</button></form>`);
      ownerForm={element:$('#co-action-form'),operation,sending:false};
    }
    document.addEventListener('click',event=>{
      const el=event.target.closest('[data-offer-action]');if(!el)return;
      const action=el.dataset.offerAction;
      try{
        assertActive();
        if(action==='refresh'||action==='more'){void load(action==='more');return;}
        if(action==='filter-brand'){
          const brand=el.dataset.brand;
          if(brand!==''&&!brands.includes(brand))return;
          query=brand;const search=$('#co-filter input[name="query"]');if(search)search.value=query;
          items=[];next=null;void load();return;
        }
        const lot=items.find(x=>x.id===el.dataset.listing),offer=lot?.offers.find(x=>x.id===el.dataset.offer);
        if(action==='publish'){
          const entry=model.collection().find(e=>e.id===el.dataset.entry);
          if(!entry?.image?.startsWith('data:image/'))return;
          const id=crypto.randomUUID(),w=model.find(entry.catalogueId);
          form('List for offers',`Publish the selected photo, ${esc(w.brand+' '+w.model+' '+w.reference)}, year, set, declared condition and polishing history. Check the photo for visible serials or documents.`,
            '<label>Who can bid?<select name="audience" required><option value="">Choose audience</option><option value="dealers">Talia dealers</option><option value="collectors">Watchify collectors</option><option value="both">Collectors and Talia dealers</option></select></label>'+
            amountField('Asking price')+declarations+contactField,'Publish listing',async values=>{
              await request('publish',{id,piece:entry.id+'@'+entry.addedAt,catalogueId:entry.catalogueId,year:entry.year,set:entry.set,condition:entry.condition,
                polishing:entry.polishing||'unknown',wearHistory:values.wearHistory,visibleWear:values.visibleWear,conditionConfirmed:values.confirmed==='on',photo:entry.image,asking:values.amount,contact:values.contact,audience:values.audience});
              return ['buy/mine','Listing published.'];
            });return;
        }
        if(!lot)return;
        if(action==='inspect'){
          const w=lot.watch;
          modal(w.brand+' '+w.model,`<div class="co-inspection"><img class="co-inspect-photo" src="${esc(w.photo)}" alt="${esc(w.brand+' '+w.model)}"><div class="co-inspect-summary"><p class="co-inspect-reference">${esc(w.reference)} · ${esc(w.year)}</p><p class="co-inspect-price"><span>Asking price</span><strong>${esc(pounds(lot.asking))}</strong></p><span class="co-status">${esc(labels[lot.status])}</span></div><dl class="pf-dl">${[
            ['Reference',w.reference],['Year',w.year],['Condition',w.condition],
            ['Set',({full:'Full set',papers:'Papers only',watch:'Watch only'})[w.set]],['Polishing',finish[w.polishing]],
            ['Wear history',({unworn:'Never worn',worn:'Previously worn',unknown:'Unknown'})[w.wearHistory]||'Unknown'],['Visible wear',w.visibleWear||'Unknown']
          ].map(([label,value])=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
            ${lot.offers.map(b=>offerRow(lot,b)).join('')}
            ${!lot.owned&&!lot.offers.length&&lot.status==='open'?button('Make an offer','bid',`data-listing="${esc(lot.id)}"`,true):''}</div>`);
          return;
        }
        if(action==='bid'){
          const id=crypto.randomUUID();
          form('Make an offer',`${esc(lot.watch.brand+' '+lot.watch.model)} · Asking ${esc(pounds(lot.asking))}.`,amountField('Your offer',lot.asking/100)+contactField,'Send offer',async v=>{
            await request('bid',{listing:lot.id,id,amount:v.amount,contact:v.contact});return ['buy/sent','Your offer was sent.'];
          });return;
        }
        const args={listing:lot.id,...offer&&{offer:offer.id}};
        if(action==='review'&&offer){
          form('Review offer',`<strong>${esc(offer.label)}</strong> offered <strong>${esc(pounds(offer.amount))}</strong> for ${esc(lot.watch.model)}. Accepting reserves this watch, closes other bids and shares contact details. You arrange payment and delivery directly.`,
            '<label>Your decision<select name="decision" required><option value="">Choose a response</option><option value="accept">Accept offer</option><option value="decline">Decline offer</option></select></label>',
            'Confirm response',async v=>{await request(v.decision,args);return ['buy/mine',v.decision==='accept'?'Offer accepted.':'Offer declined.'];});
        }else if(action==='withdrawListing'||action==='withdrawBid'){
          const listing=action==='withdrawListing';
          form(listing?'Withdraw listing?':'Withdraw offer?',listing?'This closes all pending offers for this watch.':'The seller will see that you withdrew your offer.','',
            listing?'Withdraw listing':'Withdraw offer',async()=>{await request(action,args);return [listing?'buy/mine':'buy/sent','Withdrawal saved.'];});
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
        assertActive();const values=Object.fromEntries(new FormData(f));if(values.amount)values.amount=Math.round(Number(values.amount)*100);
        const [route,msg]=await active.operation(values);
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
