import { Button, cn, Text, Tooltip } from "@cloudflare/kumo";
import { Robot } from "@phosphor-icons/react";

/**
 * How present someone is (RFC-0058 §3): `active` (viewing or editing), `idle` (a tab in the
 * background) or `stalled` (no heartbeat, or an agent's run quiet for minutes), visibly dimmed.
 */
export type PresenceState = "active" | "idle" | "stalled";

export interface PresenceMember {
  /** The actor's id; the list's key. */
  id: string;
  /** People show their initials; agents a fixed agent glyph, never a human-looking avatar. */
  kind: "person" | "agent";
  /** One or two letters, for people (the caller computes them from the name, never an email). */
  initials?: string;
  /** The actor's colour as the server gives it (`#rrggbb`): the chip's ring, and an agent's glyph. */
  color: string;
  /**
   * The chip's accessible name and tooltip, from the screen's catalog: the name and what they are
   * doing, and for an agent who it acts for and its mode ("Claude for Ada · Auto · Editing").
   */
  label: string;
  state?: PresenceState;
}

export type PresenceStackSize = "sm" | "base";

export interface PresenceStackProps {
  /** Who is present, in the order to show them (people first is the caller's choice). */
  members: readonly PresenceMember[];
  /** The list's accessible name ("Also here"), from the screen's catalog. */
  label: string;
  /** How many chips show before the "+n" chip; default 4. */
  max?: number;
  /** `sm` 24 px for table rows, `base` 32 px for headers and cards. */
  size?: PresenceStackSize;
  /**
   * The overflow chip's words for the members it hides: `text` is what it shows ("+3"), `label`
   * its accessible name and tooltip ("3 more: Ada, Grace and Claude").
   */
  more: (hidden: readonly PresenceMember[]) => { text: string; label: string };
  /**
   * Makes each member's chip a button that hands the member back (Follow, RFC-0058 phase E). The
   * "+n" chip stays a picture. Without it no chip is a control.
   */
  onSelect?: (member: PresenceMember) => void;
  /**
   * With `onSelect`, which members' chips become buttons (default: all). The others stay pictures,
   * e.g. people's chips and agents with nowhere to follow.
   */
  selectable?: (member: PresenceMember) => boolean;
  className?: string;
}

const SIZE: Record<PresenceStackSize, string> = { sm: "size-6", base: "size-8" };
const GLYPH: Record<PresenceStackSize, number> = { sm: 14, base: 16 };
const STATE: Record<PresenceState, string | undefined> = {
  active: undefined,
  idle: "opacity-70",
  stalled: "border-dashed opacity-40",
};

/** What every chip shares: its shape, size, state and the actor's colour. */
function chipLook(member: PresenceMember, size: PresenceStackSize, state: PresenceState) {
  const agent = member.kind === "agent";
  return {
    "data-presence-kind": member.kind,
    "data-presence-state": state,
    className: cn(
      "flex shrink-0 items-center justify-center border-2",
      agent ? "rounded-md bg-kumo-base" : "rounded-full bg-kumo-tint",
      SIZE[size],
      STATE[state],
    ),
    // The actor's colour is data from the server, so it is an inline style (like a swatch).
    style: { borderColor: member.color, ...(agent ? { color: member.color } : {}) },
  };
}

/**
 * One chip: a person's initials in a round tint, or an agent's glyph on a rounded square, named by
 * `member.label` (also its tooltip). The stack draws these; `LivePanel` rows lead with one. With
 * `onSelect` the chip is a Kumo ghost `Button` (focusable, Enter and Space) under the same name and
 * tooltip; without it, a picture.
 */
export function PresenceChip({
  member,
  size = "base",
  onSelect,
}: {
  member: PresenceMember;
  size?: PresenceStackSize;
  onSelect?: (member: PresenceMember) => void;
}) {
  const agent = member.kind === "agent";
  const look = chipLook(member, size, member.state ?? "active");
  return (
    <Tooltip
      content={member.label}
      render={(props) =>
        onSelect ? (
          <Button
            {...props}
            {...look}
            type="button"
            variant="ghost"
            size={size}
            shape={agent ? "square" : "circle"}
            aria-label={member.label}
            onClick={(event) => {
              props.onClick?.(event);
              onSelect(member);
            }}
            className={cn(props.className, look.className, "shadow-none")}
          />
        ) : (
          <span
            {...props}
            {...look}
            role="img"
            aria-label={member.label}
            className={cn(props.className, look.className)}
          />
        )
      }
    >
      {agent ? (
        <Robot size={GLYPH[size]} aria-hidden />
      ) : (
        <Text bold as="span" size="xs">
          {member.initials}
        </Text>
      )}
    </Tooltip>
  );
}

/**
 * Who else is on a document, a row or the site (RFC-0058 §8): people's initials and agents' glyph
 * chips in their own colours, overlapping a little, then a "+n" chip for the rest. Shape tells a
 * person (round) from an agent (square) without the colour; every chip's name says who, what they
 * are doing and, for an agent, whom it acts for and in which mode. Stalled entries are dimmed and
 * dashed. Every word is a prop; an empty list draws nothing.
 */
export function PresenceStack({
  members,
  label,
  max = 4,
  size = "base",
  more,
  onSelect,
  selectable,
  className,
}: PresenceStackProps) {
  if (members.length === 0) return null;
  // The "+n" chip takes a slot of its own only when it hides at least two.
  const shown = members.length > max ? members.slice(0, Math.max(1, max - 1)) : members;
  const hidden = members.slice(shown.length);
  const overflow = hidden.length > 0 ? more(hidden) : undefined;
  return (
    <ul aria-label={label} className={cn("flex min-w-0 items-center", className)} data-presence>
      {shown.map((member, i) => (
        <li key={member.id} className={cn("flex", i > 0 && "-ms-1.5")}>
          <PresenceChip
            member={member}
            size={size}
            {...(onSelect && (selectable?.(member) ?? true) ? { onSelect } : {})}
          />
        </li>
      ))}
      {overflow && (
        <li className="-ms-1.5 flex">
          <Tooltip
            content={overflow.label}
            render={(props) => (
              <span
                {...props}
                role="img"
                aria-label={overflow.label}
                data-presence-more={hidden.length}
                className={cn(
                  props.className,
                  "flex shrink-0 items-center justify-center rounded-full bg-kumo-recessed ring ring-kumo-line",
                  SIZE[size],
                )}
              />
            )}
          >
            <Text as="span" size="xs" variant="secondary">
              {overflow.text}
            </Text>
          </Tooltip>
        </li>
      )}
    </ul>
  );
}
