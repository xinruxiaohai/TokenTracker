const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
let createEcbCache,createEcbHttpServer,validateEcbXml,ECB_URL; test.before(async()=>{ ({createEcbCache,createEcbHttpServer,validateEcbXml,ECB_URL}=await import("../scripts/fx-cache/ecb-server.mjs")); });
const fixture=(date="2026-12-30")=>`<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref"><gesmes:subject>Reference rates</gesmes:subject><gesmes:Sender><gesmes:name>European Central Bank</gesmes:name></gesmes:Sender><Cube><Cube time='${date}'><Cube currency='USD' rate='1.2'/><Cube currency='GBP' rate='0.84'/><Cube currency='CNY' rate='7.2'/><Cube currency='JPY' rate='180'/><Cube currency='HKD' rate='9.6'/></Cube></Cube></gesmes:Envelope>`;
const now=Date.parse("2026-12-31T00:00:00Z"); const HOUR=3600000;
test("ECB raw source contract rejects invalid, missing currency, duplicated and future date",()=>{
 assert.equal(validateEcbXml(fixture(),now),"2026-12-30");
 for(const x of [fixture("2027-01-01"),fixture("2026-02-30"),fixture().replace("currency='USD'","currency='BTC'"),fixture().replace("currency='GBP'","currency='USD'"),"<!DOCTYPE a>"+fixture()])assert.throws(()=>validateEcbXml(x,now));
});
test("central cache coalesces, persists attempt across restart, denies regressions, serves last good raw XML", async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),"tt-fx-test-"));let calls=0, t=now, body=fixture(),fail=false,server;
 const fetchImpl=async(url,opts)=>{assert.equal(url,ECB_URL); assert.equal(opts.credentials,"omit"); assert.equal(opts.redirect,"error"); calls++;await new Promise(r=>setTimeout(r,50));if(fail)throw Error("offline");return new Response(body)};
 try{
  const a=createEcbCache({dir,fetchImpl,now:()=>t}),b=createEcbCache({dir,fetchImpl,now:()=>t});
  await Promise.all([a.update(),a.update(),b.update()]);
  assert.equal(calls,1); assert.equal(await a.read(),body);
  const restart=createEcbCache({dir,fetchImpl,now:()=>t});assert.equal(await restart.update(),false);
  t+=HOUR; fail=true;await assert.rejects(restart.update());assert.equal(calls,2);assert.equal(await restart.read(),body);assert.equal(await a.update(),false);
  fail=false;t+=HOUR;body=fixture("2026-12-29");await assert.rejects(a.update());assert.equal(await a.read(),fixture());
  t+=HOUR;body=fixture("2026-12-31");assert.equal(await a.update(),true);
  server=createEcbHttpServer(a);await new Promise(r=>server.listen(0,"127.0.0.1",r));const url=`http://127.0.0.1:${server.address().port}/fx/ecb.xml`;
  const responses=await Promise.all(Array.from({length:30},()=>fetch(url,{headers:{"authorization":"synthetic-do-not-forward"}})));
  for(const r of responses){assert.equal(r.status,200);assert.equal(await r.text(),body);assert.equal(r.headers.get("access-control-allow-origin"),"*");}
  assert.equal(calls,4);assert.equal((await fetch(url,{method:"POST"})).status,405);assert.equal((await fetch(url+"?x=1")).status,404);assert.equal(await(await fetch(url,{method:"HEAD"})).text(),"");
 }finally{if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test("empty cache returns unavailable and HTTP requests never trigger upstream",async()=>{
 const cache={read:async()=>null,update:()=>assert.fail("upstream must not run")};const server=createEcbHttpServer(cache);
 try{await new Promise(r=>server.listen(0,"127.0.0.1",r));assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/fx/ecb.xml`)).status,503);}finally{await new Promise(r=>server.close(r));}
});
