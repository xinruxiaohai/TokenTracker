import { isValidRate, SUPPORTED_CURRENCY_CODES } from "./currency";

// The B build reads an operator-selected public cache of unmodified ECB XML.
// No endpoint is enabled by default: a service must be explicitly hosted.
export const EXCHANGE_RATE_API_URL = import.meta.env.VITE_FX_CACHE_URL || "";
export const EXCHANGE_RATE_TTL_MS = 24 * 60 * 60 * 1000;
export const EXCHANGE_RATE_FETCH_TIMEOUT_MS = 5000;
export const EXCHANGE_RATE_MIN_REFRESH_MS = 60 * 60 * 1000;
export const EXCHANGE_RATE_ATTRIBUTION_URL = "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html";
export const EXCHANGE_RATE_LAST_ATTEMPT_STORAGE_KEY = "tokentracker-ecb-rate-last-attempt";

export function canRefreshRates(lastAttempt: number | null, now = Date.now()): boolean {
  return !lastAttempt || !Number.isFinite(lastAttempt) || lastAttempt > now || now - lastAttempt >= EXCHANGE_RATE_MIN_REFRESH_MS;
}
// sourceUpdatedAt is an internal UTC-normalized *date* sorting key in B,
// not a timestamp of publication. No source time of day is available.
export function rateRefreshDue(sourceUpdatedAt: number | null, _nextUpdateAt: number | null, now = Date.now()): boolean {
  if (!sourceUpdatedAt || !Number.isFinite(sourceUpdatedAt) || sourceUpdatedAt > now) return true;
  return now >= sourceUpdatedAt + EXCHANGE_RATE_TTL_MS;
}
export interface FetchedRates {
  rates: Record<string,number>;
  fetchedAt:number;
  sourceUpdatedAt:number | null;
  nextUpdateAt:number | null;
}
export function shouldRefetch(fetchedAt: number | null | undefined, ttlMs = EXCHANGE_RATE_TTL_MS, now = Date.now()):boolean {
  return !fetchedAt || !Number.isFinite(fetchedAt) || now-fetchedAt>ttlMs;
}
interface FetchOptions {timeoutMs?:number;fetchImpl?:typeof fetch;url?:string;codes?:readonly string[];}
export function parseEcbRates(text: string, codes:readonly string[]=SUPPORTED_CURRENCY_CODES, now=Date.now()):FetchedRates {
  if (text.length>65536 || /<!DOCTYPE|<!ENTITY/i.test(text)) throw Error("invalid ECB XML");
  const doc=new DOMParser().parseFromString(text,"application/xml");
  if(doc.getElementsByTagName("parsererror").length)throw Error("invalid ECB XML");
  const ns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref";
  const sender=doc.getElementsByTagNameNS("http://www.gesmes.org/xml/2002-08-01","name");
  if(sender.length!==1 || sender[0].textContent!=="European Central Bank")throw Error("invalid ECB source");
  const days=Array.from(doc.getElementsByTagNameNS(ns,"Cube")).filter(e=>e.hasAttribute("time"));
  if(days.length!==1)throw Error("invalid ECB observation");
  const date=days[0].getAttribute("time")||"", t=Date.parse(date);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==date||t>now)throw Error("invalid ECB reference date");
  const eur:Record<string,number>={EUR:1};
  for(const el of Array.from(days[0].children)){
    if(el.namespaceURI!==ns||el.localName!=="Cube")throw Error("invalid ECB row");
    const code=el.getAttribute("currency")||"", raw=el.getAttribute("rate")||"", rate=Number(raw);
    if(!/^[A-Z]{3}$/.test(code)||!/^\d+(?:\.\d+)?$/.test(raw)||!isValidRate(rate)||Object.hasOwn(eur,code))throw Error("invalid ECB rate");
    eur[code]=rate;
  }
  const usd=eur.USD;if(!isValidRate(usd))throw Error("missing ECB USD rate");
  const rates:Record<string,number>={USD:1};
  for(const code of codes){if(code!=="USD"&&isValidRate(eur[code])){const rate=eur[code]/usd;if(isValidRate(rate))rates[code]=rate;}}
  if(Object.keys(rates).length<2)throw Error("missing supported rates");
  return {rates,fetchedAt:now,sourceUpdatedAt:t,nextUpdateAt:null};
}
export async function fetchUsdRates({ timeoutMs=EXCHANGE_RATE_FETCH_TIMEOUT_MS, fetchImpl=fetch, url=EXCHANGE_RATE_API_URL, codes=SUPPORTED_CURRENCY_CODES }:FetchOptions={}):Promise<FetchedRates>{
  if(!url)throw Error("operator ECB cache not configured");
  const endpoint=new URL(url);
  if(endpoint.protocol!=="https:" && !(endpoint.protocol==="http:" && endpoint.hostname==="127.0.0.1"))throw Error("invalid ECB cache URL");
  if(endpoint.username||endpoint.password||endpoint.search||endpoint.hash)throw Error("invalid ECB cache URL");
  const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),timeoutMs);
  try {
    const res=await fetchImpl(endpoint.href,{credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",signal:controller.signal});
    if(!res.ok)throw Error("ECB cache unavailable");
    return parseEcbRates(await res.text(),codes);
  } finally { clearTimeout(timer); }
}
