/* Interruptible visual continuity. Routes, focus and dialog state change now;
   inert snapshots only preserve the outgoing pixels while the next view settles. */
(() => {
  'use strict';
  const root=document.documentElement;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const running=new Set();
  const owned=new WeakMap();
  const photoRevision=new WeakMap();
  const ease='cubic-bezier(.22,.75,.18,1)';
  const leaveEase='cubic-bezier(.32,0,.28,1)';
  const canAnimate=()=>!reduced.matches&&!document.hidden&&root.dataset.inputMethod!=='keyboard';
  let navigation=null,dialogExit=null,motionEpoch=0;

  function finish(record){
    if(!record||record.done)return;
    record.done=true;running.delete(record);
    if(owned.get(record.element)===record){
      owned.delete(record.element);
      if(record.element.style)record.element.style.willChange=record.willChange;
    }
    record.complete?.();
  }
  function cancel(record){
    if(!record||record.done)return;
    record.animation.cancel();finish(record);
  }
  function play(element,frames,duration=280,enabled=true,complete,easing=ease){
    if(!element){complete?.();return;}
    cancel(owned.get(element));
    if(!enabled||!canAnimate()||!element.isConnected||typeof element.animate!=='function'){
      complete?.();return;
    }
    const willChange=element.style?.willChange||'';
    if(element.style)element.style.willChange=frames.some(frame=>'transform' in frame)?'transform, opacity':'opacity';
    let animation;
    try { animation=element.animate(frames,{duration,easing,fill:'none'}); }
    catch { if(element.style)element.style.willChange=willChange;complete?.();return; }
    const record={element,animation,willChange,complete,done:false};
    owned.set(element,record);running.add(record);
    animation.finished.then(()=>finish(record),()=>finish(record));
    return record;
  }

  /* The source is still mounted when measured. A copied sheet needs its computed
     presentation because IDs are removed and its top-layer styles no longer apply. */
  const presentation=[
    'display','box-sizing','position','top','right','bottom','left','width','height',
    'min-width','min-height','max-width','max-height','margin','padding','gap',
    'grid-template-columns','grid-template-rows','grid-column','grid-row',
    'flex-direction','flex-wrap','flex-grow','flex-shrink','flex-basis',
    'align-items','align-self','justify-content','overflow','overflow-wrap',
    'color','background-color','background-image','border','border-radius','box-shadow',
    'font-family','font-size','font-weight','font-style','line-height','letter-spacing',
    'text-align','text-transform','text-decoration','white-space','object-fit','object-position'
  ];
  function copyPresentation(source,target){
    if(typeof getComputedStyle!=='function'||!target.style)return;
    const style=getComputedStyle(source);
    for(const property of presentation){
      const value=style.getPropertyValue(property);
      if(value)target.style.setProperty(property,value);
    }
  }
  function snapshot(source,kind){
    let layer=null;
    try{
      if(!source?.isConnected||typeof source.cloneNode!=='function'||!document.body?.appendChild)return null;
      const rect=source.getBoundingClientRect?.();
      if(!rect||rect.width<=0||rect.height<=0)return null;
      const sourceNodes=[source,...source.querySelectorAll('*')];
      // Very large views still get the lightweight incoming transition.
      if(sourceNodes.length>900)return null;
      const clone=source.cloneNode(true),cloneNodes=[clone,...clone.querySelectorAll('*')],scrollOffsets=[];
      for(let index=0;index<cloneNodes.length;index++){
        const node=cloneNodes[index],original=sourceNodes[index];
        // ID-scoped controls (for example the marketplace mode selector) keep
        // their measured presentation after duplicate identifiers are stripped.
        if(kind==='dialog'||original.getAttribute('id'))copyPresentation(original,node);
        node.removeAttribute('id');node.removeAttribute('autofocus');
        const fileInput=original.tagName==='INPUT'&&String(original.type||original.getAttribute('type')).toLowerCase()==='file';
        if(!fileInput&&'value' in original&&'value' in node)node.value=original.value;
        if('checked' in original&&'checked' in node)node.checked=original.checked;
        if('selectedIndex' in original&&'selectedIndex' in node)node.selectedIndex=original.selectedIndex;
        const top=Number(original.scrollTop)||0,left=Number(original.scrollLeft)||0;
        if(top||left)scrollOffsets.push({node,top,left});
      }
      layer=document.createElement('div');
      layer.className='commerce-motion-layer';layer.dataset.commerceSnapshot=kind;
      layer.setAttribute('aria-hidden','true');layer.inert=true;
      layer.style.pointerEvents='none';
      clone.setAttribute('aria-hidden','true');clone.inert=true;
      clone.style.position='absolute';clone.style.margin='0';
      clone.style.left=rect.left+'px';clone.style.top=rect.top+'px';
      clone.style.width=rect.width+'px';clone.style.height=rect.height+'px';
      clone.style.maxWidth='none';clone.style.maxHeight='none';
      clone.style.boxSizing='border-box';clone.style.overflow='hidden';
      clone.style.pointerEvents='none';clone.style.transition='none';clone.style.animation='none';
      clone.style.transform='none';clone.style.opacity='1';
      let backdrop=null;
      if(kind==='dialog'){
        backdrop=document.createElement('div');backdrop.className='commerce-motion-backdrop';
        layer.appendChild(backdrop);
      }else clone.style.backgroundColor='var(--pf-bg, #ffffff)';
      layer.appendChild(clone);document.body.appendChild(layer);
      if(scrollOffsets.length){
        // Detached nodes have no scrollable layout. Restore internal positions only
        // after the measured copy is mounted; its viewport position still uses rect.
        clone.getBoundingClientRect();
        for(const {node,top,left} of scrollOffsets){node.style.scrollBehavior='auto';node.scrollTop=top;node.scrollLeft=left;}
      }
      return {layer,clone,backdrop,rect};
    }catch{
      // Capturing a decorative copy must never gate a route change or dismissal.
      try{layer?.remove();}catch{/* The app remains usable even if a detached copy cannot be removed. */}
      return null;
    }
  }
  function disposeNavigation(previous){
    if(!previous||previous.disposed)return;
    previous.disposed=true;
    if(navigation===previous)navigation=null;
    clearTimeout(previous.timer);
    previous.snapshot?.layer.remove();
    if(previous.host?.dataset.commerceMotionHost===previous.hostToken)delete previous.host.dataset.commerceMotionHost;
    for(const record of previous.records)cancel(record);
  }
  function cancelNavigation(){disposeNavigation(navigation);}
  function prepareNavigation(element,{direction='forward'}={}){
    cancelNavigation();
    if(!canAnimate()||!element?.isConnected)return null;
    const previous={snapshot:snapshot(element,'page'),direction,records:[],disposed:false,hostToken:'route'};
    navigation=previous;
    // A render error must never leave a stale copy over the application.
    previous.timer=setTimeout(()=>disposeNavigation(previous),450);
    return previous;
  }
  function navigate(element,{direction='forward',previous=null}={}){
    if(previous&&(previous!==navigation||previous.disposed))return;
    if(!canAnimate()||!element?.isConnected){disposeNavigation(previous);return;}
    if(!previous){
      cancelNavigation();
      previous={snapshot:null,direction,records:[],disposed:false,hostToken:'route'};
      navigation=previous;
    }
    clearTimeout(previous.timer);
    previous.host=element.parentElement;
    if(previous.host?.dataset)previous.host.dataset.commerceMotionHost=previous.hostToken;
    const back=direction==='back',tab=direction==='tab';
    const incoming=tab?'translate3d(0, 4px, 0)':`translate3d(${back?-18:22}px, 0, 0)`;
    const outgoing=tab?'translate3d(0, -2px, 0)':`translate3d(${back?22:-10}px, 0, 0)`;
    const duration=tab?260:310;
    const captured=previous.snapshot;
    if(captured){
      // Scroll restoration happens before this call. Keep the copy below the
      // live header and at its captured scroll position, including a Back action.
      const clipTop=Math.max(0,element.parentElement?.getBoundingClientRect?.().top||0);
      captured.layer.style.top=clipTop+'px';captured.clone.style.top=(captured.rect.top-clipTop)+'px';
      const leaving=play(captured.clone,[
        {opacity:1,transform:'translate3d(0, 0, 0)'},
        {opacity:0,transform:outgoing}
      ],duration,true,undefined,ease);
      if(leaving)previous.records.push(leaving);
    }
    const entering=play(element,[
      {opacity:captured?1:.94,transform:incoming},
      {opacity:1,transform:'translate3d(0, 0, 0)'}
    ],duration,true,()=>disposeNavigation(previous));
    if(entering)previous.records.push(entering);
    if(!previous.disposed)previous.timer=setTimeout(()=>disposeNavigation(previous),duration+100);
  }

  function disposeDialog(exit){
    if(!exit||exit.disposed)return;
    exit.disposed=true;
    if(dialogExit===exit)dialogExit=null;
    clearTimeout(exit.timer);exit.snapshot.layer.remove();
    for(const record of exit.records)cancel(record);
  }
  function openDialog(element){
    disposeDialog(dialogExit);
    play(element,[
      {opacity:.96,transform:'translate3d(0, 18px, 0) scale(.99)'},
      {opacity:1,transform:'translate3d(0, 0, 0) scale(1)'}
    ],310);
  }
  function closeDialog(element){
    disposeDialog(dialogExit);
    if(!element?.open)return;
    cancel(owned.get(element));
    if(!canAnimate())return;
    const captured=snapshot(element,'dialog');if(!captured)return;
    const exit={snapshot:captured,records:[],disposed:false};dialogExit=exit;
    const backdrop=play(captured.backdrop,[{opacity:1},{opacity:0}],240,true,undefined,leaveEase);
    if(backdrop)exit.records.push(backdrop);
    const sheet=play(captured.clone,[
      {opacity:1,transform:'translate3d(0, 0, 0) scale(1)'},
      {opacity:0,transform:'translate3d(0, 14px, 0) scale(.995)'}
    ],260,true,()=>disposeDialog(exit),leaveEase);
    if(sheet)exit.records.push(sheet);
    if(!exit.disposed)exit.timer=setTimeout(()=>disposeDialog(exit),360);
  }
  function enterStep(element,previous,next){
    if(!previous||previous===next)return;
    const x=next>previous?12:-12;
    play(element,[{opacity:.9,transform:`translate3d(${x}px, 0, 0)`},{opacity:1,transform:'translate3d(0, 0, 0)'}],280);
    if(next>previous){
      const checks=document.querySelectorAll('.sell-progress .is-complete .sell-step-number .icon');
      play(checks[checks.length-1],[{opacity:.7,transform:'scale(.92)'},{opacity:1,transform:'scale(1)'}],220);
    }
  }
  function reveal(element,enabled=true){
    play(element,[{opacity:.88,transform:'translate3d(0, 3px, 0)'},{opacity:1,transform:'translate3d(0, 0, 0)'}],260,enabled);
  }
  function notify(element){
    // The CSS owns the toast's centering and live-region placement.
    play(element,[{opacity:.8},{opacity:1}],220);
  }
  function swapImage(image,src,alt,enabled=true){
    if(!image)return;
    image.alt=alt;
    if(image.getAttribute('src')===src)return;
    const revision=(photoRevision.get(image)||0)+1;
    const epoch=motionEpoch;
    photoRevision.set(image,revision);cancel(owned.get(image));
    image.src=src;
    if(!enabled||!canAnimate()||typeof image.decode!=='function')return;
    image.decode().then(()=>{
      if(epoch===motionEpoch&&image.isConnected&&photoRevision.get(image)===revision&&image.getAttribute('src')===src)
        play(image,[{opacity:.88},{opacity:1}],260,enabled);
    }).catch(()=>{/* Loading never delays or rolls back the user's selection. */});
  }
  function cancelAll(){
    motionEpoch++;
    cancelNavigation();disposeDialog(dialogExit);
    for(const record of [...running])cancel(record);
  }
  document.addEventListener('pointerdown',()=>{root.dataset.inputMethod='pointer';},{capture:true,passive:true});
  document.addEventListener('keydown',event=>{
    if(!event.ctrlKey&&!event.metaKey&&!event.altKey){root.dataset.inputMethod='keyboard';cancelAll();}
  },{capture:true});
  reduced.addEventListener('change',()=>{if(reduced.matches)cancelAll();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelAll();});
  window.addEventListener('pagehide',cancelAll);
  window.addEventListener('watchify:session-changed',cancelAll);
  globalThis.WatchifyMotion=Object.freeze({enterStep,reveal,swapImage,prepareNavigation,cancelNavigation,navigate,openDialog,closeDialog,notify});
})();
