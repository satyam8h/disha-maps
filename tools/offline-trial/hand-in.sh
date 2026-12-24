#!/usr/bin/env bash
# Puts out/ on a branch of its own.
set -euo pipefail
cd out && ls -la
git init -q -b "$1"
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add -A
git commit -q -m "Results of ${GITHUB_SHA::7}"
git push -q -f "https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git" "$1"
