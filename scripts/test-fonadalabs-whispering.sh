#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

echo "Running FonadaLabs Whispering chunk and multipart tests..."
cargo test -p whispering --no-default-features fonadalabs::tests -- --nocapture

echo "FonadaLabs Whispering tests passed."
