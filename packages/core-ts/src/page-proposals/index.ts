/** RFC-0058 §6's page proposals (phase C3): see `store.ts`. */
export { componentsOf, type PageComponent, type PageComponentKind } from "./components.ts";
export { type AcceptPlan, planAccept } from "./plan.ts";
export {
  type PageAcceptOptions,
  type PageAcceptResult,
  type PageProposalGraph,
  type PageProposalPreview,
  PageProposals,
} from "./store.ts";
export type {
  PageProposal,
  PageProposalLanding,
  PageProposalPatch,
  PageProposalStatus,
} from "./types.ts";
