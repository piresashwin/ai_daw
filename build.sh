#!/usr/bin/env bash
# Builds the C++ audio host (Release). Run: ./build.sh   Log: logs/build.log
# The first build compiles Tracktion Engine and JUCE: expect 10-20 minutes.
set -u
cd "$(dirname "$0")"
mkdir -p logs; LOG=logs/build.log; echo "Build started $(date)" > "$LOG"
[[ -f audio-host/external/tracktion_engine/modules/juce/CMakeLists.txt ]] || { echo "Tracktion Engine is missing. Run ./setup.sh first."; exit 1; }
JOBS=$(sysctl -n hw.ncpu 2>/dev/null || nproc)
echo "Configuring..."
cmake -S audio-host -B audio-host/build -DCMAKE_BUILD_TYPE=Release >>"$LOG" 2>&1 || { echo "Configure FAILED:"; grep -i error "$LOG" | tail -15; exit 1; }
echo "Building with $JOBS cores (progress in $LOG)..."
cmake --build audio-host/build --config Release --parallel "$JOBS" >>"$LOG" 2>&1 || { echo "Build FAILED:"; grep -i "error" "$LOG" | tail -15; exit 1; }
EXE=$(find audio-host/build -type f \( -name audio-host -o -name audio_host \) -perm -u+x | head -1)
echo "Built: $EXE" | tee -a "$LOG"
echo "Next: ./start.sh"
