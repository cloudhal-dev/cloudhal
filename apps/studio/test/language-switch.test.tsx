/**
 * The language menus say which languages are machine translations and, while Studio speaks one,
 * link to the translation project (ADR-0034 amendment of 2026-11-29, #112).
 */
import { TooltipProvider } from "@cloudhal/ui";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LanguageSwitch } from "../src/components/LanguageSwitch.tsx";
import { I18nProvider, type Locale } from "../src/i18n/index.tsx";
import { LOCALE_LIST, LOCALE_REGISTRY } from "../src/i18n/locales.ts";
import { LOCALE_GROUPS, TRANSLATION_REVIEW_URL } from "../src/lib/translation-review.ts";

afterEach(cleanup);

const view = (locale: Locale, compact = false) =>
  render(
    <I18nProvider initialLocale={locale}>
      <TooltipProvider>
        <LanguageSwitch compact={compact} />
      </TooltipProvider>
    </I18nProvider>,
  );

describe("LanguageSwitch", () => {
  it("groups every language by its reviewed flag, all of them once", () => {
    expect([...LOCALE_GROUPS.reviewed, ...LOCALE_GROUPS.machine].sort()).toEqual(
      [...LOCALE_LIST].sort(),
    );
    for (const l of LOCALE_GROUPS.machine) expect(LOCALE_REGISTRY[l].reviewed).toBe(false);
    expect(LOCALE_GROUPS.reviewed).toEqual(["en", "tr"]);
  });

  it("shows no review link in a reviewed language", () => {
    view("en");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    cleanup();
    view("tr", true);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("links to the review project in the machine-translated language itself", async () => {
    view("de");
    const link = await screen.findByRole("link", {
      name: /Maschinell übersetzt · hilf beim Prüfen/,
    });
    expect(link).toHaveAttribute("href", TRANSLATION_REVIEW_URL);
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("uses an icon link in the top bar, named by the same words", async () => {
    view("ja", true);
    const link = await screen.findByRole("link", { name: "機械翻訳 · レビューに協力する" });
    expect(link).toHaveAttribute("href", TRANSLATION_REVIEW_URL);
  });

  it("heads the machine-translated languages in the menu", async () => {
    view("en");
    fireEvent.click(screen.getByRole("combobox", { name: "Language" }));
    expect(await screen.findByText("Machine translated")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Deutsch" })).toBeInTheDocument();
  });
});
