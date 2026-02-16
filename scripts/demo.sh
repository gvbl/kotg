#!/usr/bin/env bash
#
# KOTG Demo Script
#
# Runs the full demo: mock upstream + gateway + test calls.
# This is a convenience wrapper around `kotg demo`.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

cd "$PROJECT_ROOT"

# Check if pnpm is available
if ! command -v pnpm &> /dev/null; then
    echo "Error: pnpm is required. Install it with: npm install -g pnpm"
    exit 1
fi

# Check Node version
NODE_VERSION=$(node -v | cut -d. -f1 | tr -d 'v')
if [ "$NODE_VERSION" -lt 20 ]; then
    echo "Error: Node 20+ is required. Current version: $(node -v)"
    exit 1
fi

# Install dependencies if needed
if [ ! -d "node_modules" ]; then
    echo "Installing dependencies..."
    pnpm install
fi

# Run the demo
echo ""
exec pnpm run demo
