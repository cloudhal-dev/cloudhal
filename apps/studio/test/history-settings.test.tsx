/**
 * Site settings › Snapshot history (RFC-0059 §4.4, #889): folding old snapshots of agents' edits,
 * saved as a whole Site with its rev. Whatever makes more snapshots fold asks first.
 */
import type { Site } from "@cloudhal/core-contracts";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HistorySettingsSection } from "../src/components/HistorySettings.tsx";
import {
  foldsMore,
  parseSquashDays,
  squashDaysOf,
  withSquash,
} from "../src/lib/history-settings.ts";
import { asRole, bodyOf, on, type Route, serve, wrap } from "./roles-fixtures.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const PATH = "/api/sites/site_1";

const SITE = {
  schemaVersion: 1,
  id: "site_1",
  name: "Acme",
  slug: "acme",
  defaultLocale: "en",
  locales: ["en"],
  pageIds: [],
  theme: { name: "blog" },
  rev: 4,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
} as unknown as Site;
const folding = (after: string): Site => ({ ...SITE, history: { squash: { after } } });

function server(site: Site, role: "owner" | "editor" = "owner", refuse?: number) {
  return serve(
    ...(asRole(role) as Route[]),
    on("GET", PATH, { status: 200, body: site }),
    on("PUT", PATH, (init) =>
      refuse
        ? {
            status: refuse,
            body: { error: refuse === 409 ? "conflict" : "missing_scope", message: "no" },
          }
        : { status: 200, body: { ...JSON.parse(String(init?.body)), rev: site.rev + 1 } },
    ),
  );
}

const toggle = () => screen.findByRole("switch", { name: "Fold old snapshots of agents' edits" });
const days = () => screen.getByLabelText("Fold after how many days");
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
const sent = (fetch: ReturnType<typeof serve>) => bodyOf(fetch, "PUT", PATH);

async function open(site: Site, role?: "owner" | "editor", refuse?: number) {
  const fetch = server(site, role, refuse);
  render(wrap(<HistorySettingsSection siteId="site_1" />));
  return { fetch, control: await toggle() };
}

describe("Snapshot history settings", () => {
  it("is off without a setting and says what folds, what never does and what is lost", async () => {
    const { control } = await open(SITE);
    expect(control).not.toBeChecked();
    expect(screen.queryByLabelText("Fold after how many days")).toBeNull();
    for (const title of [
      "What folds",
      "What never folds",
      "What can't be brought back",
      "What stays",
    ])
      expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("suggests 30 days and asks before switching on", async () => {
    const { fetch, control } = await open(SITE);
    fireEvent.click(control);
    expect(days()).toHaveValue(30);
    save();
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Fold snapshots older than 30 days?")).toBeInTheDocument();
    expect(within(dialog).getByText(/You can't undo this/)).toBeInTheDocument();
    expect(sent(fetch)).toBeUndefined();
    fireEvent.click(within(dialog).getByRole("button", { name: "Switch on folding" }));
    await waitFor(() =>
      expect(sent(fetch)).toEqual({ ...SITE, history: { squash: { after: "P30D" } } }),
    );
    expect(await screen.findByText("Snapshot history setting saved")).toBeInTheDocument();
    expect(await screen.findByText("After 30 days")).toBeInTheDocument();
  });

  it("sends nothing when the confirmation is cancelled", async () => {
    const { fetch, control } = await open(SITE);
    fireEvent.click(control);
    save();
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(sent(fetch)).toBeUndefined();
    expect(control).toBeChecked();
  });

  it("asks before fewer days, and names the days until now", async () => {
    const { fetch } = await open(folding("P90D"));
    fireEvent.change(days(), { target: { value: "7" } });
    save();
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/kept their content for 90 days/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Fold after 7 days" }));
    await waitFor(() => expect(sent(fetch)?.history).toEqual({ squash: { after: "P7D" } }));
  });

  it("saves more days, or off, without asking", async () => {
    const { fetch } = await open(folding("P30D"));
    fireEvent.change(days(), { target: { value: "60" } });
    save();
    await waitFor(() => expect(sent(fetch)?.history).toEqual({ squash: { after: "P60D" } }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    cleanup();
    const second = await open(folding("P30D"));
    fireEvent.click(second.control);
    save();
    await waitFor(() => expect(sent(second.fetch)).toEqual(SITE));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("takes whole numbers from 1 to 999 only", async () => {
    const { control } = await open(SITE);
    fireEvent.click(control);
    for (const bad of ["", "0", "1000", "1.5"]) {
      fireEvent.change(days(), { target: { value: bad } });
      expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    }
    fireEvent.change(days(), { target: { value: "999" } });
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
  });

  it("offers the latest copy on a conflict and words a refusal", async () => {
    const first = await open(folding("P30D"), "owner", 409);
    fireEvent.click(first.control);
    save();
    expect(await screen.findByRole("button", { name: "Load latest" })).toBeInTheDocument();
    cleanup();
    const second = await open(folding("P30D"), "owner", 403);
    fireEvent.click(second.control);
    save();
    expect(
      await screen.findByText("Could not save the snapshot history setting"),
    ).toBeInTheDocument();
  });

  it("is read-only below Administrator", async () => {
    const { fetch, control } = await open(folding("P30D"), "editor");
    await waitFor(() => expect(control).toBeDisabled());
    fireEvent.click(control);
    expect(control).toBeChecked();
    expect(days()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    expect(sent(fetch)).toBeUndefined();
  });

  it("writes and removes only history.squash", () => {
    expect(squashDaysOf(SITE)).toBeUndefined();
    expect(squashDaysOf(folding("P45D"))).toBe(45);
    // A setting a later version adds stays as it is.
    const other = { ...SITE, history: { later: true } } as unknown as Site;
    expect(withSquash(other, 5).history).toEqual({ later: true, squash: { after: "P5D" } });
    expect(withSquash(withSquash(other, 5), undefined)).toEqual(other);
    expect(withSquash(folding("P45D"), undefined)).toEqual(SITE);
    expect(["1", "999", "0", "01", "1000", " 3"].map(parseSquashDays)).toEqual([
      1,
      999,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect([foldsMore(undefined, 30), foldsMore(30, 7), foldsMore(7, 30)]).toEqual([
      true,
      true,
      false,
    ]);
    expect(foldsMore(30, undefined)).toBe(false);
  });
});
