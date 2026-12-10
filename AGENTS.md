# MarkVault Local Workflow Rules

## Post-Push Auto-Packaging (Mandatory on macOS)
Whenever changes in this repository are pushed to `origin/main`, **automatically** rebuild, stably sign, install, clean, and restart the local macOS app using the single arm64 fixed-certificate workflow (do not wait to be asked again):

1. Quit the running app cleanly (`osascript -e 'tell application "MarkVault" to quit' || true; sleep 0.5; pkill -x MarkVault || true`).
2. Run `npm run install:mac` — this builds ONLY the single `--mac dir --arm64` bundle, copies it to `/Applications/MarkVault.app`, clears quarantine attributes, and signs it via `scripts/sign-mac-local.mjs` using the permanent `MarkVault Local Dev` certificate in `~/Library/Keychains/markvault-dev.keychain-db` (preserving macOS Screen Recording and Accessibility TCC permissions across rebuilds).
3. Run `rm -rf dist` so build artifacts never bloat the workspace.
4. Launch `/Applications/MarkVault.app` (`open -a /Applications/MarkVault.app`) and verify both `codesign -d --requirements - /Applications/MarkVault.app` (no ad-hoc `cdhash`) and that the process is running.
