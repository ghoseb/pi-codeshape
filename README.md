# pi-codeshape

CodeShape prose shaping and semantic highlighting extension for [Pi](https://pi.dev), inspired by
[simplex-agent's CodeShape implementation](https://github.com/mikeyobrien/simplex-agent/blob/main/src/codeshape/codeshape.zig).

`pi-codeshape` formats explanatory Markdown prose into scannable,
clause-indented rows with semantic prose coloring so long assistant responses read like structured code.
Transformation is display-only: original session transcripts, model context, and copied text are never modified.

```text
The agent records the command
  before it starts the shell
    because replay needs the original decision.
```

## Installation

Install from npm:

```bash
pi install npm:pi-codeshape
```

Or try it for a single session without installing:

```bash
pi -e npm:pi-codeshape
```

Install into the current project only (`.pi/settings.json`):

```bash
pi install -l npm:pi-codeshape
```

## Defaults

- **Layout:** `codeshape` (clause breaks, 2-space subordinate indentation up to 2 levels, semantic prose coloring)
- **Surfaces:** `assistant` only (`user`, `thinking`, `summary`, and `custom` are opt-in)
- **Target width:** `56` columns (automatically clamped to the viewport width on narrower terminals)
- **Streaming:** `blocks` (completed Markdown blocks are shaped and cached
  while the active streaming tail stays unshaped until its block completes)

## What Stays Untouched

Only explanatory paragraphs and list item prose are shaped.
The following Markdown constructs are passed through verbatim:

- Fenced and indented code blocks
- GFM tables
- Blockquotes
- Headings and horizontal rules
- Pre-rendered Mermaid diagram blocks
- Block and inline LaTeX (`$$...$$`, `\[...\]`, `$...$`, `\(...\)`)
- Inline code spans, Markdown links (inline and reference-style), images, autolinks, and bare URLs

Inline emphasis spans (`**bold**`, `*italic*`, `~~strikethrough~~`,
`_italic_`) that cross shaped line breaks are automatically closed and reopened on each row so styling never breaks.

## Usage

### `/codeshape` command

| Command                               | Effect                                                             |
| ------------------------------------- | ------------------------------------------------------------------ |
| `/codeshape`                          | Show current settings                                              |
| `/codeshape <mode>`                   | Set layout mode: `codeshape`, `calm`, `clauses`, `plain`, or `off` |
| `/codeshape width <32-120>`           | Set target prose column width                                      |
| `/codeshape streaming <mode>`         | Set streaming behavior: `blocks`, `end-only`, or `live`            |
| `/codeshape surface <name> <on\|off>` | Toggle shaping on a Pi Markdown surface                            |
| `/codeshape reset`                    | Restore default settings                                           |

Settings are persisted to `~/.pi/agent/codeshape.json`.

### Layout Modes

- `codeshape` — clause breaks, subordinate indentation, and semantic highlighting (connectors, negations,
  quoted strings, numbers/units, acronyms/proper nouns,
  muted punctuation and parentheticals) using your active Pi theme colors
- `calm` — clause breaks and subordinate indentation without semantic prose colors
- `clauses` — clause breaks without subordinate indentation or semantic prose colors
- `plain` — ordinary width-aware wrapping to the target column width
- `off` — disable transformation completely

### Surfaces

| Surface     | Default | What it covers in Pi                                                                                            |
| ----------- | ------- | --------------------------------------------------------------------------------------------------------------- |
| `assistant` | on      | Assistant responses                                                                                             |
| `user`      | off     | User prompts in the transcript                                                                                  |
| `thinking`  | off     | Assistant thinking blocks (`assistant-thinking`, rendered in `calm` layout to preserve dimmed thinking styling) |
| `summary`   | off     | Expanded branch and compaction summaries                                                                        |
| `custom`    | off     | Extension-injected custom messages without a custom renderer, and expanded skill blocks                         |

### Streaming Modes

- `blocks` — shapes and caches completed Markdown blocks immediately
  while leaving the in-progress trailing block unshaped until it finishes (eliminates reflow jitter)
- `end-only` — waits until streaming finishes, then shapes the completed message
- `live` — shapes the entire message on every streaming delta

### CLI Flags

Override persisted settings for a single Pi run:

```bash
pi --codeshape-layout calm --codeshape-width 64 --codeshape-streaming end-only
```

- `--codeshape-layout <codeshape|calm|clauses|plain|off>`
- `--codeshape-width <32-120>`
- `--codeshape-streaming <blocks|end-only|live>`

## Development

```bash
pnpm install
pnpm check       # oxfmt --check, oxlint --type-aware, tsc --noEmit, vitest
pnpm fmt         # format with oxfmt
pi -e ./src/index.ts
```

## License

MIT
