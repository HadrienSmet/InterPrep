@AGENTS.md

## Claude Code specifics

- The canonical agent guide is `AGENTS.md` (imported above) so that every tool (Claude Code, Kilo Code, Codex, Cursor…) shares the same rules. Edit `AGENTS.md`, not this file, for general rules.
- App-level guides are loaded automatically when working inside `apps/server` or `apps/web` (their `CLAUDE.md` imports their `AGENTS.md`).
- The developer works on Windows (PowerShell / Git Bash). Prefer commands that work in both, and forward slashes in paths.
- The owner writes in French. Code identifiers, docs and commit messages are in English; existing comments mix French and English — write new comments in English.
