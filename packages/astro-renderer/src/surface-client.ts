/**
 * The interaction runtime (RFC-0020 §4): one small first-party module under `/_cloudhal/`, so the
 * site's `script-src 'self'` stays as it is. A surface with inputs or button actions is rendered
 * complete on the server, with its data model in a `<script type="application/json"
 * data-ch-state>`; this module then keeps it live:
 *
 * - `data-ch-model="<pointer>"` inputs (Toggle, Select, Slider) write to the data;
 * - `data-ch-action='<json>'` buttons run a named action (set, toggle, increment, reset,
 *   navigate, copy, share, scrollTo);
 * - `data-ch-text='<value>'` elements show a binding or a named function's result as text;
 * - `data-ch-visible='<condition>'` elements are hidden while the condition is false;
 * - `data-ch-chart` / `data-ch-table` (surface.12, RFC-0055 §10): a live Chart or a Table with
 *   bound rows is drawn again from its resolved props by `chart.<n>.js` / `table.<n>.js`, imported
 *   on first use (the table keeps the reader's sort);
 * - RFC-0053 §1 (surface.14): `email` is a linear scanner (the same as core-ts's
 *   `isSurfaceEmail`), and `daysBetween` and `age` count from the reader's own date when a date
 *   argument is missing;
 * - RFC-0053 §1 (surface.15): a CheckboxGroup's boxes (`data-ch-many="<maxItems>"`) share one
 *   bound list: each is ticked while its value is in it, a tick writes the ticked values in the
 *   options' order, and once `maxItems` are ticked the other boxes are disabled;
 * - #826 (surface.16): the navigate action's `safe` check is `safe-urls.ts`'s `safeHref`, in the
 *   same steps (the URL as a browser parses it; web, mail, phone, site paths, fragments and
 *   queries; no other scheme, no `//` or `/\`), pinned by `test/safe-href-parity.test.ts`;
 * - RFC-0025 25d: a copy (or a share that copies the link) says so with the words the page's
 *   announcer (`[data-ch-toasts]`, a live region) carries in `data-copied` and `data-link-copied`.
 *   Where the page has RFC-0055 §11's `[data-slot=toast-region]` (surface.13), `toast.<n>.js` is
 *   imported on first use and shows it (pauses, a close button, Escape); else a `p.ch-toast` goes
 *   into the announcer for four seconds, as before.
 *
 * Nothing a model wrote is evaluated: values are JSON, functions are Cloudhal's fixed set (the
 * same as `@cloudhal/core-ts/surfaces`; a test keeps them equal), text goes in as `textContent`,
 * links must be same-site paths or https. Without JavaScript the page keeps its server state.
 *
 * Worker-safe: the code is a constant, written as a static asset by the build and served from
 * memory by `cloudhal dev`. The file name carries a version (`/_cloudhal/*` is immutable): bump it
 * with any change to the code; a test pins the code's hash to the version.
 */

import { CHART_SCRIPT } from "./chart.ts";
import { GENERATED_MODULES } from "./client-modules/index.generated.ts";

/** RFC-0055 §10: the table module (`runtime-src/table.ts`), imported for live Tables only. */
const TABLE_PATH = GENERATED_MODULES.find((m) => m.name === "table")?.path ?? "";
/** RFC-0055 §11: the toast module (`runtime-src/toast.ts`), imported on the first toast. */
const TOAST_PATH = GENERATED_MODULES.find((m) => m.name === "toast")?.path ?? "";

/**
 * The fixed function set (`fn`, with the `email` scanner and the date helpers it calls), kept in
 * its own string: the same functions as core-ts's `runFunction`, which a test keeps equal.
 */
