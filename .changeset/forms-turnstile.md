---
"@cloudhal/astro-renderer": minor
---

Reader forms on a Turnstile site (#514): `formsOn` returns the widget's site key, a Form draws it as `data-ch-turnstile`, the route is served with Turnstile's CSP, and `form.1.js` posts the widget's token (`_turnstile`) instead of a proof of work. A script post never goes without a proof.
