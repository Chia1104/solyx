# `@solyx/i18n`

Static translation catalogs, one folder per consumer (`desktop/`, `website/`), one JSON file per locale. `en-US` is the source locale.

## Boundaries

- Keep every locale in a folder key-for-key and variable-for-variable compatible with `en-US`; `tests/locales.test.ts` enforces it.
- Add messages to the owning catalog instead of app-local duplicates or hard-coded UI strings.
- This package exports JSON data only; locale negotiation, formatting and rendering stay in consumers.
- Domain code returns codes and data, not sentences; catalogs turn them into text (for example `risk.*` for `RiskViolation`).

## Wording

- One thing has one name per locale, in every message and in the docs that quote it: a proposal is 提案, a listing 個股, a live account 實盤, a tool 工具, and the app Solyx rather than "the app". `skill` and `server` stay in English in zh-TW.
- A description says what a setting does and the consequence that changes the user's choice, such as cost, privacy or a delete that can't be undone, never how it works.
- Changing a label changes the docs, the README and the privacy policy that quote it.
