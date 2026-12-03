'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const {mkdtemp,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const path=require('node:path');
const sharp=require('sharp');
const {createLocalMarket}=require('../server/local-market.cjs');
const {dispatch,localActor,dealerActor}=require('../server/collector-market.cjs');
const {createApplication}=require('../server/app.cjs');

const localToken=()=>'wk_local_'+randomBytes(32).toString('hex');
const seller=localActor(localToken()),buyer=localActor(localToken()),outsider=localActor(localToken());
const dealer={kind:'dealer',id:randomUUID(),label:'Test Dealer'};
const jpg=async()=>'data:image/jpeg;base64,'+(await sharp({create:{width:70,height:80,channels:3,background:'#65645e'}}).jpeg().toBuffer()).toString('base64');
function listing(photo,audience) {return {id:randomUUID(),piece:'pc-1@2026-11-20T12:00:00.000Z',catalogueId:'santos',year:2018,set:'full',
  condition:'Good',polishing:'unknown',wearHistory:'unknown',visibleWear:'minor',conditionConfirmed:true,photo,asking:610000,contact:'seller@example.test',audience};}
const proposal=(lot,amount)=>({listing:lot.id,id:randomUUID(),amount,contact:'buyer@example.test'});

test('one opt-in piece, two markets and competing decisions survive restart without exposing private contact data',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'watchify-test-'));
  let db=createLocalMarket(dir);
  const run=(actor,action,data={})=>dispatch({actor,action,data,run:db.run});
  try {
    const lot=listing(await jpg(),'both');
    await assert.rejects(run(seller,'publish',{...lot,serial:'private'}));
    await assert.rejects(run(seller,'publish',{...lot,condition:'Unworn',polishing:'unpolished',wearHistory:'worn'}),{status:400});
    await run(seller,'publish',lot);await run(seller,'publish',lot);
    await assert.rejects(run(seller,'publish',{...lot,id:randomUUID()}),{status:409});
    assert.equal((await run(seller,'browse')).items.length,0);
    assert.equal((await run(dealer,'browse')).items.length,1);
    assert.equal((await run(buyer,'browse',{query:'WSSA0010',maximum:610000})).items.length,1);
    assert.equal((await run(buyer,'browse',{query:'Rolex'})).items.length,0);
    assert.equal((await run(buyer,'browse',{maximum:600000})).items.length,0);
    await assert.rejects(run(seller,'bid',proposal(lot,40000)));
    const p=proposal(lot,545050),q={...proposal(lot,552500),contact:'trader@example.test'};
    await run(buyer,'bid',p);await run(dealer,'bid',q);await run(dealer,'bid',q);
    await assert.rejects(run(buyer,'bid',{...p,amount:1}),{status:409});
    const mine=await run(seller,'mine'),publicRows=await run(outsider,'browse');
    assert.equal(mine.items[0].offers.length,2);assert.equal(publicRows.items[0].offers.length,0);
    assert.doesNotMatch(JSON.stringify(publicRows),/example.test|owner_id|bidder_id|piece|serial/);
    assert.doesNotMatch(JSON.stringify(mine),/example.test/);
    assert.deepEqual((await run(buyer,'sent')).items[0].offers.map(x=>x.id),[p.id]);
    await assert.rejects(run(outsider,'accept',{listing:lot.id,offer:q.id}),{status:404});
    const pair=await Promise.allSettled([q,p].map(b=>run(seller,'accept',{listing:lot.id,offer:b.id})));
    assert.equal(pair.filter(r=>r.status==='fulfilled').length,1);
    await db.close();db=createLocalMarket(dir);
    const saved=(await run(seller,'mine')).items[0];
    const winner=saved.offers.find(b=>b.status==='accepted');
    assert.equal(saved.status,'reserved');assert.equal(saved.offers.filter(b=>b.status==='accepted').length,1);
    assert.equal(winner.contact,winner.id===q.id?q.contact:p.contact);
    assert.equal(saved.offers.find(b=>b.id!==winner.id).contact,null);
    const sent=(await run(winner.id===q.id?dealer:buyer,'sent')).items[0];
    assert.equal(sent.offers[0].contact,lot.contact);assert.equal((await run(outsider,'browse')).items.length,0);
    await run(seller,'accept',{listing:lot.id,offer:winner.id});
    await assert.rejects(run(seller,'withdrawListing',{listing:lot.id}),{status:409});
  }finally{await db.close();await rm(dir,{recursive:true,force:true});}
});

