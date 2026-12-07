/** #546: the keyring from the deployment's settings (`CLOUDHAL_FORMS_KEY_PREVIOUS`, `…_VERSION`). */
import { describe, expect, it } from "vitest";
import { formKeyring, keyringInputOf } from "../src/keys.ts";
import { TEST_FORMS_KEY } from "../src/testing.ts";

const OLD = `${TEST_FORMS_KEY}-old`;

describe("keyringInputOf (#546)", () => {
  it("reads the previous key and version, blank as unset", () => {
    expect(keyringInputOf(TEST_FORMS_KEY)).toEqual({ key: TEST_FORMS_KEY });
    expect(
      keyringInputOf(TEST_FORMS_KEY, {
        CLOUDHAL_FORMS_KEY_PREVIOUS: ` ${OLD} `,
        CLOUDHAL_FORMS_KEY_VERSION: "3",
      }),
    ).toEqual({ key: TEST_FORMS_KEY, previous: OLD, version: 3 });
    expect(
      keyringInputOf(TEST_FORMS_KEY, {
        CLOUDHAL_FORMS_KEY_PREVIOUS: "",
        CLOUDHAL_FORMS_KEY_VERSION: " ",
      }),
    ).toEqual({ key: TEST_FORMS_KEY });
  });

  it("builds the ring, and refuses a previous key without a version or a bad version", async () => {
    const ring = await formKeyring(
      keyringInputOf(TEST_FORMS_KEY, {
        CLOUDHAL_FORMS_KEY_PREVIOUS: OLD,
        CLOUDHAL_FORMS_KEY_VERSION: "2",
      }),
    );
    expect(ring.version).toBe(2);
    expect(ring.previous?.version).toBe(1);
    await expect(
      formKeyring(keyringInputOf(TEST_FORMS_KEY, { CLOUDHAL_FORMS_KEY_PREVIOUS: OLD })),
    ).rejects.toThrow("needs a key version of 2 or more");
    await expect(
      formKeyring(keyringInputOf(TEST_FORMS_KEY, { CLOUDHAL_FORMS_KEY_VERSION: "2x" })),
    ).rejects.toThrow("whole number");
  });
});
