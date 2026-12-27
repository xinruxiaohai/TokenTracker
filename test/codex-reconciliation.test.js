"use strict";

const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { readCodexDays, dailyTotals } = require("../src/lib/codex-reconciliation");
const { createLocalApiHandler } = require("../src/lib/local-api");

function fakeServer() {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.kill = () => { child.killed = true; };
  const requests = [];
  child.stdin.on("data", (chunk) => requests.push(JSON.parse(chunk)));
  return { child, requests, options: { command: ["codex"], launch: () => child } };
}

test("requests only usage after initialization, handles fragmented RPC and drops extra fields", async () => {
  const { child, requests, options } = fakeServer();
  const pending = readCodexDays(options);
  assert.deepEqual(requests.map((r) => r.method), ["initialize"]);
  child.stdout.write('{"id":1,"result":{}}\n{"method":"notice"}\n{"id":');
  assert.deepEqual(requests.slice(1), [
    { method: "initialized" },
    { id: 2, method: "account/usage/read", params: null },
  ]);
  child.stdout.write('2,"result":{"dailyUsageBuckets":[{"startDate":"2026-06-18","tokens":50,"extra":"private"}]}}\n');
  assert.deepEqual(await pending, { counts: new Map([["2026-06-18", 50]]) });
  assert.equal(child.killed, true);
});

test("missing CLI, timeout, sign-in errors and malformed buckets fail without exposing diagnostics", async () => {
  assert.deepEqual(await readCodexDays({ command: null }), { error: "missing" });
  const slow = fakeServer();
  assert.deepEqual(await readCodexDays({ ...slow.options, timeout: 5 }), { error: "timeout" });
  assert.equal(slow.child.killed, true);
  const rpcError = fakeServer();
  const rpcPending = readCodexDays(rpcError.options);
  rpcError.child.stdout.write('{"id":1,"result":{}}\n' + JSON.stringify({ id: 2, error: { message: "private" } }) + "\n");
  assert.deepEqual(await rpcPending, { error: "unavailable" });
});

test("null or empty buckets mean missing official data; malformed buckets are invalid", async () => {
  for (const dailyUsageBuckets of [null, [], undefined]) {
    const { child, options } = fakeServer();
    const pending = readCodexDays(options);
    child.stdout.write('{"id":1,"result":{}}\n' + JSON.stringify({ id: 2, result: dailyUsageBuckets === undefined ? {} : { dailyUsageBuckets } }) + "\n");
    assert.deepEqual(await pending, { counts: new Map(), officialState: "missing" });
  }
  for (const dailyUsageBuckets of [
    "private",
    { "2026-06-18": 10 },
    [{ startDate: "2026-02-31", tokens: 1 }],
    [{ startDate: "2026-02-01", tokens: -1 }],
    [{ startDate: "2026-02-01", tokens: 1.5 }],
    [{ startDate: "2026-02-01", tokens: 1 }, { startDate: "2026-02-01", tokens: 2 }],
    [{ startDate: "2026-02-01", tokens: 1 }, null],
  ]) {
    const { child, options } = fakeServer();
    const pending = readCodexDays(options);
    child.stdout.write('{"id":1,"result":{}}\n' + JSON.stringify({ id: 2, result: { dailyUsageBuckets } }) + "\n");
    assert.deepEqual(await pending, { counts: new Map(), officialState: "invalid" });
  }
});

test("UTC date union preserves absent records, explicit zero and the incomplete day", () => {
  const rows = [
    { source: "codex", hour_start: "2026-06-19T07:30:00+08:00", total_tokens: 12 },
    { source: "codex", hour_start: "2026-06-18T00:00:00Z", total_tokens: 8 },
    { source: "codex", hour_start: "2026-06-19T00:00:00Z", total_tokens: 0 },
    { source: "claude", hour_start: "2026-06-17T00:00:00Z", total_tokens: 10 },
  ];
  const counts = new Map([["2026-06-18", 10], ["2026-06-17", 0]]);
  assert.deepEqual(dailyTotals(rows, counts, new Date("2026-06-19T06:00:00Z")), [
    { day: "2026-06-19", official: null, local: 0, complete: false },
    { day: "2026-06-18", official: 10, local: 20, complete: true },
    { day: "2026-06-17", official: 0, local: null, complete: true },
  ]);
});

