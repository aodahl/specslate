# Specslate

[![CI](https://github.com/aodahl/specslate/actions/workflows/ci.yml/badge.svg)](https://github.com/aodahl/specslate/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/specslate.svg)](https://www.npmjs.com/package/specslate)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)

Turn a product idea into **user stories, architecture decisions and clickable wireframes** on a versioned canvas.

Describe a feature in chat. Specslate uses Claude Code, Codex CLI or Pi to read the project, ask questions and draft a specification. Each round leaves a snapshot you can inspect, compare or branch from.

![Specslate produces a feature specification. Export Markdown and HTML for your own build process or review and file implementation tickets.](docs/images/build-paths.svg)

[Documentation](https://specslate.alexdahl.ca/) · [Watch the walkthrough](https://specslate.alexdahl.ca/#walkthrough) · [Try the demo](#try-the-demo) · [User guide](https://specslate.alexdahl.ca/#guide)

## Try the demo

From a source checkout with Node.js 22.13+ and npm, run

```sh
npm ci
npm run demo
```

Open the printed loopback URL and choose **Move · GO Transit planner**. Switch to **main** in the chat to focus the second snapshot. Click **Plan a train journey** to review changes, then open **Next departures** and swap the stations. Switch to **Favourites** to save and recall a route.

This separate, preloaded demo uses a scripted conversation and sample train times. [See the demo guide](https://specslate.alexdahl.ca/#try-the-demo). Exploring it requires no sign-in. The worksheet lives in memory and resets when you stop the server. Sending a new prompt uses your selected model.

## Use Specslate in your project

Use Node.js 22.13+ and npm. Choose one provider before starting Specslate.

- **Claude Code** — Sign in to Claude Code.
- **Codex CLI** — Install with `npm install -g @openai/codex`, run `codex login` and choose **Sign in with ChatGPT**. Specslate requires a ChatGPT sign-in for Codex and rejects API-key sessions.
- **Pi** — Install [Pi](https://pi.dev/), run `pi auth login <provider>` or configure an API key, and check `pi --list-models`. Restart Specslate after changing Pi accounts or models.

From the root of the project you want to design, start Specslate without a global install.

```sh
npx specslate up
```

Or install the CLI globally and run it from your project root.

```sh
npm install -g specslate
specslate up
```

Open the printed URL and choose **New feature**. Claude is the default. To switch, click the Claude icon, select **OpenAI** for Codex or **Pi** for Pi, choose a model and reasoning effort, then click **Apply**. Describe the behaviour you want. The server listens on loopback by default. Use `specslate up --port 0` for an available port.

To connect from another device on a trusted network, run `specslate up --host 0.0.0.0`. Open `http://<server-ip>:8795` using the server’s IPv4 address and the selected port. Startup lists the network URLs. `specslate status` prints the local loopback URL. You can also use the machine’s hostname or its `.local` name if your device resolves it. **Specslate has no login.** Anyone who can reach the port can access worksheets and run agents.

Run `specslate up -d` (or `specslate up --detach`) to start in the background. It prints the URL when ready and returns control to your terminal. You can then close the terminal.

From the same project root, run `specslate status` to print the live URL, including the port selected by `--port 0`. The default port is `8795`. Run `specslate down` to stop the server, or press Ctrl+C if you started it in the foreground.

**Model and reasoning.** Click the provider icon in worksheet chat to [change providers, models or reasoning effort](https://specslate.alexdahl.ca/#model-and-reasoning) between turns. Your choice applies to all branches and build reviews for that worksheet. Switching providers shares earlier decisions and answers with the new provider on the next turn.

**OpenAI connections.** Choose **OpenAI MCP · Off** on **New feature** or in worksheet chat to [use the MCP servers enabled in your Codex CLI settings](https://specslate.alexdahl.ca/#openai-mcp-connections). Access is off by default and resets when Specslate restarts.

**Claude connections.** Choose **Claude MCP · Off** when creating a feature or in worksheet chat to [enable personal MCP tools](https://specslate.alexdahl.ca/#claude-mcp-connections). Connections are off by default. Start with `specslate up --claude-mcp` to enable them by default for this server session.

**Project privacy.** Worksheets and chat history live in SQLite under `.specslate/`. Agent conversations send prompts and relevant project context to the selected provider. Review [project access](https://specslate.alexdahl.ca/#project-context) and [storage and backups](https://specslate.alexdahl.ca/#project-storage-and-configuration) before working with sensitive projects.

## From design to implementation

- [Compare snapshots and merge branches](https://specslate.alexdahl.ca/#history-and-branches) to bring an alternative design back into the main specification.
- [Publish a specification](https://specslate.alexdahl.ca/#publishing-a-specification) as Markdown and HTML on a local Git branch.
- Optionally [hand off](https://specslate.alexdahl.ca/#autobuild) to [Autobuild](https://autobuild.run), a separate tool for implementation. Track progress against acceptance criteria and bring follow-up decisions back into the worksheet.

## Roadmap

Optional Google Drive sync is planned for sharing worksheets with collaborators. Today, worksheets stay on your machine.

## Development

Specslate uses React, TypeScript, React Flow, Node.js and SQLite. The [user guide](docs/guide.md) and [Autobuild integration notes](docs/autobuild.md) are available in this checkout.

```sh
npm ci
npm run dev        # use this checkout as the project
npm run typecheck
npm test
npm run build
npm start          # serve the production build
```

## License

Copyright (c) 2026 Alexander Dahl (https://alexdahl.ca)

Specslate is licensed under the [Apache License 2.0](LICENSE). Each production build includes the licenses for bundled frontend dependencies in `dist/THIRD_PARTY_NOTICES.md`.
