import React from "react";
import { useTokenFormat } from "../../../hooks/useTokenFormat.js";
import { getBrowserTimeZone, getLocalDayKey } from "../../../lib/timezone";
import { copy } from "../../../lib/copy";

// These are display-only candidates. An official account total is a ceiling
// for the observed snapshot, NOT proof that Dot consumed it. A positive
// comparison is only a residual, never a measured Dot count.
export function dotUsageRange(days, confirmed, from, to, timeZone = getBrowserTimeZone() || "UTC") {
  // A UTC day can straddle two local dates. Include whole overlapping
  // buckets, never distribute an official daily count across hours.
  const localKey = date => getLocalDayKey({ date, timeZone });
  const rows = [];
  let residual = 0;
  let ceiling = 0;
  let residualDays = 0;
  let ceilingDays = 0;
  let unavailableDays = 0;
  if (!Array.isArray(days)) return null;
  for (const row of days) {
    if (typeof row.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.day)) continue;
    const start = new Date(row.day + "T00:00:00Z");
    if (!Number.isFinite(start.getTime())) continue;
    const end = new Date(start.getTime() + 86400000);
    if ((from && localKey(new Date(end.getTime() - 1)).localeCompare(from) === -1) ||
        (to && localKey(start).localeCompare(to) === 1)) continue;
    if (!Number.isSafeInteger(row.official) || row.official <= 0) {
      unavailableDays++;
      continue;
    }
    const comparable = row.complete && !row.invalidLocal && Number.isSafeInteger(row.local) && row.local >= 0;
    if (comparable && confirmed) {
      const value = Math.max(0, row.official - row.local);
      residual += value;
      residualDays++;
      rows.push({ day: row.day, value, kind: "residual" });
    } else {
      // Missing, incomplete or unconfirmed local coverage is not zero.
      // Display only the official account count, separately as a ceiling.
      ceiling += row.official;
      ceilingDays++;
      const kind = !row.complete ? "partial" : row.invalidLocal ? "invalid" : row.local == null ? "missing" : "unconfirmed";
      rows.push({ day: row.day, value: row.official, kind });
    }
  }
  if (!Number.isSafeInteger(residual) || !Number.isSafeInteger(ceiling)) return null;
  return { rows: rows.sort((a, b) => b.day.localeCompare(a.day)), residual, ceiling, residualDays, ceilingDays, unavailableDays, from, to, timeZone };
}

const t = (key, vars) => copy(`dashboard.dot_usage.${key}`, vars);
const exact = (n) => new Intl.NumberFormat().format(n);
export function bucketLocalInterval(day, timeZone) {
  const start = new Date(day + "T00:00:00Z");
  const end = new Date(start.getTime() + 86400000);
  const fmt = new Intl.DateTimeFormat(undefined, { timeZone, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return `${fmt.format(start)} – ${fmt.format(end)}`;
}
function RangeText({ range }) {
  return <p className="text-[10px] opacity-70">{range?.from && range?.to ? t("range", { from: range.from, to: range.to, zone: range.timeZone }) : t("range_all")}</p>;
}

export function DotUsageNumbers({ range, compact = false }) {
  const { formatTokens } = useTokenFormat();
  if (!range || !range.rows.length) { return <span className="text-xs opacity-70">{t("no_data")}</span>; }
  return (
    <div className={compact ? "space-y-0.5" : "space-y-2"}>
      {range.residualDays !== 0 && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-[10px] opacity-75">{t("residual")}</span>
          <span className="font-semibold tabular-nums" title={exact(range.residual)}>{formatTokens(range.residual)}</span>
        </div>
      )}
      {range.ceilingDays !== 0 && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-[10px] opacity-75">{t("ceiling")}</span>
          <span className="font-semibold tabular-nums" title={exact(range.ceiling)}>{t("at_most", { value: formatTokens(range.ceiling) })}</span>
        </div>
      )}
    </div>
  );
}

export function DotUsageTile({ snapshot, range, expanded, onToggle }) {
  return (
    <button type="button" aria-expanded={expanded} aria-controls="dot-usage-details"
      onClick={() => { onToggle(); if (!snapshot.result && !snapshot.loading) snapshot.load(); }}
      className={`min-w-0 text-left p-3 rounded-lg border border-dashed transition-colors ${expanded ? "border-oai-gray-300 dark:border-oai-gray-600 bg-oai-gray-50 dark:bg-oai-gray-800" : "border-oai-gray-200 dark:border-oai-gray-700 hover:border-oai-gray-300 dark:hover:border-oai-gray-600"}`}>
      <div className="flex items-center gap-1.5 mb-1 min-w-0">
        <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full border border-current bg-current opacity-40" />
        <span className="text-xs sm:text-sm font-medium">{t("title")}</span>
      </div>
      {snapshot.result?.days ? <DotUsageNumbers range={range} compact /> : (
        <span className="text-sm font-semibold">{t(snapshot.loading ? "loading" : snapshot.result?.error ? "retry" : "load")}</span>
      )}
      <div className="mt-1 text-[10px] opacity-70">{t("not_priced")}</div>
    </button>
  );
}