test("reconciliation requires a local authenticated POST", async () => {
  const handler = createLocalApiHandler({ queuePath: "unused" });
  const url = new URL("http://localhost/api/codex-reconciliation");
  for (const [method, expected] of [["GET", 405], ["POST", 401]]) {
    let status;
    const res = { setHeader() {}, writeHead(code) { status = code; }, end() {} };
    await handler({ method, url: url.pathname, headers: { host: "localhost" } }, res, url);
    assert.equal(status, expected);
  }
});

test("invalid local counts do not appear as missing records or partial totals", () => {
  const row = { source: "codex", hour_start: "2026-06-18T00:00:00Z" };
  const [day] = dailyTotals([{ ...row, total_tokens: -1 }, { ...row, total_tokens: 10 }],
    new Map([["2026-06-18", 20]]), new Date("2026-06-18T23:59:59Z"));
  assert.equal(day.invalidLocal, true);
  assert.equal(day.local, null);
  assert.equal(day.complete, false);
});


test("reconciliation does not compare a partially parsed or stale local queue", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tt-reconciliation-queue-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const queuePath = path.join(dir, "queue.jsonl");
  const row = (hour) => JSON.stringify({
    source: "codex", model: "synthetic", hour_start: `2026-06-18T${hour}:00Z`, total_tokens: 100,
  });
  const good = row("09:00") + "\n";
  const full = good + row("10:00") + "\n";
  fs.writeFileSync(queuePath, good + row("10:00").slice(0, -1) + "\n");
  const reconciliation = require("../src/lib/codex-reconciliation");
  t.mock.method(reconciliation, "readCodexDays", async () => ({ counts: new Map([["2026-06-18", 200]]) }));
  const handler = createLocalApiHandler({ queuePath, trackerDataDir: dir });
  async function request(method, pathname, token) {
    const url = new URL(`http://localhost${pathname}`);
    const headers = { host: "localhost" };
    if (token) headers["x-tokentracker-local-auth"] = token;
    let data;
    const res = { setHeader() {}, writeHead() {}, end(body) { data = JSON.parse(body); } };
    await handler({ method, url: pathname, headers }, res, url);
    return data;
  }
  const { token } = await request("GET", "/api/local-auth");
  const read = () => request("POST", "/api/codex-reconciliation", token);
  assert.deepEqual(await read(), { error: "localUnavailable" });

  // A clean replacement must recover and a subsequent failed read may not reuse it.
  fs.writeFileSync(queuePath, full);
  assert.deepEqual((await read()).days, [{ day: "2026-06-18", complete: true, official: 200, local: 200 }]);
  const imported = JSON.stringify({ source: "codex", model: "synthetic", hour_start: "2026-06-18T09:00:00Z", total_tokens: 999, _ttsync: true }) + "\n";
  for (const content of [full + imported, imported + full]) {
    fs.writeFileSync(queuePath, content);
    assert.deepEqual((await read()).days, [{ day: "2026-06-18", complete: true, official: 200, invalidLocal: true, local: 200 }]);
  }
  fs.renameSync(queuePath, queuePath + ".saved");
  fs.mkdirSync(queuePath);
  assert.deepEqual(await read(), { error: "localUnavailable" });
});

test("IANA-zone local regrouping shifts the actual half-hour buckets, never official totals", () => {
  const { localDailyTotals } = require("../src/lib/codex-reconciliation");
  const rows = [
    {source:"codex", hour_start:"2026-12-25T15:30:00Z",total_tokens:11},
    {source:"codex", hour_start:"2026-12-25T16:00:00Z",total_tokens:20},
    {source:"codex", hour_start:"2026-12-26T01:00:00Z",total_tokens:3},
    {source:"claude",hour_start:"2026-12-25T16:00:00Z",total_tokens:999}
  ];
  const now = new Date("2026-12-26T01:10:00Z");
  assert.deepEqual(localDailyTotals(rows,now,"Asia/Singapore"),[
    {day:"2026-12-26",complete:false,local:23},
    {day:"2026-12-25",complete:true,local:11}
  ]);
  assert.deepEqual(localDailyTotals(rows,now,"America/New_York"),[
    {day:"2026-12-25",complete:false,local:34}
  ]);
  assert.equal(dailyTotals(rows,new Map([["2026-12-25", 50]]),now).find(r=>r.day==="2026-12-25").local,31);
});
test("desktop CLI fallback only checks versioned application executable cache", t => {
  const { findWindowsDesktopCodex }=require("../src/lib/codex-reconciliation");
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"tt-desktop-codex-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const bin=path.join(root,"OpenAI","Codex","bin","deadbeef1234");
  fs.mkdirSync(bin,{recursive:true});const exe=path.join(bin,"codex.exe");fs.writeFileSync(exe,"fixture",{mode:0o755});
  assert.equal(findWindowsDesktopCodex(root),exe);
});

