/** #388 step 3: the remembered accounts kept for the signed-out `/login`. */
import { describe, expect, it } from "vitest";
import {
  type AccountStorage,
  forgetRememberedAccount,
  isRemembered,
  MAX_AGE_MS,
  MAX_NAME_LENGTH,
  REMEMBERED_ACCOUNTS_KEY,
  readRememberedAccounts,
  rememberAccount,
  touchRememberedAccount,
} from "../src/lib/remembered-accounts.ts";

const NOW = Date.UTC(2026, 11, 2, 12);
const DAY = 24 * 60 * 60_000;

function memory(initial?: string): AccountStorage & { value: () => string | null } {
  let value: string | null = initial ?? null;
  return {
    getItem: (key) => (key === REMEMBERED_ACCOUNTS_KEY ? value : null),
    setItem: (key, v) => {
      if (key === REMEMBERED_ACCOUNTS_KEY) value = v;
    },
    removeItem: (key) => {
      if (key === REMEMBERED_ACCOUNTS_KEY) value = null;
    },
    value: () => value,
  };
}

const throwing: AccountStorage = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
  removeItem: () => {
    throw new Error("SecurityError");
  },
};

describe("remembered accounts", () => {
  it("stores only the email, the name and when it was used", () => {
    const storage = memory();
    rememberAccount({ email: "ada@example.test", name: "Ada" }, { storage, now: NOW });
    expect(JSON.parse(storage.value() ?? "")).toEqual([
      { email: "ada@example.test", name: "Ada", lastUsedAt: NOW },
    ]);
    expect(readRememberedAccounts({ storage, now: NOW })).toEqual([
      { email: "ada@example.test", name: "Ada", lastUsedAt: NOW },
    ]);
  });

  it("reads nothing from corrupt JSON or the wrong shape, and clears it", () => {
    for (const raw of ["{not json", '"text"', "42", "null", '{"email":"a@b.c"}']) {
      const storage = memory(raw);
      expect(readRememberedAccounts({ storage, now: NOW })).toEqual([]);
      expect(storage.value()).toBeNull();
    }
  });

  it("drops malformed entries and keeps the good ones", () => {
    const good = { email: "ada@example.test", name: "Ada", lastUsedAt: NOW - DAY };
    const storage = memory(
      JSON.stringify([
        null,
        "ada@example.test",
        [good],
        { email: "no-at-sign", name: "X", lastUsedAt: NOW },
        { email: "bob@example.test", name: 7, lastUsedAt: NOW },
        { email: "bob@example.test", name: "Bob", lastUsedAt: "yesterday" },
        { email: "bob@example.test", name: "Bob", lastUsedAt: Number.NaN },
        { email: "bob@example.test", name: "Bob", lastUsedAt: NOW + 10 * DAY },
        { email: "bob@example.test", name: "Bob", lastUsedAt: NOW, token: "t1" },
        { email: " bob@example.test", name: "Bob", lastUsedAt: NOW },
        { email: "bob@example.test", name: "B\u0000ob", lastUsedAt: NOW },
        good,
      ]),
    );
    expect(readRememberedAccounts({ storage, now: NOW })).toEqual([good]);
    expect(JSON.parse(storage.value() ?? "")).toEqual([good]);
  });

  it("keeps at most five: the sixth evicts the oldest", () => {
    const storage = memory();
    for (let i = 1; i <= 6; i++) {
      rememberAccount({ email: `p${i}@example.test`, name: `P${i}` }, { storage, now: NOW + i });
    }
    const emails = readRememberedAccounts({ storage, now: NOW + 7 }).map((a) => a.email);
    expect(emails).toEqual([
      "p6@example.test",
      "p5@example.test",
      "p4@example.test",
      "p3@example.test",
      "p2@example.test",
    ]);
  });

  it("forgets an entry unused for 30 days", () => {
    const storage = memory();
    rememberAccount({ email: "old@example.test", name: "Old" }, { storage, now: NOW });
    rememberAccount({ email: "new@example.test", name: "New" }, { storage, now: NOW + 10 * DAY });
    expect(readRememberedAccounts({ storage, now: NOW + MAX_AGE_MS })).toHaveLength(2);
    const later = readRememberedAccounts({ storage, now: NOW + MAX_AGE_MS + 1 });
    expect(later.map((a) => a.email)).toEqual(["new@example.test"]);
    expect(storage.value()).not.toContain("old@example.test");
  });

  it("matches emails case-insensitively, with no duplicates", () => {
    const storage = memory();
    rememberAccount({ email: "Ada@Example.test", name: "Ada" }, { storage, now: NOW });
    rememberAccount({ email: "ada@example.test", name: "Ada L." }, { storage, now: NOW + 1 });
    expect(readRememberedAccounts({ storage, now: NOW + 2 })).toEqual([
      { email: "ada@example.test", name: "Ada L.", lastUsedAt: NOW + 1 },
    ]);
    expect(isRemembered("ADA@example.TEST", { storage, now: NOW + 2 })).toBe(true);
    // A stored list with duplicates keeps the newest.
    const dup = memory(
      JSON.stringify([
        { email: "a@example.test", name: "Old", lastUsedAt: NOW - 2 },
        { email: "A@example.test", name: "New", lastUsedAt: NOW - 1 },
      ]),
    );
    expect(readRememberedAccounts({ storage: dup, now: NOW })).toEqual([
      { email: "A@example.test", name: "New", lastUsedAt: NOW - 1 },
    ]);
  });

  it("caps the lengths: long emails are refused, long names cut", () => {
    const storage = memory();
    const local = "a".repeat(64);
    const longEmail = `${local}@${"b".repeat(250)}.test`;
    rememberAccount({ email: longEmail, name: "Long" }, { storage, now: NOW });
    expect(storage.value()).toBeNull();
    rememberAccount({ email: "ada@example.test", name: "N".repeat(500) }, { storage, now: NOW });
    const [entry] = readRememberedAccounts({ storage, now: NOW });
    expect(entry?.name).toHaveLength(MAX_NAME_LENGTH);
    // A stored name over the cap is malformed.
    const tooLong = memory(
      JSON.stringify([{ email: "ada@example.test", name: "N".repeat(101), lastUsedAt: NOW }]),
    );
    expect(readRememberedAccounts({ storage: tooLong, now: NOW })).toEqual([]);
  });

  it("works when storage throws, is full or is missing", () => {
    expect(readRememberedAccounts({ storage: throwing, now: NOW })).toEqual([]);
    expect(rememberAccount({ email: "a@example.test" }, { storage: throwing, now: NOW })).toEqual(
      [],
    );
    expect(forgetRememberedAccount("a@example.test", { storage: throwing, now: NOW })).toEqual([]);
    expect(touchRememberedAccount({ email: "a@example.test" }, { storage: throwing })).toBe(false);
    const full = memory();
    full.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    expect(rememberAccount({ email: "a@example.test" }, { storage: full, now: NOW })).toEqual([]);
  });

  it("forgets one account and leaves the others", () => {
    const storage = memory();
    rememberAccount({ email: "ada@example.test", name: "Ada" }, { storage, now: NOW });
    rememberAccount({ email: "bob@example.test", name: "Bob" }, { storage, now: NOW + 1 });
    const left = forgetRememberedAccount("ADA@example.test", { storage, now: NOW + 2 });
    expect(left.map((a) => a.email)).toEqual(["bob@example.test"]);
    forgetRememberedAccount("bob@example.test", { storage, now: NOW + 2 });
    expect(storage.value()).toBeNull();
  });

  it("refreshes only an account that is already remembered", () => {
    const storage = memory();
    expect(touchRememberedAccount({ email: "ada@example.test" }, { storage, now: NOW })).toBe(
      false,
    );
    expect(storage.value()).toBeNull();
    rememberAccount({ email: "ada@example.test", name: "Ada" }, { storage, now: NOW });
    expect(
      touchRememberedAccount(
        { email: "ada@example.test", name: "Ada" },
        { storage, now: NOW + DAY },
      ),
    ).toBe(true);
    expect(readRememberedAccounts({ storage, now: NOW + DAY })[0]?.lastUsedAt).toBe(NOW + DAY);
  });
});
