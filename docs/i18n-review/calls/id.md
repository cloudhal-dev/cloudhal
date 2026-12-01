> Apakah Anda berbahasa Indonesia? Bantu kami meninjau terjemahan bahasa Indonesia Cloudhal Studio.

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Indonesian, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks Indonesian has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Indonesian natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Indonesian: Terms are consistent (Koleksi, Entri, Kolom, Kolom daftar, Kedaluwarsa). Problems: 'belum diverifikasi' (not yet verified) in the three verification labels, bare 'Putuskan' (reads as 'decide') for Disconnect, 'daftar/mendaftarkan' used for 'listing' where it means registration, and four keys slipping from 'Anda' to 'kamu/-mu'.

It left these 5 for a person who speaks Indonesian to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#indonesian-id)):

| Key | Draft | Why it is open |
|---|---|---|
| `connectedAgents:disconnectedDescription` | {client} tidak dapat bekerja lagi di Studio ini. Jika meminta terhubung lagi, Anda memutuskan lagi. | Correct, but 'memutuskan' here means 'decide' right after the Disconnect action used the same verb; 'Anda yang menentukan lagi' avoids the clash. |
| `status:backBy` | Kembali pada {time} | 'by {time}' means at the latest; 'pada' promises an exact time. Consider 'Kembali paling lambat {time}'. |
| `fields:operation.revert` | Batalkan | 'Batalkan' is also the usual word for Cancel, so a Revert button next to a Close/Cancel can be misread. Consider 'Kembalikan' (and 'Dikembalikan', 'Mengembalikan…' for revertedTitle/reverting). |
| `listings:listFields.description` | Hingga 4 kolom yang bisa dipakai daftar untuk memfilter dan mengurutkan: kolom tabel di daftar koleksi ini, kondisi di bagian daftar konten, dan kueri agen. | field = 'kolom' also means column; the draft disambiguates with 'kolom tabel', which works, but a reviewer may prefer 'isian'/'bidang' for field. Kept 'kolom' as it is used consistently in ~80 keys. |
| `listings:structuredData.sources.default` | Bawaan: {source} | 'Bawaan' here vs 'default' in collections:settings.sort (Urutan default). Pick one. |

## How long it takes

- **First pass: about 3,500 words** (the 494 strings and the items above). A few hours, in as many sittings as you like.
- **The whole catalog is about 30,000 words** (5,429 strings). The language counts as reviewed when people have approved all of it, so several reviewers can share it. Say below which areas you take.
- You do not need to code. You need to speak the language natively or near it, and to know how software in it usually talks to people.

## How to take part, and how to become a reviewer

1. Comment here that you are reviewing, and which areas.
2. **On [Hosted Weblate](https://hosted.weblate.org/engage/cloudhal/)** (the translation platform): sign in (a GitHub account works), open Cloudhal, pick your language. Every string is *Waiting for review*. Fix what reads wrong; Weblate checks every `{argument}` and plural form.
3. **To approve strings**, ask here for the reviewer role for your language. Reviewers approve strings on Weblate; once every string is approved, the owner marks the language reviewed in Studio and the menu stops calling it machine translated.
4. **Or in the repository**, if you prefer Git: [§7 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#7-reviewing-your-language) (export, edit the JSON, `pnpm i18n:import`, a pull request).

More: [Help translate Cloudhal](https://cloudhal.dev/docs/guides/help-translate).

## Glossary

Studio coins a few terms; Indonesian should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Indonesian |
|---|---|
| collection | Koleksi |
| entry | Entri |
| field | Kolom |
| listing fields | Kolom daftar |
| structured data | Data terstruktur |
| expiry | Kedaluwarsa |
| Leave lists | Keluarkan dari daftar |
| Hide the page | Sembunyikan halaman |
| Ended (collection rule) | Berakhir (aturan koleksi) |
| is before | sebelum |
| is on or before | pada atau sebelum |
| is after | setelah |
| is on or after | pada atau setelah |
| is less than | kurang dari |
| is at most | paling banyak |
| is greater than | lebih dari |
| is at least | paling sedikit |
| connected agent | Agen terhubung |
| agent key | kunci agen |
| self-registered | Terdaftar sendiri |
| not verified | tidak terverifikasi |
| setup link | tautan penyiapan |
| permissions | Izin |
| agent mode | Mode agen |
| Approve | Setujui |
| Deny | Tolak |
| Disconnect | Putuskan koneksi |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/id.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/id.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Indonesian line at the top was written by an AI as well; corrections welcome.
