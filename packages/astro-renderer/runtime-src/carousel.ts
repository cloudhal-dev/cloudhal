/**
 * Cloudhal's carousel module (RFC-0027 27b; moved from `src/carousel-client.ts` by RFC-0052 §7):
 * what a carousel needs beyond scroll snap. Loaded only by surfaces with a `Carousel`. Without it
 * every slide is still reachable by scrolling and by the marker links; with it:
 *
 * - The arrows appear (`data-ch-pending` goes) and move by a slide (hero) or by what is in view
 *   (rail), through `scrollIntoView` (the browser handles right-to-left and the site's
 *   `scroll-behavior`); at the ends they say so (`aria-disabled`).
 * - The current slide is tracked (from the slides' boxes on `scroll` and `scrollend`) and shown on
 *   its marker: `aria-current="true"` and (catalog 1.1, RFC-0052 §6) `data-current`; a marker click
 *   scrolls the track instead of jumping the page or the hash.
 * - After the reader moves, a polite live region names the slide ("2 of 5").
 * - A hero's or gallery's slides out of view are `inert` (one slide in view: Tab never lands on
 *   what cannot be seen).
 * - 27d: a hero with `data-loop` wraps at its ends. A hero with `data-autoplay` (slow 8 s, normal
 *   6 s) moves on its own only while the site's motion is standard or expressive, the reader has
 *   not asked for reduced motion or paused motion, the tab is visible and the carousel is in view;
 *   it pauses on hover and stops for good on focus inside, a pointer press or a swipe; its rotation
 *   control (first in Tab order, shown only where motion may play) stops and restarts it; the live
 *   region is silent while it plays.
 *
 * No scroll hijacking: swipe and wheel stay native. It selects by its frozen v1 classes, kept as
 * the fallbacks for pages rendered before RFC-0052 (rule 9, removed in catalog major 2). No HTML,
 * URL or navigation sink. Built by `node scripts/runtime-modules.ts` (never edit the generated
 * file).
 */

const d = document;

function bind(box: HTMLElement): void {
  const track = box.querySelector<HTMLElement>(".ch-carousel__track");
  if (!track) return;
  const slides = [...track.children].filter((e): e is HTMLElement =>
    e.classList.contains("ch-carousel__slide"),
  );
  if (!slides.length) return;
  const v = box.getAttribute("data-variant");
  const hero = v === "hero";
  const single = hero || v === "gallery";
  const loop = hero && box.hasAttribute("data-loop");
  const prev = box.querySelector<HTMLElement>('[data-ch-carousel="prev"]');
  const next = box.querySelector<HTMLElement>('[data-ch-carousel="next"]');
  const marks = [...box.querySelectorAll<HTMLElement>(".ch-carousel__markers a")];
  let seen = new Set<Element>();
  let current = 0;
  let said = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let auto = false;
  let stop = () => {};
  const live = d.createElement("p");
  live.className = "sr-only";
  live.setAttribute("aria-live", "polite");
  box.append(live);

  const measure = () => {
    const r = track.getBoundingClientRect();
    seen = new Set(
      slides.filter((s) => {
        const b = s.getBoundingClientRect();
        const w = Math.min(b.right, r.right) - Math.max(b.left, r.left);
        return b.width > 0 && w / b.width >= 0.6;
      }),
    );
  };
  const sync = () => {
    measure();
    const shown = slides.map((s, i) => (seen.has(s) ? i : -1)).filter((i) => i >= 0);
    if (shown.length) current = shown[0] as number;
    const last = shown.length ? (shown[shown.length - 1] as number) : current;
    marks.forEach((m, i) => {
      if (i === current) m.setAttribute("aria-current", "true");
      else m.removeAttribute("aria-current");
      m.toggleAttribute("data-current", i === current);
    });
    if (prev) prev.setAttribute("aria-disabled", String(!loop && current <= 0));
    if (next) next.setAttribute("aria-disabled", String(!loop && last >= slides.length - 1));
    if (single)
      slides.forEach((s, i) => {
        s.inert = i !== current;
      });
    if (said) {
      said = false;
      live.textContent = slides[current]?.getAttribute("aria-label") || "";
    }
    auto = false;
  };
  const later = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(sync, ms);
  };
  track.addEventListener(
    "scroll",
    () => {
      if (!auto && !said) stop();
      later(90);
    },
    { passive: true },
  );
  track.addEventListener("scrollend", () => {
    clearTimeout(timer);
    sync();
  });
  addEventListener("resize", () => later(90), { passive: true });
  const go = (to: number) => {
    const i = loop ? (to + slides.length) % slides.length : to;
    const slide = slides[Math.max(0, Math.min(slides.length - 1, i))];
    said = true;
    slide?.scrollIntoView({ block: "nearest", inline: "start" });
    later(400);
  };
  // 27d: the next slide, moved to by the autoplay timer (never announced).
  const advance = () => {
    auto = true;
    slides[(current + 1) % slides.length]?.scrollIntoView({ block: "nearest", inline: "start" });
    later(400);
  };
  const page = () => {
    measure();
    return Math.max(1, slides.filter((s) => seen.has(s)).length);
  };
  for (const [b, dir] of [
    [prev, -1],
    [next, 1],
  ] as const) {
    if (!b) continue;
    b.removeAttribute("data-ch-pending");
    b.addEventListener("click", () => {
      if (b.getAttribute("aria-disabled") === "true") return;
      go(current + dir * (single ? 1 : page()));
    });
  }
  marks.forEach((m, i) => {
    m.addEventListener("click", (e) => {
      e.preventDefault();
      go(i);
    });
  });
  stop = autoplay(box, { live, advance }) ?? stop;
  sync();
}

