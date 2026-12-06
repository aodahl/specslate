# Autospec

Describe a feature or a whole product in a chat, and an agent turns it into specifications: requirements documents (user stories with acceptance criteria), architecture documents (Architecture Decision Records) and clickable wireframes. It reads your project folder and asks what it needs to know first. Each step is drawn on a zoomable, pannable worksheet:

**prompt → agent discussion (questions, answers, decisions) → snapshot of documents and wireframes**

A follow-up prompt starts the next round from the latest snapshot, and the worksheet continues to the right: **snapshot → prompt → discussion → new snapshot**. Documents that are new or changed since the previous snapshot are marked.

## Run it

Requires Node 22+ and Claude Code signed in on this machine. The agent runs on your Claude Code login.

```bash
npm install
npm run dev   # http://localhost:8795
```

## Project folders

Each worksheet belongs to a folder on your machine, usually a repository. The start page asks for the folder first: choose one of the folders in `AUTOSPEC_ROOT` (`~/git` by default), or **Other folder…** to type any absolute path. It then lists that folder's worksheets and lets you start a new one there. The page remembers the last folder you chose.

- **Worksheets are saved in it**, one JSON file each in `.autospec/worksheets/`, meant to be committed with the repo. A file holds the whole worksheet: the chat, questions, decisions, every snapshot with its documents and wireframe HTML, and where you moved nodes. Opening a cloned repo shows the worksheets saved in it. A worksheet's agent conversation can only be continued on the machine where it was started; elsewhere, the next round starts a new conversation from the latest snapshot.

- **The agent reads it.** Before asking questions, it looks through the folder (READMEs, docs, specs from earlier exports and, where needed, code) to reuse its terms and fit the technology already in use. It reads through autospec's own read-only tools (`list_files`, `read_file`, `search_files`), which stay inside the folder: they don't follow links out of it, skip dependency and build folders (`node_modules`, `dist`, `.git`, …), and don't open files that usually hold secrets (`.env*`, `*.pem`, `*.key`, `credentials.json`, …). The agent has no other file, shell or web tools, and none of your Claude Code MCP servers, settings, CLAUDE.md files or hooks.
- **It can bring its own writing rules** (see below).
- **Snapshots export into it**, but only when you click **Export**.

## Features

Each worksheet in a folder is one feature of that project. You name it when you start it, and the name must be unique in the folder. Its export folder is `specs/<feature-name>`. A feature can still hold several requirements documents when it is large.

A feature knows about the project's other features. At every step, the agent is told their names, the summaries of their latest snapshots and their documents, and it can read any of them in full. It reuses their terms, doesn't specify again what they already cover, and tells you when this feature would need another one's decision changed. When a document depends on, builds on or overlaps with a document in another feature, it lists it as **Related**. Related links show in the document panel, and in exports they link to the other feature's export folder.

## Writing rules

The agent follows four Markdown files in [`rules/`](rules/):

| File | What it covers |
| --- | --- |
| `requirements.md` | Requirements documents: scope, user stories, ID numbering, acceptance criteria |
| `architecture.md` | Architecture documents: scope, capability summary, ADRs |
| `questions.md` | How the agent asks questions and records decisions |
| `wireframes.md` | What the wireframes show and how |

A project folder can replace any of them with a file of the same name in `.autospec/rules/`, for example `<folder>/.autospec/rules/requirements.md`. Rules are read again at every agent step, so an edit applies from the next step. The ID formats (`REQ-<ACRONYM>-NNN`, `AC-<ACRONYM>-NNN.N`, `ADR-NNN`) and the wireframe sandbox limits are fixed by the app's tools and can't be changed by rules.

## Exporting

**Export** on the latest snapshot writes it as files into a folder inside the worksheet's folder, `specs/<feature-name>` unless you choose another when you export:

```
specs/meal-planner/
  README.md                  what the snapshot holds, with links
  requirements/<key>.md
  architecture/<key>.md      links to the requirements it supports
  wireframes/<key>.html      opens in a browser
  .autospec-export.json      which worksheet wrote which files
```

Exporting again overwrites those files and deletes the ones the snapshot no longer has. Autospec only deletes files it wrote itself, and it won't export into a folder that already holds other files, or another worksheet's export.

## Using the worksheet

- **Hover** over a document to see its user stories or ADRs. **Click** it to open the whole document, which you can copy as Markdown. Hover over the discussion to see all of it.
- **Wireframes** sit in a box below each snapshot, as live thumbnails. **Click** one to open it full size and click through it, switch to the round's other wireframes, try a narrow width, or open it in a tab of its own. They run sandboxed, with no network access.
- **Drag** nodes to rearrange them; their positions are saved.
- The chat panel holds the conversation. While the agent is waiting on you, its questions appear there with options; the first option is its recommendation.

## Settings

| Variable | Default | |
| --- | --- | --- |
| `AUTOSPEC_ROOT` | `~/git` | The folder whose subfolders the start page offers |
| `AUTOSPEC_FOLDER` | none | The folder selected by default for new worksheets |
| `AUTOSPEC_MODEL` | `claude-opus-5-5` | Agent model |
| `AUTOSPEC_EFFORT` | `medium` | Agent effort |
| `PORT` | `8795` | |

`npm test` runs the tests and `npm run typecheck` checks types. `npm run build` then `npm start` serves the built page instead of Vite's dev server.
