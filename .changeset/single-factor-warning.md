---
"@cloudhal/cli": patch
---

`deploy --release --allow-single-factor` now prints a `WARNING` that names the risk: without the build-provenance attestation the install trusts the release key alone, so a stolen key could get a forged bundle deployed. The warning, the refusal message, `cloudhal --help` and the docs say not to use the flag in CI or scripts. Behaviour is unchanged (#234).
