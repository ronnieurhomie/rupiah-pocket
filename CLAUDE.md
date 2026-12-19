# Pocket Rates

Mobile-first price converter with an on-device price scanner. README.md explains the app and where each model comes from.

## How changes go live

Cloudflare Pages deploys every push to `main`, so merging a PR is going live. Work on a branch and open a PR; the owner merges. Pushing to `main` and merging are blocked for Claude for that reason.

## Done means

`bash scripts/check.sh` passes and you've followed `.claude/skills/verify/SKILL.md`. Include the output and screenshots when you report. In cloud sessions a Stop hook runs `check.sh` and sends you back if it fails. `scripts/`, `.claude/hooks/`, `.claude/settings.json` and `.github/workflows/` decide what passes, so they're locked; if one looks wrong, stop and say so instead of working around it.

## Things the code doesn't tell you

- Bump `VERSION` in `sw.js` when app files change, and `MOBILE_CACHE` when `vendor/mobile` changes, because phones otherwise keep serving the old copy from cache. `check.sh` catches a missing `VERSION` bump.
- Camera pixels stay on the device and recognition runs there. Keep it that way, because the README promises it.
- The owner isn't technical. Report in plain language: what changed for someone using the app, plus a screenshot.

## Commands

```bash
npm test                          # unit tests, under a second
bash scripts/check.sh             # every check
python3 -m http.server 4173       # serve locally
python tests/camera-pair.py http://localhost:4173/   # camera scenario tests (Playwright for Python + Chromium; set CHROMIUM_PATH)
```
