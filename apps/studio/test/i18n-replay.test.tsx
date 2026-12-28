/**
 * Lazy words and React's replay (#898): a render that suspended in `use` is replayed once its words
 * are there, and the replay must call `use` again. When it did not, React kept the re-render
 * dispatcher, and the next hook of a first render threw "Update hook called on initial render"
 * (error 467, reported through `onRecoverableError` as 520).
 */
import { act, render, screen } from "@testing-library/react";
import { type ReactNode, Suspense, startTransition, useEffect, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as i18n from "../src/i18n/index.tsx";

beforeEach(() => i18n.resetNamespaces());

let fallbacks = 0;
function Fallback() {
  fallbacks++;
  return <span>waiting</span>;
}

/** Mounts `children` in a transition, where React waits for the words and replays the render. */
async function mountLate(children: ReactNode, wrap = (node: ReactNode) => node) {
  const errors: unknown[] = [];
  let show = () => {};
  function Late() {
    const [shown, setShown] = useState(false);
    show = () => startTransition(() => setShown(true));
    return shown ? children : <span>before</span>;
  }
  render(
    wrap(
      <Suspense fallback={<Fallback />}>
        <Late />
      </Suspense>,
    ),
    { onRecoverableError: (error) => errors.push((error as Error).cause ?? error) },
  );
  fallbacks = 0;
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await act(async () => show());
    await screen.findByTestId("words");
    return { errors, logged: consoleError.mock.calls.map((args) => String(args[0])) };
  } finally {
    consoleError.mockRestore();
  }
}
const inEnglish = (node: ReactNode) => (
  <i18n.I18nProvider initialLocale="en">{node}</i18n.I18nProvider>
);

/** The hooks after the words, as in `PasskeyNotices` (`useNavigate`, `useEffect`). */
function useHooksAfter() {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return ready ? "ready" : "mounting";
}

describe("a component that waits for lazy words", () => {
  it("runs the hooks after useI18n when React replays its first render", async () => {
    function Probe() {
      const { t } = i18n.useI18n("readers");
      return <span data-testid="words">{`${t("readers.title")} ${useHooksAfter()}`}</span>;
    }
    const { errors, logged } = await mountLate(<Probe />, inEnglish);
    expect(errors).toEqual([]);
    expect(logged).toEqual([]);
    expect(screen.getByTestId("words")).toHaveTextContent("Readers ready");
  });

  it("does so for several namespaces, one of them loaded already", async () => {
    await i18n.loadNamespace("fields", "en");
    const seen: string[] = [];
    function Probe() {
      const t = i18n.useT("readers", "fields", "media");
      seen.push(t("media.search"));
      return <span data-testid="words">{`${t("readers.title")} ${useHooksAfter()}`}</span>;
    }
    const { errors, logged } = await mountLate(<Probe />, inEnglish);
    expect(errors).toEqual([]);
    expect(logged).toEqual([]);
    expect(screen.getByTestId("words")).toHaveTextContent("Readers ready");
    // Every namespace was waited for, not only the first.
    expect(seen).not.toContain("media.search");
  });

  it("does so for a namespace in every language", async () => {
    function Probe() {
      i18n.useMessages(["formsSettings"], i18n.LOCALE_LIST);
      return <span data-testid="words">{useHooksAfter()}</span>;
    }
    const { errors, logged } = await mountLate(<Probe />, inEnglish);
    expect(errors).toEqual([]);
    expect(logged).toEqual([]);
    expect(screen.getByTestId("words")).toHaveTextContent("ready");
  });

  it("does so in the provider, while the language itself loads", async () => {
    // test/setup.ts loaded every core catalog; a fresh copy of the module has English only.
    vi.resetModules();
    const fresh = await import("../src/i18n/index.tsx");
    expect(fresh.localeLoaded("tr")).toBe(false);
    function Probe() {
      return <span data-testid="words">{fresh.useT()("common.save")}</span>;
    }
    const { errors, logged } = await mountLate(
      <fresh.I18nProvider initialLocale="tr">
        <Probe />
      </fresh.I18nProvider>,
    );
    expect(errors).toEqual([]);
    expect(logged).toEqual([]);
    expect(screen.getByTestId("words")).toHaveTextContent("Kaydet");
  });

  it("never suspends for words that are loaded, on the first render that reads them", async () => {
    // Nothing has passed these promises to React yet: it must still read them as settled.
    await i18n.withMessages(Promise.resolve({}), ["readers", "fields"], ["en"]);
    let renders = 0;
    function Probe() {
      renders++;
      const t = i18n.useT("readers", "fields");
      return <span data-testid="words">{t("readers.title")}</span>;
    }
    fallbacks = 0;
    render(
      inEnglish(
        <Suspense fallback={<Fallback />}>
          <Probe />
        </Suspense>,
      ),
    );
    expect(screen.getByTestId("words")).toHaveTextContent("Readers");
    expect(fallbacks).toBe(0);
    expect(renders).toBe(1);
  });

  it("asks again for words that failed to load", async () => {
    const missing = "nope" as i18n.Namespace;
    const first = i18n.loadNamespace(missing, "en");
    await expect(first).rejects.toThrow('no "nope" messages');
    const second = i18n.loadNamespace(missing, "en");
    expect(second).not.toBe(first);
    await expect(second).rejects.toThrow('no "nope" messages');
  });
});
