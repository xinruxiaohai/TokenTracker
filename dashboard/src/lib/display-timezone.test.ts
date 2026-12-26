import { afterEach, describe, expect, it } from "vitest";
import { DISPLAY_TIMEZONE_KEY, getDisplayTimeZonePreference, setDisplayTimeZonePreference, getBrowserTimeZone, getBrowserTimeZoneOffsetMinutes, getSystemTimeZone, getLocalDayKey, shiftDayKey, zonedDayStartMs, displayDayKey } from "./timezone";
import { getRangeForPeriod } from "./date-range";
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
  it("uses chosen dates for dashboard period and session grouping without altering timestamps",()=>{
    setDisplayTimeZonePreference("Asia/Singapore");
    const date=new Date("2026-12-25T20:00:00Z");
    expect(displayDayKey(date)).toBe("2026-12-26");
    expect(sessionDayKey({ended_at:date.toISOString()})).toBe("2026-12-26");
    expect(overlapsSessionDates({started_at:date.toISOString(),ended_at:date.toISOString()},"2026-12-26","2026-12-26")).toBe(true);
    expect(overlapsSessionDates({started_at:date.toISOString(),ended_at:date.toISOString()},"2026-12-25","2026-12-25")).toBe(false);
    expect(date.toISOString()).toBe("2026-12-25T20:00:00.000Z");
  });
});
