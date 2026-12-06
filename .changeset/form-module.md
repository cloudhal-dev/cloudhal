---
"@cloudhal/astro-renderer": minor
"@cloudhal/core-ts": minor
"@cloudhal/comments": patch
---

`form.1.js` (RFC-0053 §3, RFC-0057 P7e). A surface that holds a Form loads the new form module. It posts the answers as JSON with a proof of work, solved off the page's thread in a worker that is the module itself. It keeps the submission id until a post is received, so a receiver can drop a repeat. While the post is pending, the send button shows "Sending…". Field errors are marked by code (`aria-invalid`, a `form-field-error` part, the new kit words `formFieldMissing` and `formFieldInvalid`, drafted in every language), and focus moves to the first one. The notes show as they do without scripts. Only a same-site redirect is followed. `@cloudhal/comments` exports its solver as `./client/solver` for the build.
