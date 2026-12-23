# Specslate

Turn a product idea into **user stories, architecture decisions and clickable wireframes** on a versioned canvas.

Describe a feature in chat. Specslate uses Claude Code to read the project, ask questions and draft a specification. Each round leaves a snapshot you can inspect, compare or branch from.

![Specslate produces a feature specification. Export Markdown and HTML for your own build process or review and file tickets in Autobuild.](docs/images/build-paths.svg)

[![Watch the initial spec video. Specslate asks how to handle live train updates.](docs/images/initial-questions.png)](docs/videos/01-initial-spec.mp4)

[Watch all three videos](#watch-a-spec-evolve) · [Try the demo](#try-the-demo) · [Read the guide](docs/guide.md)

## Watch a spec evolve

> Let riders choose two GO stations and see the next trains home.

These recordings follow one Specslate worksheet from the first prompt to a build handoff. Claude generated the questions, documents and wireframe during the session. The videos shorten the waits between steps.

1. [Create the initial spec · 54 seconds](docs/videos/01-initial-spec.mp4) — Answer seven questions and request a one-tap return trip. Follow that request into the acceptance criteria and try the swap in the wireframe.
2. [Revise the spec · 33 seconds](docs/videos/02-revise-spec.mp4) — Hide cancelled trains while keeping three usable departures. Compare the two snapshots and check the revised departure board.
3. [Prepare an Autobuild handoff · 40 seconds](docs/videos/03-autobuild-handoff.mp4) — Trace the cancellation rule to a proposed ticket, inspect its history and select it with its prerequisite. This recording uses a simulated Autobuild board. No real tickets or builds were created.

## Try the demo

From a source checkout with Node.js 22.13+ and npm, run

```sh
npm ci
npm run demo
```

Open the printed loopback URL and choose **Move · GO Transit planner**. Switch to **main** in the chat to focus the second snapshot. Click **Plan a train journey** to review changes, then open **Next departures** and swap the stations. Switch to **Favourites** to save and recall a route.

This separate, preloaded demo uses a scripted conversation and sample train times. [See the sample worksheet](docs/images/worksheet.png) or [watch the demo GIF](docs/images/walkthrough.gif). Exploring it requires no Claude sign-in. The worksheet lives in memory and resets when you stop the server. Sending a new prompt uses your configured Claude account.

## Use Specslate in your project

Sign in to Claude Code for agent conversations. From the Specslate source checkout, build and install the CLI with Node.js 22.13+ and npm.

```sh
npm ci
npm pack
npm install --global ./specslate-0.1.0.tgz
```

Then run the following in the project you want to design.

```sh
specslate init
specslate up
```

Open the printed URL, create a feature and describe the behaviour you want. The server listens on loopback. Use `specslate up --port 0` for an available port.

**Project privacy.** Worksheets and chat history live in SQLite under `.specslate/`. Agent conversations send prompts and relevant project context to Claude. Review [project access](docs/guide.md#project-context) and [storage and backups](docs/guide.md#project-storage-and-configuration) before working with sensitive projects.

## From design to implementation

- [Compare snapshots and merge branches](docs/guide.md#history-and-branches) to bring an alternative design back into the main specification.
- [Publish a specification](docs/guide.md#publishing-a-specification) as Markdown and HTML on a local Git branch.
- Optionally [hand off to Autobuild](docs/autobuild.md), a separate tool for implementation. Track progress against acceptance criteria and bring follow-up decisions back into the worksheet.

## Roadmap

Optional Google Drive sync is planned for sharing worksheets with collaborators. Today, worksheets stay on your machine.

## Development

Specslate uses React, TypeScript, React Flow, Node.js and SQLite. See the [configuration guide](docs/guide.md#settings).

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
