/**
 * RFC-0058 §6's page proposals (phase C3). Called by `describeSiteGraphStore`, so it runs on every
 * storage backend (better-sqlite3 and Miniflare D1): filing (a proposal, a run's branch with its
 * writes appended, each write once), accepting per component onto the page as it is now (rebased
 * by id), components that no longer apply, rejecting, the page's CAS, and deciding as a CAS on the
 * proposal's status (#626: two accepts at once, an accept racing a reject).
 */
import type { Actor, Page, Site, SurfaceSection } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { ConflictError } from "./errors.ts";
import type { PatchOp } from "./surfaces/patch/json-patch.ts";
import type { SuiteContext } from "./testing-taxonomy.ts";

const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
const robot: Actor = { kind: "agent", id: "agent_01HZX8K3Q9YZ", name: "Newsroom Agent" };
const RUN = "run_01J0PAGE0001";

type Component = SurfaceSection["components"][number];

/** A surface whose root stack holds one heading per text (`h0`, `h1`, …). */
const stack = (id: string, texts: string[]): SurfaceSection =>
  ({
    id,
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Stack", children: texts.map((_, i) => `h${i}`) },
      ...texts.map(
        (text, i): Component => ({ id: `h${i}`, component: "Heading", props: { text, level: 2 } }),
      ),
    ],
  }) as SurfaceSection;

const A = "sec_01J0PAGEAAAA";
const B = "sec_01J0PAGEBBBB";

const setText = (section: number, component: number, value: string): PatchOp => ({
  op: "replace",
  path: `/sections/${section}/components/${component}/props/text`,
  value,
});

const text = (page: Page | undefined, sectionId: string, componentId: string): unknown =>
  (page?.sections.find((s) => s.id === sectionId) as SurfaceSection | undefined)?.components.find(
    (c) => c.id === componentId,
  )?.props?.text;

