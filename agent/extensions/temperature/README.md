# temperature

Per-model sampling temperature overrides for outgoing model requests.

## Configuration

Edit `agent/extensions/temperature/config.json` (in the pi agent dir).
Keys are `"provider/model"` for an exact match, a bare model id, or a
model-id pattern such as `"mistral-*"`. Bare ids and patterns match under
any provider. Values are numbers sent as the top-level `temperature` field
of every provider request for that model:

```json
{
  "*": 0.1,
  "anthropic/claude-opus-5": null,
  "gpt-5.6-sol": null,
  "mistral-*": null
}
```

- `"*"` sets the default for all models.
- Patterns match the full model id. Each `*` matches zero or more characters;
  all other characters are literal. Matching is case-sensitive.
- `null` explicitly leaves a model untouched, even when `"*"` or a lower-priority
  key would match. It does not remove a temperature supplied elsewhere.
- Precedence: exact `"provider/model"`, exact model id, first matching model-id
  pattern in config order, then `"*"`. The global `"*"` is always the last fallback,
  regardless of its position in the file.
- A missing file, an empty file, or `{}` disables the extension.
- An invalid file (bad JSON, values that are not a number or null)
  disables the override and shows a warning at session start.
- Run `/reload` after editing.

Unlike pi's native `samplingParams` (OpenAI-compatible APIs only), this
rewrites the final request payload, so it also covers Anthropic and other
APIs.
