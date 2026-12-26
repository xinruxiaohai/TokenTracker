import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CodexReconciliation, compareDay } from "./CodexReconciliation.jsx";

vi.mock("../../../lib/local-api-auth", () => ({ getLocalApiAuthHeaders: async () => ({}) }));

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
  [{ official: 0 }, true, "noOfficial"],
  [{}, false, "unverified"],
])("does no arithmetic for %j when confirmation is %s", (changes, confirmed, state) => {
  expect(compareDay({ ...day, ...changes }, confirmed)).toEqual({ state });
});

it("loads only on request and forgets account confirmation for every fresh snapshot", async () => {
  const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ days: [day] }) }));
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
  vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({ days }) }));
  render(<CodexReconciliation copy={(key) => key} />);
  fireEvent.click(screen.getByRole("button"));
  expect(await screen.findAllByText("dashboard.codex_compare.noLocal")).toHaveLength(2);
  expect(screen.getByText("dashboard.codex_compare.incomplete")).toBeTruthy();
  expect(screen.getByText("dashboard.codex_compare.noOfficial")).toBeTruthy();
});

it("distinguishes an unavailable local queue from a Codex CLI error", async () => {
  vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({ error: "localUnavailable" }) }));
  render(<CodexReconciliation copy={(key) => key} />);
  fireEvent.click(screen.getByRole("button"));
  expect(await screen.findByText("dashboard.codex_compare.localUnavailable")).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
});

it("labels positive unresolved differences as possible Dot, and system timezone displays local only", async () => {
  vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({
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
