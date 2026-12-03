'use strict';
const {createClient}=require('@supabase/supabase-js');
const {createVisionClient,VisionError}=require('./vision.cjs');
const {MediaError}=require('./media.cjs');
const {dispatch,dealerActor,problem,requireFields}=require('./collector-market.cjs');
const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
function hosted(dealer) {
  return async function handle(req,res) {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    try {
      if(req.method!=='POST'){res.setHeader('Allow','POST');throw problem(405,'Use POST.');}
      if(req.headers['content-type']?.split(';')[0]!=='application/json')throw problem(415,'A JSON request is required.');
      const token=/^Bearer (\S+)$/.exec(req.headers.authorization||'')?.[1];
      if(!token)throw problem(401,'Sign in to continue.');
      const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
      requireFields(body,dealer?['action','data','dealer']:['action','data']);
      const url=process.env.WATCHIFY_SUPABASE_URL, publishable=process.env.WATCHIFY_SUPABASE_PUBLISHABLE_KEY,
        secret=process.env.WATCHIFY_SUPABASE_SERVICE_KEY;
      if(!url||!publishable||!secret)throw problem(503,'The collection service has not been connected.');
      const db=createClient(url,secret,options);
      let actor;
      if(dealer)actor=dealerActor(token,process.env.WATCHIFY_DEALER_TOKEN,body.dealer);
      else {
        const result=await createClient(url,publishable,options).auth.getUser(token);
        const user=result.data.user;
        if(result.error||!user?.id||user.is_anonymous||!user.email_confirmed_at)throw problem(401,'Sign in with a verified Watchify account.');
        actor={kind:'collector',id:user.id};
      }
      const vision=createVisionClient({apiKey:process.env.OPENAI_API_KEY,model:process.env.OPENAI_VISION_MODEL});
      const run=async (who,action,data)=>{
        const result=await db.rpc('watchify_exchange',{p_kind:who.kind,p_actor:who.id,p_action:action,p_data:data});
        if(result.error)throw result.error;
        return result.data;
      };
      res.status(200).json(await dispatch({actor,action:body.action,data:body.data,run,vision}));
    }catch(e){
      const safe=Number.isInteger(e?.status)&&(e.code==='COLLECTOR_REQUEST'||e instanceof VisionError||e instanceof MediaError||
        ['LOT_UNAVAILABLE','BID_UNAVAILABLE','LOT_CLOSED','ALREADY_BID','TERMS_CHANGED','LISTING_LIMIT','BID_LIMIT','VISION_LIMIT','VISION_NOT_CONFIGURED'].includes(e.code));
      res.status(safe?e.status:503).json({error:{message:safe?e.message:'The collection service is unavailable. Try again.'}});
    }
  };
}
module.exports={hosted};
