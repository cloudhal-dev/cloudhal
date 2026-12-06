/**
 * The privacy snippet a site owner copies onto their own privacy page, in any Studio language:
 * comments' disclosure (RFC-0007 §9.6) and reader forms' notice (RFC-0057 §7). The caller loads its
 * namespace in every language (`useMessages(…, LOCALE_LIST)`) and says what the snippet reads.
 */
import { Button, InsetPanel, Tabs, Text } from "@cloudhal/ui";
import { Copy } from "@phosphor-icons/react";
import { useState } from "react";
import { LOCALES, type Locale, useI18n } from "../i18n/index.tsx";
import { apiErrorText } from "../lib/api-errors.ts";
import { useToast } from "./Toast.ts";

/** The words around the snippet, in the Studio language. */
export interface PrivacyNoticeWords {
  title: string;
  hint: string;
  languages: string;
  legal: string;
  copy: string;
  copied: string;
}

export function PrivacyNotice({
  testId,
  words,
  text,
}: {
  testId: string;
  words: PrivacyNoticeWords;
  /** The snippet in `language`: its heading, then its paragraphs. */
  text: (language: Locale) => { heading: string; paragraphs: string[] };
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [language, setLanguage] = useState<Locale>(locale);
  const { heading, paragraphs } = text(language);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${heading}\n\n${paragraphs.join(" ")}`);
      toast.success(words.copied);
    } catch (e) {
      toast.error(t("errors.title"), e ? apiErrorText(t, e) : undefined);
    }
  };
  return (
    <div
      className="grid min-w-0 grid-cols-1 gap-3 border-kumo-hairline border-t pt-5"
      data-testid={testId}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid min-w-0 flex-[1_1_16rem] gap-1.5">
          <Text bold as="h3">
            {words.title}
          </Text>
          <Text variant="secondary" size="sm">
            {words.hint}
          </Text>
        </div>
        <fieldset className="min-w-0 overflow-x-auto">
          <legend className="sr-only">{words.languages}</legend>
          <Tabs
            variant="segmented"
            size="sm"
            value={language}
            onValueChange={(v) => setLanguage(v as Locale)}
            tabs={(Object.keys(LOCALES) as Locale[]).map((l) => ({ value: l, label: LOCALES[l] }))}
          />
        </fieldset>
      </div>
      <InsetPanel variant="recessed" label={words.title}>
        <div lang={language} className="grid gap-1.5">
          <Text bold>{heading}</Text>
          {paragraphs.map((p) => (
            <Text key={p}>{p}</Text>
          ))}
        </div>
      </InsetPanel>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Text variant="secondary" size="sm">
          {words.legal}
        </Text>
        <Button variant="secondary" size="sm" icon={<Copy />} onClick={() => void copy()}>
          {words.copy}
        </Button>
      </div>
    </div>
  );
}
