import type { Migration } from "../src/migrate.ts";
import { migration0001Init } from "./0001_init.ts";
import { migration0002Auth } from "./0002_auth.ts";
import { migration0003Agent } from "./0003_agent.ts";
import { migration0004AuditActorName } from "./0004_audit_actor_name.ts";
import { migration0005AuthRateLimit } from "./0005_auth_rate_limit.ts";
import { migration0006Approvals } from "./0006_approvals.ts";
import { migration0007AuditMode } from "./0007_audit_mode.ts";
import { migration0008PolicyDetail } from "./0008_policy_detail.ts";
import { migration0009AuditElevation } from "./0009_audit_elevation.ts";
import { migration0010ApprovalResult } from "./0010_approval_result.ts";
import { migration0011OpGuards } from "./0011_op_guards.ts";
import { migration0012Roles } from "./0012_roles.ts";
import { migration0013Media } from "./0013_media.ts";
import { migration0014Analytics } from "./0014_analytics.ts";
import { migration0015AnalyticsPrivacySignal } from "./0015_analytics_privacy_signal.ts";
import { migration0016Comments } from "./0016_comments.ts";
import { migration0017Schedules } from "./0017_schedules.ts";
import { migration0018QueryIndexes } from "./0018_query_indexes.ts";
import { migration0019BodyProposals } from "./0019_body_proposals.ts";
import { migration0020Ai } from "./0020_ai.ts";
import { migration0021Search } from "./0021_search.ts";
import { migration0022SearchKinds } from "./0022_search_kinds.ts";
import { migration0023SearchUsage } from "./0023_search_usage.ts";
import { migration0024SearchQuota } from "./0024_search_quota.ts";
import { migration0025TranslationGroups } from "./0025_translation_groups.ts";
import { migration0026SearchCjk } from "./0026_search_cjk.ts";
import { migration0027MultiSite } from "./0027_multi_site.ts";
import { migration0028SiteMembers } from "./0028_site_members.ts";
import { migration0029EntryListValues } from "./0029_entry_list_values.ts";
import { migration0030RateLimits } from "./0030_rate_limits.ts";
import { migration0031Oauth } from "./0031_oauth.ts";
import { migration0032OauthClientKindIndex } from "./0032_oauth_client_kind_index.ts";
import { migration0033EntryRefs } from "./0033_entry_refs.ts";
import { migration0034EntryRefsState } from "./0034_entry_refs_state.ts";
import { migration0035AgentUploads } from "./0035_agent_uploads.ts";
import { migration0036Forms } from "./0036_forms.ts";
import { migration0037AuditLive } from "./0037_audit_live.ts";
import { migration0038SessionRuns } from "./0038_session_runs.ts";
import { migration0039LiveLandings } from "./0039_live_landings.ts";
import { migration0040PageProposals } from "./0040_page_proposals.ts";
import { migration0041NodeHistory } from "./0041_node_history.ts";
import { migration0042SnapshotColumns } from "./0042_snapshot_columns.ts";
import { migration0043SnapshotTrees } from "./0043_snapshot_trees.ts";
import { migration0044SnapshotHashBytes } from "./0044_snapshot_hash_bytes.ts";
import { migration0045ScheduleRunsParent } from "./0045_schedule_runs_parent.ts";
import { migration0046BucketBlobs } from "./0046_bucket_blobs.ts";
import { migration0047Gc } from "./0047_gc.ts";
import { migration0048AuditChannel } from "./0048_audit_channel.ts";
import { migration0049SnapshotInlineNodes } from "./0049_snapshot_inline_nodes.ts";
import { migration0050DropSnapshotBlobs } from "./0050_drop_snapshot_blobs.ts";
import { migration0051Passkeys } from "./0051_passkeys.ts";
import { migration0052GcMoves } from "./0052_gc_moves.ts";
import { migration0053SnapshotSquash } from "./0053_snapshot_squash.ts";
import { migration0054SiteDirty } from "./0054_site_dirty.ts";
import { migration0055SnapshotRecorder } from "./0055_snapshot_recorder.ts";
import { migration0056SiteImports } from "./0056_site_imports.ts";
import { migration0057ExportGrants } from "./0057_export_grants.ts";

/** All Cloudhal storage migrations, in order. */
export const migrations: readonly Migration[] = [
  migration0001Init,
  migration0002Auth,
  migration0003Agent,
  migration0004AuditActorName,
  migration0005AuthRateLimit,
  migration0006Approvals,
  migration0007AuditMode,
  migration0008PolicyDetail,
  migration0009AuditElevation,
  migration0010ApprovalResult,
  migration0011OpGuards,
  migration0012Roles,
  migration0013Media,
  migration0014Analytics,
  migration0015AnalyticsPrivacySignal,
  migration0016Comments,
  migration0017Schedules,
  migration0018QueryIndexes,
  migration0019BodyProposals,
  migration0020Ai,
  migration0021Search,
  migration0022SearchKinds,
  migration0023SearchUsage,
  migration0024SearchQuota,
  migration0025TranslationGroups,
  migration0026SearchCjk,
  migration0027MultiSite,
  migration0028SiteMembers,
  migration0029EntryListValues,
  migration0030RateLimits,
  migration0031Oauth,
  migration0032OauthClientKindIndex,
  migration0033EntryRefs,
  migration0034EntryRefsState,
  migration0035AgentUploads,
  migration0036Forms,
  migration0037AuditLive,
  migration0038SessionRuns,
  migration0039LiveLandings,
  migration0040PageProposals,
  migration0041NodeHistory,
  migration0042SnapshotColumns,
  migration0043SnapshotTrees,
  migration0044SnapshotHashBytes,
  migration0045ScheduleRunsParent,
  migration0046BucketBlobs,
  migration0047Gc,
  migration0048AuditChannel,
  migration0049SnapshotInlineNodes,
  migration0050DropSnapshotBlobs,
  migration0051Passkeys,
  migration0052GcMoves,
  migration0053SnapshotSquash,
  migration0054SiteDirty,
  migration0055SnapshotRecorder,
  migration0056SiteImports,
  migration0057ExportGrants,
];
