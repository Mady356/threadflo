#!/usr/bin/env bash
# Fetch the public inputs for a full geography run into .cache/geography (not committed).
#   scripts/geography-fetch-public.sh [first_year] [last_year] [wmo ids...]
# Defaults: 2019 2024 43003 (Mumbai Santacruz) 42435 (Barmer).
set -euo pipefail
FROM=${1:-2019}; TO=${2:-2024}; shift 2 2>/dev/null || true
WMO=("${@:-43003 42435}"); [ $# -eq 0 ] && WMO=(43003 42435)
OUT=.cache/geography; mkdir -p "$OUT/gsod"
# Census 2011 PCA and Houselisting PCA district totals (mirror of ORGI tables; households and
# population verified against the official A-1 table, see fixtures/geography/census2011/source.json).
for f in pca-total.csv hlpca-total.csv; do
  curl -fsSL -o "$OUT/$f" "https://raw.githubusercontent.com/pigshell/india-census-2011/master/$f"
done
# NOAA GHCN-Daily station list (locations and WMO numbers) and GSOD daily summaries, public domain.
curl -fsSL -o "$OUT/ghcnd-stations.txt" https://noaa-ghcn-pds.s3.amazonaws.com/ghcnd-stations.txt
for id in "${WMO[@]}"; do
  for y in $(seq "$FROM" "$TO"); do
    curl -fsSL -o "$OUT/gsod/${id}099999_${y}.csv" "https://noaa-gsod-pds.s3.amazonaws.com/${y}/${id}099999.csv" || echo "no GSOD file for $id in $y"
  done
done
# V3: NFHS-5 district factsheets (707-district conversion and the CC BY phase-1 conversion used to cross-check it)
# and the VIIRS district night-lights panel. All three are mirrors; see fixtures/geography/sources/manifest.json.
mkdir -p "$OUT/v3"
curl -fsSL -o "$OUT/v3/nfhs5-india.csv" https://raw.githubusercontent.com/SaiSiddhardhaKalla/NFHS/main/India.csv
curl -fsSL -o "$OUT/v3/nfhs5-districts.csv" https://raw.githubusercontent.com/pratapvardhan/NFHS-5/master/NFHS-5-Districts.csv
curl -fsSL -o "$OUT/v3/nl-panel.csv" https://raw.githubusercontent.com/yashveeeeeeer/india-district-nightlights-viirs/main/output/csv/nightlights_district_panel.csv
# Optional, slower: GSOD for every Indian WMO station (about 140 report each year) for district weather.
if [ "${GSOD_ALL:-0}" = "1" ]; then
  mkdir -p "$OUT/gsod-all"
  awk '{print substr($0,81,5)}' fixtures/geography/weather/ghcnd-stations-india-wmo.txt | grep -E '^[0-9]{5}$' | sort -u | while read -r w; do
    for y in $(seq "$FROM" "$TO"); do curl -fsS -o "$OUT/gsod-all/${w}099999_${y}.csv" "https://noaa-gsod-pds.s3.amazonaws.com/${y}/${w}099999.csv" 2>/dev/null || true; done
  done
fi
# Optional, large: Overture places (reads ~260 row groups of the 13 GB release), then counts by district.
#   python3 -I scripts/geography-overture-places.py extract 2026-11-18.0
#   python3 -I scripts/geography-overture-places.py count --directory <pincode.csv>
sha256sum "$OUT"/*.csv "$OUT"/v3/*.csv
npm run -s geography:sources -- --verify
