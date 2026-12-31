import fs from "node:fs/promises";
import path from "node:path";
import http from "node:http";
import { pathToFileURL } from "node:url";

export const ECB_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const HOUR = 3600000;
const MAX = 64 * 1024;
const codes = ["USD", "GBP", "CNY", "JPY", "HKD"];

// Validate the official small, fixed XML envelope without rewriting the statistical data.
export function validateEcbXml(xml, now = Date.now()) {
  if (typeof xml !== "string" || Buffer.byteLength(xml) > MAX || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error("invalid ECB XML");
  if (!xml.includes("http://www.ecb.int/vocabulary/2002-08-01/eurofxref") || !/<gesmes:name>European Central Bank<\/gesmes:name>/.test(xml)) throw Error("invalid ECB source");
  const observations = [...xml.matchAll(/<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]\s*>/g)];
  if (observations.length !== 1) throw Error("invalid ECB observation");
  const date = observations[0][1], instant = Date.parse(date);
  if (!Number.isFinite(instant) || new Date(instant).toISOString().slice(0,10) !== date || instant > now) throw Error("invalid ECB reference date");
  const seen = new Set();
  for (const m of xml.matchAll(/<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"](\d+(?:\.\d+)?)['"]\s*\/>/g)) {
    if (seen.has(m[1]) || !Number.isFinite(+m[2]) || +m[2] <= 0) throw Error("invalid ECB rate");
    seen.add(m[1]);
  }
  if (!codes.every(code => seen.has(code))) throw Error("required ECB rates absent");
  return date;
}

async function readState(dir) {
  try {
    const s = JSON.parse(await fs.readFile(path.join(dir, "state.json"), "utf8"));
    if (!Number.isSafeInteger(s.lastAttempt) || s.lastAttempt <= 0) throw Error("corrupt ECB cache");
    return s;
  } catch (e) { if (e.code === "ENOENT") return {}; throw e; }
}
async function saveState(dir, state) {
  const target = path.join(dir,"state.json"), tmp = path.join(dir,`state-${process.pid}-${Date.now()}.tmp`);
  await fs.writeFile(tmp, JSON.stringify(state), {flag:"wx",mode:0o600});
  await fs.rename(tmp,target);
}
export function createEcbCache({dir,fetchImpl=fetch,now=Date.now}) {
  let pending;
  const read = async () => {
    const s = await readState(dir);
    if (typeof s.xml !== "string") return null;
    validateEcbXml(s.xml, now());
    return s.xml;
  };
  const update = () => pending ??= (async () => {
    await fs.mkdir(dir,{recursive:true});
    const lockPath=path.join(dir,"update.lock");
    let lock;
    try { lock=await fs.open(lockPath,"wx"); } catch(e) { if(e.code==="EEXIST") return false; throw e; }
    try {
      const s=await readState(dir), at=now();
      if (s.lastAttempt && at-s.lastAttempt<HOUR) return false;
      // Persist the attempt BEFORE network. Any failure must respect the next cooldown.
      await saveState(dir,{...s,lastAttempt:at});
      const res=await fetchImpl(ECB_URL,{redirect:"error",credentials:"omit",signal:AbortSignal.timeout(5000)});
      if (!res.ok) throw Error("ECB fetch rejected");
      const length=Number(res.headers?.get?.("content-length"));
      if(Number.isFinite(length)&&length>MAX) throw Error("ECB body exceeds limit");
      const chunks=[]; let n=0;
      for await(const chunk of res.body ?? []){ n+=chunk.length;if(n>MAX)throw Error("ECB body exceeds limit");chunks.push(chunk); }
      const xml=Buffer.concat(chunks).toString("utf8"), date=validateEcbXml(xml,at);
      if(s.xml&&validateEcbXml(s.xml,at)>date) throw Error("ECB reference date regressed");
      await saveState(dir,{lastAttempt:at,xml});
      return true;
    } finally { await lock.close(); await fs.unlink(lockPath); }
  })().finally(()=>{pending=undefined;});
  return {read,update};
}
export function createEcbHttpServer(cache) {
  return http.createServer(async (req,res)=>{
    const headers={"Access-Control-Allow-Origin":"*","X-Content-Type-Options":"nosniff","Cache-Control":"no-store"};
    try {
      if(req.url!=="/fx/ecb.xml"){ res.writeHead(404,headers);res.end();return; }
      if(req.method!=="GET"&&req.method!=="HEAD"){res.writeHead(405,{...headers,Allow:"GET, HEAD"});res.end();return;}
      const xml=await cache.read(); // no upstream call, regardless of number of clients
      if(xml===null){res.writeHead(503,headers);res.end();return;}
      res.writeHead(200,{...headers,"Cache-Control":"public, max-age=300","Content-Type":"application/xml; charset=utf-8"});
      res.end(req.method==="HEAD"?undefined:xml);
    } catch {res.writeHead(503,headers);res.end();}
  });
}
if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const dir=process.env.TOKENTRACKER_FX_CACHE_DIR;
  if(!dir)throw Error("Set a dedicated TOKENTRACKER_FX_CACHE_DIR");
  const cache=createEcbCache({dir:path.resolve(dir)});
  const tick=()=>cache.update().catch(()=>console.error("ECB refresh failed; previous cache retained"));
  const server=createEcbHttpServer(cache);
  server.listen(Number(process.env.TOKENTRACKER_FX_PORT||8788),"127.0.0.1");
  void tick(); setInterval(tick,HOUR);
}
