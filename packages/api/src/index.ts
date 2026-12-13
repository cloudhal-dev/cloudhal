// RFC-0008 §10.6: the scheduler's run-time re-check of release approvals, over this API's members
// and agent keys (`createScheduler({ …, checkApproval })`).
export { createReleaseApprovalCheck } from "@cloudhal/mcp-server/schedules";
export {
  type AiBinding,
  AiError,
  type AiEvent,
  type AiModelInfo,
  type AiRunRequest,
  type AiTransport,
  bindingTransport,
  parseAiStream,
  restTransport,
} from "./ai/client.ts";
export { AiStore, DEFAULT_AI_MODEL } from "./ai/store.ts";
export { type CloudhalApi, createApi } from "./app.ts";
export {
  BUILD_CHANGE_EVENT,
  BUILD_VIEWER_LIMIT,
  type BuildChange,
  type BuildHub,
  type BuildPageRef,
  BuildViewerLimitError,
  buildChange,
  buildFrame,
  changeOfFrame,
  createBuildHub,
  type LocalBuildHub,
  pageOfChange,
} from "./build.ts";
export {
  ALL_EVAL_BRIEFS,
  BUILD_EVAL_BRIEFS,
  BUILD_EVAL_MODELS,
  type BuildEvalBrief,
  type BuildEvalRun,
  type BuildEvalSummary,
  buildEvalTable,
  CAROUSEL_EVAL_BRIEFS,
  type JudgeCheckRow,
  judgeCheck,
  judgeCheckTable,
  runBuildEvalOnce,
  summariseBuildEval,
  TOOL_EVAL_BRIEFS,
} from "./build-eval.ts";
export type { ActorResolver, ApiDeps, FormsDeps } from "./context.ts";
export { EMAIL_MAX_LENGTH, isEmailAddress, isMailAddress } from "./email.ts";
export type { ApiErrorBody } from "./errors.ts";
export type {
  LiveHub,
  LiveJoin,
  LiveNodeKind,
  LiveRoomRef,
  LiveSender,
  LiveStream,
  LiveTarget,
} from "./live/hub.ts";
export { MailError, type MailMessage, type MailSender } from "./mail.ts";
// RFC-0058 B5: `cloudhal mcp`'s local mode (the token `cloudhal studio` writes; its headers).
export {
  LOCAL_MODE_HEADER,
  LOCAL_SCOPES_HEADER,
  LOCAL_TOKEN_HEADER,
  type McpLocalOptions,
} from "./mcp-local.ts";
export { oauthClientsPruneJob } from "./oauth-prune-job.ts";
export {
  isBlockedInPlayground,
  PLAYGROUND_ALLOW,
  PLAYGROUND_MAX_BODY_BYTES,
  PLAYGROUND_PRINCIPAL,
  PLAYGROUND_SCOPES,
  type PlaygroundBlock,
  type PlaygroundInfo,
  type PlaygroundOptions,
} from "./playground.ts";
export {
  SITE_BUILD_TOOL,
  type SiteBuildLast,
  type SiteBuildServed,
  type SiteBuildService,
  type SiteBuildStatus,
} from "./routes/site-build.ts";
export { releaseApprovalCheck, releaseRights } from "./schedules.ts";
// Studio's security headers and RFC-0060 §8's `tools=()` (admin Worker and `cloudhal studio`, #813).
export {
  STUDIO_SECURITY_HEADERS,
  STUDIO_TOOLS_POLICY,
  setStudioHeaders,
  withStudioToolsPolicy,
} from "./studio-headers.ts";
export { pruneExpiredVerifications, verificationPruneJob } from "./verification-prune-job.ts";
