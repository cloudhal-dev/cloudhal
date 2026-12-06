/**
 * Cloudhal's motion module (RFC-0024 §7): what CSS cannot do alone, for pages whose surfaces use
 * `motion`. A self-contained, versioned file under `/_cloudhal/` (CSP `script-src 'self'`), loaded
 * only by pages that need it; it never evaluates code and only adds classes, `hidden`-free state
 * and CSS custom properties (through the CSSOM).
 *
 * - **Reveals.** Content is complete without this module. Components already on screen play their
 *   entrance through `@starting-style` (pure CSS). Components below the first screen get the
 *   "before" state (`ch-pre`) only once the module runs, while still off screen, and lose it as
 *   they enter (IntersectionObserver), or at once if the reader scrolled past them before the module
 *   ran; `replay` puts it back when they leave downwards. Wipes
 *   and masks start fully clipped, which an observer never sees intersect, so their parent is
 *   watched instead.
 * - **Scroll stories.** A `Scrolly`'s step crossing the middle of the screen becomes the active one;
 *   its number goes to the surface's data through a `ch:set` event the interaction runtime takes
 *   (at every motion level: it is content, not movement). Beside the steps the band is 45–55 % of
 *   the screen. Where the theme stacks the sticky panel above them (phones), it is a line in the
 *   middle of the screen below the panel's stuck extent (its `top` plus its tallest height so far,
 *   capped by its `max-height`), so the current step is the one the reader sees under it (#288);
 *   the tallest height goes to `--ch-scrolly-panel-h` on the story, which the theme can use as the
 *   panel's `min-height` so that a shorter card does not pull the steps up under the line.
 * - **Scroll effects without scroll-driven CSS** (Firefox today): `--ch-p` (0–1) on each element,
 *   written once a frame from passive scroll events, which the theme's fallback rules read.
 * - **Kinetic type and loops** (24c): split lines numbered once the line breaks are known; a
 *   marquee's children copied once (hidden from screen readers, inert) so it loops seamlessly;
 *   rotating words take turns every 2.8 s; counters count up once as they come into view, ending
 *   on the number the page already shows. Loops stop while paused or in a hidden tab.
 * - **Ambient particles** (24d): the ambient module, imported only for a page with a particle band,
 *   at `standard` or above, without Save-Data and with more than 2 GB of memory; otherwise the
 *   band keeps its still poster.
 * - **Ambient video** (RFC-0055 §9): a `video[data-ch-ambient]` (muted, looping, no `autoplay`
 *   attribute) is played, muted, only at `standard` or above, without Save-Data, while the page is
 *   not paused and the tab is visible; pausing or hiding the tab stops it. Otherwise it shows its
 *   poster.
 * - **Pointer effects.** `tilt`, `magnetic` and `spotlight` follow a fine pointer through
 *   `--ch-mx`/`--ch-my` (0–1), one write per frame.
 * - **Pause control.** `[data-ch-motion-toggle]` buttons pause loops and ambient effects for every
 *   page (`data-ch-motion-paused` on `<html>`, remembered when storage allows); the renderer adds
 *   one per looping surface, and only the first on the page stays visible.
 *
 * Nothing moves when the page's level is `none` or the reader asks for reduced motion.
 */

import { AMBIENT_SCRIPT } from "./ambient-client.ts";

