/**
 * Site settings › Browser agents (RFC-0056 §3, #549): the site's own `agents.webmcp` or the
 * deployment's setting, saved as a whole Site with its rev; "follow the deployment" removes the key.
 */
import type { Site } from "@cloudhal/core-contracts";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserAgentsSettingsSection } from "../src/components/BrowserAgentsSettings.tsx";
import { webmcpChoiceOf, withWebmcp } from "../src/lib/browser-agents.ts";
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

function server(site: Site, role: "owner" | "editor" = "owner", put = { status: 200 }) {
  const [me, instance] = asRole(role);
  return serve(
    me as Route,
    instance as Route,
    on("GET", PATH, { status: 200, body: site }),
    on("PUT", PATH, (init) =>
      put.status === 200
        ? { status: 200, body: { ...JSON.parse(String(init?.body)), rev: site.rev + 1 } }
        : { status: put.status, body: { error: "conflict", message: "stale rev" } },
    ),
  );
}

const choice = (name: string) => screen.findByRole("radio", { name: new RegExp(`^${name}`) });

describe("Browser agents settings", () => {
  it("shows a site without a value as following the deployment, never a guessed value", async () => {
    server(SITE);
    render(wrap(<BrowserAgentsSettingsSection siteId="site_1" />));
    expect(await choice("Follow the deployment")).toBeChecked();
    expect(screen.getByText("Deployment setting")).toBeInTheDocument();
    expect(
      screen.getByText(/Follows the deployment setting \(cloudhal\.json\)/),
    ).toBeInTheDocument();
    expect(screen.getByText(/search_site/)).toBeInTheDocument();
    expect(screen.getByText(/next publish/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Sites and browser agents/ })).toHaveAttribute(
      "href",
      "https://cloudhal.dev/docs/agents/sites-and-browser-agents",
    );
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("shows the site's own on and off", async () => {
    server({ ...SITE, agents: { webmcp: true } });
    render(wrap(<BrowserAgentsSettingsSection siteId="site_1" />));
    expect(await choice("On")).toBeChecked();
    cleanup();
    server({ ...SITE, agents: { webmcp: false } });
    render(wrap(<BrowserAgentsSettingsSection siteId="site_1" />));
    expect(await choice("Off")).toBeChecked();
  });

  it("saves on with the site's rev", async () => {
    const fetch = server(SITE);
    render(wrap(<BrowserAgentsSettingsSection siteId="site_1" />));
    fireEvent.click(await choice("On"));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bodyOf(fetch, "PUT", PATH)).toBeDefined());
    const body = bodyOf(fetch, "PUT", PATH);
    expect(body).toMatchObject({ id: "site_1", rev: 4, agents: { webmcp: true } });
    expect(await screen.findByText("Browser agent setting saved")).toBeInTheDocument();
  });

  it("follow the deployment removes the key", async () => {
    const fetch = server({ ...SITE, agents: { webmcp: false } });
    render(wrap(<BrowserAgentsSettingsSection siteId="site_1" />));
    fireEvent.click(await choice("Follow the deployment"));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bodyOf(fetch, "PUT", PATH)).toBeDefined());
    const body = bodyOf(fetch, "PUT", PATH);
    expect(body).not.toHaveProperty("agents");
    expect(body).toMatchObject({ rev: 4, name: "Acme" });
  });

  it("offers the latest copy on a conflict", async () => {
    server(SITE, "owner", { status: 409 });
    render(wrap(<BrowserAgentsSettingsSection siteId="site_1" />));
    fireEvent.click(await choice("Off"));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("button", { name: "Load latest" })).toBeInTheDocument();
  });

  it("is read-only below Administrator", async () => {
    server(SITE, "editor");
    render(wrap(<BrowserAgentsSettingsSection siteId="site_1" />));
    const on = await choice("On");
    await waitFor(() => expect(on).toHaveAttribute("aria-disabled", "true"));
    fireEvent.click(on);
    expect(on).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("writes and removes only agents.webmcp", () => {
    expect(webmcpChoiceOf(SITE)).toBe("deployment");
    expect(withWebmcp(SITE, "off").agents).toEqual({ webmcp: false });
    expect(withWebmcp({ ...SITE, agents: { webmcp: true } }, "deployment")).toEqual(SITE);
  });
});
