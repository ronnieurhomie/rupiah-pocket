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

The Chromium diagnostic holds the full image fixed and forces both selection paths, bypassing live retry timing and field-of-view changes. A hit means a selected line center lies inside an annotated price. PP-OCR proposed 20/39. Original selection covered 7/39 and the union with learned retry covered 10/39. These are localization counts. The diagnostic also prints actual accepted amounts per pass. The retry policy was refined after inspecting these images, so these are development results. Confirm generalization with new scenes and measure latency separately on phones.

| Source ID | Labeled | Proposed | First | Combined | Accepted first | Accepted retry |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| 597 | 2 | 2 | 2 | 2 | 47900, 23900 | 47900, 23900 |
| 919 | 2 | 1 | 0 | 1 | none | 15000 |
| 1308 | 6 | 6 | 3 | 4 | 2000 (wrong), 12500 | 2000 (wrong) |
| id57318 | 1 | 1 | 1 | 1 | 19900 | 19900 |
| id125706 | 1 | 1 | 1 | 1 | 15000 | 15000 |
| 701 | 18 | 0 | 0 | 0 | none | none |
| 619 | 9 | 9 | 0 | 1 | none | none |

The additional correct amount came from a rice sign (919). The handwritten sign in 1308 lost a leading 1 on both passes. The cafe list in 701 has no proposals over the labeled prices. A ranking model cannot recover missing proposals.
