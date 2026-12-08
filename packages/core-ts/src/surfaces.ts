/**
 * Generative UI surfaces (RFC-0020): the catalog a surface may use, the checks the store and the
 * build pipeline run on it, bindings and named functions, deterministic repairs, RFC 6902 patches
 * and the model prompt generated from the catalog. Data only, no `eval`: Worker-safe.
 */

export * from "./form-notices.ts";
export { ageOn, daysBetween, parseDay } from "./surfaces/bindings/dates.ts";
export { isSurfaceEmail, SURFACE_EMAIL_MAX } from "./surfaces/bindings/email.ts";
export { calculateExpression } from "./surfaces/bindings/functions.ts";
export { evaluateCondition, resolveProps, resolveValue } from "./surfaces/bindings/resolve.ts";
export {
  type CallValue,
  checkCondition,
  countCalls,
  getPointer,
  isCallValue,
  isPathValue,
  type PathValue,
  pointerSegments,
  type ResolveContext,
  SURFACE_FUNCTIONS,
  type SurfaceFunction,
} from "./surfaces/bindings/values.ts";
export {
  type BodySurface,
  bodySurfaces,
  checkBodySurfaces,
  isInteractive,
  parseSurfaceFence,
} from "./surfaces/body.ts";
export {
  ALIASES,
  type AliasEntry,
  type AliasPropMove,
  aliasOf,
  moveAliasProps,
  SUGGESTED,
  whyOf,
} from "./surfaces/catalog/aliases.ts";
export {
  type Catalog,
  type CatalogEntry,
  type CatalogOptions,
  createCatalog,
  PRIMITIVES,
} from "./surfaces/catalog/index.ts";
export {
  JOB_TITLES,
  JOBS,
  type Job,
  NEED_MAX,
  type PrimitiveDocs,
  type PrimitiveIntent,
  TOPIC_IDS,
  type TopicId,
} from "./surfaces/catalog/intent.ts";
export {
  type ArrivedManifest,
  buildCatalogManifest,
  type CatalogManifest,
  type CatalogManifestBlock,
  type CatalogManifestInput,
  catalogManifestHash,
  manifestBlock,
  manifestBlockTypes,
} from "./surfaces/catalog/manifest.ts";
export { namesIn } from "./surfaces/catalog/names-in.ts";
export {
  legacyOnlyClasses,
  overrideSlots,
  primitiveSpec,
} from "./surfaces/catalog/override-slots.ts";
export {
  AMBIENT_KINDS,
  PARTICLE_PRESETS,
  type PrimitiveType,
  SURFACE_ACTIONS,
  SURFACE_STYLES,
  TONE_SURFACE,
} from "./surfaces/catalog/props.ts";
export {
  CATALOG_MIGRATIONS,
  type CatalogMigrations,
  REMOVED,
  RENAMED_PROPS,
  type RemovedEntry,
  type RenamedProp,
  removedEntry,
  type StoredProps,
} from "./surfaces/catalog/removed.ts";
export {
  definePrimitive,
  type MarkupVersion,
  type PartIds,
  type PartSpec,
  type Position,
  type PresenceState,
  type PrimitiveSpec,
  type Traits,
} from "./surfaces/catalog/spec.ts";
export {
  AUTOCOMPLETE_TOKENS,
  RESERVED_FIELD_NAMES,
} from "./surfaces/catalog/specs/field-props.ts";
export { FORM_PURPOSES } from "./surfaces/catalog/specs/form.ts";
export { SPECS } from "./surfaces/catalog/specs/index.ts";
export {
  CATALOG_BASELINE,
  CATALOG_SUPPORTED,
  CATALOG_UNCONFIRMED,
  type CatalogAsk,
  type CatalogHolder,
  type CatalogSupport,
  catalogOfSite,
  keptWhenUnconfirmed,
  type SiteCatalog,
  type SiteCatalogAnswer,
  siteCatalogOf,
} from "./surfaces/catalog/support.ts";
export {
  FORM_CONTROLS,
  INPUT_COMPONENTS,
  INPUT_MODEL,
  OVERLAY_COMPONENTS,
} from "./surfaces/catalog/traits.ts";
export {
  BUILT_IN_BLOCK_META,
  CATALOG_VERSION,
  type CatalogEntryMeta,
  catalogEntryMeta,
  catalogMajor,
  catalogTiers,
  compareCatalogVersions,
  PRIMITIVE_META,
  parseCatalogVersion,
  type Stability,
  UNSTAMPED_VERSION,
} from "./surfaces/catalog/version.ts";
// RFC-0053 §1: the reader-form text rules (stage B's form checks use them).
export {
  FORM_DENY_LIST_VERSION,
  FORM_DENY_STEMS,
  FORM_DENY_WORDS,
  formSensitiveWord,
} from "./surfaces/checks/form-deny-list.ts";
export { FORM_LAYOUT, MAX_FORM_FIELDS } from "./surfaces/checks/forms.ts";
export { checkPageSurfaces, checkSurface, type SurfaceCheck } from "./surfaces/checks/index.ts";
export {
  CATALOG_DOCS_DIR,
  COMPONENTS_MD,
  catalogDocFiles,
  catalogLlmsTxt,
  componentDoc,
  componentsByIntent,
  specsByJob,
} from "./surfaces/docs/index.ts";
export {
  componentSectionDrop,
  DROP_ISSUES,
  DROP_REASONS,
  type Dropped,
  type DropReason,
  directiveDrop,
  directiveDropId,
  fenceDrop,
  fenceDropId,
  markdownDrops,
  missingReason,
  type SurfaceDropIndex,
  surfaceDropIndex,
  surfaceDrops,
} from "./surfaces/drops.ts";
export { formMembers, formModeIds } from "./surfaces/form-mode.ts";
export {
  changedForms,
  type FormField,
  type FormInfo,
  type FormSource,
  nodeForms,
  surfaceForms,
} from "./surfaces/form-signature.ts";
// RFC-0056 §3: a published Form as a WebMCP tool (names, descriptions, the autosubmit rule).
export {
  AUTOSUBMIT_PURPOSES,
  clipTool,
  formAutoSubmits,
  formToolDescription,
  formToolNames,
  formToolParam,
  isPersonalField,
  PERSONAL_AUTOCOMPLETE,
  TOOL_BUDGETS,
  type ToolField,
  toolText,
} from "./surfaces/form-tools.ts";
export {
  closestComponents,
  type IssueReason,
  NEEDS_PERSON_ACTIONS,
  type NeedsPerson,
  type NeedsPersonCode,
  needsPerson,
  rankAlternatives,
} from "./surfaces/messages.ts";
export {
  catalogVersionOf,
  type Migrated,
  type MigratedUse,
  migrateDirective,
  migrateSurface,
  migrateUse,
} from "./surfaces/migrate.ts";
export {
  MOTION_HOVERS,
  MOTION_LOOPS,
  MOTION_REVEALS,
  MOTION_SCROLLS,
  MOTION_SPEEDS,
  MOTION_STAGGER,
  repairMotion,
  surfaceLoops,
  usesMotion,
} from "./surfaces/motion.ts";
export { applyPatch, PatchError, type PatchOp } from "./surfaces/patch/json-patch.ts";
export {
  type PagePatchResult,
  type PatchIssue,
  type PatchOptions,
  type PatchResult,
  patchPage,
  SurfacePatchError,
} from "./surfaces/patch/page.ts";
export {
  type CatalogPromptOptions,
  type CatalogPromptResult,
  catalogPrompt,
  catalogPromptFor,
  describeProp,
  entryChunk,
  estimateTokens,
  indexLine,
  PROMPT_CAPS,
  PROMPT_TOPICS,
  type PromptDetail,
  topicText,
  utf8Length,
} from "./surfaces/prompt/index.ts";
export { nearestComponent, repairComponent, repairValue } from "./surfaces/repair.ts";
export { SURFACE_LIMITS } from "./surfaces/shared.ts";
