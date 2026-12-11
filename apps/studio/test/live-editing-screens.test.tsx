/**
 * RFC-0058 C6a on screen: an editor's fields and sections through the live room. Someone else's
 * page patch lands in the editor, a `field_moved` shows the other value and who set it with "Keep
 * mine" / "Use theirs" (never a silent overwrite), a refused patch shows on its section, a
 * person in a field shows beside its label, and the header says "Saving…" / "Saved" and keeps
 * changes while offline.
 */
import type { LiveActor, LiveFrame, LivePresence, Page, Section } from "@cloudhal/core-contracts";
import { Button, Input } from "@cloudhal/ui";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveField, LiveFields } from "../src/components/live/LiveField.tsx";
import { RoomPresence } from "../src/components/live/RoomPresence.tsx";
import { PatchRefusals } from "../src/components/page-editor/PatchRefusals.tsx";
import type { DocListener } from "../src/lib/live-client.ts";
import { holdLiveField, PAGE_LIVE_KEYS, writeLiveFields } from "../src/lib/live-node.ts";
import { pageFieldValues } from "../src/lib/live-page.ts";
import type { LiveRoomState } from "../src/lib/use-live.ts";
import { useLiveDoc } from "../src/lib/use-live-doc.ts";
import { serve, wrap } from "./roles-fixtures.tsx";

