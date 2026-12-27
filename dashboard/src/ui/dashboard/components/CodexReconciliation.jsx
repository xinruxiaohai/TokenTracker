import React, { useEffect, useRef, useState } from "react";
import { getBrowserTimeZone } from "../../../lib/timezone";
import { clearLocalApiAuthToken, getLocalApiAuthHeaders } from "../../../lib/local-api-auth";

export function compareDay({ local, official, complete, invalidLocal }, confirmed) {
  if (!complete) return { state: "incomplete" };
  if (official == null) return { state: "noOfficial" };
  if (official === 0) return { state: "zeroOfficial" };
  if (invalidLocal) return { state: "invalid" };
  if (local == null) return { state: "noLocal" };
  if (!confirmed) return { state: "unverified" };
  const diff = official - local;
  const ratio = Math.abs(diff) / official;
  return { state: ratio <= 0.01 ? "aligned" : "mismatch", diff, ratio };
}

const signed = new Intl.NumberFormat(undefined, { signDisplay: "exceptZero" });
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 2 });

// One manual, memory-only snapshot is shared by every dashboard display.
export function useCodexSnapshot(enabled = true) {
  const [result, setResult] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const revision = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    if (!enabled) {
      revision.current++;
      setResult(null);
      setConfirmed(false);
      setLoading(false);
    }
    return () => { mounted.current = false; revision.current++; };
  }, [enabled]);

  async function load() {
    if (!enabled) return;
    const request = ++revision.current;
    const current = () => mounted.current && revision.current === request;
    setConfirmed(false);
    setResult(null);
    setLoading(true);
    try {
      const zone = getBrowserTimeZone();
      const url = zone ? `/api/codex-reconciliation?tz=${encodeURIComponent(zone)}` : "/api/codex-reconciliation";
      const send = async () => fetch(url, {
        method: "POST",
        headers: await getLocalApiAuthHeaders(),
        cache: "no-store",
      });
      let response = await send();
      // A restarted local server issues a fresh local token. Refresh once and
      // retry a single time; never loop or expose the token.
      if (response.status === 401) {
        clearLocalApiAuthToken();
        response = await send();
      }
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!current()) return;
      if (Array.isArray(data.days)) setResult({
        days: data.days,
        localDays: Array.isArray(data.localDays) ? data.localDays : null,
        localTimeZone: data.localTimeZone || zone,
        officialState: data.officialState || "ok",
        error: data.error || null,
      });
      else setResult({ error: ["missing", "timeout", "localUnavailable"].includes(data.error) ? data.error : "unavailable" });
    } catch {
      if (current()) setResult({ error: "unavailable" });
    } finally {
      if (current()) setLoading(false);
    }
  }
  return { result: enabled ? result : null, confirmed: enabled && confirmed, setConfirmed, loading: enabled && loading, load };
}

export function CodexReconciliation({ copy, snapshot }) {
  const fallback = useCodexSnapshot(!snapshot);
  const { result, confirmed, setConfirmed, loading, load } = snapshot || fallback;
  const [displayZone, setDisplayZone] = useState("utc");
  const placeholder = copy("shared.status.unsynced");
  const t = (key, vars) => copy(`dashboard.codex_compare.${key}`, vars);

  return (
    <section className="mt-3 rounded-xl border border-oai-gray-200 p-4 text-sm dark:border-oai-gray-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{t("title")}</h3>
        <button type="button" className="rounded-lg border px-3 py-1.5 disabled:opacity-50"
          disabled={loading} onClick={load}>
          {t(loading ? "loading" : "load")}
        </button>
      </div>
      <p className="mt-1 text-xs opacity-75">{t("note")}</p>
      {result?.error && <p className="mt-2" role="status">{t(result.error)}</p>}
      {result?.officialState === "missing" && <p className="mt-2" role="status">{t("officialMissing")}</p>}
      {result?.officialState === "invalid" && <p className="mt-2" role="status">{t("officialInvalid")}</p>}
      {result?.days && (
        <>
          <label className="my-3 flex items-center gap-2">
            {t("displayZone")}
            <select value={displayZone} onChange={(event) => { setDisplayZone(event.target.value); setConfirmed(false); }}
              className="rounded border bg-transparent px-2 py-1">
              <option value="utc">{t("utcCompare")}</option>
              <option value="local" disabled={!result.localDays}>{t("localZone", { zone: result.localTimeZone || "UTC" })}</option>
            </select>
          </label>
          {displayZone === "utc" ? <>
          <label className="my-3 flex items-center gap-2">
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            {t("confirm")}
          </label>
          <div className="max-h-80 overflow-auto">
            <table className="w-full whitespace-nowrap text-right text-xs tabular-nums">
              <thead>
                <tr>
                  {["date", "official", "local", "diff", "status"].map((key) => (
                    <th key={key} scope="col" className="p-2 first:text-left">{t(key)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.days.map((row) => {
                  const { state, diff, ratio } = compareDay(row, confirmed);
                  return (
                    <tr key={row.day} className="border-t border-oai-gray-200 dark:border-oai-gray-800">
                      <th scope="row" className="p-2 text-left font-normal">{row.day}</th>
                      <td className="p-2">{row.official?.toLocaleString() ?? placeholder}</td>
                      <td className="p-2">{row.local?.toLocaleString() ?? t(row.invalidLocal ? "invalid" : "noLocal")}</td>
                      <td className="p-2">{diff == null ? placeholder : (
                        <>
                          {signed.format(diff)}
                          <span className="ms-2 opacity-75">{percent.format(ratio)}</span>
                          {Math.sign(diff) === 1 && <span className="block text-xs opacity-75">{t("possiblyDot")}</span>}
                        </>
                      )}</td>
                      <td className="p-2">{state === "noLocal" || state === "invalid" ? placeholder : t(state)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </> : <>
            <p className="my-2 text-xs opacity-75">{t("localZoneNote")}</p>
            <div className="max-h-80 overflow-auto">
              <table className="w-full whitespace-nowrap text-right text-xs tabular-nums">
                <thead><tr>{["date", "local", "status"].map(key => <th key={key} scope="col" className="p-2 first:text-left">{t(key)}</th>)}</tr></thead>
                <tbody>
                  {(result.localDays || []).map(row => (
                    <tr key={row.day} className="border-t border-oai-gray-200 dark:border-oai-gray-800">
                      <th scope="row" className="p-2 text-left font-normal">{row.day}</th>
                      <td className="p-2">{row.local?.toLocaleString() ?? t(row.invalidLocal ? "invalid" : "noLocal")}</td>
                      <td className="p-2">{row.complete ? placeholder : t("incomplete")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>}
        </>
      )}
    </section>
  );
}
