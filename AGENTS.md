# MarkVault Local Workflow Rules

## Post-Push Auto-Packaging (Mandatory on macOS)
Whenever changes in this repository are pushed to `origin/main`, **automatically** rebuild, stably sign, install, clean, and restart the local macOS app using the single arm64 fixed-certificate workflow (do not wait to be asked again):

1. Quit the running app cleanly (`osascript -e 'tell application "MarkVault" to quit' || true; sleep 0.5; pkill -x MarkVault || true`).
2. Run `npm run install:mac` — this builds ONLY the single `--mac dir --arm64` bundle, copies it to `/Applications/MarkVault.app`, clears quarantine attributes, and signs it via `scripts/sign-mac-local.mjs` using the permanent `MarkVault Local Dev` certificate in `~/Library/Keychains/markvault-dev.keychain-db` (preserving macOS Screen Recording and Accessibility TCC permissions across rebuilds).
3. Run `rm -rf dist` so build artifacts never bloat the workspace.
4. Launch `/Applications/MarkVault.app` (`open -a /Applications/MarkVault.app`) and verify both `codesign -d --requirements - /Applications/MarkVault.app` (no ad-hoc `cdhash`) and that the process is running.

## Human-Centered Shortcut & Window Ergonomics
When designing or modifying global shortcuts, floating windows, overlays, or focus transitions, always reason holistically about real user intent (focus state, Z-order/occlusion behind other apps, mouse cursor location & multi-monitor display, collapsed/compact vs expanded state, and spawn offsets):
- Never close or hide a window buried behind another app on repeat shortcut — bring it forward and focus it first.
- For standalone plugins and floating desktop widgets invoked outside MarkVault, only close on repeat shortcut when the window is visibly on top (focused or pinned) AND the cursor is within the window (accounting for intentional spawn offsets like Clipboard History's 18px cursor clearance); otherwise refocus or reposition to the user's current screen/cursor.
- For collapsible floating windows (like the mini desktop widget), expand before hiding.

## Keep `markValut设计约束` Synced via MarkVault MCP
Whenever a meaningful new feature, UI/UX convention, architecture boundary, or macOS/Windows compatibility rule is added or updated in MarkVault (excluding trivial one-line fixes), automatically sync the distilled constraint into the MarkVault note `markValut设计约束` (folder `软件设计/设计约束`) via the `markvault` MCP server (`search_notes` → `read_note` → `append_note` / `update_note`), keeping it concise, deduplicated, and aligned with the note's style.


