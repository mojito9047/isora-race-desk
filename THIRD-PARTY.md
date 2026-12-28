# Work that is not ISORA's

Everything in this repository is Copyright (C) 2026 ISORA, except the following.

## Barlow fonts

`host/fonts/*.woff2` are Barlow and Barlow Condensed, Copyright 2017 The Barlow Project Authors, under the SIL Open Font License 1.1. The licence is in `host/fonts/LICENSE.txt` and goes with the fonts into every build.

## YB Tracking's fleet sheet workbook

The fleet sheet download fills in YB Tracking's own Excel workbook, so that the file is exactly what YB expects. The workbook belongs to YB Tracking and is not in this repository.

To switch the fleet sheet on:

1. Take the fleet sheet workbook that YB Tracking sends to race organizers.
2. Empty the boat rows on the "Fleet Info" sheet, leaving the headings and one blank boat row.
3. Save it as `host/inc/yb-fleetsheet-template.xlsx`. Git ignores this file.
4. Build as usual. Both builds pick the workbook up when it is there, and say so when it is not.

Without the workbook everything else works, and the fleet sheet link answers that the workbook is not installed.

## Rating lists

Ratings are read from the published IRC list and ISORA's YTC sheet at the addresses set in Options. The lists are not copied into this repository.

## The 2026 results in `seed.json`

Race results and standings for 2026 are ISORA's own, as published on isora.org.