const FUNCTION_CODE = String.raw`const em=(s)=>{if(s.length>384||/\s/.test(s))return false;const a=s.indexOf("@");if(a<1||a>64||s.indexOf("@",a+1)>=0)return false;const d=s.slice(a+1);for(let p=Math.max(1,d.length-64);p<=Math.min(255,d.length-3);p++)if(d[p]===".")return true;return false;};
const day=(v)=>{const s=typeof v==="string"?v:"";if(!/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(s))return;const y=+s.slice(0,4),m=+s.slice(5,7),dd=+s.slice(8,10),t=new Date(Date.UTC(y,m-1,dd));return t.getUTCFullYear()===y&&t.getUTCMonth()===m-1&&t.getUTCDate()===dd?{y,m,d:dd,n:t.getTime()/864e5}:undefined;};
const dor=(v)=>{if(!blank(v))return v;const n=new Date();return new Date(n.getTime()-n.getTimezoneOffset()*6e4).toISOString().slice(0,10);};
const fn=(name,a,loc)=>{const v=a.value;switch(name){
case"formatDate":{const d=new Date(txt(v));if(Number.isNaN(d.getTime()))return"";const st=["short","medium","long","full"].includes(txt(a.style))?txt(a.style):"medium";return new Intl.DateTimeFormat(loc,{dateStyle:st,timeZone:"UTC"}).format(d);}
case"formatNumber":{if(blank(v))return"";const n=num(v);if(!Number.isFinite(n))return"";const g=Math.min(Math.max(0,Math.trunc(num(a.digits===undefined?2:a.digits))||0),6);const m=Math.min(Math.max(0,Math.trunc(num(a.minDigits===undefined?0:a.minDigits))||0),6);return new Intl.NumberFormat(loc,{minimumFractionDigits:m,maximumFractionDigits:Math.max(g,m)}).format(n);}
case"formatCurrency":{if(blank(v))return"";const n=num(v);const c=txt(a.currency).toUpperCase();if(!Number.isFinite(n)||!/^[A-Z]{3}$/.test(c))return"";try{return new Intl.NumberFormat(loc,{style:"currency",currency:c}).format(n);}catch{return"";}}
case"pluralize":{const n=num(a.count);return(n===1?txt(a.one):txt(a.other)).replace(/#/g,Number.isFinite(n)?String(n):"");}
case"concat":return(Array.isArray(a.parts)?a.parts:[]).map(txt).join("");
case"length":return Array.isArray(v)||typeof v==="string"?v.length:0;
case"required":return!(v===undefined||v===null||v===""||(Array.isArray(v)&&v.length===0));
case"minLength":return txt(v).length>=num(a.min);
case"maxLength":return txt(v).length<=num(a.max);
case"email":return em(txt(v));
case"range":{const n=num(v);return Number.isFinite(n)&&n>=num(a.min)&&n<=num(a.max);}
case"add":case"multiply":case"min":case"max":{const l=ns(a.values);if(!l)return"";if(name==="add")return fin(l.reduce((x,y)=>x+y,0));if(name==="multiply")return fin(l.reduce((x,y)=>x*y,1));return fin(name==="min"?Math.min(...l):Math.max(...l));}
case"subtract":{const x=op(a.a),y=op(a.b);return x===undefined||y===undefined?"":fin(x-y);}
case"divide":{const x=op(a.a),y=op(a.b);if(x===undefined||y===undefined)return"";return y===0?(a.fallback===undefined||a.fallback===null?"":a.fallback):fin(x/y);}
case"round":case"floor":case"ceil":{const n=op(v);if(n===undefined)return"";const f=10**dg(a.digits);return fin(Math[name](Number((n*f).toPrecision(12)))/f);}
case"abs":{const n=op(v);return n===undefined?"":fin(Math.abs(n));}
case"clamp":{const n=op(v),lo=op(a.min),hi=op(a.max);return n===undefined||lo===undefined||hi===undefined?"":fin(Math.min(Math.max(n,lo),hi));}
case"power":{const b=op(a.base),e=op(a.exponent);return b===undefined||e===undefined||Math.abs(e)>1000?"":fin(b**e);}
case"number":{const n=op(v);return n===undefined?(a.fallback===undefined||a.fallback===null?"":a.fallback):fin(n);}
case"sum":case"average":case"count":{const f=typeof a.field==="string"?a.field:undefined;const p=(Array.isArray(a.list)?a.list:[]).slice(0,1000).map((x)=>f===undefined?x:obj(x)?x[f]:undefined).filter((x)=>!blank(x));if(name==="count")return p.length;const l=p.map(tn).filter((n)=>Number.isFinite(n));if(!l.length)return name==="sum"?0:"";const t=l.reduce((x,y)=>x+y,0);return fin(name==="sum"?t:t/l.length);}
case"formatPercent":{const n=op(v);if(n===undefined)return"";return new Intl.NumberFormat(loc,{style:"percent",maximumFractionDigits:dg(a.digits)}).format(n);}
case"calculate":return calc(txt(a.expression),a.vars);
case"daysBetween":{const x=day(dor(a.from)),y=day(dor(a.to));return x&&y?y.n-x.n:"";}
case"age":{const b=day(a.birth),o=day(dor(a.on));if(!b||!o||b.n>o.n)return"";return o.y-b.y-(o.m<b.m||(o.m===b.m&&o.d<b.d)?1:0);}}
return"";};
`;

