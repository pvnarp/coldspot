#!/bin/sh
# Starts the Playwright MCP server for Kiro (IAC-517). It runs inside the compose
# service `mcp`, which `.kiro/settings/mcp.json` starts with
# `docker compose --progress quiet run --rm -T mcp`. Nothing in this file runs on
# the Mac. Stdout carries MCP messages only; the build, the test server and
# every message of this script go to stderr.
#
# The `mcp` service has no network, so the browser and this server reach only
# the container's own loopback: the app on http://127.0.0.1:4173 (e2e/server.ts
# serving the production build) and that server's stand-in external origin on
# 4174, which --allowed-origins also keeps the browser from navigating to. A
# redirect cannot leave the container, but --allowed-origins does not stop a
# redirect's request. In one test on 2026-11-28, with stand-in servers on 4173
# and 4174 in this service, a 302 from 4173 to 4174 sent one browser request to
# 4174 (its log showed a GET / from HeadlessChrome, matched to that step by
# time), and the page then ended on Chrome's error page. A 302 to an outside
# site failed with ERR_INTERNET_DISCONNECTED, and a script navigation to 4174
# stayed on 4173 and sent no request there.
# The package is fetched by `docker compose run --rm mcp-fetch` into the
# `mcp_npm` volume (again whenever that volume is new) and started here with
# --offline.
#
# Why @playwright/mcp 0.0.83: it is the last release built on Playwright 1.64
# (a 1.64.0 alpha), matching @playwright/test 1.64.1 in package.json. 0.0.84
# needs 1.65.
#
# Why --executable-path: 0.0.83 looks for Chromium build 1247, but the dev
# image has the headless shell build 1248. The path is found at run time.
#
# Why the build runs in the background: Kiro CLI v3 rebuilds its tool list on
# each model request, and a server that connects late can miss a request (it
# did on 2026-11-27, at 3.8 s). The MCP server starts at once and the app comes
# up a few seconds later, so the first page load can fail; the ghost-check skill
# waits and retries. If the build fails or the test server stops, this script
# stops the MCP server, so Kiro sees the server close instead of a page that
# never loads. MCP output files go to /tmp in the container, not the repo.
set -eu

mcp_pid=$$
stop() {
  echo "mcp-playwright: $1, so the MCP server is stopping" >&2
  kill "$mcp_pid" 2>/dev/null || true
  exit 1
}

# npm and Playwright read these two variables too; the image leaves the first
# unset and sets the second to /ms-playwright.
npm_cache=${npm_config_cache:-$HOME/.npm}
browsers=${PLAYWRIGHT_BROWSERS_PATH:-/ms-playwright}

if ! grep -l '"version": "0.0.83"' "$npm_cache"/_npx/*/node_modules/@playwright/mcp/package.json >/dev/null 2>&1; then
  echo "mcp-playwright: @playwright/mcp 0.0.83 is not fetched in this volume. Run: docker compose run --rm mcp-fetch" >&2
  exit 1
fi

set -- "$browsers"/chromium_headless_shell-*/chrome-headless-shell-linux-*/chrome-headless-shell
if [ "$#" -gt 1 ]; then
  echo "mcp-playwright: more than one headless shell found under $browsers" >&2
  exit 1
fi
if [ ! -f "$1" ] || [ ! -x "$1" ]; then
  echo "mcp-playwright: no executable headless shell found under $browsers" >&2
  exit 1
fi

(
  npm run build >&2 || stop "the app build failed"
  node e2e/server.ts >&2 &
  wait $! || true
  stop "the test server stopped"
) </dev/null >&2 2>&1 &

exec npx --offline -y @playwright/mcp@0.0.83 --headless --isolated --browser chromium --executable-path "$1" --output-dir /tmp/playwright-mcp --allowed-origins "http://127.0.0.1:4173"
