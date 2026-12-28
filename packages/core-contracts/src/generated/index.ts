/* eslint-disable */
/* biome-ignore-all lint: generated */
/**
 * GENERATED FILE — DO NOT EDIT.
 * Source: packages/core-contracts/schemas/*.schema.json  (run `pnpm gen`)
 */

export type { SchemaVersion, Id, Slug, Revision, Timestamp, Project, Metadata } from "./project.ts";
export type { Locale, FieldDefinition, FieldKey, SubFieldDefinition, StructuredDataSource, EntryValueProperty, SiteValueProperty, ReferenceValueProperty, Section, BodyProfile, ActorKind, BodyBlocks, SurfaceComponentId, Path, CatalogVersion, Section1, TimeZone, Site, Domain, Localization, CollectionSettings, CollectionLabel, TextField, FieldLabels, FieldLabel, FieldMigration, RichTextField, NumberField, BooleanField, DateField, DateTimeField, UrlField, ImageField, SelectField, FieldOption, ReferenceField, FieldCondition, RepeaterField, TextSubField, RichTextSubField, NumberSubField, BooleanSubField, DateSubField, UrlSubField, ImageSubField, SelectSubField, ReferenceSubField, CollectionExpiry, StructuredDataPreset, FieldValueSource, EntryValueSource, SiteValueSource, ConstantValueSource, ReferenceValueSource, ThemeRef, Design, Brand, ImageRef, SocialLink, Chrome, ChromeHeader, HeaderAction, ChromeFooter, FooterColumn, HeroSection, Link, RichTextSection, BodyBlock, Actor, ImageSection, ContentListSection, FieldOrder, ComponentSection, SurfaceSection, SurfaceComponent, Announcement, Consent, FormsSettings, FormNotice, AgentsSettings, HistorySettings, HistorySquash, AgentsSettings1, FormsSettings1, HistorySettings1 } from "./site.ts";
export type { PublishStatus, TranslationMethod, MotionLevel, Page, Seo, Availability, Translation } from "./page.ts";
export type { ContentEntry, Body, TermAssignment, Correction } from "./content-entry.ts";
export type { Snapshot, SnapshotReason, SnapshotLabel, SnapshotV1, NodeRef, ChangeSummary, SnapshotV2, RefTree } from "./snapshot.ts";
export type { SkillManifest } from "./skill-manifest.ts";
export type { Taxonomy, TaxonomyLabel, TaxonomyArchive } from "./taxonomy.ts";
export type { Term, TermLabel } from "./term.ts";
export type { Redirect, RedirectSource } from "./redirect.ts";
export type { AssetStorage, AssetLicense, HttpsUrl, AssetSource, Sha256, Asset, BlobStorage, ExternalStorage, AssetImage, SpdxLicense, UrlLicense, UploadSource, FetchSource, ImportSource, LinkSource } from "./asset.ts";
export type { MenuItem, MenuDisplay, Menu, PageMenuItem, MenuLabels, EntryMenuItem, TermMenuItem, CollectionMenuItem, UrlMenuItem, GroupMenuItem } from "./menu.ts";
export type { AnalyticsEvent, AnalyticsNodeKind, AnalyticsHostname, AnalyticsChannel, AnalyticsCountry, AnalyticsDevice, AnalyticsBrowser, AnalyticsOs, AnalyticsVisitorHash, AnalyticsNavType, AnalyticsSampleOneIn, AnalyticsRequestPath, AnalyticsCrawlerName, AnalyticsPageviewEvent, AnalyticsVitalsEvent, AnalyticsRenderEvent } from "./analytics-event.ts";
export type { AnalyticsBeacon, BeaconPath, BeaconUtm, BeaconMillis, AnalyticsPageviewBeacon, AnalyticsVitalsBeacon } from "./analytics-beacon.ts";
export type { CommentId, CommentAuthor, CommentDisplayName, CommentStatus, Comment, CommentOrigin, GuestCommentAuthor, ReaderCommentAuthor, StaffCommentAuthor, ErasedCommentAuthor, CommentBody, CommentLabel, CommentModeration } from "./comment.ts";
export type { CommentSubmission, SubmissionChallenge, SubmissionSolution, SubmissionTurnstileToken, SubmissionHoneypot, SubmissionCommentId, CommentPostSubmission, CommentReportSubmission } from "./comment-submission.ts";
export type { ReleaseId, ReleaseItem, ReleaseNodeKind, ReleaseWhen, LocalDateTime, ReleaseState, ReleaseHash, ReleaseApproval, ReleaseOutcome, Release, ReleaseSetItem, ReleaseNodeVersion, ReleaseRemoveItem, ReleaseAt, ReleaseOnApproval, ReleasePersonApproval, ReleasePerson, ReleaseAutoApproval, ReleasePublishedOutcome, ReleaseConflictOutcome, ReleaseConflict, ReleaseFailedOutcome, ReleaseMissedOutcome, ReleaseExpiredOutcome, ReleaseCanceledOutcome } from "./release.ts";
export type { AutomationId, AutomationJob, AutomationRule, AutomationState, Automation, BuiltinAutomationJob, AgentTaskAutomationJob, AutomationBudget, AutomationRecurrence, AutomationOwner } from "./automation.ts";
export type { ScheduleRunId, ScheduleRunSubject, ScheduleRunState, ScheduleRun, ReleaseRunSubject, AutomationRunSubject, SessionRunSubject, ScheduleRunWindow, ScheduleRunUsage, ScheduleRunTaint, ScheduleRunError } from "./schedule-run.ts";
export type { Glossary, GlossaryEntry } from "./glossary.ts";
export type { ReleaseManifest, WorkerArtifact, BindingTemplate } from "./release-manifest.ts";
export type { ReleaseStatement, StatementAsset } from "./release-statement.ts";
export type { ReleaseKeys, ListedKey } from "./release-keys.ts";
export type { ReleaseYankList } from "./release-yank-list.ts";
export type { OwnershipManifest } from "./ownership-manifest.ts";
export type { CatalogManifest, CatalogManifestBlock, CatalogText } from "./catalog-manifest.ts";
export type { FormSubmissionId, FormValue, FieldName, FormLabel, FormSubmission, FormRef, FormTextValue, FormPersonalValue, FormNumberValue, FormDateValue, FormChoicesValue, FormFlagValue, FormConsent } from "./form-submission.ts";
export type { LiveFrame, LiveSeq, LiveVersion, LiveNodeKind, LiveActivity, LiveBlockId, LiveClaimId, LiveIntent, LiveWorkItemId, LiveBodyVersion, LiveBodyTypeName, LiveDowngradeReason, LiveRunId, LiveFieldPath, LiveValueHash, LivePatchOp, LivePointer, LiveClientId, LiveBatchId, LiveBodyStep, LiveCode, LiveWriteVia, LiveHelloFrame, LivePresenceFrame, LiveLocator, LiveViewport, LiveWelcomeFrame, LivePresence, LiveActor, LiveClaim, LiveWorkItem, LiveWelcomeBody, LiveBodyDoc, LiveBodyAttrs, LiveBodyNode, LiveBodyMark, LivePresenceDeltaFrame, LivePresenceKey, LiveNoticeFrame, LiveBuildFrame, LiveClaimFrame, LiveReleaseFrame, LiveTakeoverFrame, LiveStopFrame, LiveFieldSetFrame, LivePatchFrame, LivePatchAdd, LivePatchRemove, LivePatchReplace, LivePatchMove, LivePatchCopy, LivePatchTest, LiveStepsFrame, LiveBodyReplaceStep, LiveBodySlice, LiveBodyReplaceAroundStep, LiveBodyAddMarkStep, LiveBodyRemoveMarkStep, LiveBodyAddNodeMarkStep, LiveBodyRemoveNodeMarkStep, LiveBodyAttrStep, LiveBodyDocAttrStep, LiveClaimDeltaFrame, LiveWorkDeltaFrame, LiveDigestFrame, LiveRejectedFrame, LiveIssue, LiveFieldDeltaFrame, LiveFieldChange, LivePagePatchedFrame, LiveChangedFrame, LiveAcceptedFrame, LiveBodyStepsFrame, LiveNotice, LiveNotices, LivePreemptedNotice, LiveClaimGrantedNotice, LiveSlowDownNotice, LiveDowngradedNotice, LiveRunStoppedNotice, LiveTakenOverNotice, LiveClaimExpiredNotice, LiveSaveRefusedNotice, LiveFieldMovedNotice, LiveMergedLiveNotice, LiveRecoverySavedNotice, LiveProposalFiledNotice, AuditChannel } from "./live-frame.ts";
