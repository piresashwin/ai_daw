#!/usr/bin/env bash
# Checks a running audio host (start.sh starts one).
cd "$(dirname "$0")" && node audio-host/scripts/smoke.mjs | tee logs/smoke.log
