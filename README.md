# Brain Muscle

Plugin for Claude Code and Codex — model routing policy, context tracking, and session handoff.

## Install

**Claude Code (hook)**

```bash
npx --yes "https://github.com/Dont-Do-it-Now/Brain-Muscle/archive/refs/heads/master.tar.gz"
```

**Uninstall**

```bash
npx --yes "https://github.com/Dont-Do-it-Now/Brain-Muscle/archive/refs/heads/master.tar.gz" --uninstall
npm uninstall -g brain-muscle
```

**Codex plugin**

```bash
npm install -g "https://github.com/Dont-Do-it-Now/Brain-Muscle/archive/refs/heads/master.tar.gz"
codex plugin marketplace add "$(npm root -g)/brain-muscle/plugins"
codex plugin add brain-muscle@brain-muscle-local
```

Then activate in the Codex Plugins Directory and approve the hooks in `/hooks`.

**From source**

```bash
git clone https://github.com/Dont-Do-it-Now/Brain-Muscle brain-muscle
cd brain-muscle && npm install
node scripts/install.js          # Claude Code hook
```

> If you move the directory, re-run `brain-muscle` or `node scripts/install.js` to update the hook path.

## Usage

```bash
bm              # interactive TUI — change mode, toggle resume
bm status       # print current state
bm mode 3       # set mode (1–5)
bm resume on    # enable resume flag
bm resume off
bm usage        # context token usage from session log
bm guard        # check context threshold, write handoff draft if reached
bm models       # list available models
bm help
```

**Modes**

| Mode | Policy |
|------|--------|
| 1 | local / haiku only |
| 2 | haiku, sonnet |
| 3 | haiku, sonnet, opus (default) |
| 4 | sonnet, opus |
| 5 | sonnet, opus (max effort) |

## Notes

- Mode sets a routing preference, not a hard model override — the host applies it at its discretion.
- `resume` stores a flag only; it does not restore a closed session automatically.
- Auto handoff runner (`BM_AUTO_RUNNER=1`) is disabled by default.
- Context usage is read from local session logs and is approximate.

## License

MIT
