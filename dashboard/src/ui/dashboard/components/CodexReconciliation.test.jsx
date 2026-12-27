import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CodexReconciliation, compareDay } from "./CodexReconciliation.jsx";
import { clearLocalApiAuthToken, getLocalApiAuthHeaders } from "../../../lib/local-api-auth";

vi.mock("../../../lib/local-api-auth", () => ({
  getLocalApiAuthHeaders: vi.fn(async () => ({ "x-tokentracker-local-auth": "synthetic-token" })),
  clearLocalApiAuthToken: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const day = { day: "2026-06-18", official: 100, local: 101, complete: true };

it("preserves signed deltas and treats 1% as an inclusive display threshold", () => {
  expect(compareDay(day, true)).toEqual({ state: "aligned", diff: -1, ratio: 0.01 });
  expect(compareDay({ ...day, local: 0 }, true)).toEqual({ state: "mismatch", diff: 100, ratio: 1 });
});

it.each([
  [{ complete: false }, true, "incomplete"],
  [{ local: null, invalidLocal: true }, true, "invalid"],
  [{ local: null }, true, "noLocal"],
  [{ official: null }, true, "noOfficial"],
  [{ official: 0 }, true, "zeroOfficial"],
  [{}, false, "unverified"],
])("does no arithmetic for %j when confirmation is %s", (changes, confirmed, state) => {
  expect(compareDay({ ...day, ...changes }, confirmed)).toEqual({ state });
});

it("loads only on request and forgets account confirmation for every fresh snapshot", async () => {
  const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ days: [day] }) }));
  vi.stubGlobal("fetch", fetch);
  render(<CodexReconciliation copy={(key) => key} />);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button"));
  expect(await screen.findByText("dashboard.codex_compare.unverified")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox"));
  expect(screen.getByText("dashboard.codex_compare.aligned")).toBeTruthy();
  fireEvent.click(screen.getByRole("button"));
  expect(await screen.findByText("dashboard.codex_compare.unverified")).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("labels absent local records even when the day is incomplete or the account total is zero", async () => {
  const days = [
    { ...day, local: null, official: 0 },
    { ...day, day: "2026-06-19", local: null, complete: false },
  ];
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => ({ days }) }));
  render(<CodexReconciliation copy={(key) => key} />);
  fireEvent.click(screen.getByRole("button"));
  expect(await screen.findAllByText("dashboard.codex_compare.noLocal")).toHaveLength(2);
  expect(screen.getByText("dashboard.codex_compare.incomplete")).toBeTruthy();
  expect(screen.getByText("dashboard.codex_compare.zeroOfficial")).toBeTruthy();
  expect(screen.queryByText("dashboard.codex_compare.noOfficial")).toBeNull();
});

it("distinguishes an unavailable local queue from a Codex CLI error", async () => {
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => ({ error: "localUnavailable" }) }));
  render(<CodexReconciliation copy={(key) => key} />);
  fireEvent.click(screen.getByRole("button"));
  expect(await screen.findByText("dashboard.codex_compare.localUnavailable")).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
});

it("labels positive unresolved differences as possible Dot, and system timezone displays local only", async () => {
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => ({
    days: [{...day,local:50}],localDays:[{day:"2026-06-19",local:23,complete:false}]
  }) }));
  render(<CodexReconciliation copy={(key) => key} />);
  fireEvent.click(screen.getByRole("button"));
  await screen.findByRole("checkbox");
  fireEvent.click(screen.getByRole("checkbox"));
  expect(screen.getByText("dashboard.codex_compare.possiblyDot")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox"), {target:{value:"local"}});
  expect(screen.getByText("2026-06-19")).toBeTruthy();
  expect(screen.getByText("23")).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByText("dashboard.codex_compare.possiblyDot")).toBeNull();
  expect(screen.queryByText("dashboard.codex_compare.official")).toBeNull();
  fireEvent.change(screen.getByRole("combobox"), {target:{value:"utc"}});
  expect(screen.getByRole("checkbox").checked).toBe(false);
});

it("refreshes the local token once after a restart 401 and retries a single time", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ error: "Unauthorized" }) })
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ days: [day] }) });
  vi.stubGlobal("fetch", fetch);
  render(<CodexReconciliation copy={(key) => key} />);
  fireEvent.click(screen.getByRole("button"));
  expect(await screen.findByText("dashboard.codex_compare.unverified")).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(clearLocalApiAuthToken).toHaveBeenCalledTimes(1);
  expect(getLocalApiAuthHeaders).toHaveBeenCalledTimes(2);
  expect(document.body.textContent).not.toContain("synthetic-token");
});

it("gives up after one retry when the refreshed token is still rejected", async () => {
  const fetch = vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) }));
  vi.stubGlobal("fetch", fetch);
  render(<CodexReconciliation copy={(key) => key} />);
  fireEvent.click(screen.getByRole("button"));
  expect(await screen.findByText("dashboard.codex_compare.unavailable")).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(clearLocalApiAuthToken).toHaveBeenCalledTimes(1);
});

it("keeps local dates visible without comparison when official buckets are missing or invalid", async () => {
  for (const [state, key] of [["missing", "officialMissing"], ["invalid", "officialInvalid"]]) {
    vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => ({
      days: [{ day: "2026-06-18", official: null, local: 100, complete: true }],
      localDays: [{ day: "2026-06-18", local: 100, complete: true }],
      localTimeZone: "UTC",
      officialState: state,
    }) }));
    const view = render(<CodexReconciliation copy={(key) => key} />);
    fireEvent.click(screen.getByRole("button"));
    expect(await screen.findByText(`dashboard.codex_compare.${key}`)).toBeTruthy();
    expect(screen.getByText("2026-06-18")).toBeTruthy();
    expect(screen.getByText("100")).toBeTruthy();
    expect(screen.queryByText("dashboard.codex_compare.possiblyDot")).toBeNull();
    view.unmount();
  }
});
