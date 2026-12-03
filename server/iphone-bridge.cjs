'use strict';
const { randomBytes, timingSafeEqual, X509Certificate } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { execFileSync } = require('node:child_process');
const { isIPv4 } = require('node:net');

function privateAddress(ip) {
  if (!isIPv4(ip)) return false;
  const [a,b] = ip.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function lanAddress(requested) {
  const interfaces = Object.entries(os.networkInterfaces()).sort(([a],[b]) =>
    Number(/^en\d+$/.test(b)) - Number(/^en\d+$/.test(a)) || a.localeCompare(b));
  const addresses = interfaces.flatMap(([,items]) => items.filter(x => !x.internal && privateAddress(x.address)).map(x => x.address));
  const ip = requested || addresses[0];
  if (!addresses.includes(ip)) throw new Error('Join the same Wi-Fi network as the iPhone or choose an assigned private IPv4 address with --lan-address.');
  return ip;
}

function certificate(ip) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),'watchify-iphone-'));
  try {
    const key = path.join(folder,'key.pem'), cert = path.join(folder,'cert.pem'), config = path.join(folder,'cert.cnf');
    fs.writeFileSync(config, '[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=server\n[dn]\nCN=Watchify Local\n[server]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:' + ip + '\n', {mode:0o600});
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','2','-config',config,'-keyout',key,'-out',cert],{stdio:'ignore'});
    return {key:fs.readFileSync(key),cert:fs.readFileSync(cert)};
  } finally { fs.rmSync(folder,{recursive:true,force:true}); }
}

// Only native collector requests cross this listener. Account, dealer and
// administrative routes remain on the existing loopback application.
function createIphoneBridge({address,localPort}) {
  if (address !== '127.0.0.1' && !privateAddress(address)) throw new Error('Invalid test listener address.');
  const tls = certificate(address);
  const fingerprint = new X509Certificate(tls.cert).fingerprint256.replaceAll(':','').toLowerCase();
  const token = randomBytes(32).toString('hex');
  const server = https.createServer({...tls,minVersion:'TLSv1.2',requestTimeout:15000,headersTimeout:10000}, async (req,res) => {
    const reply = (status,message) => {
      if (res.destroyed || res.headersSent) return;
      res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});
      res.end(JSON.stringify(message));
    };
    const supplied = req.headers['x-watchify-pairing'];
    if (req.headers.origin || typeof supplied !== 'string' || !/^[a-f0-9]{64}$/.test(supplied) ||
        !timingSafeEqual(Buffer.from(supplied),Buffer.from(token))) return reply(403,{error:{message:'Pair with this Mac again.'}});
    if (req.method === 'GET' && req.url === '/pair') return reply(200,{paired:true});
    if (req.method !== 'POST' || req.url !== '/api/collector') return reply(404,{error:{message:'Route unavailable.'}});
    if (!/^Bearer wk_local_[a-f0-9]{64}$/.test(req.headers.authorization || '') ||
        req.headers['content-type']?.split(';')[0] !== 'application/json') return reply(400,{error:{message:'Invalid collector request.'}});
    let length=0;const chunks=[];
    try {
      for await (const chunk of req) {
        length += chunk.length;
        if (length>2_200_000) return reply(413,{error:{message:'Choose a smaller photograph.'}});
        chunks.push(chunk);
      }
      const upstream=http.request({hostname:'127.0.0.1',port:localPort,path:'/api/collector',method:'POST',
        headers:{'content-type':'application/json',authorization:req.headers.authorization,'content-length':length}}, incoming=>{
        res.writeHead(incoming.statusCode,{'content-type':'application/json','cache-control':'no-store'});
        incoming.on('error',()=>res.destroy());incoming.pipe(res);
      });
      upstream.setTimeout(105000,()=>upstream.destroy());
      upstream.on('error',()=>reply(503,{error:{message:'The Watchify service on your Mac is unavailable.'}}));
      res.on('close',()=>upstream.destroy());
      upstream.end(Buffer.concat(chunks));
    } catch { reply(400,{error:{message:'Request interrupted.'}}); }
  });
  server.maxConnections=24;
  return {server,certificate:tls.cert,pairingCode:() => ['W1',address,server.address().port,fingerprint,token].join('|')};
}
module.exports={createIphoneBridge,lanAddress,privateAddress};
