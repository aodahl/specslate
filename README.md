# Specslate

[![CI](https://github.com/aodahl/specslate/actions/workflows/ci.yml/badge.svg)](https://github.com/aodahl/specslate/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/specslate.svg)](https://www.npmjs.com/package/specslate)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Turn a product idea into **user stories, architecture decisions and clickable wireframes** on a versioned canvas.

Describe a feature in chat. Specslate uses Claude Code to read the project, ask questions and draft a specification. Each round leaves a snapshot you can inspect, compare or branch from.

![Specslate produces a feature specification. Export Markdown and HTML for your own build process or review and file implementation tickets.](docs/images/build-paths.svg)

[Documentation](https://specslate.alexdahl.ca/) · [Watch the walkthrough](https://specslate.alexdahl.ca/#walkthrough) · [Try the demo](#try-the-demo) · [User guide](https://specslate.alexdahl.ca/#guide)

## Try the demo

From a source checkout with Node.js 22.13+ and npm, run

```sh
npm ci
npm run demo
```

Open the printed loopback URL and choose **Move · GO Transit planner**. Switch to **main** in the chat to focus the second snapshot. Click **Plan a train journey** to review changes, then open **Next departures** and swap the stations. Switch to **Favourites** to save and recall a route.

This separate, preloaded demo uses a scripted conversation and sample train times. [See the demo guide](https://specslate.alexdahl.ca/#try-the-demo). Exploring it requires no Claude sign-in. The worksheet lives in memory and resets when you stop the server. Sending a new prompt uses your configured Claude account.

## Use Specslate in your project

Use Node.js 22.13+ and npm. Sign in to Claude Code for agent conversations. From the root of the project you want to design, start Specslate without a global install.

```sh
npx specslate up
```

Or install the CLI globally and run it from your project root.

```sh
npm install -g specslate
specslate up
```

Open the printed URL, create a feature and describe the behaviour you want. The server listens on loopback. Use `specslate up --port 0` for an available port.

From another terminal in the same project root, run `specslate status` to print the live URL, including the port selected by `--port 0`. The default port is `8795`. Run `specslate down` to stop the server, or press Ctrl+C in the terminal running `specslate up`.

**Claude connections.** Choose **Claude MCP · Off** when creating a feature or in worksheet chat to [enable personal MCP tools](https://specslate.alexdahl.ca/#claude-mcp-connections). Connections are off by default. Start with `specslate up --claude-mcp` to enable them by default for this server session.

**Project privacy.** Worksheets and chat history live in SQLite under `.specslate/`. Agent conversations send prompts and relevant project context to Claude. Review [project access](https://specslate.alexdahl.ca/#project-context) and [storage and backups](https://specslate.alexdahl.ca/#project-storage-and-configuration) before working with sensitive projects.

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

Specslate is licensed under the [MIT License](LICENSE). Each production build includes the licenses for bundled frontend dependencies in `dist/THIRD_PARTY_NOTICES.md`.
