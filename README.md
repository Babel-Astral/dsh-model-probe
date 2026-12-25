# dsh-model-probe

[中文](README.zh.md) | English

Adds a **Probe** control at the left of the composer tool row: one click sends a minimal request to
the model **currently selected for this session** and tells you whether it is online and how long the
first chunk took.

## Usage

Click the button.

- grey dot **Probe** — not tested yet
- yellow dot **Checking…** — request sent, waiting for the first chunk
- green dot **42 ms** — online; the number is time to first chunk
- red dot **Offline** — no reply; hover for the reason (timeout / adapter error / route not registered)

## What it actually measures

Not a domain ping, and not the provider's health field — it calls `ctx.llm.stream()` through **the
session's own adapter route**, a real request (`maxTokens: 8`). That proves "this route can talk right
now", including auth, quota, model availability and queueing. The cost is a few tokens per click.

Latency is **time to first token (TTFT)** rather than total duration: the perceived stutter is decided
the moment the first character arrives, while total duration is mixed with generation length and
network jitter.

## How the model is resolved

Three fallbacks, because each has a blind spot:

1. `session.requestHeader().config` — the route the session last actually used. Most accurate, but
   empty before the session has sent a message.
2. the `modelSelection` projection — what the user picked in the model selector, covering "selected
   but no request sent yet".
3. `agentDefaultModel.currentSelection()` — the last resort for a brand-new session.

If all three are empty it returns `model-unresolved`, and the UI shows offline with the reason
instead of pretending it probed something.

## Install

```powershell
# install via plugin_manager's install_bundle, or:
$dsh = "E:\deepseek\resources\runtime\cli\bin\dsh.cmd"
& $dsh plugin --profile desktop add "E:\path\to\dsh-model-probe"
```

(The desktop profile must be operated from the CLI while DSH is fully quit; alternatively disable
and re-enable the bundle inside DSH to load it immediately.)

## Configuration

Timeout and output cap are configurable in the profile patch row's `config`:

```yaml
- insert:
    - id: dsh-model-probe
      name: dsh-model-probe
      config:
        timeoutMs: 20000
        maxTokens: 8
```

`timeoutMs` is the deadline for the whole probe (2000–120000), `maxTokens` the output cap for this
call (1–4096). **Note**: some providers reject `max_tokens: 1`; the default of 8 is a compromise.

## Compatibility

`dsh.client.platform = "web"`, Host half has zero runtime dependencies, Node ≥ 20 (uses
`AbortSignal.timeout`). The control depends only on the `slots` service; `locale`, `sessions`, `llm`,
`sessionProjections` and `agentDefaultModel` are read as optional services, degrading step by step
when absent instead of crashing the slot entry.

## License

MIT
