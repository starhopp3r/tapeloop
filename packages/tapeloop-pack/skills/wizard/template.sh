#!/usr/bin/env bash
#
# A wizard walks a person through steps only they can do, one stage at a time.
# Written by TapeLoop's wizard skill.
#
# Adapted from the wizard template of mattpocock/skills (MIT, Copyright (c) 2026
# Matt Pocock), skills/engineering/wizard/template.sh at the commit TapeLoop pins.
# TapeLoop's version shows install commands for the person to run and never runs
# them, and records what the person sees in a results file instead of .env or
# GitHub secrets.
#
# Everything above the "STAGES" marker is the wizard library: do not hand-edit it.
# Write the stages below the marker.

set -euo pipefail

# ──────────────────────────────────────────────────────────────────────────
# Wizard library: the same in every wizard.
# ──────────────────────────────────────────────────────────────────────────

if [[ -t 1 ]] && command -v tput >/dev/null 2>&1 && [[ "$(tput colors 2>/dev/null || echo 0)" -ge 8 ]]; then
  BOLD=$(tput bold || true); DIM=$(tput dim || printf '\033[2m'); RESET=$(tput sgr0 || true)
  BLUE=$(tput setaf 4 || true); GREEN=$(tput setaf 2 || true); YELLOW=$(tput setaf 3 || true)
else
  BOLD=""; DIM=""; RESET=""; BLUE=""; GREEN=""; YELLOW=""
fi

# Set by the author at the top of the stages section.
TOTAL_STAGES=0
# Where recorded values go: KEY=VALUE lines the agent reads afterwards.
RESULTS_FILE="${RESULTS_FILE:-${TMPDIR:-/tmp}/tapeloop-wizard-results.txt}"

_STAGE_INDEX=0
RECORDED=()  # KEYs recorded this run
TODO=()      # things left for the person to do later

# _clear wipes the terminal so only the current step is on screen. No-op when
# output is not a terminal, so piped logs stay readable.
_clear() {
  [[ -t 1 ]] || return 0
  if command -v tput >/dev/null 2>&1 && tput clear 2>/dev/null; then return 0; fi
  printf '\033[2J\033[3J\033[H'
}

# banner "Title" shows the opening frame and starts a fresh results file.
banner() {
  _clear
  : > "$RESULTS_FILE"
  printf '\n%s%s  %s%s\n' "$BOLD" "$BLUE" "$1" "$RESET"
  printf '%s  %s stages%s\n\n' "$DIM" "$TOTAL_STAGES" "$RESET"
  printf '%s  You do each step; this wizard says exactly what to do and records\n' "$DIM"
  printf '  what you see. It never installs anything itself. Stop any time with\n'
  printf '  Ctrl-C and run it again later.%s\n' "$RESET"
  pause "Ready to start?"
}

# stage "Name" clears the screen, then announces a stage and shows progress.
stage() {
  _clear
  _STAGE_INDEX=$((_STAGE_INDEX + 1))
  printf '\n%s%s▸ Stage %s/%s · %s%s\n' \
    "$BOLD" "$BLUE" "$_STAGE_INDEX" "$TOTAL_STAGES" "$1" "$RESET"
}

# say "..." prints a plain line; step "..." an action the person takes.
say()  { printf '  %s\n' "$1"; }
step() { printf '  %s•%s %s\n' "$BLUE" "$RESET" "$1"; }
note() { printf '  %s%s%s\n' "$DIM" "$1" "$RESET"; }
warn() { printf '  %s⚠ %s%s\n' "$YELLOW" "$1" "$RESET"; }
# source_url URL names where a stage's instructions come from.
source_url() { note "Source: $1"; }

