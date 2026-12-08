/**
 * Random page patches for the page gate (`pages.ts`): what a person or an agent might send from
 * the draft they last heard of. Each group of ops is written against the draft as the earlier
 * groups of the same batch left it.
 */
import type { Page, SurfaceSection } from "@cloudhal/core-contracts";
import { applyPatch, type PatchOp } from "../../surfaces/patch/json-patch.ts";

export interface PageOpsInput {
  rand: () => number;
  /** A fresh component id. */
  nextId: () => string;
  /** A fresh word. */
  word: () => string;
  /** How many groups of ops to write (an agent writes several, a person one). */
  groups: number;
}

type Group = (page: Page, input: PageOpsInput) => PatchOp[];

const surfaces = (page: Page) => page.sections as SurfaceSection[];

const headingsOf = (s: SurfaceSection): number[] =>
  (s.components ?? []).flatMap((c, i) => (c.component === "Heading" ? [i] : []));

const rootOf = (s: SurfaceSection): string[] => s.components?.[0]?.children ?? [];

const pickIn = <T>(list: readonly T[], rand: () => number): T | undefined =>
  list[Math.floor(rand() * list.length)];

const editText: Group = (page, { rand, word }) => {
  const i = Math.floor(rand() * page.sections.length);
  const s = surfaces(page)[i];
  const j = s ? pickIn(headingsOf(s), rand) : undefined;
  return j === undefined
    ? []
    : [{ op: "replace", path: `/sections/${i}/components/${j}/props/text`, value: word() }];
};

const addHeading: Group = (page, { rand, nextId, word }) => {
  const i = Math.floor(rand() * page.sections.length);
  const s = surfaces(page)[i];
  if (!s) return [];
  const id = nextId();
  const at = Math.floor(rand() * (rootOf(s).length + 1));
  return [
    {
      op: "add",
      path: `/sections/${i}/components/-`,
      value: { id, component: "Heading", props: { text: word(), level: 2 } },
    },
    { op: "add", path: `/sections/${i}/components/0/children/${at}`, value: id },
  ];
};

const removeHeading: Group = (page, { rand }) => {
  const i = Math.floor(rand() * page.sections.length);
  const s = surfaces(page)[i];
  const heads = s ? headingsOf(s) : [];
  const j = pickIn(heads, rand);
  if (!s || j === undefined || heads.length < 2) return [];
  const k = rootOf(s).indexOf(s.components[j]?.id as string);
  if (k === -1) return [];
  return [
    { op: "remove", path: `/sections/${i}/components/0/children/${k}` },
    { op: "remove", path: `/sections/${i}/components/${j}` },
  ];
};

const reorder: Group = (page, { rand }) => {
  const i = Math.floor(rand() * page.sections.length);
  const s = surfaces(page)[i];
  const n = s ? rootOf(s).length : 0;
  if (n < 2) return [];
  const from = Math.floor(rand() * n);
  const to = Math.floor(rand() * n);
  return from === to
    ? []
    : [
        {
          op: "move",
          from: `/sections/${i}/components/0/children/${from}`,
          path: `/sections/${i}/components/0/children/${to}`,
        },
      ];
};

const moveSection: Group = (page, { rand }) => {
  const n = page.sections.length;
  const from = Math.floor(rand() * n);
  const to = Math.floor(rand() * n);
  return n < 2 || from === to
    ? []
    : [{ op: "move", from: `/sections/${from}`, path: `/sections/${to}` }];
};

const title: Group = (_page, { word }) => [{ op: "replace", path: "/title", value: word() }];

const addOrRemoveSection: Group = (page, { rand, nextId, word }) => {
  const n = page.sections.length;
  if (n > 2 && rand() < 0.5) return [{ op: "remove", path: `/sections/${Math.floor(rand() * n)}` }];
  const id = `sec_new${nextId().padStart(4, "0")}`;
  return [
    {
      op: "add",
      path: `/sections/${Math.floor(rand() * (n + 1))}`,
      value: {
        id,
        kind: "surface",
        catalog: "blog@1",
        components: [
          { id: "root", component: "Stack", children: ["h0"] },
          { id: "h0", component: "Heading", props: { text: word(), level: 2 } },
        ],
      },
    },
  ];
};

/** Weighted: mostly text edits, some structure. */
const GROUPS: [number, Group][] = [
  [0.45, editText],
  [0.15, addHeading],
  [0.1, removeHeading],
  [0.12, reorder],
  [0.07, moveSection],
  [0.06, title],
  [0.05, addOrRemoveSection],
];

function group(page: Page, input: PageOpsInput): PatchOp[] {
  let roll = input.rand();
  for (const [weight, make] of GROUPS) {
    if (roll < weight) return make(page, input);
    roll -= weight;
  }
  return editText(page, input);
}

/** A batch of ops against `page`. */
export function pageOps(page: Page, input: PageOpsInput): PatchOp[] {
  const out: PatchOp[] = [];
  let scratch = page;
  for (let g = 0; g < input.groups; g++) {
    const ops = group(scratch, input);
    if (ops.length === 0) continue;
    scratch = applyPatch(scratch, ops);
    out.push(...ops);
  }
  return out;
}
