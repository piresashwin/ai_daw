#!/usr/bin/env bash
# Starts the audio host and the brain in the background, then opens the chat. Ctrl+C or "exit" stops everything.
# LM Studio must be running with its server on and the model loaded.
set -u
cd "$(dirname "$0")"
mkdir -p logs
EXE=$(find audio-host/build audio-host/bin -type f \( -name audio-host -o -name audio_host \) -perm -u+x 2>/dev/null | head -1)
[[ -n "$EXE" ]] || { echo "No audio host yet. Run ./build.sh first."; exit 1; }
PROJECT="$HOME/Documents/AI DAW/Untitled"

echo "Starting audio host... (log: logs/audio-host.log)"
"$EXE" --port 7801 --token dev --project "$PROJECT" > logs/audio-host.log 2>&1 &
HOST=$!
sleep 4
echo "Starting brain...      (log: logs/brain.log)"
ENGINE=http npm run start -w @daw/brain > logs/brain.log 2>&1 &
BRAIN=$!
trap 'kill $BRAIN $HOST 2>/dev/null' EXIT
sleep 5
grep "brain:" logs/brain.log

echo
echo "Type a message for the AI, e.g.  make a 4-bar lo-fi beat at 80 bpm with drums, bass and keys"
echo "Other words: play, stop, render, undo, exit.   Renders go to $PROJECT/renders"
echo
npm run chat --silent
