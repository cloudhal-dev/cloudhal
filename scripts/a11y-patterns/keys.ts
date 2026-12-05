/**
 * RFC-0052 §8's Chrome tier: the keys a pattern check presses, as DevTools `Input.dispatchKeyEvent`
 * parameters, and the arrows each pattern reads, mirrored on right-to-left pages. Pure.
 */

export type KeyName =
  | "Tab"
  | "Shift+Tab"
  | "Enter"
  | "Space"
  | "Escape"
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowLeft"
  | "ArrowRight"
  | "Home"
  | "End"
  | "PageUp"
  | "PageDown";

interface KeyDef {
  readonly key: string;
  readonly code: string;
  readonly keyCode: number;
  /** The text a key types: Enter and Space activate through it. */
  readonly text?: string;
  /** DevTools modifier bits: 8 is Shift. */
  readonly modifiers?: number;
}

export const KEYS: Readonly<Record<KeyName, KeyDef>> = {
  Tab: { key: "Tab", code: "Tab", keyCode: 9 },
  "Shift+Tab": { key: "Tab", code: "Tab", keyCode: 9, modifiers: 8 },
  Enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  Space: { key: " ", code: "Space", keyCode: 32, text: " " },
  Escape: { key: "Escape", code: "Escape", keyCode: 27 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  Home: { key: "Home", code: "Home", keyCode: 36 },
  End: { key: "End", code: "End", keyCode: 35 },
  PageUp: { key: "PageUp", code: "PageUp", keyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", keyCode: 34 },
};

/**
 * The two `Input.dispatchKeyEvent` calls of one press: down (`keyDown` when the key types text, so
 * the browser runs its default action, else `rawKeyDown`), then up.
 */
export function keyEvents(name: KeyName): [Record<string, unknown>, Record<string, unknown>] {
  const k = KEYS[name];
  const common = {
    key: k.key,
    code: k.code,
    windowsVirtualKeyCode: k.keyCode,
    nativeVirtualKeyCode: k.keyCode,
    modifiers: k.modifiers ?? 0,
  };
  const down = k.text
    ? { type: "keyDown", ...common, text: k.text, unmodifiedText: k.text }
    : { type: "rawKeyDown", ...common };
  return [down, { type: "keyUp", ...common }];
}

export type Orientation = "horizontal" | "vertical";

/** The arrows that move forward and back along an orientation; horizontal ones swap right to left. */
export function arrowsFor(
  orientation: Orientation,
  rtl: boolean,
): { next: KeyName; previous: KeyName } {
  if (orientation === "vertical") return { next: "ArrowDown", previous: "ArrowUp" };
  return rtl
    ? { next: "ArrowLeft", previous: "ArrowRight" }
    : { next: "ArrowRight", previous: "ArrowLeft" };
}

/** A horizontal slider's keys: Up always raises; the horizontal pair follows the reading direction. */
export function sliderKeys(rtl: boolean): { increase: KeyName; decrease: KeyName } {
  const { next, previous } = arrowsFor("horizontal", rtl);
  return { increase: next, decrease: previous };
}

/** A radio group's keys: Down and the reading direction's forward arrow move on, Up and back move back. */
export function radioKeys(rtl: boolean): { next: KeyName[]; previous: KeyName[] } {
  const { next, previous } = arrowsFor("horizontal", rtl);
  return { next: ["ArrowDown", next], previous: ["ArrowUp", previous] };
}
