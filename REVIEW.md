# Review instructions

Failure in this repo means showing someone a wrong converted price they then pay, or sending camera frames off the device. Either is always Important.

- A claim about behavior needs a file and a line as evidence.
- If a bug is part of a pattern, say so, so every case gets fixed.
- When `prices.js`, `amount.js`, `quick-price.js` or `scanner.js` changes, check thousands separators per currency (Rp25.000 vs $25.00) and that unmarked digit strings are still skipped.
- When app files change, check `sw.js` cache versions were bumped.
- Skip `vendor/`, model weights, and anything `scripts/check.sh` already checks.
- Style and naming are a Nit. Report five of those at most.