test('HTTP connector keeps dealer and collector audiences, signed-in actors and withdrawals isolated',async()=>{
  const db=createLocalMarket(),token=randomBytes(32).toString('hex'),a=localToken(),b=localToken();
  const http=require('node:http');const portServer=http.createServer();
  await new Promise(r=>portServer.listen(0,'127.0.0.1',r));const port=portServer.address().port;await new Promise(r=>portServer.close(r));
  const origin='http://127.0.0.1:'+port;
  const app=createApplication({origin,market:db,dealerToken:token,vision:{status:async()=>({configured:false})}});
  await new Promise(r=>app.server.listen(port,'127.0.0.1',r));
  async function rpc(key,action,data,asDealer=false,overrides={}) {
    const r=await fetch(origin+'/api/'+(asDealer?'dealer-market':'collector'),{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
      body:JSON.stringify({action,data,...asDealer&&{dealer:{id:dealer.id,label:dealer.label}},...overrides})});
    return {status:r.status,data:await r.json()};
  }
  try {
    const lot=listing(await jpg(),'dealers');
    assert.equal((await rpc(a,'assess',{photo:lot.photo})).data.error.code,'VISION_NOT_CONFIGURED');
    assert.equal((await rpc(a,'publish',lot)).status,200);
    assert.equal((await rpc(a,'browse',{},true)).status,401);
    assert.equal((await rpc(token,'browse',{})).status,401);
    assert.equal((await rpc(b,'browse',{},false,{dealer})).status,400);
    assert.equal((await rpc(b,'browse',{})).data.items.length,0);
    assert.equal((await rpc(token,'browse',{},true)).data.items.length,1);
    assert.equal((await rpc(b,'bid',proposal(lot,12345))).status,404);
    const offer=proposal(lot,390000);
    assert.equal((await rpc(token,'bid',offer,true)).status,200);
    assert.equal((await rpc(a,'decline',{listing:lot.id,offer:offer.id})).status,200);
    assert.equal((await rpc(token,'sent',{},true)).data.items[0].offers[0].status,'declined');
    assert.equal((await rpc(a,'withdrawListing',{listing:lot.id})).status,200);
    const collectorsOnly={...lot,id:randomUUID(),audience:'collectors'};
    assert.equal((await rpc(a,'publish',collectorsOnly)).status,200);
    assert.equal((await rpc(token,'browse',{},true)).data.items.length,0);
    const c=proposal(collectorsOnly,470000);await rpc(b,'bid',c);
    assert.equal((await rpc(b,'withdrawBid',{listing:c.listing,offer:c.id})).status,200);
    assert.equal((await rpc(a,'mine',{})).data.items[0].offers[0].status,'withdrawn');
  }finally{await new Promise(r=>{app.server.once('close',r);app.close();app.server.closeAllConnections();});await db.close();}
});

test('photo review passes only decoded evidence to the vision provider, retains physical observations and enforces the review allowance',async()=>{
  const db=createLocalMarket();
  const {createVisionClient}=require('../server/vision.cjs');
  let calls=0;
  const vision=createVisionClient({apiKey:'local-test-double',model:'local-vision',fetchImpl:async(url,options)=>{
    calls++;assert.equal(url,'https://api.openai.com/v1/responses');
    const request=JSON.parse(options.body);
    const content=request.input.at(-1).content;
    assert.match(content.find(x=>x.type==='input_image').image_url,/^data:image\/jpeg;base64,/);
    const assetId=JSON.stringify(content).match(/[0-9a-f]{8}-[0-9a-f-]{27,}/i)[0];
    const assessment={candidates:[],observations:[{component:'bezel',finding:'Light surface scratches.',severity:'minor',assetIds:[assetId]}],
      condition:{suggestedGrade:'Very good',visibleWear:'minor'},polishing:{assessment:'not_determinable',evidence:[]},
      accessories:{box:'unclear',papers:'unclear'},photoQuality:{usable:true,issues:[]},unknowns:[],warnings:[],reviewRequired:true};
    return Response.json({status:'completed',output:[{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:JSON.stringify(assessment)}]}]});
  }});
  try{
    const photo=await jpg(),actor=buyer;
    const review=()=>dispatch({actor,action:'assess',data:{photo},run:db.run,vision});
    const result=await review();
    assert.equal(result.assessment.grade,'Very good'); assert.equal(result.assessment.polishing,'not_determinable');
    assert.match(result.assessment.observations[0].finding,/scratches/);
    for(let i=1;i<6;i++)await review();
    await assert.rejects(review(),{status:429});assert.equal(calls,6);
  }finally{await db.close();}
});

test('dealer authorisation requires a separate configured capability and a valid tenant',()=>{
  const token=randomBytes(32).toString('hex');
  assert.throws(()=>dealerActor(token,null,dealer));assert.throws(()=>dealerActor('wrong',token,dealer));
  assert.throws(()=>dealerActor(token,token,{id:'other',label:'Dealer'}));
  assert.deepEqual(dealerActor(token,token,{id:dealer.id,label:dealer.label}),dealer);
});
