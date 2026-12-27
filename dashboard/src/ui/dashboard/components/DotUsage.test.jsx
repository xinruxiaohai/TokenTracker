import React from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { dotUsageRange, DotUsageTile, DotUsageDetails, DotUsageSupplement } from "./DotUsage.jsx";
vi.mock("../../../hooks/useTokenFormat.js", () => ({ useTokenFormat: () => ({ formatTokens: String }) }));
vi.mock("../../../lib/copy", () => ({ copy: (key, vars) => vars?.value ? `≤${vars.value}` : key }));
afterEach(cleanup);
const days = [
  {day:"2026-12-24", official:200, local:60, complete:true},
  {day:"2026-12-25", official:300, local:null, complete:true},
  {day:"2026-12-26", official:400, local:50, complete:false},
  {day:"2026-12-23", official:100, local:110, complete:true},
  {day:"2026-12-22", official:null, local:90, complete:true},
  {day:"2026-12-21", official:100, local:null, invalidLocal:true, complete:true},
];
it("only positive confirmed complete deltas contribute; account ceilings stay separate", () => {
  const result=dotUsageRange(days,true,"2026-12-21","2026-12-26","UTC");
  expect(result).toMatchObject({residual:140,ceiling:800,residualDays:2,ceilingDays:3,unavailableDays:1});
  expect(result.rows.map(r=>r.kind)).toEqual(["partial","missing","residual","residual","invalid"]);
  expect(result.rows.find(r=>r.day==="2026-12-23").value).toBe(0);
});
it("never subtracts unconfirmed records; filters UTC whole dates", () => {
  expect(dotUsageRange(days,false,"2026-12-24","2026-12-24","UTC")).toMatchObject({residual:0,ceiling:200,residualDays:0,ceilingDays:1});
  expect(dotUsageRange(days,true,"2026-12-19","2026-12-19","UTC").rows).toEqual([]);
});
it("shares the same snapshot across tile, details, device and daily trend", () => {
  const snapshot={result:{days},confirmed:true,setConfirmed:vi.fn(),loading:false,load:vi.fn()};
  const range=dotUsageRange(days,true,"2026-12-24","2026-12-25","UTC");
  render(<><DotUsageTile snapshot={snapshot} range={range} expanded onToggle={()=>{}}/><DotUsageDetails snapshot={snapshot} range={range}/><DotUsageSupplement snapshot={snapshot} range={range} variant="device"/><DotUsageSupplement snapshot={snapshot} range={range} variant="trend"/></>);
  expect(screen.getAllByText("140").length).toBeGreaterThan(2);
  expect(screen.getAllByText("≤300").length).toBeGreaterThan(2);
  expect(screen.getAllByText("2026-12-25")).toHaveLength(2);
  expect(snapshot.load).not.toHaveBeenCalled();
});
it("tile fetches only when clicked", () => {
  const snapshot={result:null,loading:false,load:vi.fn()};
  render(<DotUsageTile snapshot={snapshot} range={null} expanded={false} onToggle={()=>{}}/>);
  expect(snapshot.load).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button"));
  expect(snapshot.load).toHaveBeenCalledOnce();
});

it("local date range includes whole overlapping UTC buckets without interpolating hours", () => {
  const range=dotUsageRange(days,true,"2026-12-25","2026-12-25","Asia/Singapore");
  expect(range.rows.map(r=>r.day)).toEqual(["2026-12-25","2026-12-24"]);
  expect(range.ceiling).toBe(300);
  expect(range.residual).toBe(140);
});

it("does not invent a device row or hourly point",()=>{
  const snapshot={result:{days},confirmed:true,setConfirmed:vi.fn(),loading:false,load:vi.fn()};
  const range=dotUsageRange(days,true,"2026-12-24","2026-12-25","UTC");
  const v=render(<DotUsageSupplement snapshot={snapshot} range={range} variant="device"/>);
  { expect(screen.queryByText("2026-12-24")).toBeNull(); }
  v.rerender(<DotUsageSupplement snapshot={snapshot} range={range} variant="trend"/>);
  expect(screen.getByText("2026-12-24")).toBeTruthy();
});

it("does not estimate when official days are missing or explicitly zero", () => {
  const rows = [
    { day: "2026-12-24", official: null, local: 10, complete: true },
    { day: "2026-12-25", official: 0, local: 10, complete: true },
    { day: "2026-12-26", official: 100, local: 10, complete: true },
  ];
  const range = dotUsageRange(rows, true, "2026-12-24", "2026-12-26", "UTC");
  expect(range.residualDays).toBe(1);
  expect(range.residual).toBe(90);
  expect(range.rows.map(r => r.day)).toEqual(["2026-12-26"]);
});

it("shows the official data state without estimating", () => {
  const snapshot = { result: { days: [], officialState: "invalid" }, confirmed: false, setConfirmed: vi.fn(), loading: false, load: vi.fn() };
  render(<DotUsageDetails snapshot={snapshot} range={null} />);
  expect(screen.getByText("dashboard.codex_compare.officialInvalid")).toBeTruthy();
});
