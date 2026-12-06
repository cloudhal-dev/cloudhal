/**
 * Site settings › Forms (RFC-0057 §7): turn posts on, add a destination, save the whole list with
 * `rev`, ask for a recent sign-in when the server wants one, Send a test with each destination's
 * code, a signing secret shown once, the unavailable state and the no-access view below
 * Administrator. The form model's rules are tested on their own at the end.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FormSettingsSection } from "../src/components/FormSettings.tsx";
import type { FormDestination, FormSettings } from "../src/lib/api.ts";
import {
  destinationProblems,
  formOf,
  newDestination,
  patchOf,
  withProvider,
} from "../src/lib/form-settings.ts";
import { asRole, bodyOf, on, type Route, serve, wrap } from "./roles-fixtures.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const HOOK: FormDestination = {
  id: "dst_0123456789AB",
  provider: "webhook",
  label: "Automation",
  forms: "all",
  url: "https://hooks.example.net/forms",
};
const SETTINGS: FormSettings = {
  siteId: "site_1",
  enabled: false,
  protection: "pow",
  turnstileSiteKey: null,
  allowWithoutScript: false,
  blockedWords: [],
  destinations: [],
  rate: 5,
  rev: 0,
  updatedAt: null,
  updatedBy: null,
};
const PATH = "/api/sites/site_1/forms/settings";

function server(
  role: "owner" | "editor",
  {
    settings = SETTINGS,
    webhooks = {},
    canStoreSecrets = true,
    extra = [],
  }: {
    settings?: FormSettings;
    webhooks?: Record<string, { updatedAt: string; updatedBy: string } | null>;
    canStoreSecrets?: boolean;
    extra?: Route[];
  } = {},
) {
  return serve(
    ...extra,
    ...asRole(role),
    on("GET", PATH, {
      status: 200,
      body: { settings, secrets: { turnstile: null, webhooks }, canStoreSecrets },
    }),
  );
}

const renderSection = () => render(wrap(<FormSettingsSection siteId="site_1" />));

describe("Form settings", () => {
  it("adds a mailbox destination and saves it with the switch and rev", async () => {
    const fetch = server("owner", {
      extra: [
        on("PUT", PATH, {
          status: 200,
          body: { settings: { ...SETTINGS, enabled: true, rev: 1 }, purge: "everything" },
        }),
      ],
    });
    renderSection();
    const toggle = await screen.findByRole("switch", { name: "Accept form posts" });
    fireEvent.click(toggle);
    // on with no destination: the screen says posts have nowhere to go
    expect(await screen.findByText("Posts have nowhere to go yet")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("destination-add"));
    const dialog = await screen.findByTestId("destination-dialog");
    fireEvent.click(await screen.findByTestId("destination-apply"));
    expect(await within(dialog).findByText("Give it a name of up to 60 characters.")).toBeTruthy();
    expect(within(dialog).getByText("Enter one to five email addresses.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Inbox" } });
    const to = within(dialog).getByLabelText("Addresses");
    fireEvent.change(to, { target: { value: "owner@example.com" } });
    fireEvent.keyDown(to, { key: "Enter" });
    fireEvent.click(screen.getByTestId("destination-apply"));

    const row = await screen.findByTestId("destination");
    expect(within(row).getByText("Inbox")).toBeInTheDocument();
    expect(within(row).getByText("Mailbox")).toBeInTheDocument();
    expect(within(row).getByText("owner@example.com")).toBeInTheDocument();
    expect(within(row).getByText("Not saved yet")).toBeInTheDocument();
    // a test goes to saved destinations only
    expect(screen.getByTestId("form-test-all")).toBeDisabled();

    fireEvent.click(screen.getByTestId("forms-settings-save"));
    await waitFor(() => expect(bodyOf(fetch, "PUT", PATH)).toBeDefined());
    expect(bodyOf(fetch, "PUT", PATH)).toEqual({
      rev: 0,
      enabled: true,
      destinations: [
        { provider: "mailbox", label: "Inbox", forms: "all", to: ["owner@example.com"] },
      ],
    });
  });

  it("asks for a recent sign-in when the server wants one", async () => {
    server("owner", {
      extra: [
        on("PUT", PATH, {
          status: 403,
          body: { error: "fresh_sign_in_required", message: "sign in again" },
        }),
      ],
    });
    renderSection();
    await screen.findByTestId("destination-add");
    fireEvent.click(screen.getByTestId("destination-add"));
    const dialog = await screen.findByTestId("destination-dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Inbox" } });
    const to = within(dialog).getByLabelText("Addresses");
    fireEvent.change(to, { target: { value: "owner@example.com" } });
    fireEvent.keyDown(to, { key: "Enter" });
    fireEvent.click(screen.getByTestId("destination-apply"));
    await screen.findByTestId("destination");
    fireEvent.click(screen.getByTestId("forms-settings-save"));
    const banner = await screen.findByTestId("forms-fresh-sign-in");
    expect(within(banner).getByText("Sign in again to change where posts go")).toBeTruthy();
    expect(within(banner).getByRole("button", { name: "Sign in again" })).toBeInTheDocument();
  });

  it("sends a test to the saved destinations and shows each one's code", async () => {
    const mail: FormDestination = {
      id: "dst_0123456789CD",
      provider: "mailbox",
      label: "Inbox",
      forms: "all",
      to: ["owner@example.com"],
    };
    const fetch = server("owner", {
      settings: { ...SETTINGS, enabled: true, destinations: [HOOK, mail], rev: 2 },
      webhooks: { [HOOK.id]: { updatedAt: "2026-12-01T10:00:00.000Z", updatedBy: "u_owner" } },
      extra: [
        on("POST", "/api/sites/site_1/forms/test", {
          status: 200,
          body: {
            results: [
              { destinationId: HOOK.id, code: "delivered", status: 204 },
              { destinationId: mail.id, code: "no_transport" },
            ],
          },
        }),
      ],
    });
    renderSection();
    const all = await screen.findByTestId("form-test-all");
    await waitFor(() => expect(all).toBeEnabled());
    fireEvent.click(all);
    const results = await screen.findAllByTestId("test-result");
    expect(results.map((r) => r.getAttribute("data-code"))).toEqual(["delivered", "no_transport"]);
    expect(screen.getByText("Delivered")).toBeInTheDocument();
    expect(screen.getByText("HTTP 204")).toBeInTheDocument();
    expect(screen.getByText("Not available here")).toBeInTheDocument();
    expect(bodyOf(fetch, "POST", "/api/sites/site_1/forms/test")).toEqual({});
    // the webhook's signing secret is saved; its value is never shown
    expect(screen.getByText("Created Dec 1, 2026")).toBeInTheDocument();
  });

  it("shows a new signing secret once", async () => {
    const path = `/api/sites/site_1/forms/destinations/${HOOK.id}/secret`;
    server("owner", {
      settings: { ...SETTINGS, destinations: [HOOK], rev: 1 },
      extra: [
        on("POST", path, { status: 200, body: { destinationId: HOOK.id, secret: "s3cr3t" } }),
      ],
    });
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: "Create secret" }));
    const reveal = await screen.findByTestId("secret-reveal");
    expect(within(reveal).getByText("s3cr3t")).toBeInTheDocument();
    expect(within(reveal).getByText("Copy it now")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "I've copied it" }));
    await waitFor(() => expect(screen.queryByTestId("secret-reveal")).toBeNull());
    expect(screen.queryByText("s3cr3t")).toBeNull();
  });

  it("says when the server has no reader forms", async () => {
    serve(...asRole("owner"));
    renderSection();
    expect(await screen.findByText("Forms aren't available on this server")).toBeInTheDocument();
    expect(screen.queryByTestId("forms-settings-save")).toBeNull();
  });

  it("is an administrator's: an editor sees why and nothing is read", async () => {
    const fetch = server("editor");
    renderSection();
    expect(await screen.findByText("Only administrators see form settings")).toBeInTheDocument();
    expect(fetch.mock.calls.some(([u]) => String(u).includes("/forms/"))).toBe(false);
  });
});

describe("the form model", () => {
  it("sends only what changed, and destinations as one whole list without draft keys", () => {
    const saved = formOf({ ...SETTINGS, destinations: [HOOK] });
    expect(patchOf(saved, saved)).toEqual({});
    const form = { ...saved, rate: 9, turnstileSiteKey: "  " };
    expect(patchOf(saved, form)).toEqual({ rate: 9 });
    const added = { ...saved, destinations: [...saved.destinations, newDestination("worker")] };
    const patch = patchOf(saved, {
      ...added,
      destinations: added.destinations.map((d) =>
        d.provider === "worker" ? { ...d, label: "CRM", binding: "FORM_CRM" } : d,
      ),
    });
    expect(patch.destinations).toEqual([
      { id: HOOK.id, provider: "webhook", label: "Automation", forms: "all", url: HOOK.url },
      { provider: "worker", label: "CRM", forms: "all", binding: "FORM_CRM" },
    ]);
  });

  it("checks each provider's fields as the server does", () => {
    const hook = { ...newDestination("webhook"), label: "Hook" };
    expect(destinationProblems({ ...hook, url: "http://example.com/x" })).toEqual({ url: true });
    expect(destinationProblems({ ...hook, url: "https://example.com/x" })).toEqual({});
    const sheet = withProvider({ ...hook, url: "https://example.com/x" }, "sheet-script");
    expect(sheet.url).toBe("https://example.com/x");
    expect(destinationProblems(sheet)).toEqual({ url: true });
    const worker = withProvider(sheet, "worker");
    expect(worker.url).toBeUndefined();
    expect(destinationProblems({ ...worker, binding: "crm" })).toEqual({ binding: true });
    const mail = { ...newDestination("mailbox"), label: "x".repeat(61), to: ["a@b"] };
    expect(destinationProblems({ ...mail, replyTo: "Email" })).toEqual({
      label: true,
      to: true,
      replyTo: true,
    });
  });
});
