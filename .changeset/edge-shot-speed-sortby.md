---
'@nhl-api-ts/sdk': minor
'@nhl-api-ts/cli': minor
---

Update the EDGE shot-speed `sortBy` buckets to the NHL's new names: `90-100`, `80-90` and `70-80` (were `90-99`, `80-89` and `70-79`, which now return 404). Applies to `edge.skaterShotSpeedTop10` and `edge.teamShotSpeedTop10`.
