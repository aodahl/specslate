# Autospec

Describe a feature or a whole product in a chat, and an agent turns it into specifications: requirements documents (user stories with acceptance criteria), architecture documents (Architecture Decision Records) and clickable wireframes. It reads your project folder and asks what it needs to know first. Each step is drawn on a zoomable, pannable worksheet:

**prompt → agent discussion (questions, answers, decisions) → snapshot of documents and wireframes**

A follow-up prompt starts the next round from the latest snapshot, and the worksheet continues to the right: **snapshot → prompt → discussion → new snapshot**. Documents that are new or changed since the previous snapshot are marked.

The worksheet works like version control for the spec. Like git showing a branch's head, it shows the latest iteration in full and rolls the earlier ones up, so it stays small however many rounds it has. You can branch from any snapshot to try something, and merge branches back (see [History and branches](#history-and-branches)).

## Run it

Requires Node 22+ and Claude Code signed in on this machine. The agent runs on your Claude Code login.

```bash
npm install
npm run dev   # http://localhost:8795
```

## Project folders

Each worksheet belongs to a folder on your machine, usually a repository. The start page asks for the folder first: choose one of the folders in `AUTOSPEC_ROOT` (`~/git` by default), **Other folder…** to type any absolute path, or **New folder…** to make an empty project folder in `AUTOSPEC_ROOT`. It then lists that folder's worksheets and lets you start a new one there. The page remembers the last folder you chose. To delete a feature, use **Delete** next to it in the list and confirm. Its worksheet is removed for good; files you exported from it stay.

- **Worksheets are saved in it**, one JSON file each in `.autospec/worksheets/`, meant to be committed with the repo. A file holds the whole worksheet: the chat, questions, decisions, every branch and snapshot with its documents and wireframe HTML. Opening a cloned repo shows the worksheets saved in it. Each branch has its own agent conversation, which can only be continued on the machine where it was started; elsewhere, the next round starts a new conversation from the branch's latest snapshot. Worksheets saved by an earlier autospec open with their rounds on the main branch.

- **The agent reads it.** Before asking questions, it looks through the folder (READMEs, docs, specs from earlier exports and, where needed, code) to reuse its terms and fit the technology already in use. It reads through autospec's own read-only tools (`list_files`, `read_file`, `search_files`), which stay inside the folder: they don't follow links out of it, skip dependency and build folders (`node_modules`, `dist`, `.git`, …), and don't open files that usually hold secrets (`.env*`, `*.pem`, `*.key`, `credentials.json`, …). The agent has no other file, shell or web tools, and none of your Claude Code MCP servers, settings, CLAUDE.md files or hooks.
- **It can bring its own writing rules** (see below).
- **Snapshots export into it**, but only when you click **Export**.

## Features

Each worksheet in a folder is one feature of that project. You name it when you start it, and the name must be unique in the folder. Its export folder is `specs/<feature-name>`. A feature can still hold several requirements documents when it is large.

A feature knows about the project's other features. At every step, the agent is told their names, the summaries of their latest snapshots (the heads of their main branches) and their documents, and it can read any of them in full. It reuses their terms, doesn't specify again what they already cover, and tells you when this feature would need another one's decision changed. When a document depends on, builds on or overlaps with a document in another feature, it lists it as **Related**. Related links show in the document panel, and in exports they link to the other feature's export folder.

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

**Export** on a branch's latest snapshot writes it as files into a folder inside the worksheet's folder, `specs/<feature-name>` for the main branch and `specs/<feature-name>--<branch-name>` for another, unless you choose another folder when you export:

```
specs/meal-planner/
  README.md                  what the snapshot holds, with links
  requirements/<key>.md
  architecture/<key>.md      links to the requirements it supports
  wireframes/<key>.html      opens in a browser
  .autospec-export.json      which worksheet wrote which files
```

Exporting again overwrites those files and deletes the ones the snapshot no longer has. Autospec only deletes files it wrote itself, and it won't export into a folder that already holds other files, or another worksheet's export.

