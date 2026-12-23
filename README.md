# Specslate

Describe a feature or a whole product in a chat, and an agent turns it into specifications: requirements documents (user stories with acceptance criteria), architecture documents (Architecture Decision Records) and clickable wireframes. It reads your project folder and asks what it needs to know first. Each step is drawn on a zoomable, pannable worksheet:

**prompt → agent discussion (questions, answers, decisions) → snapshot of documents and wireframes**

A follow-up prompt starts the next round from the latest snapshot, and the worksheet continues to the right: **snapshot → prompt → discussion → new snapshot**. Documents that are new or changed since the previous snapshot are marked.

The worksheet works like version control for the spec. Like git showing a branch's head, it shows the latest iteration in full and rolls the earlier ones up, so it stays small however many rounds it has. You can branch from any snapshot to try something, and merge branches back (see [History and branches](#history-and-branches)).

## Install and run

Requires Node 22.13+ with built-in SQLite and Claude Code signed in on this machine. From the Specslate source checkout, install the CLI once for your user.

```bash
npm ci
npm install --global "$(npm pack --silent)"
```

For an existing Autospec project, [upgrade its local files](#upgrading-from-autospec) first. In a new project, run the following commands.

```bash
specslate init
specslate up
```

Open the loopback URL printed by the CLI. The home page lists this project's features. The launch directory is fixed for the lifetime of the server. You can use an ordinary directory or a Git checkout. Start another project on a different port with `specslate up --port 8796`. Use port 0 for an available port. Stop a running server with Ctrl+C before opening another writer in the same checkout.

For development, run `npm run dev` from this source checkout. It uses the checkout itself as the project.

Choose **System**, **Light** or **Dark** in either page header. Specslate remembers the choice in this browser. Wireframes retain their own design.

## Project storage and configuration

`specslate up` initializes a new project automatically. The local SQLite database at `.specslate/specslate.db` stores conversations, rounds, branches, snapshots, documents, wireframes, agent sessions and build records. A fresh clone starts with an empty database. Published specifications travel through Git. Deleting a feature removes its worksheet and leaves exported files, build reviews and tickets intact.

- **Personal setup** uses `.specslate/specslate.toml`. The CLI adds Git exclusions inside `.specslate/` for private settings, SQLite files, backups and the writer lock.
- **Shared setup** uses `specslate init --shared`. Review and commit the root `specslate.toml` and `.specslate/rules/` to share project settings and writing rules. Existing custom rules are preserved. For a personal project the command previews promotion. Run `specslate init --shared --yes` to apply it. Worksheet data stays local.
- **Local preferences** go in ignored `.specslate/local.toml`. Set `port = 8796` to override the default. The CLI flag takes precedence over `PORT`, which takes precedence over that preference.

Stop the server before using these maintenance commands.

- `specslate backup` creates an integrity-checked SQLite copy in `.specslate/`. Keep an additional copy outside your checkout. To restore, stop Specslate, move the current database and any adjacent journal, WAL and SHM files to a safe directory, copy the selected backup to `.specslate/specslate.db`, then restart.
- `specslate export DIRECTORY` writes one readable JSON file per worksheet, omitting the project root and agent session identifiers. Choose a private, empty destination outside the project. Exports contain chat history and drafts. Use a database backup for full recovery, including reviews and receipts.

## Project context

- **The agent reads it.** Before asking questions, it looks through the folder (READMEs, docs, specs from earlier exports and, where needed, code) to reuse its terms and fit the technology already in use. It reads through specslate's own read-only tools (`list_files`, `read_file`, `search_files`), which stay inside the folder: they don't follow links out of it, skip dependency and build folders (`node_modules`, `dist`, `.git`, …), and don't open files that usually hold secrets (`.env*`, `*.pem`, `*.key`, `credentials.json`, …). The agent has no other file, shell or web tools, and none of your Claude Code MCP servers, settings, CLAUDE.md files or hooks.
- **It can bring its own writing rules** (see below).
- **Publish spec** and filing Autobuild tickets share one specification folder per feature on the selected local Git branch.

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

A project folder can replace any of them with a file of the same name in `.specslate/rules/`, for example `<folder>/.specslate/rules/requirements.md`. Rules are read again at every agent step, so an edit applies from the next step. The ID formats (`REQ-<ACRONYM>-NNN`, `AC-<ACRONYM>-NNN.N`, `ADR-NNN`) and the wireframe sandbox limits are fixed by the app's tools and can't be changed by rules.

## Publishing a specification

Choose **Publish spec** at the head of a design branch and select a local Git branch. Check which snapshot is published there and confirm the local commit. This works without Autobuild. The folder holds the latest publication on that Git branch.

```
specs/meal-planner/
  README.md                  what the snapshot holds, with links
  requirements/<key>.md
  architecture/<key>.md      links to the requirements it supports
  wireframes/<key>.html      opens in a browser
  .specslate.json             worksheet, snapshot identity and Git blob IDs
```

Publishing replaces generated files and removes obsolete ones. Unrelated files stay in place. Conflicting edits or another worksheet’s manifest stop the operation. Git retains prior publications. The README identifies the intended snapshot and shows implementation as unverified. The dialog also shows the latest design and locally recorded ticket IDs for the published snapshot. Open **Builds** for ticket progress.

If there is no local Git branch, **Export files without Git** still writes a standalone copy.

## Preparing an Autobuild handoff

Choose **Prepare build** on a completed snapshot. You can use an earlier snapshot by unravelling its group. No manual export is required.

1. Open the root of a Git repository with a commit and a [local Autobuild 2.x board](https://www.autobuild.run/docs/getting-started/). Initialize the board with `ab init` in that repository if needed. Make the trusted `ab` executable available on the Specslate server's PATH, or point `SPECSLATE_AB` at its absolute path, such as the project's `node_modules/.bin/ab`. Specslate never starts the Autobuild supervisor.
2. Choose a local Git branch and click **Review changes**. This uses a separate Claude session. It reads the selected commit, criteria, active architecture decisions, wireframe context, linked documents, decisions from the snapshot's ancestry and board tickets on that target. Uncommitted changes and raw chat are excluded. Review relies on code inspection. It does not run the project's tests.
3. Check coverage, open questions and proposed ticket bodies. Existing work can be preserved or linked to a ticket. For an earlier ticket with changed scope, inspect the proposed revision or resolve the flagged conflict in Autobuild. Removed requirements are flagged for discussion. To specify a removal, describe the expected new behavior in a follow-up round.
4. Select the changes to apply. The submit button shows which operations will run. Specslate publishes the snapshot locally before writing tickets. Selecting a dependent also selects its proposed prerequisites. New tickets start in triage. Only local ticket sources are supported.

Each ticket includes the relevant paths under `specs/<feature>/` and the full specification commit. Retrieve an earlier file with `git show <commit>:specs/<feature>/README.md`. The original code review commit is recorded separately. No raw chat or unrelated edits enter the publication commit. Specslate never pushes. A branch checked out in another worktree must be released there first.

Preparing a review alone leaves Git untouched. Reusing a snapshot with identical files needs no extra commit. If filing fails after the commit, the snapshot stays on the branch and you can retry. Reviews prepared before commit pinning need a refresh before filing more tickets. Existing tickets stay unchanged.

Reopen the same snapshot and Git target to see the saved review and filed IDs. If filing was interrupted, select the remaining tickets again. Specslate checks the ticket references before retrying. If the commit or board changed, refresh the review. Reviews and receipts are local to this checkout in `.specslate/specslate.db` and are separate from worksheet exports. Deleting a worksheet leaves the local reviews and board tickets intact.

### Revising filed tickets

To check filed tickets, use **Prepare build → Review changes**. Even on the same snapshot, a review can propose corrections for conflicting instructions, incorrect publication references or missing wireframe links. Use **Refresh review** if the snapshot already has a review. Expand **Compare title and body** on a proposed revision to inspect additions and deletions. Select the revisions and any new tickets you want, then check the counts before submitting. An updated ticket keeps its ID, target, status, labels, priority, assignees and blockers. Its references point to the newly published spec commit.

Only unstarted **triage** or **icebox** tickets matching an earlier local filing on the same design lineage and Git target are eligible. A changed ticket body or title, ambiguous ownership, a build attempt or removal of all its work calls for manual review. Make dependency changes in Autobuild. Specslate never closes a ticket automatically.

Avoid editing or starting the selected tickets during submission. The CLI updates tickets one at a time and has no conditional write. After interruption, reopen the saved review and retry before preparing another review.

### Architecture changes

A replacement ADR records the previous document key and ADR ID and explains why that choice no longer fits. Each link needs its own reason. Specslate derives the previous record's superseded status for that snapshot. Older worksheets with explanations in prose still open. Only structured links automatically retire a decision from build reviews.

For design details and the follow-up workflow, see [Autobuild integration](docs/autobuild.md).

## Tracking builds

Open **Builds** in the worksheet header or **Track snapshot** from Prepare build. Choose the design snapshot and local Git target. The tracker reads Specslate’s local filing records for that snapshot and its ancestors, including archived reviews. It checks the local board and Git every 15 seconds while open and updates the worksheet’s active count every minute while visible. Refresh checks immediately. Tracking never runs agents, verification or merges.

Expand a ticket’s filed scope or verification receipt for details. Filter **Implementation evidence** by state to find work that needs attention.

- **No evidence** means there is no local filing for this item. Existing code may still implement it.
- **Planned** means a ticket is on the board. **In progress** includes blocked builds.
- **Landed** means the matching ticket is done, its merge is on the target and a clean passing build receipt matches the Git history.
- **Recheck** flags changed scope, missing or conflicting records, inconclusive checks or later edits to implementation files. It can flag legitimate follow-up changes. Changes in other files can also affect behavior.

Build checks alone cannot verify individual acceptance criteria. Prepare build uses these findings to guide a fresh inspection. No submission or publication is triggered by tracking.

## Bringing an Autobuild decision into the spec

1. In **Builds**, expand **Build discussion** under a build attempt. Tickets still in triage have no build conversation yet.
2. Choose **Propose spec update** on a message. A threaded reply includes the original question when available. Edit the decision and its rationale, removing secrets and irrelevant details.
3. Choose **Start proposal round** to send the reviewed text to Claude and save it in the worksheet. Specslate opens a separate design branch from the snapshot used by the build, even if the design has advanced. Opening the same message again takes you back to its proposal.
4. Answer any questions and review the document and wireframe changes. To accept, switch to the destination design branch and choose **Merge…**. To leave the design unchanged, leave the proposal unmerged.

The round links back to its source build and message. Publishing and ticket filing remain separate actions. Answer the builder and reconcile any outstanding work in Autobuild.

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
| `SPECSLATE_AB` | `ab` | Path to a trusted Autobuild 2.x CLI for local ticket handoffs |
| `SPECSLATE_MODEL` | `claude-opus-5-5` | Agent model |
| `SPECSLATE_EFFORT` | `medium` | Agent effort |
| `PORT` | `8795` | |

`npm test` runs the tests and `npm run typecheck` checks types. `npm run build` then `npm start` serves the built page instead of Vite's dev server.

Set `SPECSLATE_TEST_AB` to an absolute path to an Autobuild 2.x CLI to include the optional integration test in `npm test`. It uses a temporary repository and local board.

## Upgrading from Autospec

Stop the old server and back up the entire project, including hidden files. If both old and new storage directories exist, keep them separate until you have checked which data each contains.

1. Rename `.autospec/` to `.specslate/`. Inside it, rename `autospec.db` and any accompanying `autospec.db-*` files to use the `specslate.db` prefix.
2. Rename any `autospec.toml` in the project root or storage directory to `specslate.toml`. Update the private configuration entry in `.specslate/.gitignore` to `/specslate.toml` before staging files.
3. Change environment variable prefixes from `AUTOSPEC_` to `SPECSLATE_`. Run `specslate up` and verify your worksheets.

Open the same browser URL to carry over your theme and worksheet preferences. Specslate recognizes existing Autobuild ticket markers. For published snapshots, rename `.autospec.json` to `.specslate.json`, change its `tool` to `specslate`, and commit the change before publishing again. Use a fresh directory for manual exports.
