#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────
# Saves a few own pages a day from the hosts in research.config.yaml's `savedPagesPerDay`, for the next
# weekly run or midweek pass to read (src/saved-pages.ts). The Kauffman Center's ticket host answers three
# to five pages and then a bot challenge, whatever the pause between them (#344), so its pages are read a
# couple a day. Nothing is committed, no model is called, and the first challenge ends the host's day.
#
# Runs from the dedicated clone by the home machine's cron at 4:40 p.m. local (scripts/home-run-setup.sh
# installs the line), hours from the 6:17 a.m. runs so neither spends the other's pages. It reads the clone as the
# last run left it. The pages go to $XDG_STATE_HOME/kc-this-week/saved-pages (default ~/.local/state/kc-this-week),
# and a line each to save-pages.log beside it; a day with a page not saved exits 1, and the next weekly run's health
# comment lists it.
# ──────────────────────────────────────────────────────────────────────────
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
LOG_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/kc-this-week"
mkdir -p "$LOG_DIR"
LOG="$LOG_DIR/save-pages.log"
STAMP=$(date +%Y-%m-%dT%H:%M)
cd "$ROOT"

# A run resets the clone under this job, so it sits out a day one is going. The lock is only looked at, not kept: a
# run that finds it busy fails.
if ! flock -n "$LOG_DIR/run.lock" true; then
  echo "$STAMP not saved: a run holds the lock" | tee -a "$LOG" >&2
  exit 1
fi

status=0
output=$(timeout -k 30s 15m pnpm exec tsx src/save-pages-cli.ts 2>&1) || status=$?
if [[ -z "$output" ]]; then output="not saved: the job exited $status without a word"; fi
sed "s/^/$STAMP /" <<<"$output" >>"$LOG"
if ((status != 0)); then
  echo "$output" >&2
  exit 1
fi
