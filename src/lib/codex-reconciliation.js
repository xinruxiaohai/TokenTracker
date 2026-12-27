"use strict";

const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const { commonGlobalBinDirectories, resolvedCliEnvironment, statBinaryInDirs } = require("./command-runner");
const { uploadTimestamp } = require("./upload-queue");

// Windows ChatGPT/Codex desktop also installs a versioned CLI cache that is
// not necessarily on PATH. Only inspect that app's known directory.
function findWindowsDesktopCodex(localAppData = process.env.LOCALAPPDATA) {
  if (!localAppData || !path.isAbsolute(localAppData)) return null;
  const root = path.join(localAppData, "OpenAI", "Codex", "bin");
  try {
    const candidates = [];
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[a-f0-9]{8,64}$/i.test(entry.name)) continue;
      const exe = statBinaryInDirs("codex.exe", [path.join(root, entry.name)]);
      if (exe) candidates.push({ exe, updated: fs.statSync(exe).mtimeMs });
    }
    candidates.sort((a, b) => b.updated - a.updated || a.exe.localeCompare(b.exe));
    return candidates[0]?.exe ?? null;
  } catch { return null; }
}

function codexCommand() {
  const dirs = [
    ...(process.env.PATH || "").split(path.delimiter).filter((dir) => path.isAbsolute(dir)),
    ...commonGlobalBinDirectories(),
  ];
  // Never pass a Windows npm shim through a shell. Run its JS entry point directly.
  if (process.platform === "win32") {
    for (const dir of dirs) {
      const exe = statBinaryInDirs("codex.exe", [dir]);
      if (exe) return [exe];
      const entry = statBinaryInDirs("node_modules/@openai/codex/bin/codex.js", [dir]);
      if (entry) return [process.execPath, entry];
    }
    const desktop = findWindowsDesktopCodex();
    return desktop ? [desktop] : null;
  }
  const binary = statBinaryInDirs("codex", dirs);
  return binary ? [binary] : null;
}

// Only project the documented daily counts. Never return RPC errors or diagnostics.
function readCodexDays({ command = codexCommand(), launch = spawn, timeout = 10000 } = {}) {
  if (!command) return Promise.resolve({ error: "missing" });
  return new Promise((resolve) => {
    const [binary, ...args] = command;
    const child = launch(binary, [...args, "app-server"], {
      env: resolvedCliEnvironment(binary),
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    let finished = false;
    let initialized = false;
    let buffer = "";
    let bytes = 0;
    const timer = setTimeout(() => finish({ error: "timeout" }), timeout);
    function finish(value) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      child.stdin.end();
      child.kill();
      resolve(value);
    }
    const fail = () => finish({ error: "unavailable" });
    const send = (message) => child.stdin.write(JSON.stringify(message) + "\n");
    child.on("error", fail);
    child.on("close", fail);
    child.stdin.on("error", fail);
    child.stdout.on("error", fail);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      if (finished) return;
      bytes += Buffer.byteLength(chunk);
      if (bytes > 1024 * 1024) return fail();
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { return fail(); }
        if (msg?.method || msg?.id !== (initialized ? 2 : 1)) continue;
        if (msg.error || !msg.result) return fail();
        if (!initialized) {
          initialized = true;
          send({ method: "initialized" });
          send({ id: 2, method: "account/usage/read", params: null });
          continue;
        }
        const days = msg.result.dailyUsageBuckets;
        // Missing/empty buckets are not an RPC failure: local dates must stay
        // visible while comparison and dot estimates are disabled. Malformed
        // buckets are reported as invalid, never silently treated as missing.
        if (days == null || (Array.isArray(days) && days.length === 0)) {
          return finish({ counts: new Map(), officialState: "missing" });
        }
        if (!Array.isArray(days)) return finish({ counts: new Map(), officialState: "invalid" });
        const counts = new Map();
        for (const day of days) {
          const { startDate, tokens } = day || {};
          if (typeof startDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
              !Number.isFinite(Date.parse(startDate)) || new Date(startDate).toISOString().slice(0, 10) !== startDate ||
              !Number.isSafeInteger(tokens) || tokens < 0 || counts.has(startDate)) {
            return finish({ counts: new Map(), officialState: "invalid" });
          }
          counts.set(startDate, tokens);
        }
        return finish({ counts });
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "tokentracker", version: "1.0.0" } } });
  });
}

// The strict local reader selects the latest snapshot per source/model/half-hour.
function dayKey(timestamp, offsetMinutes) {
  return new Date(timestamp + offsetMinutes * 60000).toISOString().slice(0, 10);
}
// Only rows known to belong to this device's own Codex usage count as local.
// Legacy sync imports (_ttsync) and rows carrying a foreign/unknown device
// marker are excluded instead of being attributed to this device or to dot.
function isLocalCodexRow(row) {
  return Boolean(row) && row.source === "codex" &&
    !Object.hasOwn(row, "_ttsync") &&
    !Object.hasOwn(row, "device_id") &&
    !Object.hasOwn(row, "machine_id");
}
function localDayMap(rows, dateKey) {
  const local = new Map();
  const uncertain = new Set();
  for (const row of rows) {
    if (!row || row.source !== "codex") continue;
    // Match the upload worker's UTC default for zone-less hour_start values;
    // Date.parse alone would interpret them in the host's local timezone.
    const utc = uploadTimestamp(row.hour_start);
    const stamp = utc === null ? NaN : Date.parse(utc);
    if (!Number.isFinite(stamp)) throw new Error("Invalid Codex bucket time");
    // UI-only regrouping: offset the timestamp, not the token count.
    const day = dateKey(stamp);
    if (!isLocalCodexRow(row)) { uncertain.add(day); continue; }
    const total = (local.get(day) ?? 0) + row.total_tokens;
    local.set(day, Number.isSafeInteger(row.total_tokens) && row.total_tokens >= 0 &&
      Number.isSafeInteger(total) ? total : NaN);
  }
  return { counts: local, uncertain };
}
function localValue({ counts, uncertain }, day) {
  return {
    ...(uncertain.has(day) || (counts.has(day) && !Number.isFinite(counts.get(day))) ? { invalidLocal: true } : {}),
    local: Number.isFinite(counts.get(day)) ? counts.get(day) : null,
  };
}
function dailyTotals(rows, counts, now = new Date()) {
  const today = dayKey(now.getTime(), 0);
  const local = localDayMap(rows, stamp => dayKey(stamp, 0));
  const dates = new Set([...counts.keys(), ...local.counts.keys(), ...local.uncertain]);
  return [...dates].sort().reverse().map((day) => ({
    day,
    complete: day < today,
    official: counts.get(day) ?? null,
    ...localValue(local, day),
  }));
}
// Use the browser's IANA zone, including historical DST and fractional offsets.
function localDailyTotals(rows, now = new Date(), timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const formatter = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const dateKey = stamp => {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(stamp)).map(p => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const today = dateKey(now.getTime());
  const local = localDayMap(rows, dateKey);
  // Official counts remain in UTC. Only local half-hour rows are regrouped.
  return [...new Set([...local.counts.keys(), ...local.uncertain])].sort().reverse().map(day => ({
    day, complete: day < today, ...localValue(local, day),
  }));
}

module.exports = { readCodexDays, dailyTotals, localDailyTotals, findWindowsDesktopCodex, isLocalCodexRow };
