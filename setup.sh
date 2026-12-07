#!/usr/bin/env bash
# One-time setup on macOS (or Linux). Run: ./setup.sh   Log: logs/setup.log
set -u
cd "$(dirname "$0")"
mkdir -p logs; LOG=logs/setup.log; echo "Setup started $(date)" > "$LOG"
TE_COMMIT=a0d03c5d7f2c6c24c7c25f6e8ead39e7cccf2d99
missing=0
check() { if command -v "$1" >/dev/null 2>&1; then echo "OK       $1"; else echo "MISSING  $1: $2"; missing=1; fi; }

check git  "xcode-select --install"
check node "brew install node   (Node 22+)"
check cmake "brew install cmake"
if [[ "$(uname)" == "Darwin" ]] && ! xcode-select -p >/dev/null 2>&1; then
  echo "MISSING  Xcode command line tools: xcode-select --install"; missing=1
else
  check c++ "xcode-select --install"
fi
if [[ $missing == 1 ]]; then echo; echo "Install the missing tools above, then run ./setup.sh again."; exit 1; fi

if [[ -f audio-host/external/tracktion_engine/modules/juce/CMakeLists.txt ]]; then
  echo "OK       Tracktion Engine already downloaded"
else
  echo "Downloading Tracktion Engine and JUCE (a few hundred MB)..."
  { git clone https://github.com/Tracktion/tracktion_engine.git audio-host/external/tracktion_engine &&
    git -C audio-host/external/tracktion_engine checkout "$TE_COMMIT" &&
    git -C audio-host/external/tracktion_engine submodule update --init --recursive; } >>"$LOG" 2>&1 || { echo "FAILED, see $LOG"; exit 1; }
  echo "OK       Tracktion Engine downloaded"
fi

echo "Installing Node packages..."
npm install >>"$LOG" 2>&1 || { echo "FAILED, see $LOG"; exit 1; }
echo "OK       Node packages"
if [[ ! -f .env ]]; then sed 's/^ENGINE=mock/ENGINE=http/' .env.example > .env; echo "OK       created .env (ENGINE=http)"; fi
echo; echo "Setup done. Next: ./build.sh"
