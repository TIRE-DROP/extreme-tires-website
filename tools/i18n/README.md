# Site languages (extremetires.com)

`site/i18n/et-i18n.js` replaces every EN/ES switch on the Shopify theme with one five-language menu and lays Haitian Creole (ht),
Portuguese (pt) and French (fr) over the English page. Spanish keeps the theme's own text; `es.js` fills lines the theme only has in English.

**Fix or add a line:** put it in `fix.json` under the language, `"English line": "translation"`, then run `node tools/i18n/build.js`, commit and merge.
Write numbers in the key as `{0}`, `{1}` and inline tags as `<a>`, `<b>`. A line that is not listed stays in English.
**Everything else:** `list.json` holds the English lines, `tr/out-<lang>-N.txt` the translations (`line number|text`), `tr/BRIEF.md` the glossary.

- Left in English on purpose: legal pages, SMS consent text, blog articles.
- Quote and booking requests get "Customer language: ..." at the start of the notes.
- Off switch: remove the `et-i18n.js` script tag from the theme layouts.
