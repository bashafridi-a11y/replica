# Bugs

Only reproduced bugs are listed. Severity: S1 data loss, security or core flow blocked · S2 feature broken, no workaround · S3 broken with a workaround, or visibly wrong · S4 cosmetic.

## BUG-1 · S3 · Double click on "Create" makes two projects
- **Steps:** Home → New project → double-click Create.
- **Expected:** one project opens.
- **Actual:** two identical projects appear in Projects.
- **Evidence:** `bughunt.spec.ts` F10/S01 failed with `project-card` count 2 (expected 1).
- **Fix:** the Create handler ignores clicks while one is in progress. Status: **fixed** (this commit).

## BUG-2 · S2 · Double click on "Export" never finishes
- **Steps:** Editor with a clip → Export → double-click Export.
- **Expected:** one export runs and finishes.
- **Actual:** no "Saved" state within 60 s. Two exports start for the same output file and race each other.
- **Evidence:** `bughunt.spec.ts` F01-N timed out waiting for `export-done`; with a single click the same project exports in about 3 s.
- **Fix:** Export ignores clicks while an export is being started. Status: **fixed** (this commit).

## BUG-3 · S3 · Controls without accessible names; timeline not reachable by keyboard
- **Steps:** run axe on the Editor and Export dialog.
- **Expected:** no serious or critical issues.
- **Actual:**
  - 9 inspector sliders had no name (`label`)
  - 13 dropdowns and colour pickers had no name (`select-name`, `label`)
  - the timeline scroller couldn't be focused by keyboard (`scrollable-region-focusable`)
- **Evidence:** the axe output in `bughunt.spec.ts`.
- **Fix:** sliders are named after their field; every dropdown and colour picker has an `aria-label`; the timeline is a focusable, labelled region. Status: **fixed** (this commit).

## BUG-4 · S3 · Text below AA contrast
- **Actual:** white text on the old accent `#7c5cff` was 4.3:1, and faint text `#6b7180` was under 4.5:1.
- **Fix:** accent `#6d4cff` (5.09:1) and faint `#868c99` (5.26:1); `contrast.py` reports 0 failures. Status: **fixed** in the brand commit 57bd9d2.

## Found and fixed earlier, during feature work (kept as regression tests)

| bug | test |
| --- | --- |
| Editor froze on open (selectors returning new arrays) | editor |
| Thumbnails sometimes missing after import (race in media jobs) | editor |
| Canvas drag ignored after typing in the text box (gesture cancelled on blur) | editor |
| Preview drew nothing (two samplers of different types on one texture unit) | all E2E |
| Untagged HD exported with BT.601 colours (preview used BT.709) | phase2 |
| Mono audio 3 dB quieter in export | unit: anim |
| Volume keyframes stepped instead of ramping | unit: anim |
| Assets stuck "processing" when importing several files | phase2 |
| Whisper split characters turned accents into "�" | unit: captions |
| Saving a template turned stickers into slots | phase3 |

## To check (not reproduced)

- Very large imports (hundreds of files) at once: the job queue is bounded, but UI responsiveness hasn't been measured.
- Projects with 1,000+ clips: timeline rendering isn't virtualised.
