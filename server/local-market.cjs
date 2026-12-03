'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const migration=path.join(__dirname,'../supabase/migrations/20261203153000_collector_offers.sql');
function createLocalMarket(directory) {
  let ready;
  async function initialise() {
    if(directory) await fs.mkdir(directory,{recursive:true,mode:0o700});
    const db=await PGlite.create(directory);
    try {
      if(!(await db.query("select to_regprocedure('public.watchify_exchange(text,uuid,text,jsonb)') as installed")).rows[0].installed) {
        await db.transaction(async tx=>{
          await tx.exec('create role anon; create role authenticated; create role service_role;');
          await tx.exec(await fs.readFile(migration,'utf8'));
        });
      }
      return db;
    } catch(e){await db.close();throw e;}
  }
  return {
    async run(actor,action,data){
      ready??=initialise().catch(e=>{ready=null;throw e;});
      const db=await ready;
      return (await db.query('select public.watchify_exchange($1,$2,$3,$4::jsonb) as result',[actor.kind,actor.id,action,JSON.stringify(data)])).rows[0].result;
    },
    async close(){if(ready)await (await ready).close();}
  };
}
module.exports={createLocalMarket};
