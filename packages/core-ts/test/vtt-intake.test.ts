/**
 * RFC-0055 §9 (P5f): the `text/vtt` intake. The sniff recognises the WEBVTT signature; the whole
 * file must be plain WebVTT cues — UTF-8 without NUL, at least one well-formed timing, cue text
 * whose only markup is WebVTT's cue tags, no STYLE block — in the buffered path and the streamed
 * one, where a refused file's stored object is deleted. Every scan is linear (hard rule 13).
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Actor, Site } from "@cloudhal/core-contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedStarterSite } from "../src/index.ts";
import { type LocalStore, openLocalStore } from "../src/local.ts";
import { inspectUpload } from "../src/media/ingest.ts";
import { sniff } from "../src/media/sniff.ts";
import { mediaBlobKey } from "../src/media/stage.ts";
import { MEDIA_TYPES, mediaTypeFromFilename, servedContentType } from "../src/media/types.ts";
import { checkVtt, isVttText, readTimestamp, vttProblems } from "../src/media/vtt.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const GOOD = [
  "WEBVTT - Launch film",
  "Kind: captions",
  "",
  "NOTE written by a person",
  "",
  "1",
  "00:00.000 --> 00:02.500 line:90% align:center",
  "<v Ada>Hello, <b>world</b> &amp; <i.loud>friends</i></v>",
  "",
  "01:00:02.500 --> 01:00:04.000",
  "<c.yellow>Two</c> <lang tr>iki</lang> <00:00:03.000>three",
  "",
].join("\n");

const problemsOf = (text: string) => {
  const r = checkVtt(text);
  return r.ok ? [] : r.problems;
};

describe("checkVtt (RFC-0055 §9)", () => {
  it("accepts plain WebVTT cues: identifiers, settings, NOTE, REGION, cue tags, CRLF, a BOM", () => {
    expect(checkVtt(GOOD)).toEqual({ ok: true, cues: 2 });
    expect(checkVtt(`﻿${GOOD.replaceAll("\n", "\r\n")}`)).toEqual({ ok: true, cues: 2 });
    expect(checkVtt(GOOD.replaceAll("\n", "\r"))).toEqual({ ok: true, cues: 2 });
    expect(
      checkVtt("WEBVTT\n\nREGION\nid:a width:40%\n\n00:01.000 --> 00:02.000\n[no dialogue]"),
    ).toEqual({ ok: true, cues: 1 });
    expect(isVttText("WEBVTT")).toBe(true);
    expect(isVttText("WEBVTTX\n")).toBe(false);
    expect(isVttText("webvtt\n")).toBe(false);
  });

  it("reads timestamps as WebVTT does", () => {
    expect(readTimestamp("00:01.000", 0)).toBe(9);
    expect(readTimestamp("123:00:01.000", 0)).toBe(13);
    expect(readTimestamp("00:60.000", 0)).toBe(-1);
    expect(readTimestamp("1:00.000", 0)).toBe(-1);
    expect(readTimestamp("000:01.000", 0)).toBe(-1);
    expect(readTimestamp("00:01.00", 0)).toBe(-1);
  });

  it("refuses markup, STYLE, broken timings, stray arrows and a file with no cues", () => {
    const cue = (text: string) => `WEBVTT\n\n00:01.000 --> 00:02.000\n${text}\n`;
    expect(problemsOf(cue("<script>alert(1)</script>"))[0]).toContain("the tag <script>");
    expect(problemsOf(cue('<img src=x onerror="alert(1)">'))[0]).toContain("the tag <img");
    expect(problemsOf(cue("<b onclick=x>hi</b>"))[0]).toContain("the tag <b onclick=x>");
    expect(problemsOf(cue("<c.a<script>x")).length).toBe(1);
    expect(problemsOf(cue("1 < 2"))[0]).toContain("write &lt;");
    expect(problemsOf(cue("a --> b"))[0]).toContain("cannot contain -->");
    expect(
      problemsOf(
        "WEBVTT\n\nSTYLE\n::cue { background: url(https://x.test/a) }\n\n00:01.000 --> 00:02.000\nhi",
      ),
    ).toEqual(["line 3: STYLE blocks are not accepted; remove the block"]);
    expect(problemsOf("WEBVTT\n\n00:01 --> 00:02\nhi")[0]).toContain("cue timing must read");
    expect(problemsOf("WEBVTT\n\nNOTE only a note\n")).toEqual(["the file has no cues"]);
    expect(problemsOf("WEBVTT\n00:01.000 --> 00:02.000\nhi")[0]).toContain("header must end");
    expect(problemsOf("Hello\n")).toEqual(["line 1: it must start with WEBVTT"]);
    // at most five problems, each with its line
    expect(problemsOf(cue(Array(9).fill("<x>").join("\n")))).toHaveLength(5);
    expect(vttProblems(enc("WEBVTT\n\n00:01.000 --> 00:02.000\nh\0i"))).toEqual([
      "the file contains NUL characters",
    ]);
    expect(
      vttProblems(new Uint8Array([...enc("WEBVTT\n\n00:01.000 --> 00:02.000\n"), 0xff])),
    ).toEqual(["caption files must be UTF-8 text"]);
  });

  it("stays linear on 100k-character adversarial files", () => {
    const N = 100_000;
    const head = "WEBVTT\n\n00:01.000 --> 00:02.000\n";
    for (const body of [
      "<".repeat(N),
      "<b".repeat(N / 2),
      "<b>".repeat(N / 3),
      "-->".repeat(N / 3),
      `${"0".repeat(N)}:00.000 --> 00:02.000`,
      "\n".repeat(N),
      "\r\n".repeat(N / 2),
      "<c.".repeat(N / 3),
      "<v ".repeat(N / 3),
    ]) {
      const t0 = performance.now();
      checkVtt(head + body);
      expect(performance.now() - t0).toBeLessThan(500);
    }
    const t0 = performance.now();
    checkVtt(`WEBVTT\n\n${"00:01.000 --> 00:02.000\n<b>x</b>\n\n".repeat(N / 40)}`);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

describe("the text/vtt media type", () => {
  it("is a 1 MB inline document served as UTF-8, sniffed from its signature", () => {
    expect(MEDIA_TYPES["text/vtt"]).toMatchObject({
      kind: "document",
      ext: "vtt",
      cap: 1024 * 1024,
      disposition: "inline",
      text: true,
    });
    expect(mediaTypeFromFilename("film.en.vtt")).toBe("text/vtt");
    expect(servedContentType("text/vtt")).toBe("text/vtt; charset=utf-8");
    expect(sniff(enc(`﻿${GOOD}`))).toEqual({ kind: "type", mediaType: "text/vtt" });
    // even with markup in its first bytes: the whole-file check refuses it, by name
    expect(sniff(enc("WEBVTT\n\n00:01.000 --> 00:02.000\n<script>"))).toEqual({
      kind: "type",
      mediaType: "text/vtt",
    });
  });

  it("the buffered path takes good captions and refuses bad ones with caption_invalid", async () => {
    const ok = await inspectUpload({ bytes: enc(GOOD), filename: "film.vtt", actor: "agent" });
    expect(ok).toMatchObject({ mediaType: "text/vtt", kind: "document", ext: "vtt" });
    const bad = inspectUpload({
      bytes: enc("WEBVTT\n\n00:01.000 --> 00:02.000\n<script>alert(1)</script>"),
      filename: "film.vtt",
      actor: "human",
    });
    await expect(bad).rejects.toMatchObject({ code: "caption_invalid" });
    await expect(
      inspectUpload({ bytes: enc(GOOD), declaredType: "text/csv", actor: "human" }),
    ).rejects.toMatchObject({ code: "type_mismatch" });
    const big = `WEBVTT\n\n00:01.000 --> 00:02.000\n${"a".repeat(1024 * 1024)}`;
    await expect(
      inspectUpload({ bytes: enc(big), filename: "a.vtt", actor: "human" }),
    ).rejects.toMatchObject({ code: "too_large" });
    // text that is not WebVTT, named .vtt
    await expect(
      inspectUpload({ bytes: enc("hello"), filename: "a.vtt", actor: "human" }),
    ).rejects.toMatchObject({ code: "unsupported_type" });
  });
});

describe("the streamed path", () => {
  const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Ada" };
  let dir: string;
  let local: LocalStore;
  let site: Site;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-vtt-"));
    local = await openLocalStore(dir);
    site = await seedStarterSite(local.store, { name: "Captions", slug: "captions" });
  });
  afterAll(async () => {
    await local.close();
    await rm(dir, { recursive: true, force: true });
  });

  const stream = async (text: string) => {
    const bytes = enc(text);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const sha256 = [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
    return {
      sha256,
      run: () =>
        local.store.ingestAssetStream({
          siteId: site.id,
          stream: new Response(bytes).body as ReadableStream<Uint8Array>,
          size: bytes.byteLength,
          sha256,
          declaredType: "text/vtt",
          filename: "film.en.vtt",
          uploadedBy: person,
          source: { kind: "upload" },
        }),
    };
  };

  it("checks the whole stored file, past the sniffed head, and deletes a refused one", async () => {
    const good = await stream(GOOD);
    expect((await good.run()).asset).toMatchObject({ kind: "document", mediaType: "text/vtt" });
    // the markup sits past the first 4 KB the sniff reads
    const padded = `WEBVTT\n\n${"00:01.000 --> 00:02.000\nfine\n\n".repeat(200)}00:03.000 --> 00:04.000\n<iframe src=//x.test>\n`;
    const bad = await stream(padded);
    await expect(bad.run()).rejects.toMatchObject({ code: "caption_invalid" });
    expect(await local.blobs.head(mediaBlobKey(site.id, bad.sha256))).toBeNull();
  });
});
