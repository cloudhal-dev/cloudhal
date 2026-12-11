/**
 * The article's body through its live room (RFC-0058 phase D5, `lib/live-body.ts`): live while the
 * site is at `bodies`, the person edits and the room holds the body, else `host` is undefined and
 * the editor saves the body over REST as before. Refused changes and recovery revisions are
 * toasts; a refused checkpoint is `saveRefused` (a banner over the editor). While live, `carets`
 * draws everyone else in the body (phase D6, `useBodyCarets`). Follow's `reveal` and `followRef`
 * (phase E2) pass through it to the Body card.
 */
import type { LiveBodyHost, LiveCaretsHost, RevealRequest } from "@cloudhal/ui/editor";
import { useEffect, useReducer, useRef, useState } from "react";
import { useT } from "../../i18n/index.tsx";
import { liveBodies } from "../../lib/api/live.ts";
import { BodySync, type BodySyncState } from "../../lib/live-body.ts";
import type { LiveRoomState } from "../../lib/use-live.ts";
import { useToast } from "../Toast.ts";
import { useBodyCarets } from "./useBodyCarets.ts";

export interface ArticleBody {
  /** The editor's live host while the body is live. */
  host: LiveBodyHost | undefined;
  /** Others' carets and the gutter (phase D6), while the body is live. */
  carets: LiveCaretsHost | undefined;
  state: BodySyncState;
  saveRefused: boolean;
  /** Follow's request for the editor (phase E2, `useFollow`; set by `useArticleLive`). */
  reveal?: RevealRequest | undefined;
  /** Follow watches the editor inside the body's container (`useFollow`'s `bodyRef`). */
  followRef?: ((el: HTMLElement | null) => void) | undefined;
}

export function useArticleBody(room: LiveRoomState, editing: boolean, self?: string): ArticleBody {
  const t = useT("presence");
  const toast = useToast();
  const latest = useRef({ room, t, toast });
  latest.current = { room, t, toast };
  const [sync, setSync] = useState<BodySync>();
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const { onDoc, onHello } = room;

  useEffect(() => {
    const at = () => latest.current;
    const next = new BodySync({
      send: (frame) => at().room.send(frame),
      resync: () => at().room.resync(),
      changed: bump,
      refused: (r) => {
        const { t } = at();
        // A code this Studio does not know yet reads as the message's `other` sentence.
        const code = r.code as Parameters<typeof t<"presence.body.refused">>[1]["code"];
        at().toast.error(t("presence.body.refusedTitle"), t("presence.body.refused", { code }));
      },
      recovery: (rev) =>
        at().toast.notice({
          id: `live-body-recovery-${rev}`,
          title: at().t("presence.body.recoverySaved", { rev }),
          description: at().t("presence.body.recoveryHint"),
          tone: "info",
        }),
      refusedLabel: at().t("presence.body.refusedMark"),
    });
    const offDoc = onDoc(next.receive);
    const offHello = onHello(next.hello);
    setSync(next);
    return () => {
      offDoc();
      offHello();
      next.stop();
      setSync(undefined);
    };
  }, [onDoc, onHello]);

  const live = editing && liveBodies(room.level) && sync?.live === true;
  const carets = useBodyCarets(room, self, live);
  return {
    host: live ? sync?.host : undefined,
    carets,
    state: live && sync ? sync.state : "idle",
    saveRefused: live && sync?.saveRefused === true,
  };
}
