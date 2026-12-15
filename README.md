# Pocket Rates

Scan a printed price or enter an amount to compare it in up to three currencies. Pocket Rates is a mobile-first web app that also works from your Home Screen.

[Open the web app](https://rupiah-pocket.pages.dev/)

## Use it

1. Choose the price currency beside the amount. Tap a result currency to choose your comparisons.
2. Tap **Scan price**, allow camera access, and point it at a price anywhere in the preview. When several prices are highlighted, tap the one you want to convert. Tap an unread shelf label for a closer scan that straightens angled text. A repeated reading locks the price and freezes the recognized frame. Tap **Scan next tag** to resume. The reader remembers which image-processing mode worked for each currency on this device. For a bare number or a shared symbol such as $, the price currency you selected determines the conversion.
3. For manual entry, use the keypad or phone keyboard. IDR keeps the thousands shortcut (`50` means Rp50,000). Other currencies use ordinary units. The scanner always reads the full printed price.

For IDR, the scanner also reads formats such as `Rp25.000`, `25.000,-`, and `25K`. The camera needs HTTPS or localhost. Recognition runs on your device. Open the scanner online the first time to load the price reader. The calculator saves daily rates for offline use. Reference rates exclude bank and card fees. [ExchangeRate-API](https://www.exchangerate-api.com/) · [Fallback provider](https://github.com/fawazahmed0/exchange-api)

## Development

Serve this directory with `python3 -m http.server 4173` and open http://localhost:4173/. Run `npm test` for amount parsing, rate handling, and scanned-price checks.

The static site has no build step. The scanner loads Tesseract.js 6.0.1, Tesseract.js Core 6.0.0 and the English fast integer model from @tesseract.js-data/eng 1.0.0 on demand. These Apache-2.0 components and bundled notices are in vendor/ocr.

Cloudflare Pages deploys pushes to main with build command `exit 0` and output directory `.`. Bump the cache version in sw.js when updating app assets.
