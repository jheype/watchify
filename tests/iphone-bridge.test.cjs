'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http'), https=require('node:https');
const {once}=require('node:events');
const {X509Certificate}=require('node:crypto');
const {createIphoneBridge,privateAddress}=require('../server/iphone-bridge.cjs');

test('the iPhone listener can be bound only to a private IPv4 address or test loopback',()=>{
  for(const address of ['192.168.1.3','172.31.10.2','10.0.0.9']) assert.ok(privateAddress(address));
  for(const address of ['8.8.8.8','0.0.0.0','172.32.0.1','10.0.0.256','::1','watchify.test']) assert.equal(privateAddress(address),false);
  assert.throws(()=>createIphoneBridge({address:'0.0.0.0',localPort:3000}));
});

test('the paired TLS listener forwards only the collector operation under its original owner',async t=>{
  const requests=[];
  const local=http.createServer(async (req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    requests.push({url:req.url,headers:req.headers,body});
    res.writeHead(200,{'content-type':'application/json'});res.end('{"items":[]}');
  });
  local.listen(0,'127.0.0.1');await once(local,'listening');t.after(()=>local.close());
  const bridge=createIphoneBridge({address:'127.0.0.1',localPort:local.address().port});
  bridge.server.listen(0,'127.0.0.1');await once(bridge.server,'listening');t.after(()=>bridge.server.close());
  const [version,host,port,pin,token]=bridge.pairingCode().split('|');
  assert.equal(version,'W1');assert.equal(new X509Certificate(bridge.certificate).fingerprint256.replaceAll(':','').toLowerCase(),pin);
  const owner='Bearer wk_local_'+'b'.repeat(64);
  const call=(method,path,headers={},body)=>new Promise((resolve,reject)=>{
    const req=https.request({host,port,path,method,ca:bridge.certificate,agent:false,headers:{'x-watchify-pairing':token,...headers}},res=>{
      let data='';res.on('data',chunk=>data+=chunk);res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(data)}));
    });req.on('error',reject);req.end(body);
  });
  assert.equal((await call('GET','/pair')).data.paired,true);
  assert.equal((await call('GET','/pair',{'x-watchify-pairing':'a'.repeat(64)})).status,403);
  assert.equal((await call('GET','/pair',{origin:'https://web.example'})).status,403);
  assert.equal((await call('POST','/api/dealer-market')).status,404);
  assert.equal((await call('POST','/api/collector',{authorization:'Bearer invalid'})).status,400);
  const payload='{"action":"browse","data":{}}';
  assert.deepEqual((await call('POST','/api/collector',{authorization:owner,'content-type':'application/json'},payload)).data,{items:[]});
  assert.equal(requests.length,1);assert.equal(requests[0].url,'/api/collector');
  assert.equal(requests[0].headers.authorization,owner);assert.equal(requests[0].headers['x-watchify-pairing'],undefined);
  assert.equal(requests[0].body,payload);
});
