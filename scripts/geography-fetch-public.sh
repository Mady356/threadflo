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
sha256sum "$OUT"/*.csv "$OUT"/gsod/*.csv
