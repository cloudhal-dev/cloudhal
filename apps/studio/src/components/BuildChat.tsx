/**
 * Studio's Build chat (RFC-0020 §6, phase 20c): a person describes the page; the site's model
 * changes the draft step by step while the Build view's preview and activity follow along. A part
 * picked in the preview (`scope`) aims the next briefs at it until it is cleared. The transcript is
 * this browser's only: the draft and its snapshot are what last.
 */
import {
  Badge,
  Banner,
  type BuildChatItem,
  BuildChatLog,
  Button,
  InputArea,
  LinkButton,
  SectionCard,
  SectionEmpty,
  SkeletonLine,
  Text,
} from "@cloudhal/ui";
import {
  CloudArrowUp,
  GearSix,
  Sparkle,
  StopCircle,
  Target,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { listOf, type TFunction, useT } from "../i18n/index.tsx";
import { api, errorCode } from "../lib/api.ts";
import { usePlayground } from "./usePlayground.ts";

/**
 * The model Build recommends (RFC-0020 open question 7): it finished every brief of the Build
 * model eval on Workers AI (2026-10-15). The site keeps its own choice; Build chat suggests this one.
 */
export const BUILD_RECOMMENDED_MODEL = "@cf/openai/gpt-oss-120b";

/** A part of the page picked in the preview, with the words that name it. */
export interface BuildScope {
  sectionId: string;
  componentId?: string | undefined;
  label: string;
}

const ERRORS = new Set([
  "ai_budget",
  "ai_busy",
  "ai_off",
  "ai_model_unavailable",
  "ai_rate_limited",
  "ai_unavailable",
  "ai_failed",
]);

/** `render_page`'s check ids (RFC-0021 §4), named in the chat in the person's language. */
const RENDER_CHECKS = [
  "overflow-x",
  "img-alt",
  "img-broken",
  "heading-order",
  "contrast",
  "empty-section",
  "tap-target",
  "long-line",
  "input-label",
  "chart-empty",
] as const;

/** What Build chat says after looking at its render: the failed checks by name, or all clean. */
function lookedText(t: TFunction<"build">, failed: readonly string[]): string {
  if (failed.length === 0) return t("build.chat.lookedClean");
  const name = (id: string) =>
    (RENDER_CHECKS as readonly string[]).includes(id)
      ? t(`build.chat.checks.${id as (typeof RENDER_CHECKS)[number]}`)
      : id;
  return t("build.chat.lookedIssues", { checks: listOf(failed.map(name)) });
}

/** What Build chat says when a turn ends: nothing changed, steps done, or some refused. */
function doneText(t: TFunction<"build">, e: { steps: number; refused: number }): string {
  if (e.steps === 0) return t("build.chat.nothing");
  return e.refused > 0
    ? t("build.chat.doneRefused", { steps: e.steps, refused: e.refused })
    : t("build.chat.done", { steps: e.steps });
}

const NEEDS_PERSON = ["catalog_unsupported", "omitted_by_theme", "forms_off", "captions_missing"];

/** RFC-0054 §5: a refusal only a person can fix, in their language (an unknown code as sent). */
function needsPersonText(t: TFunction<"build">, code: string): string {
  return NEEDS_PERSON.includes(code) ? t(`build.chat.needsPerson.${code as "forms_off"}`) : code;
}

/** A docs line's name as shown: a topic without its `topic:` prefix (RFC-0054 §3). */
const docName = (n: string) => (n.startsWith("topic:") ? n.slice(6) : n);

export function BuildChat({
  siteId,
  pageId,
  scope,
  onClearScope,
}: {
  siteId: string;
  pageId: string;
  scope?: BuildScope | undefined;
  onClearScope?: () => void;
}) {
  const t = useT("build");
  const settings = useQuery({
    queryKey: ["ai-settings", siteId],
    queryFn: () => api.ai.settings(siteId),
  });
  const [items, setItems] = useState<BuildChatItem[]>([]);
  const [message, setMessage] = useState("");
  const [running, setRunning] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const seq = useRef(0);
  const nextId = () => `${Date.now()}-${++seq.current}`;
  const errorText = (code: string | undefined) =>
    t(
      `build.chat.errors.${code && ERRORS.has(code) ? code : "ai_failed"}` as "build.chat.errors.ai_failed",
    );

  /** Replaces the live progress line (there is at most one, at the end). */
  const progress = (text: string | undefined) =>
    setItems((list) => {
      const rest = list.filter((i) => i.role !== "progress");
      return text ? [...rest, { id: "progress", role: "progress", text }] : rest;
    });
  const add = (item: Omit<BuildChatItem, "id">) =>
    setItems((list) => [...list.filter((i) => i.role !== "progress"), { id: nextId(), ...item }]);

  const send = async () => {
    const brief = message.trim();
    if (!brief || running) return;
    setMessage("");
    setRunning(true);
    add({ role: "person", text: brief });
    progress(t("build.chat.thinking"));
    const controller = new AbortController();
    abort.current = controller;
    const repairs: string[] = [];
    let looked = false;
    let unlinked = false;
    try {
      const target = scope
        ? {
            sectionId: scope.sectionId,
            ...(scope.componentId ? { componentId: scope.componentId } : {}),
          }
        : undefined;
      for await (const e of api.ai.build(siteId, pageId, brief, controller.signal, target)) {
        if (e.type === "say") {
          add({ role: "model", text: e.text });
          progress(t("build.chat.thinking"));
        } else if (e.type === "writing")
          progress(t("build.chat.writing", { components: listOf(e.components) }));
        else if (e.type === "docs")
          progress(t("build.chat.reading", { names: listOf(e.names.map(docName)) }));
        else if (e.type === "look") {
          looked = true;
          add({ role: "result", text: lookedText(t, e.failed) });
        } else if (e.type === "unlinked") unlinked = true;
        else if (e.type === "round" && e.round > 1) {
          progress(
            t(
              looked
                ? "build.chat.improving"
                : unlinked
                  ? "build.chat.linking"
                  : "build.chat.fixing",
            ),
          );
          unlinked = false;
        } else if (e.type === "step" && e.ok) repairs.push(...e.repairs);
        else if (e.type === "needsPerson")
          for (const n of e.needs) add({ role: "error", text: needsPersonText(t, n.code) });
        else if (e.type === "done")
          add({
            role: "result",
            text: doneText(t, e),
            ...(repairs.length ? { details: repairs } : {}),
          });
        else if (e.type === "error") add({ role: "error", text: errorText(e.code) });
      }
    } catch (e) {
      if (controller.signal.aborted) add({ role: "error", text: t("build.chat.stopped") });
      else add({ role: "error", text: errorText(errorCode(e)) });
    } finally {
      progress(undefined);
      setRunning(false);
      abort.current = null;
    }
  };

  // RFC-0036 §5: a playground has no AI by design; say so, not that the deployment is broken.
  const playground = usePlayground();
  const ai = settings.data;
  const reachable = ai !== undefined && ai.transport !== "none";
  const on = reachable && ai.settings.enabled;
  return (
    <SectionCard
      title={t("build.chat.title")}
      icon={<Sparkle />}
      description={on ? t("build.chat.description") : undefined}
    >
      {playground || !on ? (
        <BuildChatOff
          siteId={siteId}
          deployUrl={playground?.deployUrl}
          reachable={reachable}
          pending={settings.isPending}
        />
      ) : (
        <div className="grid gap-6">
          {ai.settings.model !== BUILD_RECOMMENDED_MODEL && (
            <Text variant="secondary" size="sm" data-testid="build-model-hint">
              {t("build.chat.modelHint", { model: BUILD_RECOMMENDED_MODEL })}
            </Text>
          )}
          {items.length > 0 && <BuildChatLog items={items} label={t("build.chat.label")} />}
          {settings.error && (
            <Banner
              variant="error"
              icon={<WarningCircle weight="fill" />}
              title={errorText(undefined)}
            />
          )}
          <div className="grid gap-3">
            {scope && (
              <div className="flex items-center gap-2" data-testid="build-scope">
                <Badge variant="info" icon={<Target />}>
                  {t("build.chat.scope", { part: scope.label })}
                </Badge>
                <Button
                  variant="ghost"
                  size="sm"
                  shape="square"
                  icon={<X />}
                  aria-label={t("build.chat.clearScope")}
                  disabled={running}
                  onClick={onClearScope}
                />
              </div>
            )}
            <InputArea
              className="w-full"
              label={t("build.chat.brief")}
              placeholder={t("build.chat.placeholder")}
              value={message}
              maxLength={2000}
              onValueChange={setMessage}
              disabled={running}
              data-testid="build-brief"
            />
            <div className="flex justify-end gap-2">
              {running ? (
                <Button
                  variant="secondary"
                  icon={<StopCircle />}
                  onClick={() => abort.current?.abort()}
                >
                  {t("build.chat.stop")}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  icon={<Sparkle />}
                  disabled={!message.trim()}
                  onClick={() => void send()}
                  data-testid="build-send"
                >
                  {t("build.chat.send")}
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </SectionCard>
  );
}

/**
 * Build chat while it cannot run: loading, a playground (RFC-0036 §5 leaves AI out), a deployment
 * that cannot reach Workers AI, or AI turned off for the site.
 */
function BuildChatOff({
  siteId,
  deployUrl,
  reachable,
  pending,
}: {
  siteId: string;
  deployUrl: string | undefined;
  reachable: boolean;
  pending: boolean;
}) {
  const t = useT("build");
  if (deployUrl !== undefined)
    return (
      <SectionEmpty
        icon={<Sparkle size={32} className="text-kumo-inactive" />}
        title={t("playground.unavailableTitle")}
        description={t("build.chat.playgroundHint")}
        contents={
          <LinkButton href={deployUrl} external variant="primary" icon={CloudArrowUp}>
            {t("playground.deploy")}
          </LinkButton>
        }
      />
    );
  if (pending)
    return (
      <div className="grid gap-3">
        <SkeletonLine minWidth={50} maxWidth={80} />
        <SkeletonLine minWidth={30} maxWidth={60} />
      </div>
    );
  return (
    <SectionEmpty
      icon={<Sparkle size={32} className="text-kumo-inactive" />}
      title={reachable ? t("build.chat.off") : t("build.chat.unavailable")}
      description={reachable ? t("build.chat.offHint") : t("build.chat.unavailableHint")}
      contents={
        reachable ? (
          <LinkButton href={`/sites/${siteId}/settings`} variant="secondary" icon={GearSix}>
            {t("build.chat.settings")}
          </LinkButton>
        ) : undefined
      }
    />
  );
}