const code = String.raw`const toast=(k)=>{const r=document.querySelector("[data-ch-toasts]");const t=r&&r.getAttribute("data-"+k);if(!t)return;
if(document.querySelector('[data-slot="toast-region"]')){import("${TOAST_PATH}").then((m)=>m.toast(t)).catch(()=>{});return;}
const el=document.createElement("p");el.className="ch-toast";el.textContent=t;r.append(el);setTimeout(()=>el.remove(),4000);};
const ptr=(p)=>p===""?[]:String(p).slice(1).split("/").map((s)=>s.replace(/~1/g,"/").replace(/~0/g,"~"));
const BAD=new Set(["__proto__","prototype","constructor"]);
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const get=(d,p)=>{if(typeof p!=="string"||(p&&p[0]!=="/"))return undefined;let c=d;for(const s of ptr(p)){if(Array.isArray(c))c=/^\d+$/.test(s)?c[+s]:undefined;else if(c&&typeof c==="object"&&own(c,s))c=c[s];else return undefined;}return c;};
const put=(d,p,v)=>{if(typeof p!=="string"||p[0]!=="/")return;const k=ptr(p);if(!k.length||k.some((s)=>BAD.has(s)))return;let c=d;for(let i=0;i<k.length-1;i++){const s=k[i];if(c[s]===null||typeof c[s]!=="object")c[s]={};c=c[s];}c[k[k.length-1]]=v;};
const obj=(v)=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const isPath=(v)=>obj(v)&&typeof v.path==="string"&&Object.keys(v).length===1;
const isCall=(v)=>obj(v)&&typeof v.call==="string";
const txt=(v)=>v===undefined||v===null?"":String(v);
const num=(v)=>typeof v==="number"?v:typeof v==="string"?Number(v):NaN;
const blank=(v)=>v===undefined||v===null||v==="";
const tn=(v)=>typeof v==="number"?v:typeof v==="string"?Number(/^\s*-?\d+,\d+\s*$/.test(v)?v.replace(",","."):v):NaN;
const op=(v)=>{if(blank(v))return undefined;const n=tn(v);return Number.isFinite(n)?n:undefined;};
const ns=(v)=>{const l=Array.isArray(v)?v:[];if(!l.length)return undefined;const r=l.map(op);return r.every((n)=>n!==undefined)?r:undefined;};
const fin=(n)=>Number.isFinite(n)?Number(n.toPrecision(10)):"";
const dg=(x)=>Math.min(Math.max(0,Math.trunc(num(x===undefined||x===null?0:x))||0),6);
const calc=(src,vars)=>{if(src.length>200)return"";const s=src.replace(/×/g,"*").replace(/÷/g,"/");const V=obj(vars)?vars:{};let i=0,z=0;const no=()=>{throw 0;};
const pk=()=>{while(s[i]===" "||s[i]==="\t"||s[i]==="\n")i++;return s[i];};
const at=()=>{if(++z>32)no();let v;if(pk()==="("){i++;v=ex();if(pk()!==")")no();i++;}else{const r=s.slice(i);const n=/^\d+(?:\.\d+)?/.exec(r);const m=n?null:/^[A-Za-z_][A-Za-z0-9_]{0,31}/.exec(r);if(n){i+=n[0].length;v=Number(n[0]);}else if(m&&own(V,m[0])){i+=m[0].length;const g=op(V[m[0]]);if(g===undefined)no();v=g;}else no();}z--;return v;};
const un=()=>{if(pk()==="-"){i++;return-un();}return pw();};
const pw=()=>{const b=at();if(pk()!=="^")return b;i++;const e=un();if(Math.abs(e)>1000)no();return b**e;};
const te=()=>{let v=un();for(let c=pk();c==="*"||c==="/"||c==="%";c=pk()){i++;const r=un();v=c==="*"?v*r:c==="/"?v/r:v%r;}return v;};
const ex=()=>{let v=te();for(let c=pk();c==="+"||c==="-";c=pk()){i++;const r=te();v=c==="+"?v+r:v-r;}return v;};
try{if(!pk())return"";const v=ex();return pk()===undefined?fin(v):"";}catch{return"";}};
${FUNCTION_CODE}const nil=(o)=>o===undefined||o===null?"":o;
const val=(v,d,loc,z=0)=>{if(isPath(v))return get(d,v.path);if(isCall(v)){if(z>=8)return"";const r=obj(v.args)?v.args:{};const at=(x)=>val(x,d,loc,z+1);
if(v.call==="if")return nil(cond(r.cond,d,loc,z+1)?at(r.ifTrue):at(r.ifFalse));
if(v.call==="calculate"&&obj(r.vars)){const vs={};for(const[k,x]of Object.entries(r.vars))vs[k]=at(x);return calc(txt(at(r.expression)),vs);}
if(v.call==="choose"){const k=txt(at(r.value));const c=obj(r.cases)?r.cases:{};return nil(own(c,k)?at(c[k]):at(r.default));}
const a={};for(const[k,x]of Object.entries(r))a[k]=Array.isArray(x)?x.map(at):at(x);return fn(v.call,a,loc);}return v;};
const truthy=(v)=>!(v===undefined||v===null||v===false||v===0||v===""||(Array.isArray(v)&&v.length===0));
const cond=(c,d,loc,z=0)=>{if(c===undefined)return true;if(isPath(c))return truthy(get(d,c.path));if(!obj(c))return false;const[op,a]=Object.entries(c)[0]||[];const o=(x)=>isPath(x)||isCall(x)?val(x,d,loc,z):x;const sub=(x)=>cond(x,d,loc,z);
if(["eq","ne","gt","lt","gte","lte"].includes(op)&&Array.isArray(a)){const x=o(a[0]);const y=o(a[1]);if(op==="eq")return x===y;if(op==="ne")return x!==y;if(typeof x!==typeof y||(typeof x!=="number"&&typeof x!=="string"))return false;return op==="gt"?x>y:op==="lt"?x<y:op==="gte"?x>=y:x<=y;}
if(op==="and"&&Array.isArray(a))return a.every(sub);if(op==="or"&&Array.isArray(a))return a.some(sub);if(op==="not")return!sub(a);return false;};
const safe=(h)=>{if(typeof h!=="string")return;let v=h.replace(/[\t\n\r]/g,""),s=0,e=v.length;while(s<e&&v.charCodeAt(s)<=32)s++;while(e>s&&v.charCodeAt(e-1)<=32)e--;v=v.slice(s,e);return/^(https?:|mailto:|tel:)/i.test(v)||!(/^[a-z][a-z0-9+.-]*:/i.test(v)||/^[/\\]{2}/.test(v))?v:undefined;};
const json=(el,a)=>{try{return JSON.parse(el.getAttribute(a)||"null");}catch{return undefined;}};
let chartMod;
const charts=(root,d,loc)=>{const els=[...root.querySelectorAll("[data-ch-chart]")];if(!els.length)return;
const draw=(m)=>{for(const el of els){const raw=json(el,"data-ch-chart");const b=el.querySelector(".ch-chart__body");if(!obj(raw)||!b)continue;const sp={};for(const[k,x]of Object.entries(raw))sp[k]=val(x,d,loc);b.innerHTML=m.chartInner(sp,loc,{data:el.getAttribute("data-ch-label")||"Data"});}};
if(chartMod)draw(chartMod);else import("${CHART_SCRIPT.path}").then((m)=>{chartMod=m;draw(m);}).catch(()=>{});};
let tableMod;
const tables=(root,d,loc)=>{const els=[...root.querySelectorAll("[data-ch-table]")];if(!els.length)return;
const draw=(m)=>{for(const el of els){const raw=json(el,"data-ch-table");if(!obj(raw))continue;const sp={};for(const[k,x]of Object.entries(raw))sp[k]=val(x,d,loc);m.redraw(el,sp,loc);}};
if(tableMod)draw(tableMod);else import("${TABLE_PATH}").then((m)=>{tableMod=m;draw(m);}).catch(()=>{});};
const boot=(root)=>{const s=root.querySelector("script[data-ch-state]");if(!s||root.hasAttribute("data-ch-live"))return;root.setAttribute("data-ch-live","");
let init;try{init=JSON.parse(s.textContent||"{}");}catch{return;}let d=structuredClone(init);const loc=document.documentElement.lang||"en";
const render=()=>{for(const el of root.querySelectorAll("[data-ch-text]"))el.textContent=txt(val(json(el,"data-ch-text"),d,loc));
for(const el of root.querySelectorAll("[data-ch-visible]"))el.hidden=!cond(json(el,"data-ch-visible"),d,loc);
charts(root,d,loc);tables(root,d,loc);
for(const el of root.querySelectorAll("[data-ch-invalid]"))el.setAttribute("aria-invalid",truthy(val(json(el,"data-ch-invalid"),d,loc))?"true":"false");
for(const el of root.querySelectorAll("[data-ch-model]")){const v=get(d,el.getAttribute("data-ch-model"));if(el.type==="radio")el.checked=el.value===txt(v);else if(el.hasAttribute("data-ch-many")){const l=Array.isArray(v)?v:[];const mx=+el.getAttribute("data-ch-many");el.checked=l.includes(el.value);el.disabled=!el.checked&&mx>0&&l.length>=mx;}else if(el.type==="checkbox")el.checked=truthy(v);else if(v!==undefined&&document.activeElement!==el)el.value=txt(v);}};
const write=(e)=>{const el=e.target instanceof Element?e.target.closest("[data-ch-model]"):null;if(!el||!root.contains(el)||(el.type==="radio"&&!el.checked))return;const p=el.getAttribute("data-ch-model");put(d,p,el.hasAttribute("data-ch-many")?[...root.querySelectorAll("[data-ch-many]")].filter((x)=>x.checked&&x.getAttribute("data-ch-model")===p).map((x)=>x.value):el.type==="checkbox"?el.checked:el.type==="number"?(el.value===""?"":num(el.value)):el.type==="range"?num(el.value):el.value);render();};
root.addEventListener("input",write);root.addEventListener("change",write);
root.addEventListener("ch:set",(e)=>{const a=e.detail;if(obj(a)&&typeof a.path==="string"&&a.path[0]==="/"&&(typeof a.value==="number"||typeof a.value==="string")){put(d,a.path,a.value);render();}});
root.addEventListener("click",(e)=>{const el=e.target instanceof Element?e.target.closest("[data-ch-action]"):null;if(!el||!root.contains(el))return;const a=json(el,"data-ch-action");if(!obj(a))return;e.preventDefault();
const dyn=(v)=>isPath(v)||isCall(v)?val(v,d,loc):v;
switch(a.action){case"set":put(d,a.path,dyn(a.value));break;
case"append":put(d,a.path,(txt(get(d,a.path))+txt(dyn(a.value))).slice(0,200));break;
case"toggle":put(d,a.path,!truthy(get(d,a.path)));break;
case"increment":{const n=num(get(d,a.path));const by=num(a.by);put(d,a.path,(Number.isFinite(n)?n:0)+(Number.isFinite(by)?by:1));break;}
case"reset":d=structuredClone(init);break;
case"navigate":{const u=safe(a.href);if(u!==undefined)location.assign(u);return;}
case"copy":navigator.clipboard?.writeText(txt(a.value)).then(()=>toast("copied")).catch(()=>{});return;
case"share":if(navigator.share)navigator.share({title:document.title,url:location.href}).catch(()=>{});else navigator.clipboard?.writeText(location.href).then(()=>toast("link-copied")).catch(()=>{});return;
case"scrollTo":document.getElementById(txt(a.anchor))?.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"start"});return;
default:return;}
render();});
render();};
for(const root of document.querySelectorAll("[data-ch-surface]"))boot(root);
`;

export const SURFACE_SCRIPT = { path: "/_cloudhal/surface.16.js", code } as const;

/**
 * Earlier names of the runtime, served with the current code: pages cached with them keep
 * working (each version only adds to the one before; RFC-0022 §1).
 */
export const SURFACE_SCRIPT_ALIASES = [
  "/_cloudhal/surface.1.js",
  "/_cloudhal/surface.2.js",
  "/_cloudhal/surface.3.js",
  "/_cloudhal/surface.4.js",
  "/_cloudhal/surface.5.js",
  "/_cloudhal/surface.6.js",
  "/_cloudhal/surface.7.js",
  "/_cloudhal/surface.8.js",
  "/_cloudhal/surface.9.js",
  "/_cloudhal/surface.10.js",
  "/_cloudhal/surface.11.js",
  "/_cloudhal/surface.12.js",
  "/_cloudhal/surface.13.js",
  "/_cloudhal/surface.14.js",
  "/_cloudhal/surface.15.js",
] as const;

/** JSON for a `<script type="application/json">`: nothing in it can end the element. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value ?? {})
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
