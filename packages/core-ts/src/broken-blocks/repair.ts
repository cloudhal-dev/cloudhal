/**
 * RFC-0051 §4–§5: the repair `repair_blocks` writes for one surface or component section that
 * drops something. Pure; the caller writes the result through the store's writers.
 *
 * 1. `migrateSurface` from the section's stamp (the read-time migrations, made explicit).
 * 2. The deterministic repairs of RFC-0020 §6 (`repairComponent`) on the components that drop
 *    (every component when the surface does not hold together): child lists, motion, unknown
 *    props deleted (each deletion reported), required settings filled from the type's example.
 *    Only components whose name the site's catalog has are repaired: a name is never guessed
 *    (an unknown or removed one moves only by a migration or `cloudhal blocks rename`).
 * 3. The drops are judged again. The repair counts only when it fixes at least one of them;
 *    `fixed` names those, `left` the drops still there.
 */
import type { ComponentSection, SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import {
  componentSectionDrop,
  type Dropped,
  surfaceDropIndex,
  surfaceDrops,
} from "../surfaces/drops.ts";
import { catalogVersionOf, migrateSurface } from "../surfaces/migrate.ts";
import { repairComponent } from "../surfaces/repair.ts";
import type { Judge } from "./judge.ts";

export interface SectionRepair<T> {
  /** The repaired section (migrated; its stamp is the store's to set). */
  readonly section: T;
  /** What changed, as `<id>: …` lines. */
  readonly notes: readonly string[];
  /** The drop ids (`Dropped.id`) the repair fixes. */
  readonly fixed: ReadonlySet<string>;
  /** The drops still there after it. */
  readonly left: readonly Dropped[];
}

const ids = (drops: readonly Dropped[]) => new Set(drops.map((d) => d.id));

function repairComponentSection(
  stored: ComponentSection,
  where: string,
  judge: Judge,
): SectionRepair<ComponentSection> | undefined {
  const { catalog, tables } = judge;
  const before = componentSectionDrop(stored, catalog.blocks, where, tables);
  if (before?.reason !== "props") return undefined;
  const migrated = migrateSurface(stored, catalogVersionOf(stored), tables);
  const s = migrated.section;
  if (!catalog.get(s.type)) return undefined;
  const r = repairComponent({ id: s.id, component: s.type, props: s.props ?? {} }, catalog, tables);
  if (r.component.component !== s.type) return undefined;
  const section: ComponentSection = { ...s, props: (r.component.props ?? {}) as typeof s.props };
  const after = componentSectionDrop(section, catalog.blocks, where, tables);
  if (after) return undefined;
  return { section, notes: [...migrated.notes, ...r.notes], fixed: new Set([before.id]), left: [] };
}

function repairSurfaceSection(
  stored: SurfaceSection,
  where: string,
  judge: Judge,
): SectionRepair<SurfaceSection> | undefined {
  const { catalog, tables } = judge;
  const before = surfaceDrops(stored, catalog, where, tables);
  if (before.length === 0) return undefined;
  const migrated = migrateSurface(stored, catalogVersionOf(stored), tables);
  const index = surfaceDropIndex(migrated.section, catalog, where, { tables });
  const notes = [...migrated.notes];
  const touch = (c: SurfaceComponent) =>
    catalog.get(c.component) !== undefined &&
    (index.structure !== undefined || index.byId.has(c.id));
  const components = migrated.section.components.map((c) => {
    if (!touch(c)) return c;
    const r = repairComponent(c, catalog, tables);
    if (r.component.component !== c.component) return c;
    notes.push(...r.notes);
    return r.component;
  });
  const section = { ...migrated.section, components } as SurfaceSection;
  const left = surfaceDrops(section, catalog, where, tables);
  const still = ids(left);
  const fixed = new Set([...ids(before)].filter((id) => !still.has(id)));
  if (fixed.size === 0) return undefined;
  return { section, notes, fixed, left };
}

/** The repair of one section that drops something, when it fixes any of its drops. */
export function repairSection<T extends SurfaceSection | ComponentSection>(
  stored: T,
  where: string,
  judge: Judge,
): SectionRepair<T> | undefined {
  return (
    stored.kind === "component"
      ? repairComponentSection(stored, where, judge)
      : repairSurfaceSection(stored as SurfaceSection, where, judge)
  ) as SectionRepair<T> | undefined;
}
