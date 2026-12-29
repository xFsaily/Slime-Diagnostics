#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
flatc=${FLATC:-flatc}
if [[ -z "${FLATC:-}" && -x ./flatc ]]; then flatc=./flatc; fi
case "${1:-}" in
    --check) exec python3 generate.py --flatc "$flatc" ;;
    "") exec python3 generate.py --flatc "$flatc" --write ;;
    *) echo "Usage: $0 [--check]" >&2; exit 2 ;;
esac
