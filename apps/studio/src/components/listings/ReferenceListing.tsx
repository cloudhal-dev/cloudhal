/**
 * RFC-0045 step 8a in Studio: listings by a reference field, with the entry editor's own picker
 * (`EntryPicker` over `GET …/entries/pick`, through `FieldReference` and its labels). Loaded only
 * for a listed reference field, with the `fields` namespace (`ReferenceListingLazy.tsx`).
 *
 * - `ReferenceFilter`: a collection list's filter on one reference field: any, has one, empty,
 *   or one chosen entry (`is:<groupId>` in the URL).
 * - `ReferenceCondition`: a content list condition's value: one target for `eq`/`ne`, up to 20
 *   for `in`.
 */
import type { FieldCondition, FieldDefinition, Site } from "@cloudhal/core-contracts";
import { FIELD_QUERY_LIMITS, type FieldQueryOp } from "@cloudhal/core-ts/fields";
import { EntryPicker, Select, Toolbar } from "@cloudhal/ui";
import { useQuery } from "@tanstack/react-query";
import { formatList, useI18n } from "../../i18n/index.tsx";
import { referencesApi } from "../../lib/api/references.ts";
import { collectionName } from "../../lib/collections.ts";
import { chooseMember } from "../../lib/field-references.ts";
import { groupCards } from "../../lib/group-cards-batch.ts";
import { languageName } from "../../lib/languages.ts";
import { FieldReference, usePickerLabels } from "../fields/FieldReference.tsx";
import { useGroupCards } from "../fields/useGroupCards.ts";

type ReferenceDef = Extract<FieldDefinition, { type: "reference" }>;

const ANY = "__any";

/** One reference listing field's filter: a `Select` and the picker that chooses an entry. */
export function ReferenceFilter({
  site,
  def,
  label,
  token,
  onFilter,
}: {
  site: Site;
  def: ReferenceDef;
  label: string;
  token: string | undefined;
  onFilter: (token: string | undefined) => void;
}) {
  const { t, locale } = useI18n("listings", "fields");
  const name = (c: string) => collectionName(site, c, locale, t("nav.articles"));
  const labels = usePickerLabels(t, false, formatList(locale, def.collections.map(name)));
  const chosen = token?.startsWith("is:") ? token.slice(3) : undefined;
  const members = useQuery({
    queryKey: ["entry-group", site.id, chosen],
    queryFn: () => groupCards(site.id, chosen as string),
    enabled: chosen !== undefined,
  });
  const member = members.data
    ? chooseMember(members.data, {
        locale,
        defaultLocale: site.defaultLocale,
        collections: def.collections,
      })
    : undefined;
  const items: Record<string, string> = {
    [ANY]: t("listings.filters.any", { label }),
    set: t("listings.filters.set", { label }),
    unset: t("listings.filters.unset", { label }),
  };
  if (chosen && token)
    items[token] = t("listings.filters.is", {
      label,
      value: member?.title ?? t("fields.reference.notFound"),
    });
  return (
    <>
      <Select
        aria-label={label}
        value={token ?? ANY}
        onValueChange={(v) => onFilter(v === ANY ? undefined : (v as string))}
        items={items}
        render={<Toolbar.Button />}
        data-testid={`list-filter-${def.key}`}
      />
      <EntryPicker
        trigger={
          <Toolbar.Button data-testid={`list-filter-pick-${def.key}`}>
            {t("listings.filters.choose", { label })}
          </Toolbar.Button>
        }
        multiple={false}
        remaining={1}
        unavailable={new Set(chosen ? [chosen] : [])}
        search={async (q, cursor) => {
          const page = await referencesApi.pick(site.id, {
            collections: def.collections,
            q,
            ...(cursor ? { cursor } : {}),
          });
          return {
            items: page.entries.map((card) => ({
              id: card.groupId,
              title: card.title,
              collection: name(card.collection),
              status: card.status,
              locale: languageName(locale, card.locale),
            })),
            cursor: page.cursor,
            truncated: page.truncated === true,
          };
        }}
        onPick={(picked) => picked[0] && onFilter(`is:${picked[0].id}`)}
        labels={labels}
      />
    </>
  );
}

/** A reference condition's value: the chosen targets, through the entry editor's control. */
export function ReferenceCondition({
  site,
  def,
  cond,
  label,
  onChange,
}: {
  site: Site;
  def: ReferenceDef;
  cond: FieldCondition;
  label: string;
  onChange: (cond: FieldCondition) => void;
}) {
  const multiple = cond.op === "in";
  const value: readonly string[] = multiple ? (cond.values ?? []) : cond.value ? [cond.value] : [];
  const groups = useGroupCards(site.id, value);
  const op = cond.op as FieldQueryOp;
  return (
    <div className="sm:col-span-4" data-reference-condition={cond.field}>
      <FieldReference
        siteId={site.id}
        site={site}
        entryLocale={site.defaultLocale}
        ownGroup=""
        groups={groups}
        slot={{
          def,
          path: cond.field,
          label,
          description: undefined,
          error: undefined,
          value,
          multiple,
          max: multiple ? FIELD_QUERY_LIMITS.values : 1,
          readOnly: false,
          fallback: undefined,
          onChange: (ids) =>
            onChange(
              multiple
                ? ids.length
                  ? { field: cond.field, op, values: [...ids] as FieldCondition["values"] }
                  : { field: cond.field, op }
                : { field: cond.field, op, value: ids[0] ?? "" },
            ),
        }}
      />
    </div>
  );
}
