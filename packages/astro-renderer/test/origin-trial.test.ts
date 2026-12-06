/** RFC-0056 §5: the origin-trial setting, the token a page shows, and a token's own claims. */
import { describe, expect, it } from "vitest";
import {
  decodeOriginTrialToken,
  MAX_TOKEN_HOSTS,
  MAX_TOKEN_LENGTH,
  originTrialFor,
  originTrialSettingProblem,
  originTrialVar,
  parseOriginTrialSetting,
} from "../src/origin-trial.ts";

/**
 * A token in Chrome's wire format (`trial_token.cc`): version, a 64-byte signature (zeros here;
 * only Chrome checks it), the payload length big-endian, the JSON payload; base64.
 */
function fakeToken(payload: unknown, options: { version?: number; length?: number } = {}): string {
  const json = new TextEncoder().encode(
    typeof payload === "string" ? payload : JSON.stringify(payload),
  );
  const bytes = new Uint8Array(69 + json.length);
  bytes[0] = options.version ?? 3;
  new DataView(bytes.buffer).setUint32(65, options.length ?? json.length, false);
  bytes.set(json, 69);
  let raw = "";
  for (const b of bytes) raw += String.fromCharCode(b);
  return btoa(raw);
}

const claims = { origin: "https://www.example.com:443", feature: "WebMCP", expiry: 1_900_000_000 };

describe("originTrialSettingProblem", () => {
  it("accepts a token, or a map from lower-case hostname to token", () => {
    const token = fakeToken(claims);
    expect(originTrialSettingProblem(token)).toBeUndefined();
    expect(
      originTrialSettingProblem({ "www.example.com": token, localhost: token }),
    ).toBeUndefined();
  });

  it("refuses what is not one, naming the key", () => {
    const cases: Array<[unknown, string]> = [
      ["", "must not be empty"],
      [42, "must be a token (a string) or an object"],
      [null, "must be a token (a string) or an object"],
      [["a"], "must be a token (a string) or an object"],
      ["not a token", "base64"],
      ["<script>", "base64"],
      ["A".repeat(MAX_TOKEN_LENGTH + 1), `at most ${MAX_TOKEN_LENGTH}`],
      [{}, "names no hostname"],
      [{ "www.example.com": 1 }, 'agents.originTrialToken["www.example.com"] must be a string'],
      [{ "www.example.com": "" }, "must not be empty"],
      [{ "https://example.com": "QQ==" }, "is not a lower-case hostname"],
      [{ "Example.com": "QQ==" }, "is not a lower-case hostname"],
      [{ "example.com:8080": "QQ==" }, "is not a lower-case hostname"],
      [{ "a..b": "QQ==" }, "is not a lower-case hostname"],
      [{ ".a": "QQ==" }, "is not a lower-case hostname"],
      [
        Object.fromEntries(
          Array.from({ length: MAX_TOKEN_HOSTS + 1 }, (_, i) => [`h${i}.test`, "QQ=="]),
        ),
        `at most ${MAX_TOKEN_HOSTS}`,
      ],
    ];
    for (const [value, message] of cases) {
      const problem = originTrialSettingProblem(value);
      expect(problem, JSON.stringify(value).slice(0, 60)).toContain("agents.originTrialToken");
      expect(problem).toContain(message);
    }
  });

  it("stays linear on a long hostile value", () => {
    const started = performance.now();
    expect(originTrialSettingProblem(`${"A".repeat(MAX_TOKEN_LENGTH - 1)}!`)).toContain("base64");
    expect(originTrialSettingProblem({ [`${"a".repeat(100_000)}!`]: "QQ==" })).toContain(
      "hostname",
    );
    expect(performance.now() - started).toBeLessThan(100);
  });
});

describe("the var and the token a page shows", () => {
  it("round-trips the setting through CLOUDHAL_ORIGIN_TRIAL", () => {
    expect(parseOriginTrialSetting(originTrialVar("QQ=="))).toBe("QQ==");
    const map = { "a.test": "QQ==", "b.test": "Qg==" };
    expect(parseOriginTrialSetting(originTrialVar(map))).toEqual(map);
    for (const bad of [undefined, "", "{", "{}", "no token", '{"A.test":"QQ=="}'])
      expect(parseOriginTrialSetting(bad)).toBeUndefined();
  });

  it("shows one token everywhere, or the map's for the request's host, else the primary's", () => {
    expect(originTrialFor(undefined, { request: "a.test" })).toBeUndefined();
    expect(originTrialFor("QQ==", { request: "a.test" })).toBe("QQ==");
    const map = { "a.test": "QQ==", "b.test": "Qg==" };
    expect(originTrialFor(map, { request: "b.test", primary: "a.test" })).toBe("Qg==");
    expect(originTrialFor(map, { request: "B.TEST" })).toBe("Qg==");
    expect(originTrialFor(map, { request: "localhost", primary: "a.test" })).toBe("QQ==");
    expect(originTrialFor(map, { request: "c.test" })).toBeUndefined();
    expect(originTrialFor(map, { request: "__proto__" })).toBeUndefined();
  });
});

describe("decodeOriginTrialToken", () => {
  it("reads origin, feature and expiry from Chrome's wire format", () => {
    expect(decodeOriginTrialToken(fakeToken({ ...claims, isSubdomain: true }))).toEqual({
      ...claims,
      isSubdomain: true,
      isThirdParty: false,
    });
    expect(decodeOriginTrialToken(fakeToken(claims, { version: 2 }))?.expiry).toBe(claims.expiry);
  });

  it("reads nothing from what is not a token, without throwing", () => {
    const bad = [
      "",
      "not base64!",
      "QQ==",
      "A===",
      fakeToken(claims, { version: 1 }),
      fakeToken(claims, { length: 3 }),
      fakeToken("not json"),
      fakeToken([1, 2]),
      fakeToken({ ...claims, expiry: "soon" }),
      fakeToken({ ...claims, expiry: -1 }),
      fakeToken({ ...claims, expiry: 1.5 }),
      fakeToken({ ...claims, origin: 7 }),
      fakeToken({ origin: claims.origin, expiry: claims.expiry }),
      fakeToken({ ...claims, pad: "x".repeat(5000) }),
    ];
    for (const token of bad)
      expect(decodeOriginTrialToken(token), token.slice(0, 40)).toBeUndefined();
  });
});
