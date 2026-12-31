# prompt-ci

**Test your LLM prompts like code.**

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Node.js 20+](https://img.shields.io/badge/node-20%2B-339933.svg?logo=nodejs&logoColor=white)](#requirements)
[![Version](https://img.shields.io/badge/version-0.1.0-blue.svg)](#project-status)

prompt-ci brings software engineering discipline to prompt development. Define prompts in `.prompt.yaml`, write inline assertions, and run `promptci run` — in CI or locally — to catch regressions before they reach production.

> **Project status:** v0.1.0, early days. prompt-ci is **not published to npm yet** — build it from source as shown below. A live overview is at <https://laseunghyun.github.io/prompt-ci/>.

---

## Why?

- **Prompt drift is silent.** When you tweak a prompt, you have no way to know what else broke. prompt-ci gives you a regression suite.
- **No test harness exists.** Most teams validate prompts by eyeballing outputs in a chat window. prompt-ci gives you 12 assertion types, from `contains` to `custom-fn`.
- **Manual evaluation doesn't scale.** Running prompt variants by hand across dozens of test cases is slow and inconsistent. prompt-ci runs them in parallel and stores every result in SQLite.

---

## Requirements

- **Node.js 20 or newer** (built and tested on Node 22)
- **npm 10+** — this is an npm-workspaces + Turborepo monorepo
- An API key for at least one provider: `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or a local [Ollama](https://ollama.com) server

---

## Quick Start

**Step 1 — Clone and build**

```bash
git clone https://github.com/LaSeunghyun/prompt-ci.git
cd prompt-ci
npm install
npm run build
npm install   # links the `promptci` bin now that packages/cli/dist exists
```

`npx promptci --help` should now print the CLI help. You can also run the built CLI directly without linking: `node packages/cli/dist/index.js --help`.

**Step 2 — Create a prompt file**

```yaml
# prompts/summarize.prompt.yaml
name: summarize-article
model: gpt-4o-mini
temperature: 0.3

system: You are a concise summarizer.

template: |
  Summarize the following in {{style}} style:
  {{article}}

variables:
  style:
    default: bullet-points
  article:
    required: true

tests:
  - name: contains-key-terms
    vars:
      style: bullet-points
      article: "AI is transforming healthcare..."
    assertions:
      - type: contains
        value: AI
      - type: max-tokens
        value: 300
      - type: cost-limit
        value: 0.01
```

**Step 3 — Run**

```bash
export OPENAI_API_KEY=sk-...
npx promptci run
```

`promptci run` reads `prompts/**/*.prompt.yaml` by default. Pass another glob as the first argument to override it (for example `npx promptci run 'evals/**/*.prompt.yaml'`), or an exact `.prompt.yaml` path to run a single file (for example `npx promptci run prompts/summarize.prompt.yaml`). Directories named `node_modules` and `.git` are not scanned.

Example output:

```text
$ npx promptci run
Running 3 tests across 1 prompts...

══════════════════════════════════════════════════
  Prompt CI Eval Run
══════════════════════════════════════════════════
  Run ID : V1StGXR8_Z5jdHi6B-myT
  Started: 2026-03-29T08:00:00.000Z

  ▸ summarize-article
    PASS  contains-key-terms  score=1.000  $0.0008  840ms  gpt-4o-mini

──────────────────────────────────────────────────
  Summary
──────────────────────────────────────────────────
  Tests   : 1/1 passed  0 failed  100.0%
  Score   : 1.000 avg
  Cost    : $0.0008
  Time    : 1.20s  (312 tokens)

  All tests passed!
```

The command exits with code `1` when any test fails, so it works as a CI gate. To try the CLI without calling a provider, add `--dry-run` (assertions are marked as skipped and count as failures).

---

## Features

| Feature | Description |
|---|---|
| `.prompt.yaml` format | One file per prompt: model settings, a `{{variable}}` template, variable declarations, and inline test cases |
| 12 assertion types | `contains`, `not-contains`, `regex`, `not-regex`, `json-schema`, `is-json`, `max-tokens`, `cost-limit`, `max-latency`, `llm-judge`, `similarity`, `custom-fn` |
| Multi-provider | OpenAI, Anthropic, and Ollama (local) out of the box, behind the `ProviderAdapter` interface |
| 5 reporters | Console (ANSI colours), JSON, HTML (self-contained dark theme), Markdown, and CI (GitHub Actions annotations) |
| SQLite history | Every run is stored locally in `.promptci/history.db`. Browse it with `promptci history` and compare two runs with `promptci diff` |
| Variable resolution | Prompt defaults < test-case `vars` < `PROMPTCI_VAR_<NAME>` environment variables |
| Retry with backoff | Up to 2 retries on HTTP 429 / 5xx and network errors, with exponential backoff and jitter |
| Timeouts | Per-test timeout via `timeoutMs` on a test case, `--timeout`, or `timeoutMs` in config |
| Guardrails | Regex assertions reject nested quantifiers that can cause ReDoS; the OpenAI `baseUrl` host is checked against a small SSRF blocklist; prompt globs may not escape the working directory |

### Notes and current limitations

- `custom-fn` loads a local JS module (`.js`, `.mjs`, `.cjs`) at run time and runs it in the prompt-ci process. Only point it at files you trust.
- Cost is estimated from a built-in price table for common OpenAI, Anthropic and Gemini models. Models that are not in the table report `$0`.
- With `--dry-run`, assertions are not evaluated and are reported as failed, so the run exits `1`.

---

## Assertion Types

| Type | What it checks | Example value |
|---|---|---|
| `contains` | Output contains a literal string | `"positive"` |
| `not-contains` | Output does not contain a string | `"error"` |
| `regex` | Output matches a regular expression | `"^(yes\|no)$"` |
| `not-regex` | Output does not match a pattern | `"\\bsorry\\b"` |
| `json-schema` | Output is valid JSON matching a JSON Schema | `{ type: object, required: [id] }` |
| `is-json` | Output is parseable JSON (any shape) | _(no value needed)_ |
| `max-tokens` | Total tokens used ≤ N | `300` |
| `cost-limit` | Call cost was ≤ $N | `0.01` |
| `max-latency` | Response arrived within N ms | `5000` |
| `llm-judge` | A judge model scores output against criteria (pass at score ≥ 0.7) | see below |
| `similarity` | Word-overlap (Jaccard) similarity to a reference string ≥ threshold (default 0.6) | `reference: "..."`, `value: 0.8` |
| `custom-fn` | Runs your own JS function against the output | `fn: "./checks/has-citation.js"` |

**`llm-judge` example:**

```yaml
assertions:
  - type: llm-judge
    criteria: The summary must not introduce facts not present in the source text.
    judge:
      provider: openai
      model: gpt-4o
```

Each `llm-judge` assertion resolves its judge on its own: its `judge` block overrides `judge` in the config field by field, and anything left unset falls back to `defaultModel` (or the prompt's model).

**`similarity` example:**

```yaml
assertions:
  - type: similarity
    reference: "Positive sentiment detected."
    value: 0.7   # threshold
```

**`custom-fn` example:**

```yaml
assertions:
  - type: custom-fn
    fn: ./checks/has-citation.js
```

```js
// checks/has-citation.js — receives (content, response)
export default function (content, response) {
  const ok = /\[\d+\]/.test(content);
  return { passed: ok, score: ok ? 1 : 0, message: ok ? 'citation found' : 'no citation marker' };
}
```

- The path comes from `fn`, or from `value` when it is a string, and is resolved from the directory where you run `promptci`. Only `.js`, `.mjs`, and `.cjs` files are loaded.
- The module must export a function as `default`, `fn`, or `check`. It is called with `(content, response)` and may return (or resolve to, for async functions):
  - `boolean` — pass/fail, with score `1` or `0`
  - a number between `0` and `1` — used as the score; passes at `≥ 0.5`
  - `{ passed, score?, message? }` — `score` defaults to `1` or `0` from `passed`
- A missing path, an unsupported extension, a missing file, a load error, a non-function export, or an error thrown by the function is reported as a failed assertion (`score: 0`) with a readable message instead of stopping the run.

---

## `.prompt.yaml` Format

```yaml
# ── Identity ──────────────────────────────────────────────────────────────────
name: sentiment-classifier          # required; used in reports and history
description: Classify text sentiment as positive, negative, or neutral
tags: [classification, nlp]

# ── Model settings ────────────────────────────────────────────────────────────
model: gpt-4o-mini                  # required
provider: openai                    # optional; defaults to config.defaultProvider (else openai)
temperature: 0                      # 0–2
maxTokens: 50
topP: 1.0

# ── Prompt content ────────────────────────────────────────────────────────────
system: |
  You are a sentiment classifier. Respond with ONLY one word:
  "positive", "negative", or "neutral". No explanation.

template: |
  Classify the sentiment of this text:
  "{{text}}"

# ── Variable declarations ─────────────────────────────────────────────────────
variables:
  text:
    required: true          # the run fails if this variable is not supplied

# ── Test cases ────────────────────────────────────────────────────────────────
tests:
  - name: positive-sentiment
    vars:
      text: "I absolutely love this product!"
    assertions:
      - type: contains
        value: positive
      - type: max-tokens
        value: 10

  - name: single-word-response
    vars:
      text: "This is an okay product."
    model: gpt-4o          # optional per-test model override
    assertions:
      - type: regex
        value: "^(positive|negative|neutral)$"
```

`{{variable}}` placeholders are filled from the resolved variables; an unresolved placeholder fails the test. `${ENV_VAR}` placeholders inside prompt files and config files are replaced from the environment when the file is loaded.

A problem in one test case — a missing required variable, an unresolved placeholder, a malformed assertion (for example `json-schema` without a valid schema), a provider that is not configured, or a failed provider call — is recorded as a failed result for that test only. The rest of the run still executes, is reported, and is saved to history. A test whose provider call failed never passes, even if it declares no assertions.

---

## Configuration

Copy `promptci.config.example.yaml` to `promptci.config.yaml` in your project root (or run `promptci init`). API keys are always read from environment variables — never put secrets in config files.

```yaml
# promptci.config.yaml

defaultProvider: openai
defaultModel: gpt-4o-mini

providers:
  openai:
    apiKeyEnv: OPENAI_API_KEY
    # baseUrl: https://my-azure-proxy.example.com   # Azure OpenAI or custom proxy
  anthropic:
    apiKeyEnv: ANTHROPIC_API_KEY
  ollama:
    baseUrl: http://localhost:11434

# LLM-as-judge model (used for llm-judge assertions)
judge:
  provider: openai
  model: gpt-4o

# Runner settings (CLI flags --concurrency / --timeout override these)
concurrency: 5          # parallel test case execution
timeoutMs: 30000        # per-request timeout in milliseconds

# SQLite history location (default: .promptci/history.db)
# storagePath: .promptci

# Reporters used when --reporter is not given on the command line
reporters:
  - console
  # - json
  # - { type: html, output: report.html }
  # - { type: markdown, output: PROMPT_REPORT.md }
  # - ci          # emits GitHub Actions annotations
```

### CLI reference

```text
promptci init                    Scaffold promptci.config.yaml, prompts/example.prompt.yaml and .promptci/

promptci run [glob]              Run all .prompt.yaml files matching glob (default: prompts/**/*.prompt.yaml)
  -c, --concurrency <n>          Max concurrent test executions (default: config concurrency, else 5)
  -t, --timeout <ms>             Per-test timeout in milliseconds (default: config timeoutMs, else 30000)
  --dry-run                      Skip provider calls (assertions are marked as skipped and fail)
  --filter <regex>               Only run tests whose name matches the regex
  --reporter <type>              console | json | html | markdown | ci (repeatable; overrides config reporters)
  --output <path>                File path for json / html / markdown reporters (printed to stdout if omitted)
  --config <path>                Path to promptci.config.yaml

promptci history [-l <n>]        List past runs stored in SQLite (default: last 20)
promptci diff <run1> <run2>      Compare two runs: improved / regressed / unchanged tests
```

### Variable resolution

Later layers win:

1. Prompt-level defaults (`variables.<name>.default`)
2. Test-case `vars`
3. Environment variables prefixed with `PROMPTCI_VAR_` — the variable name is the exact text after the prefix (for example `PROMPTCI_VAR_text=...` sets `text`)

---

## CI Integration

### GitHub Actions

```yaml
# .github/workflows/prompt-ci.yml
name: Prompt CI

on:
  push:
    paths:
      - 'prompts/**'
      - 'promptci.config.yaml'
  pull_request:
    paths:
      - 'prompts/**'

jobs:
  eval:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: 22

      # prompt-ci is not published to npm yet — build it from source
      - name: Build prompt-ci
        run: |
          git clone --depth 1 https://github.com/LaSeunghyun/prompt-ci.git /tmp/prompt-ci
          cd /tmp/prompt-ci
          npm install
          npm run build

      - name: Run prompt evaluations
        run: node /tmp/prompt-ci/packages/cli/dist/index.js run --reporter ci
        env:
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

The `ci` reporter emits [GitHub Actions annotations](https://docs.github.com/en/actions/writing-workflows/choosing-what-your-workflow-does/workflow-commands-for-github-actions) for failed assertions, and a failed run exits non-zero so the job fails.

---

## Development

```bash
npm install
npm run build      # Turborepo: builds packages/core, then packages/cli
npm test           # Vitest (packages/core)
npm run typecheck  # tsc --noEmit across workspaces
```

The monorepo uses [Turborepo](https://turbo.build/):

- `packages/core` — the evaluation engine (parser, providers, assertions, reporters, SQLite store) and its Vitest suite
- `packages/cli` — the `promptci` binary (commander), bundled with tsup

---

## Roadmap

- **Prompt versioning dashboard** — web UI to browse prompt history and plot score trends over time
- **A/B testing** — run two prompt variants against the same test suite and compare them in one command
- **Cost trend tracking** — per-prompt cost graphs stored in SQLite history, with budget alert thresholds in config
- **Slack / webhook notifications** — post a run summary to a Slack channel or any webhook when evaluations complete in CI
- **VS Code extension** — run evaluations for the current `.prompt.yaml` file from the editor

---

## Contributing

```bash
git clone https://github.com/LaSeunghyun/prompt-ci.git
cd prompt-ci
npm install
npm run build
npm test
```

Please open an issue before submitting a large pull request. Bug fixes and documentation improvements are always welcome.

---

## License

MIT — see [LICENSE](LICENSE).