export function DotUsageDetails({ snapshot, range }) {
  return (
    <section id="dot-usage-details" role="region" aria-label={t("title")} className="mt-3 rounded-lg border border-dashed border-oai-gray-200 p-3 dark:border-oai-gray-700">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{t("title")}</h3>
        <button type="button" disabled={snapshot.loading} onClick={snapshot.load} className="rounded border px-2 py-1 text-xs disabled:opacity-50">{t(snapshot.loading ? "loading" : "load")}</button>
      </div>
      <p className="my-2 text-xs opacity-75">{t("note")}</p>
      <RangeText range={range} />
      {snapshot.result?.error && <p role="status" className="text-xs">{copy(`dashboard.codex_compare.${snapshot.result.error}`)}</p>}
      {snapshot.result?.officialState === "missing" && <p role="status" className="text-xs">{copy("dashboard.codex_compare.officialMissing")}</p>}
      {snapshot.result?.officialState === "invalid" && <p role="status" className="text-xs">{copy("dashboard.codex_compare.officialInvalid")}</p>}
      {snapshot.result?.days && (
        <>
          <label className="my-2 flex items-start gap-2 text-xs">
            <input type="checkbox" checked={snapshot.confirmed} onChange={(e) => snapshot.setConfirmed(e.target.checked)} />
            {copy("dashboard.codex_compare.confirm")}
          </label>
          <DotUsageNumbers range={range} />
          <DotDailyRows range={range} />
        </>
      )}
    </section>
  );
}

function DotDailyRows({ range }) {
  if (!range?.rows.length) return null;
  const maxValue = Math.max(1, ...range.rows.map((r) => { return r.value; }));
  return (
    <div className="mt-2 max-h-60 space-y-2 overflow-auto">
      {range.rows.map((r) => (
        <div key={r.day} className="text-[11px]">
          <div className="flex items-baseline justify-between gap-2">
            <span className="tabular-nums">{r.day}</span>
            <span className="font-mono font-semibold tabular-nums">{r.kind === "residual" ? exact(r.value) : t("at_most", { value: exact(r.value) })}</span>
          </div>
          <div className="my-0.5 h-1 overflow-hidden rounded bg-oai-gray-100 dark:bg-oai-gray-800">
            <div className={`h-full rounded bg-oai-brand ${r.kind === "residual" ? "opacity-70" : "opacity-30"}`} style={{ width: `${100 * r.value / maxValue}%` }} />
          </div>
          <div className="opacity-70">{t(r.kind)} · {bucketLocalInterval(r.day, range.timeZone)}</div>
        </div>
      ))}
    </div>
  );
}

export function DotUsageSupplement({ snapshot, range, variant }) {
  return (
    <section className="mt-3 border-t border-dashed border-oai-gray-200 pt-3 dark:border-oai-gray-700">
      <div className="flex flex-wrap justify-between gap-x-2">
        <h3 className="text-xs font-medium">{t(variant === "trend" ? "trend" : "device")}</h3>
        {!snapshot.result?.days && (
          <button type="button" disabled={snapshot.loading} onClick={snapshot.load} className="text-xs underline disabled:opacity-50">{t(snapshot.loading ? "loading" : "load")}</button>
        )}
      </div>
      <RangeText range={range} />
      {snapshot.result?.error && <p className="text-xs opacity-70">{copy(`dashboard.codex_compare.${snapshot.result.error}`)}</p>}
      {snapshot.result?.officialState === "missing" && <p className="text-xs opacity-70">{copy("dashboard.codex_compare.officialMissing")}</p>}
      {snapshot.result?.officialState === "invalid" && <p className="text-xs opacity-70">{copy("dashboard.codex_compare.officialInvalid")}</p>}
      {snapshot.result?.days && (
        <>
          <DotUsageNumbers range={range} compact />
          {variant === "trend" && <DotDailyRows range={range} />}
        </>
      )}
      <p className="mt-1 text-[10px] opacity-70">{t(variant === "trend" ? "trend_note" : "device_note")}</p>
    </section>
  );
}
