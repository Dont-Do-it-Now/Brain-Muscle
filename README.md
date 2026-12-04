# Brain Muscle

Plugin for Claude Code and Codex — model routing policy, context tracking, and session handoff.

## Install

If `npx` is not available, install [Node.js LTS](https://nodejs.org/), open a new terminal, and try again. Verify it with `npx --version`.

**Claude Code (hook)**

```bash
npx --yes "Dont-Do-it-Now/Brain-Muscle"
```

**Uninstall**

```bash
npx --yes "Dont-Do-it-Now/Brain-Muscle" --uninstall
npm uninstall -g brain-muscle
```

**Repair duplicate Claude hooks**

```bash
npx --yes "Dont-Do-it-Now/Brain-Muscle" --cleanup
```

`--cleanup`은 중복·이전 경로의 Brain Muscle 훅 등록만 제거한 뒤 Brain Muscle 훅 하나를 다시 등록합니다. 다른 프로그램의 훅은 변경하지 않습니다.

**Codex plugin**

```bash
codex plugin marketplace add "Dont-Do-it-Now/Brain-Muscle" --ref master
codex plugin add brain-muscle@brain-muscle
```

Then activate the plugin in Codex and approve the hooks in `/hooks`.
같은 플러그인의 로컬 마켓플레이스(`brain-muscle-local`)를 함께 등록하지 마세요. 원격 설치와 로컬 설치를 동시에 활성화하면 훅이 중복 실행됩니다.

**From source**

```bash
git clone https://github.com/Dont-Do-it-Now/Brain-Muscle brain-muscle
cd brain-muscle && npm install
node scripts/install.js          # Claude Code hook
```

> If you move the directory, re-run `brain-muscle` or `node scripts/install.js` to update the hook path.

## Usage

```bash
npx --yes --package "github:Dont-Do-it-Now/Brain-Muscle" bm  # interactive TUI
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
