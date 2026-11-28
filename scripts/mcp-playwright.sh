#!/usr/bin/env bash
# Starts the Playwright MCP server for Kiro (IAC-517). Kiro runs this on the
# Mac as an MCP stdio server: `bash scripts/mcp-playwright.sh`. Everything runs
# inside the dev container. Stdout carries MCP messages only; the build, the
# test server and every message of this script go to stderr.
#
# Why @playwright/mcp 0.0.83: it is the last release built on Playwright 1.64,
# which matches @playwright/test 1.64.1 in package.json. 0.0.84 needs 1.65.
#
# Why --executable-path: 0.0.83 looks for Chromium build 1247, but the dev
# image has the headless shell build 1248. The path is found at run time.
#
# The output folder is /tmp/playwright-mcp in the container, so nothing lands
# in the repo. The browser may reach only the local test server
# (http://127.0.0.1:4173, e2e/server.ts serving the production build).
#
# Why the build runs in the background: Kiro CLI v3 rebuilds its tool list on
# each model request, and a server that connects late can miss a request (it
# did on 2026-11-27, at 3.8 s). The MCP server starts at once and the app comes
# up a few seconds later, so the first page load can fail; the ghost-check skill
# waits and retries. The npx cache sits in the node_modules volume so the
# package is not fetched on every start.
set -eu
cd "$(dirname "$0")/.."

exec docker compose run --rm -T dev sh -c '
set -eu
(
  npm run build >&2
  node e2e/server.ts >&2 &
  wait
) </dev/null >&2 2>&1 &

set -- /ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux-*/chrome-headless-shell
if [ "$#" -gt 1 ]; then
  echo "mcp-playwright: more than one headless shell found under /ms-playwright" >&2
  exit 1
fi
if [ ! -f "$1" ]; then
  echo "mcp-playwright: no headless shell found under /ms-playwright" >&2
  exit 1
fi

npm_config_cache=/app/node_modules/.cache/npm exec npx -y @playwright/mcp@0.0.83 --headless --isolated --browser chromium --executable-path "$1" --output-dir /tmp/playwright-mcp --allowed-origins "http://127.0.0.1:4173"
'
