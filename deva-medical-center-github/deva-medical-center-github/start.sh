#!/bin/sh
# Deva Medical Center website — start script for macOS / Linux
cd "$(dirname "$0")"
command -v node >/dev/null 2>&1 || { echo "Node.js is not installed. Download it from https://nodejs.org (version 22 or newer)."; exit 1; }
[ -d node_modules ] || npm install
echo "Website:      http://localhost:3000"
echo "Staff portal: http://localhost:3000/admin"
node server.js
