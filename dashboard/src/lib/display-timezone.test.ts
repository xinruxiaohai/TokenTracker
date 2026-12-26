import { afterEach, describe, expect, it } from "vitest";
import { DISPLAY_TIMEZONE_KEY, getDisplayTimeZonePreference, setDisplayTimeZonePreference, getBrowserTimeZone, getBrowserTimeZoneOffsetMinutes, getSystemTimeZone, getLocalDayKey, shiftDayKey, zonedDayStartMs, displayDayKey, displayWallTime, parseDisplayWallTime } from "./timezone";
import { getRangeForPeriod } from "./date-range";
import { getHeatmapRangeLocal, buildActivityHeatmap } from "./activity-heatmap";
import { sessionDayKey, overlapsSessionDates } from "./sessions-insights";
afterEach(()=>localStorage.removeItem(DISPLAY_TIMEZONE_KEY));
describe("display timezone preference",()=>{
  it("defaults to system, validates and persists IANA zones",()=>{
    expect(getBrowserTimeZone()).toBe(getSystemTimeZone());
    expect(setDisplayTimeZonePreference("Asia/Kolkata")).toBe(true);
    expect(getDisplayTimeZonePreference()).toMatch(/^Asia\/(Kolkata|Calcutta)$/);
    expect(getBrowserTimeZoneOffsetMinutes(new Date("2026-12-26T00:00:00Z"))).toBe(330);
    expect(setDisplayTimeZonePreference("invalid/zone")).toBe(false);
    expect(getBrowserTimeZoneOffsetMinutes(new Date("2026-12-26T00:00:00Z"))).toBe(330);
    expect(setDisplayTimeZonePreference("system")).toBe(true);
    expect(getBrowserTimeZone()).toBe(getSystemTimeZone());
  });
  it("honors historical DST and short/long local days",()=>{
    setDisplayTimeZonePreference("America/New_York");
    expect(getBrowserTimeZoneOffsetMinutes(new Date("2026-01-01T00:00:00Z"))).toBe(-300);
    expect(getBrowserTimeZoneOffsetMinutes(new Date("2026-07-01T00:00:00Z"))).toBe(-240);
    const day="2026-03-08";
    expect(zonedDayStartMs(shiftDayKey(day,1))-zonedDayStartMs(day)).toBe(23*3600000);
    expect(zonedDayStartMs("2026-11-02")-zonedDayStartMs("2026-11-01")).toBe(25*3600000);
  });
  it("subscription wall times reject DST gaps and preserve stored fold instants",()=>{
    const zone="America/New_York";
    expect(parseDisplayWallTime("2026-03-08T02:30",zone)).toBeNaN();
    const earlier=Date.parse("2026-11-01T05:30:00Z"),later=Date.parse("2026-11-01T06:30:00Z");
    expect(displayWallTime(new Date(earlier),zone)).toBe("2026-11-01T01:30");
    expect(displayWallTime(new Date(later),zone)).toBe("2026-11-01T01:30");
    expect(parseDisplayWallTime("2026-11-01T01:30",zone)).toBe(earlier);
    expect(parseDisplayWallTime("2026-11-01T01:30",zone,later)).toBe(later);
  });
  it("uses chosen dates for dashboard period and session grouping without altering timestamps",()=>{
    setDisplayTimeZonePreference("Asia/Singapore");
    const date=new Date("2026-12-25T20:00:00Z");
    expect(displayDayKey(date)).toBe("2026-12-26");
    expect(getRangeForPeriod("day", { timeZone: getBrowserTimeZone()!, now: date })).toEqual({from:"2026-12-26",to:"2026-12-26"});
    expect(getHeatmapRangeLocal({timeZone:"Asia/Singapore",now:date,weeks:1}).to).toBe("2026-12-26");
    expect(buildActivityHeatmap({weeks:1,to:"2026-12-26",dailyRows:[]}).to).toBe("2026-12-26");
    expect(sessionDayKey({ended_at:date.toISOString()})).toBe("2026-12-26");
    expect(overlapsSessionDates({started_at:date.toISOString(),ended_at:date.toISOString()},"2026-12-26","2026-12-26")).toBe(true);
    expect(overlapsSessionDates({started_at:date.toISOString(),ended_at:date.toISOString()},"2026-12-25","2026-12-25")).toBe(false);
    expect(date.toISOString()).toBe("2026-12-25T20:00:00.000Z");
  });
});

it("changing zone changes only day attribution, not lifetime token counts", () => {
  const rows=[{time:"2026-12-25T15:30:00Z",tokens:11},{time:"2026-12-25T16:00:00Z",tokens:20},{time:"2026-12-26T01:00:00Z",tokens:3}];
  const aggregate=(zone: string)=>rows.reduce<Record<string,number>>((map,row)=>{
    const key=getLocalDayKey({date:new Date(row.time),timeZone:zone});
    map[key]=(map[key]||0)+row.tokens;return map;
  },{});
  expect(aggregate("UTC")).toEqual({"2026-12-25":31,"2026-12-26":3});
  expect(aggregate("Asia/Singapore")).toEqual({"2026-12-25":11,"2026-12-26":23});
  expect(Object.values(aggregate("UTC")).reduce((a,b)=>a+b,0)).toBe(Object.values(aggregate("Asia/Singapore")).reduce((a,b)=>a+b,0));
});
