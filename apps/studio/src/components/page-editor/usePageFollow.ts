/**
 * Follow in the page editor (RFC-0058 §8, phase E3): pressing an agent's presence chip goes to
 * where it works on the page, one scroll per press. `lib/live-follow-page.ts` picks the target;
 * this hook watches every section's body editor (through `sectionsRef`, set on the section list),
 * and then:
 * - a block: hands that section's editor alone a `reveal` request with a new `nonce`
 *   (`revealFor(sectionId)` is `undefined` for every other section);
 * - a section: scrolls its `[data-live-pointer="/sections/N"]` wrapper into view and moves focus to
 *   the section card's heading;
 * - a field: scrolls to its `[data-live-field]` (`seo` to the first SEO field).
 * It words where it went for the header's polite live region. On from the `presence` level, as in
 * the article editor (E2, `useFollow`); at `off` there is no room, so nothing.
 */
import type { Section } from "@cloudhal/core-contracts";
import type { RevealRequest } from "@cloudhal/ui/editor";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { liveAtLeast } from "../../lib/api/live.ts";
import type { EditorShape } from "../../lib/live-follow.ts";
import {
  type PageFollowInput,
  type PageFollowTarget,
  pageFollowTarget,
} from "../../lib/live-follow-page.ts";
import type { LiveRoomState } from "../../lib/use-live.ts";
import { editorShape, type FollowChips, fieldElement, scrollToField } from "../live/useFollow.ts";
import { type FollowState, type PresenceT, usePresenceWords } from "../live/usePresenceWords.ts";

export interface PageFollow extends FollowChips {
  target: (actorId: string) => PageFollowTarget | undefined;
  /** The reveal request for section `sectionId`'s editor: only the section followed last has one. */
  revealFor: (sectionId: string) => RevealRequest | undefined;
  /** Set on the section list: the editors inside its section wrappers are watched. */
  sectionsRef: (el: HTMLElement | null) => void;
}

const WRAPPER = /^\/sections\/(\d{1,4})$/;

/** Each section wrapper's body editor under `root`, by section index. */
export function sectionShapes(root: ParentNode): (EditorShape | undefined)[] {
  const out: (EditorShape | undefined)[] = [];
  for (const el of root.querySelectorAll("[data-live-pointer]")) {
    const n = WRAPPER.exec(el.getAttribute("data-live-pointer") ?? "");
    if (n) out[Number(n[1])] = editorShape(el);
  }
  return out;
}

/** The page's element for field `name`: `seo` is the SEO card's first field. */
export function pageFieldElement(root: ParentNode, name: string): HTMLElement | undefined {
  const exact = fieldElement(root, name);
  if (exact || name !== "seo") return exact;
  const first = root.querySelector('[data-live-field^="seo."]');
  return first instanceof HTMLElement ? first : undefined;
}

/**
 * Moves focus to the heading of the section card `el` is in (or is), without a second scroll.
 * "Changed since your last visit" (E6) goes to a section the same way.
 */
export function focusSectionHeading(el: HTMLElement): void {
  // A section's `SectionCard` is labelled by its heading.
  const card = el.matches("[aria-labelledby]") ? el : el.closest("[aria-labelledby]");
  const heading = card?.querySelector("h2, h3");
  if (!(heading instanceof HTMLElement)) return;
  if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
  heading.focus({ preventScroll: true });
}

/** Scrolls section `n` into view and moves focus to its card's heading. */
function goToSection(n: number): void {
  const wrapper = document.querySelector(`[data-live-pointer="/sections/${n}"]`);
  if (!(wrapper instanceof HTMLElement)) return;
  scrollToField(wrapper);
  focusSectionHeading(wrapper);
}

const sameShapes = (a: readonly unknown[], b: readonly unknown[]) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Watches the section editors under the element `sectionsRef` is set on. */
function useSectionShapes(): [(EditorShape | undefined)[], (el: HTMLElement | null) => void] {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [shapes, setShapes] = useState<(EditorShape | undefined)[]>([]);
  useEffect(() => {
    if (!root || typeof MutationObserver !== "function") return;
    const read = () => {
      const next = sectionShapes(root);
      setShapes((prev) => (sameShapes(prev, next) ? prev : next));
    };
    read();
    // Blocks and sections come and go with childList; a mode switch is `data-mode`.
    const observer = new MutationObserver(read);
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-mode", "data-live-pointer"],
    });
    return () => {
      observer.disconnect();
      setShapes([]);
    };
  }, [root]);
  return [shapes, setRoot];
}

/** What the live region says for a target. */
function saidFor(t: PresenceT, to: PageFollowTarget, name: string): string {
  if (to.kind === "block") return t("presence.follow.toBlock", { name });
  if (to.kind === "section") return t("presence.follow.toSection", { name, n: to.section + 1 });
  return t("presence.follow.toField", { name, field: to.field });
}

export function usePageFollow(o: {
  room: Pick<LiveRoomState, "presence" | "claims" | "level">;
  /** The page's sections as drawn (the draft). */
  sections: readonly Section[] | undefined;
}): PageFollow {
  const { t } = usePresenceWords();
  const [shapes, sectionsRef] = useSectionShapes();
  const [reveal, setReveal] = useState<{ sectionId: string; request: RevealRequest }>();
  const [announcement, setAnnouncement] = useState<PageFollow["announcement"]>();
  const nonce = useRef(0);
  const on = liveAtLeast(o.room.level, "presence");
  const { presence, claims } = o.room;
  const input = useMemo(
    (): PageFollowInput => ({
      presence,
      claims,
      sections: o.sections ?? [],
      editor: (i) => shapes[i],
      hasField: (name) =>
        typeof document !== "undefined" && pageFieldElement(document, name) !== undefined,
    }),
    [presence, claims, o.sections, shapes],
  );
  const target = useCallback(
    (actorId: string) => (on ? pageFollowTarget(actorId, input) : undefined),
    [on, input],
  );
  const state = useCallback(
    (actorId: string): FollowState => (pageFollowTarget(actorId, input) ? "go" : "nonePage"),
    [input],
  );
  const go = useCallback(
    (actorId: string) => {
      const to = target(actorId);
      if (!to) return;
      const name = presence.find((p) => p.actor.id === actorId)?.actor.name ?? actorId;
      nonce.current += 1;
      const n = nonce.current;
      if (to.kind === "block") {
        const { blockId, index } = to;
        setReveal({
          sectionId: to.sectionId,
          request: {
            ...(blockId !== undefined ? { blockId } : {}),
            ...(index !== undefined ? { index } : {}),
            nonce: n,
          },
        });
      } else if (to.kind === "section") {
        goToSection(to.section);
      } else {
        const el = pageFieldElement(document, to.field);
        if (el) scrollToField(el);
      }
      setAnnouncement({ text: saidFor(t, to, name), nonce: n });
    },
    [target, presence, t],
  );
  const revealFor = useCallback(
    (sectionId: string) => (reveal?.sectionId === sectionId ? reveal.request : undefined),
    [reveal],
  );
  return { on, target, state, go, announcement, revealFor, sectionsRef };
}
