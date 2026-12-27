# Indonesian price regions

The scanner uses a small binary classifier on text proposals from the existing PP-OCR detector. When the mobile reader requests an IDR retry it can substitute up to three previously overlooked lines within its six-line limit. It protects aligned columns and leaves the first pass and other currencies unchanged. OCR, price validation and conversion still run separately. No images leave the browser. Training happens offline and does not adapt during use.

## Data

29 source images, including photos of stalls and shelves, packaging, menus and promotional artwork. Each row of labels.json records the original URL, source, SHA-256 and annotation canvas size. Boxes are [left, top, width, height, isPrice] after EXIF orientation. They are selected examples, not exhaustive transcriptions. Zero marks distractors including product names, units, codes, barcodes and a crossed-out former price. Multiple prices from one menu share a split. No synthetic prices or repeated training variants count toward the totals.

| Category | Train prices | Test prices |
| --- | ---: | ---: |
| Market | 15 | 8 |
| Retail | 14 | 4 |
| Restaurant | 35 | 9 |
| Cafe | 51 | 18 |
| Total | 115 | 39 |

There are also 80 training and 35 test negatives. The 22 training images and seven test images have distinct hashes. Five retail images come from the existing Open Prices benchmark and are not independent of earlier scanner development. Third-party images remain with their publishers and are excluded from Git. Source availability may change.

## Reproduce

From the repository root with Node, curl, Chromium at /usr/bin/chromium and Python 3.12 installed, use a virtual environment and an external image directory.

```sh
python -m pip install numpy==2.5.5 pillow==13.0.0 scikit-learn==1.10.0 playwright
python tools/idr/train.py /tmp/idr-images --fetch
python -m http.server 4322 --bind 127.0.0.1
# In another terminal
python tools/idr/evaluate.py /tmp/idr-images http://localhost:4322/
```

Omit --fetch for cached files. Training applies margin jitter to training crops only, extracts gradient features through the same JS module as the worker and folds normalization into the logistic coefficients in idr-weights.js. The browser samples oriented patches directly from frame data. Training uses bilinear resizing of manual rectangles, so the two input distributions differ.

## Evaluation

On isolated test crops, 34/39 prices and 28/35 distractors were classified correctly at zero logit, with ROC AUC 0.893. The sample is small and menu-heavy.

The Chromium diagnostic holds the full image fixed and forces both passes. A proposed or selected line counts when its center lies inside a labeled price. Exact matches also require the correct IDR amount in that region. Union counts each region once across both passes. A region with an incorrect accepted amount is counted separately. Unlabeled locations are excluded. These seven development images informed the changes, so results may differ on new scenes.

To compare the old worker under the same evaluation code, run the following with the server running.

```sh
git show 7b65e41:mobile-worker.js > /tmp/previous-worker.js
python tools/idr/evaluate.py /tmp/idr-images http://localhost:4322/ /tmp/previous-worker.js
```

## Dense menu detection

For IDR frames with at least 24 text candidates, the worker checks the same PP-OCR probability map for smaller and fainter text. Short aligned entries beside longer labels receive priority when at least five entries line up. On crowded menus a forced retry can sample the next six rows. This uses the same model, 352-pixel input limit and six recognition slots per frame. Other currencies retain their existing detection thresholds.

| Metric across 39 labeled regions | Previous | Updated |
| --- | ---: | ---: |
| Proposed on first pass | 20 | 37 |
| Selected on first pass | 7 | 11 |
| Selected across both passes | 10 | 18 |
| Exact on first pass | 5 | 9 |
| Exact across both passes | 6 | 14 |
| Wrong accepted amount across both passes | 1 | 1 |

The gains come from one café menu (701). Of 18 labeled prices, 17 were proposed and four were read correctly on the first pass. A forced retry added four more correct labeled prices. The retail and market scenes were unchanged. The rice sign in 1308 still lost a leading 1, reading Rp 12,000 as Rp 2,000. The restaurant package menu in 619 still produced no accepted prices.

Live scanning retries on misses and may change the field of view. A successful first pass can stop further reads, so the combined count describes diagnostic coverage. Worker times include inference in headless Chromium and exclude camera startup, motion tracking and UI. They do not establish phone latency.
