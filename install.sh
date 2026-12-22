#!/bin/sh
# Installs whereabouts-cli from this folder on macOS or Linux and puts `whereabouts` on your PATH.
# On Windows, run the three npm commands from the README instead.
set -eu
cd "$(dirname "$0")"

command -v node >/dev/null 2>&1 || { echo "Node.js 20 or newer is required: https://nodejs.org" >&2; exit 1; }
major=$(node -p 'process.versions.node.split(".")[0]')
[ "$major" -ge 20 ] || { echo "Node.js 20 or newer is required; found $(node -v)." >&2; exit 1; }

if [ "$(uname -s)" = Linux ] && ! command -v secret-tool >/dev/null 2>&1; then
  echo "secret-tool is required to store the login session in your keyring." >&2
  echo "Debian/Ubuntu: sudo apt install libsecret-tools    Fedora: sudo dnf install libsecret" >&2
  exit 1
fi

npm install
npx playwright install chromium   # the browser used for the login window only
npm link                          # may need sudo, depending on how Node.js was installed

echo
echo "Installed. Next: whereabouts login"