# open_url URL opens it in the person's browser, on macOS, Linux and WSL.
open_url() {
  local url="$1"
  printf '  %s↗ opening%s %s\n' "$GREEN" "$RESET" "$url"
  { if   command -v wslview     >/dev/null 2>&1; then wslview "$url"
    elif command -v explorer.exe >/dev/null 2>&1; then explorer.exe "$url"
    elif command -v xdg-open    >/dev/null 2>&1; then xdg-open "$url"
    elif command -v open        >/dev/null 2>&1; then open "$url"
    else false; fi
  } >/dev/null 2>&1 || warn "could not open a browser; visit it yourself: $url"
}

# show_cmd "command" prints a command for the person to run in another terminal.
# It is never run here.
show_cmd() {
  printf '  %sRun this in another terminal:%s\n' "$BOLD" "$RESET"
  printf '\n      %s\n\n' "$1"
}

# pause "msg" waits for the person to finish the step.
pause() {
  printf '  %s%s%s ' "$DIM" "${1:-Press Enter to continue}" "$RESET"
  read -r _ || true
}

# confirm "question" is a y/N gate; succeeds on yes.
confirm() {
  local reply=""
  printf '  %s? %s [y/N] ' "$YELLOW" "$1"
  read -r reply || true
  [[ "$reply" =~ ^[Yy] ]]
}

# record KEY VALUE writes KEY=VALUE to the results file.
record() {
  printf '%s=%s\n' "$1" "$2" >> "$RESULTS_FILE"
  RECORDED+=("$1")
}

# ask KEY "Prompt" reads a visible answer and records it.
ask() {
  local key="$1" prompt="$2" input=""
  read -e -r -p "  ${BOLD}${prompt}${RESET} " input || true
  record "$key" "$input"
}

# check_tool KEY NAME "version command" looks for NAME on PATH and records what
# it finds. The version command only reads (for example "magic --version").
check_tool() {
  local key="$1" name="$2" probe="${3:-}" found version=""
  if found=$(command -v "$name" 2>/dev/null); then
    [[ -n "$probe" ]] && version=$(bash -c "$probe" 2>&1 | head -n 1 || true)
    printf '  %s✓ found%s %s %s\n' "$GREEN" "$RESET" "$found" "$version"
    record "$key" "found $found ${version}"
  else
    warn "$name is not on PATH yet"
    record "$key" "missing"
    TODO+=("$name is not installed or not on PATH")
  fi
}

# later "text" notes something left for the person to do.
later() { TODO+=("$1"); }

# finish clears, then shows what was recorded and what is left.
finish() {
  _clear
  printf '\n%s%s  ✓ Done%s\n' "$BOLD" "$GREEN" "$RESET"
  (( ${#RECORDED[@]} )) && note "recorded ${#RECORDED[@]} value(s) in $RESULTS_FILE: ${RECORDED[*]}"
  if (( ${#TODO[@]} )); then
    printf '\n'; warn "still to do:"
    for s in "${TODO[@]}"; do note "  - $s"; done
  fi
  printf '\n  Tell TapeLoop the wizard has finished; it reads %s.\n\n' "$RESULTS_FILE"
}

# ──────────────────────────────────────────────────────────────────────────
# STAGES: write this section. One stage() per step the person takes.
# Replace the example below. Set TOTAL_STAGES to match the stages you write,
# and RESULTS_FILE above if this wizard needs its own. Keep every stage inside
# run_wizard and the last line as it is: bash then reads the whole file before
# the first prompt, so an edit while it runs cannot break it.
# ──────────────────────────────────────────────────────────────────────────

run_wizard() {

TOTAL_STAGES=1

banner "Example wizard"

# ── Example stage: replace with the real steps ─────────────────────────────
stage "Example: a tool on PATH"
say "This example only shows the helpers."
source_url "https://example.com/the-page-these-steps-come-from"
show_cmd "the install command, copied from the source above"
pause "Press Enter when the command has finished"
check_tool EXAMPLE_TOOL example-tool "example-tool --version"
# ──────────────────────────────────────────────────────────────────────────

finish
}

run_wizard "$@"; exit
