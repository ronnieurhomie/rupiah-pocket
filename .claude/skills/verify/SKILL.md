---
name: verify
description: Check a change in Pocket Rates by really using it at phone size, before saying it is done or opening a PR.
---

# Verify a change

1. Run `bash scripts/check.sh`. It runs the unit tests, checks every script parses, checks the `sw.js` cache bump, and opens the app at 390px in headless Chrome with outside network blocked and types on the keypad. Fix anything it lists.
2. Go through the part you changed the way someone in a shop would. Copy `scripts/smoke.mjs` into a scratch file outside the repo and extend it: tap the changed controls, switch currencies, try the keyboard input.
3. If the scanner changed, run the camera scenario tests in `tests/` that touch it (they fake the camera with a drawn price tag): serve with `python3 -m http.server 4173`, then `CHROMIUM_PATH=/usr/bin/google-chrome python tests/camera-<name>.py http://localhost:4173/`. They need Playwright for Python; if it can't be installed here, say so.
4. Try one thing that should fail, such as a stock code with no currency mark, an empty amount, or no saved rates, and check the app handles it calmly.
5. Take phone-size screenshots of the changed screen and the failure case and look at them yourself before reporting.
6. Report: what you tapped, what happened, the screenshots, and the `check.sh` output.

If something here is slow, flaky or can't run in this session, say so instead of skipping it.