export function pageProposalsSuite(ctx: SuiteContext): void {
  // D1 under Miniflare is slow on a busy machine; each test does a full site setup.
  describe("RFC-0058 page proposals", { timeout: 90_000 }, () => {
    async function setup(): Promise<{ site: Site; page: Page }> {
      const store = ctx.store();
      const project = await store.createProject({
        name: "Pages",
        slug: "pages",
        ownerId: person.id,
        siteIds: [],
      });
      const site = await store.createSite({
        projectId: project.id,
        name: "Proposals",
        slug: "proposals",
        defaultLocale: "en",
        locales: ["en"],
        domains: [],
        pageIds: [],
        theme: { name: "blog" },
      });
      const { page } = await store.createPage(site, {
        siteId: site.id,
        path: "/",
        title: "Home",
        locale: "en",
        status: "draft",
        sections: [stack(A, ["A0", "A1"]), stack(B, ["B0", "B1"])],
      });
      return { site, page };
    }

    const filed = (site: Site, page: Page) => ({
      siteId: site.id,
      nodeId: page.id,
      actor: robot,
      runId: RUN,
    });

    it("files a proposal, and a run's writes on the page into its one branch", async () => {
      const store = ctx.store();
      const { site, page } = await setup();
      const first = await store.pageProposals.land({
        ...filed(site, page),
        landing: "run_branch",
        ops: [setText(0, 1, "A0, again")],
      });
      expect(first).toMatchObject({
        landing: "run_branch",
        runId: RUN,
        status: "open",
        baseRev: page.rev,
      });
      const second = await store.pageProposals.land({
        ...filed(site, page),
        landing: "run_branch",
        ops: [setText(1, 2, "B1, again")],
      });
      expect(second.id).toBe(first.id);
      expect(second.patches.map((p) => p.ops.length)).toEqual([1, 1]);
      // The same draft: the second write's shape is the first's.
      expect(second.patches[1]).not.toHaveProperty("shape");
      // Another run, or one write of its own, files its own.
      const other = await store.pageProposals.land({
        ...filed(site, page),
        runId: "run_01J0PAGE0002",
        landing: "run_branch",
        ops: [setText(0, 2, "A1, theirs")],
      });
      const own = await store.pageProposals.land({
        ...filed(site, page),
        landing: "proposal",
        ops: [setText(0, 2, "A1, mine")],
      });
      expect(new Set([first.id, other.id, own.id]).size).toBe(3);
      expect(own).toMatchObject({ landing: "proposal", runId: RUN });
      expect(await store.pageProposals.get(first.id)).toEqual(second);
      const listed = await store.pageProposals.list(site.id, { nodeId: page.id });
      expect(listed.map((p) => p.id).sort()).toEqual([first.id, other.id, own.id].sort());
      // Ops that do not apply to the page as it is are refused, and nothing is filed.
      await expect(
        store.pageProposals.land({
          ...filed(site, page),
          landing: "proposal",
          ops: [setText(5, 0, "nowhere")],
        }),
      ).rejects.toMatchObject({ code: "invalid" });
      expect(await store.pageProposals.list(site.id)).toHaveLength(3);
      // Nothing changed on the page.
      expect((await store.getPage(page.id))?.rev).toBe(page.rev);
    });

    it("lists a run's open page proposals, its child runs' included (E7)", async () => {
      const store = ctx.store();
      const { site, page } = await setup();
      const CHILD = "run_01J0PAGE0003";
      const branch = await store.pageProposals.land({
        ...filed(site, page),
        landing: "run_branch",
        ops: [setText(0, 1, "A0, again")],
      });
      const child = await store.pageProposals.land({
        ...filed(site, page),
        runId: CHILD,
        landing: "proposal",
        ops: [setText(1, 1, "B0, again")],
      });
      const other = await store.pageProposals.land({
        ...filed(site, page),
        runId: "run_01J0PAGE0002",
        landing: "run_branch",
        ops: [setText(0, 2, "A1, theirs")],
      });
      const ids = (list: { id: string }[]) => list.map((p) => p.id);
      expect(ids(await store.pageProposals.list(site.id, { runId: RUN }))).toEqual([branch.id]);
      expect(ids(await store.pageProposals.list(site.id, { runId: [RUN, CHILD] }))).toEqual([
        child.id,
        branch.id,
      ]);
      expect(
        await store.pageProposals.list(site.id, { runId: [RUN, CHILD], nodeId: "pg_elsewhere01" }),
      ).toEqual([]);
      await expect(
        store.pageProposals.list(site.id, { runId: RUN, status: "all" }),
      ).rejects.toMatchObject({ code: "invalid" });
      await store.pageProposals.reject(branch.id, person);
      expect(ids(await store.pageProposals.list(site.id, { runId: [RUN, CHILD] }))).toEqual([
        child.id,
      ]);
      expect(ids(await store.pageProposals.list(site.id, { runId: "run_01J0PAGE0002" }))).toEqual([
        other.id,
      ]);
    });

    it("accepts per component onto the page as it is now, rebased by id", async () => {
      const store = ctx.store();
      const { site, page } = await setup();
      const p = await store.pageProposals.land({
        ...filed(site, page),
        landing: "proposal",
        ops: [setText(0, 1, "A0, proposed"), setText(1, 2, "B1, proposed")],
      });
      const preview = await store.pageProposals.preview(p);
      expect(preview.components.map((c) => c.id)).toEqual([`c:${A}/h0`, `c:${B}/h1`]);
      expect(preview.components[0]).toMatchObject({
        kind: "component",
        sectionId: A,
        componentId: "h0",
        ops: 1,
      });
      // A person adds a section first: the proposal's indexes now point one section off.
      const now = (await store.getPage(page.id)) as Page;
      const moved = await store.updatePage({
        ...now,
        sections: [stack("sec_01J0PAGECCCC", ["C0"]), ...now.sections],
      });
      const one = await store.pageProposals.preview(p, [`c:${B}/h1`]);
      expect(text(one.proposed, B, "h1")).toBe("B1, proposed");
      expect(text(one.proposed, A, "h0")).toBe("A0");
      const result = await store.pageProposals.accept(p.id, person, [`c:${B}/h1`]);
      expect(result.proposal).toMatchObject({
        status: "partial",
        accepted: [`c:${B}/h1`],
        decidedBy: person,
        resultRev: moved.rev + 1,
      });
      expect(result.proposal).not.toHaveProperty("stale");
      const saved = await store.getPage(page.id);
      expect(saved?.rev).toBe(moved.rev + 1);
      expect(text(saved, B, "h1")).toBe("B1, proposed");
      expect(text(saved, A, "h0")).toBe("A0");
      expect(text(saved, "sec_01J0PAGECCCC", "h0")).toBe("C0");
      expect(result.snapshot).toMatchObject({
        reason: "agentMutation",
        metadata: { "cloudhal.pageProposal": p.id },
      });
      expect(await store.pageProposals.get(p.id)).toEqual(result.proposal);
      // Decided once.
      await expect(store.pageProposals.accept(p.id, person)).rejects.toMatchObject({
        code: "proposal_decided",
      });
      // Component ids are the proposal's own.
      const q = await store.pageProposals.land({
        ...filed(site, page),
        landing: "proposal",
        ops: [setText(1, 1, "A0, again")],
      });
      await expect(store.pageProposals.accept(q.id, person, ["c:nope/h0"])).rejects.toMatchObject({
        code: "invalid",
      });
      const all = await store.pageProposals.accept(q.id, person);
      expect(all.proposal).toMatchObject({ status: "accepted", accepted: [`c:${A}/h0`] });
      expect(text(all.page, A, "h0")).toBe("A0, again");
    });

    it("reports the components that no longer apply, and accepts the rest", async () => {
      const store = ctx.store();
      const { site, page } = await setup();
      const p = await store.pageProposals.land({
        ...filed(site, page),
        landing: "proposal",
        ops: [setText(0, 1, "A0, proposed"), setText(1, 2, "B1, proposed")],
      });
      // A person removes B's second heading.
      const now = (await store.getPage(page.id)) as Page;
      const b = now.sections[1] as SurfaceSection;
      await store.updatePage({
        ...now,
        sections: [
          now.sections[0] as SurfaceSection,
          {
            ...b,
            components: [
              { id: "root", component: "Stack", children: ["h0"] },
              b.components[1] as Component,
            ],
          },
        ],
      });
      const preview = await store.pageProposals.preview(p);
      expect(preview).toMatchObject({ applied: [`c:${A}/h0`], stale: [`c:${B}/h1`] });
      // Only what no longer applies: refused, and the proposal stays open.
      await expect(store.pageProposals.accept(p.id, person, [`c:${B}/h1`])).rejects.toMatchObject({
        code: "stale",
      });
      expect((await store.pageProposals.get(p.id))?.status).toBe("open");
      const result = await store.pageProposals.accept(p.id, person);
      expect(result.proposal).toMatchObject({
        status: "partial",
        accepted: [`c:${A}/h0`],
        stale: [`c:${B}/h1`],
      });
      expect(text(result.page, A, "h0")).toBe("A0, proposed");
    });

    it("rejects, once", async () => {
      const store = ctx.store();
      const { site, page } = await setup();
      const p = await store.pageProposals.land({
        ...filed(site, page),
        landing: "run_branch",
        ops: [setText(0, 1, "A0, proposed")],
      });
      const rejected = await store.pageProposals.reject(p.id, person);
      expect(rejected).toMatchObject({ status: "rejected", decidedBy: person });
      expect(await store.pageProposals.get(p.id)).toEqual(rejected);
      await expect(store.pageProposals.reject(p.id, person)).rejects.toMatchObject({
        code: "proposal_decided",
      });
      await expect(store.pageProposals.accept(p.id, person)).rejects.toMatchObject({
        code: "proposal_decided",
      });
      expect(await store.pageProposals.list(site.id)).toEqual([]);
      expect(await store.pageProposals.list(site.id, { status: "rejected" })).toEqual([rejected]);
      // The run's next write on the page opens a new branch.
      const next = await store.pageProposals.land({
        ...filed(site, page),
        landing: "run_branch",
        ops: [setText(0, 1, "A0, later")],
      });
      expect(next.id).not.toBe(p.id);
      expect((await store.getPage(page.id))?.rev).toBe(page.rev);
    });

    it("an accept that loses the page's CAS writes nothing and leaves the proposal open", async () => {
      const store = ctx.store();
      const { site, page } = await setup();
      const p = await store.pageProposals.land({
        ...filed(site, page),
        landing: "proposal",
        ops: [setText(0, 1, "A0, proposed")],
      });
      const racing = ctx.racing(async () => {
        const now = (await store.getPage(page.id)) as Page;
        await store.updatePage({ ...now, title: "Theirs" });
      });
      const e = await racing.pageProposals.accept(p.id, person).then(
        () => undefined,
        (err: unknown) => err,
      );
      expect(e).toBeInstanceOf(ConflictError);
      const saved = await store.getPage(page.id);
      expect(saved).toMatchObject({ title: "Theirs", rev: page.rev + 1 });
      expect(text(saved, A, "h0")).toBe("A0");
      expect((await store.pageProposals.get(p.id))?.status).toBe("open");
      // Accepted again, onto the page as it is now.
      const result = await store.pageProposals.accept(p.id, person);
      expect(result.page).toMatchObject({ title: "Theirs", rev: page.rev + 2 });
      expect(text(result.page, A, "h0")).toBe("A0, proposed");
    });

    // #626: deciding is a CAS on the proposal's status, in the page write's own batch.
    const proposed = async (site: Site, page: Page) =>
      ctx.store().pageProposals.land({
        ...filed(site, page),
        landing: "proposal",
        ops: [setText(0, 1, "A0, proposed")],
      });
    const decidedCode = (e: unknown) => (e as { code?: unknown } | undefined)?.code;
    const other: Actor = { kind: "human", id: "user_01HZX8K3Q9EF", name: "Ivy" };

    it("two accepts at once: one applies, the other is told it was decided", async () => {
      const store = ctx.store();
      const { site, page } = await setup();
      const p = await proposed(site, page);
      // Ivy's accept commits between Halil's reads and his page write (both read the same rev).
      const racing = ctx.racing(async () => {
        await store.pageProposals.accept(p.id, other);
      });
      const e = await racing.pageProposals.accept(p.id, person).then(
        () => undefined,
        (err: unknown) => err,
      );
      expect(decidedCode(e)).toBe("proposal_decided");
      const saved = await store.getPage(page.id);
      expect(saved?.rev).toBe(page.rev + 1);
      expect(text(saved, A, "h0")).toBe("A0, proposed");
      expect(await store.pageProposals.get(p.id)).toMatchObject({
        status: "accepted",
        decidedBy: other,
        resultRev: page.rev + 1,
      });
      // Truly at once: exactly one applies, whichever it is.
      const q = await proposed(site, saved as Page);
      const both = await Promise.allSettled([
        store.pageProposals.accept(q.id, person),
        store.pageProposals.accept(q.id, other),
      ]);
      expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const lost = both.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(decidedCode(lost.reason)).toBe("proposal_decided");
      expect((await store.getPage(page.id))?.rev).toBe(page.rev + 2);
    });

    it("an accept racing a reject never writes the page once the proposal is rejected", async () => {
      const store = ctx.store();
      const { site, page } = await setup();
      const p = await proposed(site, page);
      // The reject commits after the accept read the page and the proposal, before it writes:
      // the page's rev is unchanged, so only the proposal's status can stop the page write.
      const racing = ctx.racing(async () => {
        await store.pageProposals.reject(p.id, other);
      });
      const e = await racing.pageProposals.accept(p.id, person).then(
        () => undefined,
        (err: unknown) => err,
      );
      expect(decidedCode(e)).toBe("proposal_decided");
      const saved = await store.getPage(page.id);
      expect(saved?.rev).toBe(page.rev);
      expect(text(saved, A, "h0")).toBe("A0");
      expect(await store.pageProposals.get(p.id)).toMatchObject({
        status: "rejected",
        decidedBy: other,
      });
      expect(await store.listSnapshots(site.id)).toEqual(
        expect.not.arrayContaining([
          expect.objectContaining({ metadata: { "cloudhal.pageProposal": p.id } }),
        ]),
      );
    });

    it("a reject racing an accept is told it was decided, and the accept stands", async () => {
      const store = ctx.store();
      const { site, page } = await setup();
      const p = await proposed(site, page);
      const racing = ctx.racing(
        async () => {
          await store.pageProposals.accept(p.id, other);
        },
        (q) => q.trimStart().startsWith("UPDATE page_proposals"),
      );
      const e = await racing.pageProposals.reject(p.id, person).then(
        () => undefined,
        (err: unknown) => err,
      );
      expect(decidedCode(e)).toBe("proposal_decided");
      expect(await store.pageProposals.get(p.id)).toMatchObject({
        status: "accepted",
        decidedBy: other,
      });
      // Truly at once: one decision stands, and the page matches it.
      const q = await proposed(site, (await store.getPage(page.id)) as Page);
      const both = await Promise.allSettled([
        store.pageProposals.accept(q.id, person),
        store.pageProposals.reject(q.id, other),
      ]);
      expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const lost = both.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(decidedCode(lost.reason)).toBe("proposal_decided");
      const status = (await store.pageProposals.get(q.id))?.status;
      expect((await store.getPage(page.id))?.rev).toBe(
        status === "accepted" ? page.rev + 2 : page.rev + 1,
      );
    });

    it("a decided proposal answers proposal_decided to every later decision", async () => {
      const store = ctx.store();
      const { site, page } = await setup();
      const p = await proposed(site, page);
      await store.pageProposals.reject(p.id, other);
      for (const decide of [
        () => store.pageProposals.accept(p.id, person),
        () => store.pageProposals.reject(p.id, person),
      ])
        await expect(decide()).rejects.toMatchObject({ code: "proposal_decided" });
    });
  });
}
