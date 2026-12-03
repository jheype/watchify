'use strict';
const crypto = require('node:crypto');
const sharp = require('sharp');
const {validateListingCondition}=require('../src/domain.js');
const { createMediaStore } = require('./media.cjs');
const catalogue = require('../src/portfolio-model.js').create({state:{}});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const media = createMediaStore();
const errors = {
  LOT_UNAVAILABLE: [404,'This watch is unavailable. Refresh the listings.'],
  BID_UNAVAILABLE: [404,'This offer is unavailable. Refresh your offers.'],
  LOT_CLOSED: [409,'This watch or offer has already changed. Refresh to see its current status.'],
  ALREADY_BID: [409,'Your offer for this watch is already in Sent offers.'],
  TERMS_CHANGED: [409,'This request was already used for different terms. Reopen the form to try again.'],
  LISTING_LIMIT: [429,'You have reached the listing limit. Try again later.'],
  BID_LIMIT: [409,'This watch has reached its offer limit.'],
  VISION_LIMIT: [429,'You have used the six photo reviews available this hour. Try again later.']
};
function problem(status, message, code='COLLECTOR_REQUEST') {
  return Object.assign(new Error(message), {status,code});
}
function requireFields(input, required, optional=[]) {
  if (!input || typeof input!=='object' || Array.isArray(input) || required.some(k=>!Object.hasOwn(input,k)) ||
      Object.keys(input).some(k=>!required.includes(k)&&!optional.includes(k))) throw problem(400,'Check the details and try again.');
}
function id(value) {
  if (typeof value!=='string'||!uuid.test(value)) throw problem(400,'Choose a valid listing or offer.');
  return value;
}
function price(value) {
  if (!Number.isSafeInteger(value)||value<1||value>1000000000) throw problem(400,'Enter a GBP amount between £0.01 and £10,000,000.');
  return value;
}
function email(value) {
  if (typeof value!=='string'||value.length>254||!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u.test(value)) throw problem(400,'Enter a contact email to share if an offer is accepted.');
  return value;
}
function photo(value) {
  if(typeof value!=='string'||value.length>2100000) throw problem(400,'Choose a watch photograph up to 2 MB, or reselect it in Edit watch.');
  const header=/^data:(image\/(?:jpeg|png|webp));base64,/.exec(value);
  if(!header)throw problem(400,'Choose a JPEG, PNG or WebP photograph of your watch.');
  const encoded=value.slice(header[0].length);
  const bytes=Buffer.from(encoded,'base64');
  if(!bytes.length||bytes.toString('base64')!==encoded)throw problem(400,'Choose a valid watch photograph.');
  return {bytes,mimeType:header[1]};
}
async function photograph(value, use) {
  const sessionId=crypto.randomUUID();
  try {
    const {bytes,mimeType}=photo(value);
    const asset=await media.add({sessionId,buffer:bytes,mimeType,role:'Other detail'});
    return await use(media.getMany(sessionId,[asset.id])[0]);
  } finally { media.clearSession(sessionId); }
}
async function thumbnail(source) {
  return photograph(source, async asset=>{
    const jpeg=await sharp(asset.buffer).resize({width:360,height:360,fit:'inside',withoutEnlargement:true}).jpeg({quality:68}).toBuffer();
    if(jpeg.length>64000) throw problem(400,'Choose a clearer, smaller listing photograph.');
    return 'data:image/jpeg;base64,'+jpeg.toString('base64');
  });
}
function localActor(token) {
  if (!/^wk_local_[a-f0-9]{64}$/.test(token||'')) throw problem(401,'Reopen your local Watchify collection.');
  const hex=crypto.createHash('sha256').update(token).digest('hex');
  return {kind:'collector',id:[hex.slice(0,8),hex.slice(8,12),'4'+hex.slice(13,16),'8'+hex.slice(17,20),hex.slice(20,32)].join('-')};
}
function dealerActor(token, expected, dealer) {
  if (!expected||!/^[-_a-zA-Z0-9]{32,160}$/.test(expected)) throw problem(503,'The Talia dealer connection has not been configured.');
  if (typeof token!=='string'||Buffer.byteLength(token)!==Buffer.byteLength(expected)||!crypto.timingSafeEqual(Buffer.from(token),Buffer.from(expected))) throw problem(401,'Dealer connection unavailable.');
  requireFields(dealer,['id','label']);
  if(typeof dealer.label!=='string'||!dealer.label.trim()||dealer.label.length>120) throw problem(400,'Dealer profile unavailable.');
  return {kind:'dealer',id:id(dealer.id),label:dealer.label.trim()};
}
function storageError(error) {
  if(errors[error.message]) {const [status,msg]=errors[error.message];return problem(status,msg,error.message);}
  if(error.code==='23505') return problem(409,'This watch already has a listing or an offer. Refresh your activity.');
  return problem(503,'The offers service is unavailable. Please try again.');
}
async function dispatch({actor,action,data,run,vision}) {
  const rpc=async (op,payload)=>{try{return await run(actor,op,payload);}catch(e){throw storageError(e);}};
  if(['browse','mine','sent'].includes(action)){
    requireFields(data,[],action==='browse'?['before','query','maximum']:['before']);
    if(data.query!==undefined&&(typeof data.query!=='string'||data.query.length>100))throw problem(400,'Shorten the watch search.');
    if(data.maximum!==undefined)price(data.maximum);
    if(data.before!==undefined&&(!Number.isSafeInteger(data.before)||data.before<1))throw problem(400,'Invalid page.');
    return rpc(action,data);
  }
  if(action==='assess'&&actor.kind==='collector'){
    requireFields(data,['photo']);
    if(!(await vision.status()).configured) throw problem(503,'Photo analysis needs a connected vision provider. You can still record the condition yourself.','VISION_NOT_CONFIGURED');
    return photograph(data.photo,async asset=>{
      await rpc('vision',{});
      const result=await vision.analyseWatch({images:[asset]});
      return {assessment:{date:result.createdAt, grade:result.condition.suggestedGrade,wear:result.condition.visibleWear,
        usable:result.photoQuality.usable,issues:result.photoQuality.issues,polishing:result.polishing.assessment,
        observations:result.observations.map(({component,finding,severity})=>({component,finding,severity}))}};
    });
  }
  if(action==='publish'&&actor.kind==='collector'){
    requireFields(data,['id','piece','catalogueId','year','set','condition','polishing','wearHistory','visibleWear','conditionConfirmed','photo','asking','contact','audience']);
    const w=catalogue.find(data.catalogueId);
    if(!w||typeof data.piece!=='string'||!/^pc-[1-9][0-9]{0,8}@[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{12}Z$/.test(data.piece)||
      !Number.isInteger(data.year)||data.year<1900||data.year>new Date().getUTCFullYear()||
      !['full','papers','watch'].includes(data.set)||!['Unworn','Excellent','Very good','Good'].includes(data.condition)||
      !['unknown','polished','unpolished'].includes(data.polishing)||!['collectors','dealers','both'].includes(data.audience)) throw problem(400,'Check the watch details and audience.');
    const declarations=validateListingCondition({...data,box:data.set==='full',papers:data.set!=='watch'},new Date().getUTCFullYear());
    if(!declarations.valid)throw problem(400,declarations.errors[0].message);
    const terms={id:id(data.id),piece:data.piece,audience:data.audience,asking:price(data.asking),contact:email(data.contact)};
    const watch={brand:w.brand,model:w.model,reference:w.reference,year:data.year,set:data.set,condition:data.condition,
      polishing:data.polishing,wearHistory:data.wearHistory,visibleWear:data.visibleWear,photo:await thumbnail(data.photo)};
    return rpc(action,{...terms,watch});
  }
  if(action==='bid'){
    requireFields(data,['listing','id','amount','contact']);
    return rpc(action,{listing:id(data.listing),id:id(data.id),amount:price(data.amount),contact:email(data.contact),label:actor.kind==='dealer'?actor.label:'Watchify collector'});
  }
  if(action==='withdrawBid'||(actor.kind==='collector'&&['accept','decline','withdrawListing'].includes(action))){
    requireFields(data,action==='withdrawListing'?['listing']:['listing','offer']);Object.values(data).forEach(id);
    return rpc(action,data);
  }
  throw problem(400,'Unknown collection action.');
}
module.exports={dispatch,localActor,dealerActor,problem,requireFields};