const code = String.raw`const d=document,h=d.documentElement;
const reduce=matchMedia("(prefers-reduced-motion: reduce)").matches;
const level=h.getAttribute("data-ch-motion")||"none";
const moving=!reduce&&level!=="none";
const KEY="ch-motion-paused";
let paused=false;try{paused=localStorage.getItem(KEY)==="1";}catch{}
const amb=()=>{for(const v of d.querySelectorAll("video[data-ch-ambient]")){if(moving&&level!=="subtle"&&!paused&&!d.hidden&&!(navigator.connection&&navigator.connection.saveData)){v.muted=true;v.play().catch(()=>{});}else v.pause();}};
const setPaused=(p)=>{paused=p;if(p)h.setAttribute("data-ch-motion-paused","");else h.removeAttribute("data-ch-motion-paused");
for(const b of d.querySelectorAll("[data-ch-motion-toggle]"))b.setAttribute("aria-pressed",String(p));
try{if(p)localStorage.setItem(KEY,"1");else localStorage.removeItem(KEY);}catch{}amb();};
d.addEventListener("visibilitychange",amb);
const toggles=[...d.querySelectorAll("[data-ch-motion-toggle]")];for(const t of toggles.slice(1))t.hidden=true;
setPaused(paused);
d.addEventListener("click",(e)=>{const b=e.target instanceof Element&&e.target.closest("[data-ch-motion-toggle]");if(b)setPaused(!paused);});
if(moving){
for(const sp of d.querySelectorAll('.ch-split[data-mode="lines"]')){let line=-1,top=null;
for(const w of sp.querySelectorAll(".ch-w")){const t=w.offsetTop;if(top===null||t>top+2){line++;top=t;}w.style.setProperty("--ch-i",String(line));}}
for(const m of d.querySelectorAll(".ch-marquee")){const tr=m.querySelector(".ch-marquee__track");if(!tr||m.hasAttribute("data-ch-ready")||level==="subtle")continue;
for(const c of [...tr.children]){const k=c.cloneNode(true);for(const x of [k,...k.querySelectorAll("[id]")])x.removeAttribute("id");k.setAttribute("aria-hidden","true");k.setAttribute("inert","");tr.appendChild(k);}m.setAttribute("data-ch-ready","");}
if(level!=="subtle"){const rot=[...d.querySelectorAll("[data-ch-rotate]")];
if(rot.length)setInterval(()=>{if(paused||d.hidden)return;for(const r of rot){const ws=[...r.children];const i=ws.findIndex((w)=>w.hasAttribute("data-active"));
ws.forEach((w,j)=>w.toggleAttribute("data-active",j===(i+1)%ws.length));}},2800);}
const counts=[...d.querySelectorAll("[data-ch-count]")];
if(counts.length&&"IntersectionObserver"in window){const lang=h.lang||"en";
const co=new IntersectionObserver((es)=>{for(const e of es){const el=e.target;if(!e.isIntersecting){if(e.boundingClientRect.bottom<=0)co.unobserve(el);continue;}co.unobserve(el);
const to=Number(el.getAttribute("data-ch-count")),from=Number(el.getAttribute("data-ch-from"))||0,dec=Number(el.getAttribute("data-ch-decimals"))||0;
const sp=el.getAttribute("data-ch-speed"),ms=sp==="fast"?900:sp==="slow"?2200:1500;const fmt=new Intl.NumberFormat(lang,{minimumFractionDigits:dec,maximumFractionDigits:dec});
const final=el.textContent;const t0=performance.now();const step=(t)=>{const k=Math.min(1,(t-t0)/ms),v=from+(to-from)*(1-Math.pow(1-k,3));
el.textContent=k<1?fmt.format(v):final;if(k<1)requestAnimationFrame(step);};el.textContent=fmt.format(from);requestAnimationFrame(step);}},{threshold:0.4});
for(const el of counts)co.observe(el);}}
if(moving&&"IntersectionObserver"in window){
const watch=new Map();
const io=new IntersectionObserver((es)=>{for(const e of es){for(const el of watch.get(e.target)||[]){
if(e.isIntersecting||e.boundingClientRect.bottom<=0){el.classList.remove("ch-pre");}
else if(el.hasAttribute("data-ch-replay")&&e.boundingClientRect.top>0)el.classList.add("ch-pre");}
if((e.isIntersecting||e.boundingClientRect.bottom<=0)&&!(watch.get(e.target)||[]).some((el)=>el.hasAttribute("data-ch-replay")))io.unobserve(e.target);}},{rootMargin:"0px 0px -6% 0px",threshold:0.1});
const fold=innerHeight;
for(const el of d.querySelectorAll("[data-ch-reveal]")){if(el.getBoundingClientRect().top<=fold)continue;
el.classList.add("ch-pre");
const clip=/^(wipe|mask)-/.test(el.getAttribute("data-ch-reveal")||"");
const at=clip&&el.parentElement?el.parentElement:el;
if(!watch.has(at))watch.set(at,[]);watch.get(at).push(el);io.observe(at);}}
for(const sc of d.querySelectorAll(".ch-scrolly[data-ch-step-path]")){
const steps=[...sc.children].filter((c)=>c.classList.contains("ch-step"));const path=sc.getAttribute("data-ch-step-path");
const root=sc.closest("[data-ch-surface]");if(!steps.length||!path||!root||!("IntersectionObserver"in window))continue;
sc.setAttribute("data-ch-live","");
const panel=sc.firstElementChild&&!sc.firstElementChild.classList.contains("ch-step")?sc.firstElementChild:null;
let so=null,band="",tall=0,cur=0;
const pick=(es)=>{for(const e of es){if(!e.isIntersecting)continue;const n=steps.indexOf(e.target)+1;if(n===cur)continue;cur=n;
for(const s of steps)s.toggleAttribute("data-ch-active",s===e.target);sc.setAttribute("data-ch-current",String(n));
root.dispatchEvent(new CustomEvent("ch:set",{detail:{path,value:n}}));}};
const place=()=>{let m="-45% 0px -45% 0px";
if(panel){const cs=getComputedStyle(panel),p=panel.getBoundingClientRect(),f=steps[0].getBoundingClientRect();
if(cs.position==="sticky"&&p.left<f.right&&f.left<p.right){const vh=innerHeight,mh=parseFloat(cs.maxHeight),h=panel.offsetHeight;
if(h>tall){tall=h;const px=(k)=>parseFloat(cs[k])||0;
const pad=cs.boxSizing==="border-box"?0:px("paddingTop")+px("paddingBottom")+px("borderTopWidth")+px("borderBottomWidth");
sc.style.setProperty("--ch-scrolly-panel-h",Math.max(0,tall-pad)+"px");}
const line=Math.round((Math.min(vh*0.8,(parseFloat(cs.top)||0)+(mh>=0?Math.min(mh,tall):tall))+vh)/2);
m=-line+"px 0px "+(line+1-vh)+"px 0px";}else if(tall){tall=0;sc.style.removeProperty("--ch-scrolly-panel-h");}}
if(m===band)return;band=m;if(so)so.disconnect();so=new IntersectionObserver(pick,{rootMargin:m,threshold:0});for(const s of steps)so.observe(s);};
place();addEventListener("resize",()=>{tall=0;sc.style.removeProperty("--ch-scrolly-panel-h");place();},{passive:true});
if(panel&&"ResizeObserver"in window)new ResizeObserver(()=>place()).observe(panel);}
if(moving&&!(window.CSS&&CSS.supports("animation-timeline: view()"))){
const els=[...d.querySelectorAll("[data-ch-scroll],.ch-progress")];
if(els.length){let raf=0;const tick=()=>{raf=0;const vh=innerHeight,sh=d.documentElement.scrollHeight;
for(const el of els){let p;
if(el.matches('.ch-progress[data-placement="page"]'))p=scrollY/Math.max(1,sh-vh);
else if(el.classList.contains("ch-progress")){const sec=el.closest(".ch-surface")||el.parentElement;const r=sec.getBoundingClientRect();p=-r.top/Math.max(1,r.height-vh);}
else{const r=el.getBoundingClientRect();if(r.bottom<-vh||r.top>2*vh)continue;p=(vh-r.top)/(vh+r.height);}
el.style.setProperty("--ch-p",Math.min(1,Math.max(0,p)).toFixed(4));}};
addEventListener("scroll",()=>{if(!raf)raf=requestAnimationFrame(tick);},{passive:true});addEventListener("resize",()=>{if(!raf)raf=requestAnimationFrame(tick);},{passive:true});tick();}}
const nav=navigator;
if(moving&&level!=="subtle"&&d.querySelector("canvas.ch-ambient")&&!(nav.connection&&nav.connection.saveData)&&!(nav.deviceMemory&&nav.deviceMemory<=2))import("${AMBIENT_SCRIPT.path}").catch(()=>{});
if(moving&&matchMedia("(hover: hover) and (pointer: fine)").matches){
let raf=0,pending=null;
const apply=()=>{raf=0;if(!pending)return;const[el,x,y]=pending;pending=null;
el.style.setProperty("--ch-mx",x.toFixed(3));el.style.setProperty("--ch-my",y.toFixed(3));};
d.addEventListener("pointermove",(e)=>{const el=e.target instanceof Element&&e.target.closest('[data-ch-hover="tilt"],[data-ch-hover="magnetic"],[data-ch-hover="spotlight"]');
if(!el)return;const r=el.getBoundingClientRect();if(!r.width||!r.height)return;
pending=[el,Math.min(1,Math.max(0,(e.clientX-r.left)/r.width)),Math.min(1,Math.max(0,(e.clientY-r.top)/r.height))];
if(!raf)raf=requestAnimationFrame(apply);},{passive:true});
d.addEventListener("pointerout",(e)=>{const el=e.target instanceof Element&&e.target.closest("[data-ch-hover]");
if(el&&!(e.relatedTarget instanceof Node&&el.contains(e.relatedTarget))){el.style.removeProperty("--ch-mx");el.style.removeProperty("--ch-my");}},{passive:true});}
`;

export const MOTION_SCRIPT = { path: "/_cloudhal/motion.6.js", code } as const;

/** Earlier names of the module, served with the current code (each version only adds). */
export const MOTION_SCRIPT_ALIASES = [
  "/_cloudhal/motion.1.js",
  "/_cloudhal/motion.2.js",
  "/_cloudhal/motion.3.js",
  "/_cloudhal/motion.4.js",
  "/_cloudhal/motion.5.js",
] as const;