## History and branches

**Iterations.** Each round that ends in a snapshot is an iteration. When the agent takes a snapshot, it says whether the round was a **small change** (rewording, a clearer criterion, relabeling a wireframe) and names the **theme** the iteration belongs to, such as "Voting and shopping list". A round that adds or removes a document, wireframe, requirement, acceptance criterion or ADR is never filed as small, whatever the agent says, and neither is the first round of a branch or a merge.

**Roll-up.** Each branch shows its latest iteration in full: prompt, discussion and snapshot, with any round still going after it. Earlier iterations with the same theme roll up into one group, which lists their snapshot summaries. **Unravel** on a group shows its iterations again, and **Roll up** puts them back.

**Small changes** fold into the iteration before them: its snapshot shows the result, with a loop arrow on top labeled with what changed ("↻ Reworded 3 criteria", or "↻ 2 small changes"). Click the label to unravel the small changes into rounds of their own, and again to fold them. What you unravel is remembered in this browser, not saved in the worksheet.

**Branches.** **⑂ Branch** on any snapshot or group (or in the chat, from the branch's head) starts a branch there. Each branch gets a lane below the main one, starting from the snapshot it came from, and rolls up the same way. The chat works on one branch at a time: choose it at the top of the chat, or click a branch's name on the worksheet. Each branch can have one round going at a time, and the agent works on one branch at a time.

**Merging.** **Merge…** in the chat brings another branch into the chat's branch. If the chat's branch has nothing new since the other one left it, the merge simply takes the other branch's documents. Otherwise the agent runs a merge round: it is told what each branch changed since they parted, combines them, and asks you about anything both changed differently. The merge snapshot has both heads as parents, and the merged branch is marked as merged until it changes again.

## Seeing what changed

Every document and wireframe can show what changed since the snapshot before it. For a round still being written, it's compared with the snapshot the round started from. Changes are shown by default; **Hide changes** and **Show changes** switch them for each document and wireframe, and the page remembers the choice.

- **Documents** read like suggestions in a shared document. Inserted words are underlined in green and deleted words struck through in red. A bar in the margin marks each changed block, and requirements, criteria, terms and ADRs that are new or removed show whole. A list at the top has a card per change, such as "Replace *votes* with *rankings*", and clicking a card jumps to that change.
- **Wireframes** outline added elements in green and changed elements in orange. Removed elements come back where they were, faded and outlined in red dashes. A legend counts each kind. Only the page as written is compared: anything its scripts draw later isn't marked, and changes to its styles or scripts are only noted.

## Using the worksheet

- **Hover** over a document to see its user stories or ADRs. **Click** it to open the whole document, which you can copy as Markdown. Hover over the discussion to see all of it.
- **Wireframes** sit in a box below each snapshot, as live thumbnails. **Click** one to open it full size and click through it, switch to the round's other wireframes, try a narrow width, or open it in a tab of its own. They run sandboxed, with no network access.
- The worksheet lays itself out, so nodes can't be dragged.
- The chat panel holds the conversation. While the agent is waiting on you, its questions appear there with options; the first option is its recommendation.
- **On a phone** or a narrow window, the chat covers the worksheet, and the **Chat / Worksheet** button in the header switches between them. The chat opens by itself when the agent has questions for you, and the worksheet comes back when a new snapshot is ready. Tap the prompt or the discussion to expand it, and tap a document to open it.

## Settings

| Variable | Default | |
| --- | --- | --- |
| `AUTOSPEC_ROOT` | `~/git` | The folder whose subfolders the start page offers |
| `AUTOSPEC_FOLDER` | none | The folder selected by default for new worksheets |
| `AUTOSPEC_MODEL` | `claude-opus-5-5` | Agent model |
| `AUTOSPEC_EFFORT` | `medium` | Agent effort |
| `PORT` | `8795` | |

`npm test` runs the tests and `npm run typecheck` checks types. `npm run build` then `npm start` serves the built page instead of Vite's dev server.