beforeEach(() => {
  serve();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ME = "user_me0000001";
const PAGE = "page_home00001";
const ada = {
  kind: "human",
  id: "user_ada000001",
  name: "Ada Lovelace",
  color: "#0a7",
} as LiveActor;
const frame = (f: Record<string, unknown>) => ({ schemaVersion: 1, seq: 1, ...f }) as LiveFrame;
const section = (id: string, body: string) =>
  ({ id, kind: "richText", format: "markdown", body }) as unknown as Section;
const STORED = {
  schemaVersion: 1,
  id: PAGE,
  siteId: "site_1",
  rev: 3,
  path: "/",
  locale: "en",
  title: "Home",
  status: "draft",
  sections: [section("sec_a", "First")],
} as unknown as Page;

function fakeRoom(over: Partial<LiveRoomState> = {}) {
  const listeners = new Set<DocListener>();
  const sent: ({ kind: string } & Record<string, unknown>)[] = [];
  const room: LiveRoomState = {
    status: "live",
    presence: [],
    runs: [],
    claims: [],
    workItems: [],
    level: "coordination",
    access: "edit",
    siteId: "site_1",
    node: { kind: "page", id: PAGE },
    report: () => {},
    view: () => {},
    release: () => true,
    onEvent: () => () => {},
    onHello: () => () => {},
    onDoc: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send: (f) => {
      sent.push(f);
      return true;
    },
    resync: () => {},
    ...over,
  } as LiveRoomState;
  const deliver = (f: Record<string, unknown>) =>
    act(() => {
      for (const l of listeners) l(frame(f));
    });
  return { room, sent, deliver };
}

function Editor({ room }: { room: LiveRoomState }) {
  const [draft, setDraft] = useState<Page | undefined>(STORED);
  const doc = useLiveDoc<Page>({
    room,
    self: ME,
    draft,
    setDraft,
    canEdit: true,
    values: pageFieldValues,
    write: writeLiveFields,
    liveKeys: PAGE_LIVE_KEYS,
    hold: holdLiveField,
    fetch: async () => STORED,
    sections: true,
  });
  if (!draft) return null;
  return (
    <LiveFields room={room} self={ME} doc={doc}>
      <RoomPresence room={room} sync={doc} />
      <LiveField field="title">
        <Input
          label="Title"
          value={draft.title}
          onValueChange={(v) => setDraft((d) => d && { ...d, title: v })}
        />
      </LiveField>
      <Button
        onClick={() =>
          setDraft(
            (d) =>
              d && { ...d, sections: [section("sec_a", "First, mine"), ...d.sections.slice(1)] },
          )
        }
      >
        Edit section
      </Button>
      {draft.sections.map((s) => (
        <div key={s.id} data-testid="section">
          {(s as unknown as { body: string }).body}
          <PatchRefusals
            refusals={doc.patchRefusals.filter((r) => r.sectionId === s.id)}
            onDismiss={doc.dismiss}
          />
        </div>
      ))}
    </LiveFields>
  );
}

const welcome = { kind: "welcome", version: 7, presence: [], claims: [], workItems: [] };
const bodies = () => screen.getAllByTestId("section").map((el) => el.firstChild?.textContent);

describe("live editing", () => {
  it("applies someone else's page patch to the editor", async () => {
    const { room, deliver } = fakeRoom();
    render(wrap(<Editor room={room} />));
    await deliver(welcome);
    await deliver({
      kind: "pagePatched",
      rev: 8,
      ops: [{ op: "add", path: "/sections/1", value: section("sec_b", "Added by Ada") }],
      actor: ada,
    });
    await waitFor(() => expect(bodies()).toEqual(["First", "Added by Ada"]));
  });

  it("shows field_moved with Keep mine and Use theirs, never overwriting silently", async () => {
    const { room, sent, deliver } = fakeRoom();
    render(wrap(<Editor room={room} />));
    await deliver(welcome);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Welcome" } });
    await waitFor(() => expect(sent.some((f) => f.kind === "fieldSet")).toBe(true));
    expect(sent.find((f) => f.kind === "fieldSet")).toMatchObject({
      field: "title",
      value: "Welcome",
    });
    expect(await screen.findByText("Saving…")).toBeTruthy();

    await deliver({
      kind: "notice",
      code: "field_moved",
      field: "title",
      value: "Hello",
      hash: "h",
      by: ada,
    });
    expect(
      await screen.findByText("Ada Lovelace changed this field while you were editing"),
    ).toBeTruthy();
    expect(screen.getByText("It now says: Hello")).toBeTruthy();
    // The person's value stays until they choose.
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Welcome");

    fireEvent.click(screen.getByRole("button", { name: "Use theirs" }));
    await waitFor(() =>
      expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Hello"),
    );
    expect(screen.queryByText("Ada Lovelace changed this field while you were editing")).toBeNull();
  });

  it("sends the person's value again over the other one with Keep mine", async () => {
    const { room, sent, deliver } = fakeRoom();
    render(wrap(<Editor room={room} />));
    await deliver(welcome);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Mine" } });
    await waitFor(() => expect(sent.filter((f) => f.kind === "fieldSet")).toHaveLength(1));
    await deliver({
      kind: "notice",
      code: "field_moved",
      field: "title",
      value: "Theirs",
      hash: "h",
      by: ada,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Keep mine" }));
    await waitFor(() => expect(sent.filter((f) => f.kind === "fieldSet")).toHaveLength(2));
    expect(sent.filter((f) => f.kind === "fieldSet").at(-1)).toMatchObject({ value: "Mine" });
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Mine");
  });

  it("shows a refused patch on its section and takes the change back", async () => {
    const { room, deliver, sent } = fakeRoom();
    render(wrap(<Editor room={room} />));
    await deliver(welcome);
    fireEvent.click(screen.getByRole("button", { name: "Edit section" }));
    await waitFor(() => expect(sent.filter((f) => f.kind === "patch")).toHaveLength(1));
    expect(sent.find((f) => f.kind === "patch")).toMatchObject({
      rev: 7,
      ops: [{ op: "replace", path: "/sections/0/body", value: "First, mine" }],
    });
    await deliver({
      kind: "rejected",
      code: "structure_changed",
      issues: [{ code: "structure_changed", pointer: "/sections/0/body" }],
    });
    expect(await screen.findByText("This change wasn't applied")).toBeTruthy();
    expect(
      screen.getByText("Someone removed or moved this part while you were changing it."),
    ).toBeTruthy();
    expect(screen.getByText("/sections/0/body")).toBeTruthy();
    await waitFor(() => expect(bodies()).toEqual(["First"]));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByText("This change wasn't applied")).toBeNull());
  });

  it("confirms the person's own batch from its pagePatched", async () => {
    const { room, deliver, sent } = fakeRoom();
    render(wrap(<Editor room={room} />));
    await deliver(welcome);
    fireEvent.click(screen.getByRole("button", { name: "Edit section" }));
    await waitFor(() => expect(sent.filter((f) => f.kind === "patch")).toHaveLength(1));
    const patch = sent.find((f) => f.kind === "patch") as Record<string, unknown>;
    await deliver({
      kind: "pagePatched",
      rev: 8,
      ops: patch.ops,
      actor: { kind: "human", id: ME, name: "Me", color: "#07a" },
      clientId: patch.clientId,
      batchId: patch.batchId,
    });
    expect(await screen.findByText("Saved")).toBeTruthy();
    expect(bodies()).toEqual(["First, mine"]);
  });

  it("names who is in a field beside its label", async () => {
    const here = {
      actor: ada,
      at: { siteId: "site_1", node: { kind: "page", id: PAGE }, field: "title" },
      activity: "editing",
      since: "2026-12-08T10:00:00.000Z",
    } as LivePresence;
    const { room } = fakeRoom({ presence: [here] });
    const { container } = render(wrap(<Editor room={room} />));
    await waitFor(() =>
      expect(container.querySelector('[data-field-presence="title"]')).not.toBeNull(),
    );
  });

  it("says offline changes are kept while editing live", async () => {
    const { room } = fakeRoom({ status: "offline" });
    render(wrap(<Editor room={room} />));
    expect(await screen.findByText("Offline: changes are kept and will sync")).toBeTruthy();
  });
});
