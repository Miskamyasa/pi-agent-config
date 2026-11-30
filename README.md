# pi config

My personal configuration and extensions for **pi**, the coding agent.
Download pi at [https://pi.dev/](https://pi.dev/).

## Extensions

### NPM packages

- [pi-ollama-cloud](https://github.com/fgrehm/pi-ollama-cloud) - use [Ollama Cloud](https://ollama.com/) models and fetch tools.
- [pi-mcp-adapter](github.com/nicobailon/pi-mcp-adapter) - bridge for MCP servers and their tools.
- [pi-powerline-footer](https://github.com/nicobailon/pi-powerline-footer) - powerline-style status footer.
- [pi-tool-display](https://github.com/MasuRii/pi-tool-display) - styled tool output.
- [@miskamyasa/pi-model-project-persist](https://github.com/miskamyasa/pi-model-project-persist) - remember the model choice per project.

### Custom

- `bash-diff` - adds styled unified diffs below bash output in the same tool container. Uses RAM snapshots of tracked and non-ignored files in the current Git repository. Keeps bash execution and `pi-tool-display` rendering unchanged. See [limits and scope](agent/extensions/bash-diff/README.md).
- `subagent` - sub-agents (single, parallel, chain) with an isolated context (based on the pi extension examples).
- `slye` - response rewriting in more human language (patched fork of [wtfzambo/speak-like-you-eat](https://github.com/wtfzambo/speak-like-you-eat)).
- `btw` - ask a quick side question in an overlay without interrupting the main conversation (patched fork of [L2ncE/pi-btw](https://github.com/L2ncE/pi-btw)).
- `on-demand-context` - auto-load `CLAUDE.md` / `AGENTS.md` when the model touches a directory (patched fork of [@quartermaster-labs/pi-on-demand-context](https://github.com/Quartermaster-Labs/pi-on-demand-context)).
- `cpa` - aggregates several AI providers behind one `cpa` provider using [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) backend.
- `deepseek-offpeak` - footer indicator for DeepSeek API off-peak billing hours (Chinese public holidays aware).
- `temperature` - per-model sampling temperature overrides for outgoing model requests.
- `session-name` - distills the session name from the first user message, and shows the last user message in the status bar.
- `enh` - `/enh <text>` fixes spelling and grammar with the configured model and puts the result in the prompt box.
- `read-dedup` - answers a repeated read of an unchanged file with a short notice instead of a second copy, and shows the estimated tokens saved.
- `read-sidebar` - `/files` toggles a right-side overlay listing the files the agent read this session, largest token estimate first.

## License

MIT. See [LICENSE](LICENSE).
