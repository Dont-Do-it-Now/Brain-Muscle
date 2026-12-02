# Brain Muscle

Claude Code / Codex / Antigravity independent plugin for model routing, context optimization, and task-aware session management.

## Features

- **Mode-based model routing** (1–5): tier-based policy, no hardcoded model IDs
- **Platform neutral**: works via `BM_MODEL` env var across Claude Code, Codex, and Antigravity
- **Auto model loading**: fetches active models from Anthropic, Codex cache, and Antigravity
- **Context budgeting**: token-aware file scope management
- **Resume**: auto-resume interrupted tasks within live sessions
- **Local LLM support**: Ollama / LM Studio passthrough

## Install

```bash
npm install
npm run build
node scripts/install.js
```

## Usage

```bash
bm status
bm mode <1-5>
bm models
bm resume on|off|toggle
```

## Model Modes

| Mode | Label | Allowed Tiers |
|------|-------|--------------|
| 1 | Ultra Low | local, haiku |
| 2 | Low | haiku, sonnet |
| 3 | Balanced | haiku, sonnet, opus |
| 4 | High | sonnet, opus |
| 5 | Ultra High | sonnet, opus |

## License

MIT