test("zone-less hour_start defaults to UTC like the upload queue; offsets share UTC day buckets", () => {
  const rows = [
    { source: "codex", hour_start: "2026-06-18T23:00:00", total_tokens: 5 },
    { source: "codex", hour_start: "2026-06-19T07:00:00+08:00", total_tokens: 7 },
    { source: "codex", hour_start: "2026-06-18T20:00:00-05:00", total_tokens: 11 },
    { source: "codex", hour_start: "2026-06-18T23:30:00Z", total_tokens: 13 },
  ];
  assert.deepEqual(dailyTotals(rows, new Map([["2026-06-18", 50]]), new Date("2026-06-20T00:00:00Z")), [
    { day: "2026-06-19", complete: true, official: null, local: 11 },
    { day: "2026-06-18", complete: true, official: 50, local: 25 },
  ]);
  const { localDailyTotals } = require("../src/lib/codex-reconciliation");
  assert.deepEqual(localDailyTotals(rows, new Date("2026-06-20T00:00:00Z"), "Asia/Shanghai"), [
    { day: "2026-06-19", complete: true, local: 36 },
  ]);
  assert.deepEqual(localDailyTotals(rows, new Date("2026-06-20T00:00:00Z"), "America/New_York"), [
    { day: "2026-06-18", complete: true, local: 36 },
  ]);
});

test("only this device's own codex rows count as local; sync imports and device-tagged rows are excluded", () => {
  const rows = [
    { source: "codex", hour_start: "2026-06-18T00:00:00Z", total_tokens: 10 },
    { source: "codex", hour_start: "2026-06-18T01:00:00Z", total_tokens: 20, _ttsync: true },
    { source: "codex", hour_start: "2026-06-18T02:00:00Z", total_tokens: 30, _ttsync: false },
    { source: "codex", hour_start: "2026-06-18T03:00:00Z", total_tokens: 40, device_id: "other-device" },
    { source: "codex", hour_start: "2026-06-18T04:00:00Z", total_tokens: 50, machine_id: "other-machine" },
    { source: "claude", hour_start: "2026-06-18T05:00:00Z", total_tokens: 60 },
  ];
  const [day] = dailyTotals(rows, new Map([["2026-06-18", 100]]), new Date("2026-06-19T00:00:00Z"));
  assert.equal(day.local, 10);
  assert.equal(day.invalidLocal, true);
});

test("missing or invalid official buckets keep local dates visible and disable comparison", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tt-reconciliation-official-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const queuePath = path.join(dir, "queue.jsonl");
  fs.writeFileSync(queuePath, JSON.stringify({
    source: "codex", model: "synthetic", hour_start: "2026-06-18T09:00:00Z", total_tokens: 100,
  }) + "\n");
  let official = { counts: new Map(), officialState: "missing" };
  const reconciliation = require("../src/lib/codex-reconciliation");
  t.mock.method(reconciliation, "readCodexDays", async () => official);
  const handler = createLocalApiHandler({ queuePath, trackerDataDir: dir });
  async function request(method, pathname, token) {
    const url = new URL(`http://localhost${pathname}`);
    const headers = { host: "localhost" };
    if (token) headers["x-tokentracker-local-auth"] = token;
    let data;
    const res = { setHeader() {}, writeHead() {}, end(body) { data = JSON.parse(body); } };
    await handler({ method, url: pathname, headers }, res, url);
    return data;
  }
  const { token } = await request("GET", "/api/local-auth");
  const read = () => request("POST", "/api/codex-reconciliation", token);
  const expectedDays = [{ day: "2026-06-18", complete: true, official: null, local: 100 }];
  for (const state of ["missing", "invalid"]) {
    official = { counts: new Map(), officialState: state };
    const data = await read();
    assert.equal(data.officialState, state);
    assert.deepEqual(data.days, expectedDays);
    assert.deepEqual(data.localDays, [{ day: "2026-06-18", complete: true, local: 100 }]);
  }
  official = { counts: new Map([["2026-06-18", 0]]), officialState: "ok" };
  const zero = await read();
  assert.equal(zero.officialState, "ok");
  assert.deepEqual(zero.days, [{ day: "2026-06-18", complete: true, official: 0, local: 100 }]);
});
