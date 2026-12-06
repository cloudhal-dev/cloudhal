/**
 * RFC-0055 §9 (P5f-b): Video's rules. Within a surface each caption track once and one ambient
 * video; one ambient video per page. The page and entry writers refuse a `controls` video without
 * a captions track in the node's language (`needsPerson: captions_missing`), on what a write adds
 * or changes only. A Video's files are asset references: counted in `asset_refs`, refused when
 * unknown, and checked for their kind (a video, an image poster, WebVTT captions, all in the blob
 * store).
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Actor, Asset, ContentEntry, Page, Section, Site } from "@cloudhal/core-contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedStarterSite } from "../src/index.ts";
import { type LocalStore, openLocalStore } from "../src/local.ts";
import { PNG_1X1, text } from "../src/media/fixtures.ts";
import { assetRefsOf } from "../src/media/refs.ts";
import { createCatalog } from "../src/surfaces/catalog/index.ts";
import { checkPageSurfaces } from "../src/surfaces/checks/index.ts";
import { captionIssues, checkVideo } from "../src/surfaces/checks/video.ts";
import { surfaceLoops, usesMotion } from "../src/surfaces/motion.ts";

const video = (id: string, props: Record<string, unknown>) => ({
  id,
  component: "Video",
  props: {
    asset: "asset:asset_film0001",
    poster: "asset:asset_still001",
    title: "Film",
    ratio: "16:9",
    ...props,
  },
});
const surface = (id: string, components: unknown[]): Section =>
  ({ id, kind: "surface", catalog: "blog@1", components }) as Section;
const en = (asset = "asset:asset_capsen01") => ({ asset, lang: "en", kind: "captions" });

describe("Video checks (pure)", () => {
  it("refuses a second track of one language and kind, and a second ambient video", () => {
    const issues: { path: string; message: string }[] = [];
    checkVideo(
      [
        video("a", {
          captions: [
            en(),
            { ...en(), label: "Again" },
            { asset: "asset:asset_capsen02", lang: "en", kind: "subtitles" },
          ],
        }),
        video("b", { playback: "ambient" }),
        video("c", { playback: "ambient" }),
      ] as never,
      issues,
    );
    expect(issues.map((i) => i.path)).toEqual([
      "/components/0/props/captions/1",
      "/components/2/props/playback",
    ]);
  });

  it("refuses an ambient video in a second surface of a page", () => {
    const catalog = createCatalog();
    const issues = checkPageSurfaces(
      [
        surface("sec_a", [video("root", { playback: "ambient" })]),
        surface("sec_b", [video("root", { playback: "ambient" })]),
      ],
      catalog,
    );
    expect(issues.map((i) => i.path)).toEqual(["/sections/1/components/0/props/playback"]);
  });

  it("a controls video needs captions in the page's language; ambient does not", () => {
    const list = [
      video("a", {}),
      video("b", { captions: [en()] }),
      video("c", { captions: [{ ...en(), kind: "subtitles" }] }),
      video("d", { captions: [{ asset: "asset:asset_capsen01", lang: "en-GB" }] }),
      video("e", { playback: "ambient" }),
    ] as never;
    const issues = captionIssues(list, "en-US", "/sections/0");
    expect(issues.map((i) => i.path)).toEqual([
      "/sections/0/components/0/props/captions",
      "/sections/0/components/2/props/captions",
    ]);
    expect(issues[0]).toMatchObject({
      reason: "needs_person",
      needsPerson: { code: "captions_missing" },
    });
    expect(captionIssues(list, "tr").length).toBe(4);
  });

  it("loads the motion module and its pause control for an ambient video only", () => {
    const controls = { components: [video("root", {})] } as never;
    const ambient = { components: [video("root", { playback: "ambient" })] } as never;
    expect(usesMotion(controls)).toBe(false);
    expect(surfaceLoops(controls)).toBe(false);
    expect(usesMotion(ambient)).toBe(true);
    expect(surfaceLoops(ambient)).toBe(true);
  });

  it("collects a Video's files as references with what each must be", () => {
    const page = {
      sections: [
        surface("sec_a", [video("root", { captions: [en()] })]),
        { id: "sec_b", kind: "richText", format: "markdown", body: "Text" },
      ],
    };
    expect(assetRefsOf("page", page)).toEqual([
      {
        assetId: "asset_capsen01",
        field: "sections.sec_a.components.root.captions.0",
        expect: "captions",
      },
      { assetId: "asset_film0001", field: "sections.sec_a.components.root.asset", expect: "video" },
      {
        assetId: "asset_still001",
        field: "sections.sec_a.components.root.poster",
        expect: "image",
      },
    ]);
    const fence = [
      '```surface {"id":"film","catalog":"blog@1"}',
      JSON.stringify({
        id: "root",
        component: "Video",
        props: {
          asset: "asset:asset_film0001",
          poster: "asset:asset_still001",
          title: "Film",
          ratio: "16:9",
        },
      }),
      "```",
    ].join("\n");
    const entry = { body: { format: "markdown", value: fence }, labels: {} };
    expect(assetRefsOf("contentEntry", entry).map((r) => r.field)).toEqual([
      "body#film.components.root.asset",
      "body#film.components.root.poster",
    ]);
  });
});

describe("Video in the store", () => {
  const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Ada" };
  const MP4 = new Uint8Array([0, 0, 0, 24, ...text("ftypisom"), 0, 0, 2, 0, ...text("isomiso2")]);
  const VTT = new TextEncoder().encode("WEBVTT\n\n00:01.000 --> 00:02.000\nHello\n");
  let dir: string;
  let local: LocalStore;
  let site: Site;
  let page: Page;
  const files: Record<"film" | "still" | "caps", Asset> = {} as never;

  const upload = async (bytes: Uint8Array, filename: string) =>
    (
      await local.store.ingestAsset({
        siteId: site.id,
        bytes,
        filename,
        uploadedBy: person,
        source: { kind: "upload" },
        fields: { decorative: true },
      })
    ).asset;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-video-"));
    local = await openLocalStore(dir);
    site = await seedStarterSite(local.store, { name: "Films", slug: "films" });
    files.film = await upload(MP4, "film.mp4");
    files.still = await upload(PNG_1X1, "still.png");
    files.caps = await upload(VTT, "film.en.vtt");
    page = (await local.store.listPages(site.id)).find((p) => p.locale === "en") as Page;
  });
  afterAll(async () => {
    await local.close();
    await rm(dir, { recursive: true, force: true });
  });

  const film = (props: Record<string, unknown> = {}) =>
    surface("sec_01HZX8K3VIDE", [
      {
        id: "root",
        component: "Video",
        props: {
          asset: `asset:${files.film.id}`,
          poster: `asset:${files.still.id}`,
          title: "Launch film",
          ratio: "16:9",
          ...props,
        },
      },
    ]);
  const write = async (sections: Section[]) => {
    const stored = (await local.store.getPage(page.id)) as Page;
    const next = await local.store.updatePage({
      ...stored,
      sections: [...stored.sections, ...sections],
    });
    page = next;
    return next;
  };
  const refusal = (p: Promise<unknown>) =>
    p.then(
      () => undefined,
      (e: { code?: string; details?: Record<string, unknown> }) => e,
    );

  it("refuses a controls video without captions in the page's language, for a person to fix", async () => {
    const e = await refusal(write([film()]));
    expect(e?.code).toBe("invalid_surface");
    const issues = (e?.details?.issues ?? []) as { needsPerson?: { code: string } }[];
    expect(issues[0]?.needsPerson?.code).toBe("captions_missing");
    const tr = await refusal(
      write([film({ captions: [{ asset: `asset:${files.caps.id}`, lang: "tr" }] })]),
    );
    expect(tr?.code).toBe("invalid_surface");
  });

  it("refuses files of the wrong kind or unknown ones", async () => {
    const swapped = await refusal(
      write([
        film({
          asset: `asset:${files.still.id}`,
          captions: [{ asset: `asset:${files.caps.id}`, lang: "en" }],
        }),
      ]),
    );
    expect(swapped?.code).toBe("invalid_asset");
    const poster = await refusal(
      write([
        film({
          poster: `asset:${files.caps.id}`,
          captions: [{ asset: `asset:${files.caps.id}`, lang: "en" }],
        }),
      ]),
    );
    expect(poster?.code).toBe("invalid_asset");
    const caps = await refusal(
      write([film({ captions: [{ asset: `asset:${files.still.id}`, lang: "en" }] })]),
    );
    expect(caps?.code).toBe("invalid_asset");
    const unknown = await refusal(
      write([film({ captions: [{ asset: "asset:asset_nothere1", lang: "en" }] })]),
    );
    expect(unknown?.code).toBe("unknown_asset");
  });

  it("takes a captioned video, records its files as used, and leaves a stored one alone", async () => {
    const next = await write([
      film({ captions: [{ asset: `asset:${files.caps.id}`, lang: "en" }] }),
    ]);
    const unused = (await local.store.listAssets(site.id, { unused: true })).assets.map(
      (a) => a.id,
    );
    expect(unused).not.toContain(files.film.id);
    expect(unused).not.toContain(files.caps.id);
    // another write that leaves the video alone is not checked again
    const kept = await local.store.updatePage({ ...next, title: "Films" });
    expect(kept.title).toBe("Films");
  });

  it("an ambient video needs no captions", async () => {
    const stored = (await local.store.getPage(page.id)) as Page;
    const sections = stored.sections.filter((s) => s.id !== "sec_01HZX8K3VIDE");
    const next = await local.store.updatePage({
      ...stored,
      sections: [...sections, film({ playback: "ambient" })],
    });
    expect(next.sections.some((s) => s.id === "sec_01HZX8K3VIDE")).toBe(true);
  });

  it("checks an entry body's surface fence against the entry's language", async () => {
    const entry = (await local.store.listContentEntries(site.id))[0] as ContentEntry;
    const fence = (captions: unknown[]) =>
      [
        "Intro",
        "",
        '```surface {"id":"film","catalog":"blog@1"}',
        JSON.stringify({
          id: "root",
          component: "Video",
          props: {
            asset: `asset:${files.film.id}`,
            poster: `asset:${files.still.id}`,
            title: "Film",
            ratio: "16:9",
            captions,
          },
        }),
        "```",
      ].join("\n");
    const bad = await refusal(
      local.store.updateContentEntry({ ...entry, body: { format: "markdown", value: fence([]) } }),
    );
    expect(bad?.code).toBe("invalid_surface");
    const ok = await local.store.updateContentEntry({
      ...entry,
      body: {
        format: "markdown",
        value: fence([{ asset: `asset:${files.caps.id}`, lang: entry.locale }]),
      },
    });
    expect(ok.body.value).toContain("Video");
  });
});