/**
 * 27d: a hero that plays on its own (`data-autoplay`) with its rotation control; returns what stops
 * it for good (the reader's swipe, focus or press), or nothing when it does not play.
 */
function autoplay(
  box: HTMLElement,
  c: { readonly live: HTMLElement; readonly advance: () => void },
): (() => void) | undefined {
  const ms = ({ slow: 8000, normal: 6000 } as Record<string, number>)[
    box.getAttribute("data-autoplay") || ""
  ];
  const rot = box.querySelector<HTMLElement>('[data-ch-carousel="rotate"]');
  if (box.getAttribute("data-variant") !== "hero" || !ms || !rot) return undefined;
  const h = d.documentElement;
  const allowed = () =>
    ["standard", "expressive"].includes(h.getAttribute("data-ch-motion") || "") &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches &&
    !h.hasAttribute("data-ch-motion-paused");
  let on = true;
  let hover = false;
  let t: ReturnType<typeof setTimeout> | undefined;
  // The rotate button's playing or stopped state is its frozen v1 valued hook (RFC-0052 §3 rule 3).
  const show = () => {
    rot.setAttribute("data-state", on ? "playing" : "stopped");
    rot.setAttribute("aria-label", rot.getAttribute(on ? "data-stop" : "data-start") || "");
    c.live.setAttribute("aria-live", on ? "off" : "polite");
  };
  const tick = () => {
    t = setTimeout(tick, ms);
    if (!on || hover || d.hidden || !allowed()) return;
    const r = box.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) return;
    c.advance();
  };
  const stop = () => {
    if (!on) return;
    on = false;
    clearTimeout(t);
    show();
  };
  if (allowed()) rot.removeAttribute("data-ch-pending");
  rot.addEventListener("click", () => {
    if (on) stop();
    else {
      on = true;
      show();
      clearTimeout(t);
      t = setTimeout(tick, ms);
    }
  });
  box.addEventListener("focusin", (e) => {
    if (e.target !== rot) stop();
  });
  box.addEventListener("pointerdown", (e) => {
    if (!(e.target instanceof Node && rot.contains(e.target))) stop();
  });
  box.addEventListener("mouseenter", () => {
    hover = true;
  });
  box.addEventListener("mouseleave", () => {
    hover = false;
  });
  show();
  t = setTimeout(tick, ms);
  return stop;
}

for (const box of d.querySelectorAll<HTMLElement>(".ch-carousel")) bind(box);
