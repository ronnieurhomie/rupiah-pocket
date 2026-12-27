#!/bin/bash
# Every check Claude must pass before it says a change is done. Runs from a fresh clone in well under a minute.
# Prints a short list of what failed and exits non-zero if anything did.
cd "$(dirname "$0")/.." || exit 1
failed=()
# Record a failure with the last lines of its log, so the reason is right there.
fail() { failed+=("$1:"$'\n'"$(tail -n 15 "$2" 2>/dev/null | sed 's/^/    /')"); }

# 1. Unit tests: amount parsing, rates, scanned prices
npm test >/tmp/check-test.log 2>&1 || fail "npm test" /tmp/check-test.log

# 2. Every app script parses
: >/tmp/check-syntax.log
for f in *.js; do node --check "$f" >>/tmp/check-syntax.log 2>&1 || echo "  in $f" >>/tmp/check-syntax.log; done
grep -q "in " /tmp/check-syntax.log && fail "syntax error" /tmp/check-syntax.log

version=$(sed -n "s/^const VERSION='pocket-rates-\(v[0-9]*\)';/\1/p" sw.js)
if [ -z "$version" ] || ! grep -Fq "id=\"app-version\">$version</span>" index.html; then
  failed+=("Version in index.html must match sw.js")
fi

# 3. Changed app files need a new cache version in sw.js, or phones keep the old copy
base=$(git merge-base HEAD origin/main 2>/dev/null)
if [ -n "$base" ]; then
  changed=$( { git diff --name-only "$base"; git diff --name-only; git ls-files --others --exclude-standard; } | sort -u)
  assets=$(echo "$changed" | grep -E '^(index\.html|[^/]+\.(js|css|wasm|webmanifest)|icons/|vendor/)' | grep -vE '^(sw\.js|test-.*\.mjs)$')
  if [ -n "$assets" ] && ! git diff "$base" -- sw.js | grep -qE '^\+.*(VERSION|MOBILE_CACHE)'; then
    failed+=("app files changed but the cache version in sw.js wasn't bumped:"$'\n'"$(echo "$assets" | sed 's/^/    /')")
  fi
fi

# 4. Opens at phone size in headless Chrome, offline, and types on the keypad
export PW_CORE="${TMPDIR:-/tmp}/claude-playwright-core"
[ -d "$PW_CORE/node_modules/playwright-core" ] || npm i --prefix "$PW_CORE" playwright-core@1.66.1 --no-audit --no-fund >/dev/null 2>&1
node scripts/smoke.mjs /tmp/pocket-smoke.png >/tmp/check-smoke.log 2>&1 || fail "phone smoke test" /tmp/check-smoke.log

if [ ${#failed[@]} -eq 0 ]; then echo "all checks passed"; exit 0; fi
echo "checks failed:"; printf -- '- %s\n' "${failed[@]}"
exit 1
