# React Email vs MJML 6.0.0-alpha.1: measurement

Gate (pre-registered, verbatim): "Adopt only if, for all 14 issues, (a) the projected production size, 76,212 bytes times the largest react/mjml byte ratio, is at most 92,160 bytes; (b) visible text and link hrefs are identical; (c) the screenshots match (judged by the lead)."

## Sizes and render time (second run: viewport meta and MJML's responsive @media rules added)

| run | mjml bytes | react bytes | ratio | mjml ms | react ms |
|---|---|---|---|---|---|
| 341 | 52312 | 46104 | 0.8813 | 220 | 28 |
| 342 | 48900 | 42703 | 0.8733 | 30 | 5 |
| 343 | 50984 | 44441 | 0.8717 | 18 | 10 |
| 344 | 52981 | 46820 | 0.8837 | 15 | 4 |
| 345 | 50869 | 44355 | 0.8719 | 16 | 6 |
| 346 | 53150 | 46112 | 0.8676 | 14 | 4 |
| 347 | 49635 | 43747 | 0.8814 | 14 | 4 |
| 348 | 50679 | 44064 | 0.8695 | 14 | 4 |
| 349 | 56093 | 49294 | 0.8788 | 20 | 5 |
| 350 | 54500 | 47995 | 0.8806 | 15 | 5 |
| 351 | 54538 | 47828 | 0.8770 | 15 | 6 |
| 352 | 50880 | 44199 | 0.8687 | 12 | 4 |
| 353 | 54782 | 47736 | 0.8714 | 20 | 4 |
| 378 | 50145 | 44020 | 0.8779 | 11 | 4 |

Render time is one `render` call per issue inside Docker; the first issue (341) includes module warm-up. The first-run ratios (no viewport/@media, largest 0.8716, projection 66,426) are superseded.

## (a) Projection

Largest ratio: 0.8837 (run 344). 76,212 x 0.8837 = 67,350 bytes. Limit 92,160 bytes. Projection is at or under the limit.

## (b) Parity

`parity.ts`: visible text (head, style and script removed; zero-width characters of the preview filler removed; whitespace collapsed; a space inserted at every non-inline element boundary, because MJML emits spaces between blocks and React Email emits none) and the ordered list of `a[href]`.
Result: text identical and hrefs identical for all 14 runs (8 links per issue, one `<title>` each). Log: /private/tmp/claude-501/s/285279712846/scratchpad/re-out/parity.log

Coverage caveat: none of the 14 selections has a "Sources and coverage" line or an "Ongoing" thread eyebrow (both counts are 0 in the output), so those two code paths of `renderEmailReact` are rendered by neither side here; "Why it matters" and "Not covered today" are present.

## (c) Screenshots (Chrome headless, 700x6000)

Largest by mjml bytes is 349; the smallest is 342 (48,900), not 351 (54,538); 351 was shot as the card said.

- /private/tmp/claude-501/s/285279712846/scratchpad/re-out/349.mjml.png
- /private/tmp/claude-501/s/285279712846/scratchpad/re-out/349.react.png
- /private/tmp/claude-501/s/285279712846/scratchpad/re-out/351.mjml.png
- /private/tmp/claude-501/s/285279712846/scratchpad/re-out/351.react.png
- /private/tmp/claude-501/s/285279712846/scratchpad/re-out/378.mjml.png
- /private/tmp/claude-501/s/285279712846/scratchpad/re-out/378.react.png

HTML files: /private/tmp/claude-501/s/285279712846/scratchpad/re-out/<run>.mjml.html and /private/tmp/claude-501/s/285279712846/scratchpad/re-out/<run>.react.html.

## Other measurements

- Installed size of X/node_modules: 72 MB (`du -sh`).
- Dark mode: the MJML renderer has none (no prefers-color-scheme rule), so none is ported.
- Differences in the React output that the card did not specify, forced by the library:
  - `<a>` from `Link` carries `target="_blank"` (not removable by passing `target: undefined`); plain `<a>` was used where MJML had no component equivalent (inline links in running text).
  - Output contains React comment markers (`<!--$-->`, `<!--html-->`, `<!--head-->`, `<!--body-->`) and a `<meta http-equiv>` and `x-apple-disable-message-reformatting` meta from `Head`.
  - `Preview` adds a second `<title>` by default; set `useTitleTag: false` to keep one.
  - `Body` forces a table wrapper and `lang`/`dir` (set to "und"/"auto" to match MJML).
  - Viewport meta and the `@media (min-width:480px)` rules (plus the `.moz-text-html` copy) are copied from MJML's output with `mj-column-per-` renamed `re-col-per-`; the header columns are `td`s styled `display:inline-block;width:100%`, as MJML's are divs, so they stack below 480px. No MSO conditionals (MJML had Outlook off).

## Mobile screenshots (CDP, `mobile.ts`)

Chrome DevTools Protocol, `Emulation.setDeviceMetricsOverride` 390x844 @2x mobile, `Page.captureScreenshot` with `captureBeyondViewport`. Emulation worked first try. Measured in the page: innerWidth 390, scrollWidth 390 (no horizontal overflow) and the 60% header column 334px wide (stacked, full width) in both renders. PNG heights: 349 mjml 20036 / react 19992; 378 mjml 16684 / react 16640 (px at 2x).

- /private/tmp/claude-501/s/285279712846/scratchpad/re-out/349.mjml.mobile.png
- /private/tmp/claude-501/s/285279712846/scratchpad/re-out/349.react.mobile.png
- /private/tmp/claude-501/s/285279712846/scratchpad/re-out/378.mjml.mobile.png
- /private/tmp/claude-501/s/285279712846/scratchpad/re-out/378.react.mobile.png

## Verdict (lead, 2026-12-05)

(c) judged on runs 378 and 349: desktop 700 px and phone (CDP, 390 px, mobile) screenshots match; the only
difference is a few pixels less space above section headers. Gate passed: (a) about 67 KB projected against
92,160, (b) identical on all 14, (c) match. Not exercised by these 14 issues: the "Sources and coverage" line
and the "Ongoing" thread eyebrow; the port must cover them with `edge_selections.json`. Adopt, components in
`.ts` with `createElement` so the worker keeps running TypeScript without a build.
