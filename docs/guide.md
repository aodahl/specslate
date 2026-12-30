# Using Specslate

[Back to the project](../README.md)

## Project storage and configuration

`specslate up` initializes a new project automatically. The local SQLite database at `.specslate/specslate.db` stores conversations, rounds, branches, snapshots, documents, wireframes, agent sessions and build records. A fresh clone starts with an empty database. Published specifications travel through Git. Deleting a feature removes its worksheet and leaves exported files, build reviews and tickets intact.

- **Personal setup** uses `.specslate/specslate.toml`. The CLI adds Git exclusions inside `.specslate/` for private settings, SQLite files, backups and the writer lock.
- **Shared setup** uses `specslate init --shared`. Review and commit the root `specslate.toml` and `.specslate/rules/` to share project settings and writing rules. Existing custom rules are preserved. For a personal project the command previews promotion. Run `specslate init --shared --yes` to apply it. Worksheet data stays local.
- **Local preferences** go in ignored `.specslate/local.toml`. Set `port = 8796` to override the default. The CLI flag takes precedence over `PORT`, which takes precedence over that preference.

To connect from another device on a trusted network, run `specslate up --host 0.0.0.0`. Open `http://<server-ip>:8795` using the server’s IPv4 address and the selected port. Startup lists the network URLs. `specslate status` prints the local loopback URL. You can also use the machine’s hostname or its `.local` name if your device resolves it. **Specslate has no login.** Anyone who can reach the port can access worksheets and run agents.

Run `specslate up -d` (or `specslate up --detach`) to start in the background. It prints the URL when ready and returns control to your terminal. You can then close the terminal.

From the same project root, run `specslate status` to print the live URL, including the port selected by `--port 0`. The default port is `8795`. Run `specslate down` to stop the server, or press Ctrl+C if you started it in the foreground.

Stop the server before using these maintenance commands.

- `specslate backup` creates an integrity-checked SQLite copy in `.specslate/`. Keep an additional copy outside your checkout. To restore, stop Specslate, move the current database and any adjacent journal, WAL and SHM files to a safe directory, copy the selected backup to `.specslate/specslate.db`, then restart.
- `specslate export DIRECTORY` writes one readable JSON file per worksheet, omitting the project root and agent session identifiers. Choose a private, empty destination outside the project. Exports contain chat history and drafts. Use a database backup for full recovery, including reviews and receipts.

## Project context

- **The agent reads it.** Before asking questions, it looks through the folder (READMEs, docs, specs from earlier exports and, where needed, code) to reuse its terms and fit the technology already in use. It reads through specslate's own read-only tools (`list_files`, `read_file`, `search_files`), which stay inside the folder: they don't follow links out of it, skip dependency and build folders (`node_modules`, `dist`, `.git`, …), and don't open files that usually hold secrets (`.env*`, `*.pem`, `*.key`, `credentials.json`, …). By default, no provider has access to personal MCP servers or additional file, shell or web tools. Claude Code also skips your settings, CLAUDE.md files and hooks.
- **It can bring its own writing rules** (see below).
- **Publish spec** and filing Autobuild tickets share one specification folder per feature on the selected local Git branch.

### Model and reasoning

Tap the provider icon when starting a feature or between turns in worksheet chat. Select **Claude** for Claude Code, **OpenAI** for Codex CLI or **Pi** for the Pi CLI. Choose a model and reasoning level, then tap **Apply**. Each worksheet saves its choice locally for all branches and build reviews. Higher effort can take longer and cost more. When you change models, the selector limits effort to the options available for that model.

- **Claude** uses your Claude Code sign-in and can resume a local conversation. The picker includes Opus 5.6, Opus 5.5, Sonnet 5.5, Fable 5.2, Fable 5.1 and Fable 5. Model access depends on your account. The default is Opus 5.5 at medium effort.
- **Codex CLI** uses your [ChatGPT sign-in](https://developers.openai.com/codex/auth) and the usage limits of your plan. Install or update with `npm install -g @openai/codex`, run `codex login` and choose **Sign in with ChatGPT**. Check `codex login status` in the shell that starts Specslate. Specslate rejects API-key sessions. Leave your CLI signed in while using Codex.
- **Pi** uses the models and credentials available to your local [Pi CLI](https://pi.dev/). Run `pi auth login <provider>` or configure an API key. Check `pi --list-models` in the shell that starts Specslate, then restart Specslate. Choose a model by provider and ID. Models without reasoning show **Off**. Specslate uses Pi’s RPC mode, tested with Pi 1.12.0. Each turn starts a temporary session with only Specslate’s tools. Personal MCP servers, built-in tools, extension discovery, skills and project context files are disabled.

Specslate reads the available Codex models and supported reasoning levels at startup. Restart Specslate after installing Codex or changing accounts. If a saved model is unavailable, choose another in worksheet chat. This integration uses the experimental Codex app-server protocol and was tested with Codex CLI 0.177.4.

Hover over or focus the small provider label on a snapshot, document or wireframe to see the model, reasoning level and USD cost. A snapshot includes all steps in its round, including discussion. Each artifact shows an estimate for the round that last changed it. Each step’s cost is split evenly among the distinct artifacts it wrote. Unchanged artifacts keep their earlier attribution.

Pi estimates cost from its configured model prices. Missing prices appear as unavailable, and a plus sign marks a partial total. Generation details stay local. Older rounds may have only a total.

Switching providers sends worksheet context to the newly selected provider, including earlier decisions and answers. Each Codex step uses an ephemeral read-only thread with a worksheet recap and access to the saved draft through Specslate tools. Pi also uses a worksheet recap. Claude and Codex have separate MCP settings.

### OpenAI MCP connections

With an OpenAI model selected, choose **OpenAI MCP · Off** on **New feature** or in worksheet chat. Check **Use OpenAI MCP for this worksheet** and save. Codex can start the MCP servers enabled in your Codex CLI settings. Only enable connections you trust. Tools may send data or change external systems without asking.

Access starts off and applies to all worksheet branches from the next turn until you turn it off or restart Specslate. Earlier messages can still contain retrieved information. Claude permissions are separate. Build reviews stay isolated.

### Claude MCP connections

Choose **Claude MCP · Off** on the **New feature** form or in worksheet chat. Check **Use Claude MCP for this worksheet** and save. This lets the worksheet use personal Claude Code MCP servers and any Claude.ai connectors available to your Claude Code login. The choice applies to all branches from the next message until the server restarts. Open the same control to turn access off. Earlier messages can still contain retrieved information.

Run `specslate up --claude-mcp` to start with connections enabled by default. Each worksheet can override that choice. Enabling connections loads Claude Code **user settings**. Project settings, repository `.mcp.json`, built-in tools and hooks stay disabled. Build reviews stay isolated.

Specslate has no approval dialog. Claude can use tools your settings already allow. Calls that require confirmation are denied. Enter comma-separated names in **Additional permissions** for this worksheet, or repeat `--allow-mcp` at startup to grant access by default. For example, if your server is named `docs` and its search tool is `mcp__docs__search`, run

```sh
specslate up --claude-mcp --allow-mcp docs__search
```

Use `--allow-mcp docs` to approve the entire server. Only enable trusted connections. Loading user settings can start configured servers, and connected tools can read outside the project, send data or make changes without further prompts. To reset all worksheets to private mode, run `specslate down` and restart with `specslate up`.

## Features

Each worksheet in a folder is one feature of that project. You name it when you start it, and the name must be unique in the folder. Its export folder is `specs/<feature-name>`. A feature can still hold several requirements documents when it is large.

A feature knows about the project's other features. At every step, the agent is told their names, the summaries of their latest snapshots (the heads of their main branches) and their documents, and it can read any of them in full. It reuses their terms, doesn't specify again what they already cover, and tells you when this feature would need another one's decision changed. When a document depends on, builds on or overlaps with a document in another feature, it lists it as **Related**. Related links show in the document panel, and in exports they link to the other feature's export folder.

## Writing rules

The agent follows four Markdown files in [`rules/`](../rules/):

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
2. Choose a local Git branch and click **Review changes**. This uses a separate run of the selected model. It reads the selected commit, criteria, active architecture decisions, wireframe context, linked documents, decisions from the snapshot's ancestry and board tickets on that target. Uncommitted changes and raw chat are excluded. Review relies on code inspection. It does not run the project's tests.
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

For design details and the follow-up workflow, see [Autobuild integration](autobuild.md).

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
3. Choose **Start proposal round** to send the reviewed text to the selected model and save it in the worksheet. Specslate opens a separate design branch from the snapshot used by the build, even if the design has advanced. Opening the same message again takes you back to its proposal.
4. Answer any questions and review the document and wireframe changes. To accept, switch to the destination design branch and choose **Merge…**. To leave the design unchanged, leave the proposal unmerged.

The round links back to its source build and message. Publishing and ticket filing remain separate actions. Answer the builder and reconcile any outstanding work in Autobuild.

## Editing documents by hand

Open a requirements or architecture document and hover over the text you want to change. Select the pencil to edit just that field in place. On a touch screen the pencils are always visible. You can also reach them with Tab. IDs and relationships stay fixed. Finish any open agent round on that branch first.

**Done** or Ctrl/⌘ + Enter finishes the edit. **Cancel** or Escape restores the text you started with, including any earlier draft edits. Each branch has one working draft, saved locally in SQLite. Wait for **Saved** before closing the tab. Switching branches leaves the draft in place. An older snapshot offers **Branch & edit** so you can explore an alternative without changing its history.

Choose **Review changes** and select a document to see its differences from the branch head. **View snapshot** shows the original. Use **Revert** while editing a field to restore its snapshot text, or **Revert document** in the document header to undo all edits to that document. **Discard** removes the branch’s entire draft. Reverting the last change clears the draft automatically.

Choose **Create snapshot** to record all edits together. You can edit the summary and fold minor wording changes into the previous iteration. Manual snapshots leave the wireframes unchanged. Check related documents and wireframes when an edit changes behaviour.

Sending a prompt records pending edits as a separate snapshot before the agent starts. Publishing or preparing a build at the head lets you record edits first or use the existing snapshot alone. Create a snapshot or discard pending edits on both branches before merging. Branching from a snapshot always uses the recorded version.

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

- **Hover** over a document to see its user stories or ADRs. **Click** it to open the whole document, which you can copy as Markdown. Choose **Expand** to read requirements or architecture in the centre of the screen. Choose **Side panel** to return to the worksheet alongside the document. Hover over the discussion to see all of it.
- **Wireframes** sit in a box below each snapshot, as live thumbnails. **Click** one to open it full size and click through it, switch to the round's other wireframes, try a narrow width, or open it in a tab of its own. They run sandboxed, with no network access.
- The worksheet lays itself out, so nodes can't be dragged.
- The chat panel holds the conversation. While the agent is waiting on you, its questions appear there with options; the first option is its recommendation.
- **On a phone** or a narrow window, the chat covers the worksheet, and the **Chat / Worksheet** button in the header switches between them. The chat opens by itself when the agent has questions for you, and the worksheet comes back when a new snapshot is ready. Tap the prompt or the discussion to expand it, and tap a document to open it.

## Settings

| Variable | Default | |
| --- | --- | --- |
| `SPECSLATE_AB` | `ab` | Path to a trusted Autobuild 2.x CLI for local ticket handoffs |
| `SPECSLATE_MODEL` | `claude-opus-5-5` | Default model ID, such as `gpt-6.2-sol` for Codex or `pi:<provider>/<model-id>` for Pi |
| `SPECSLATE_EFFORT` | `medium` | Default reasoning effort |
| `PORT` | `8795` | |

`npm test` runs the tests and `npm run typecheck` checks types. `npm run build` then `npm start` serves the built page instead of Vite's dev server.

Set `SPECSLATE_TEST_AB` to an absolute path to an Autobuild 2.x CLI to include the optional integration tests in `npm test`. They use temporary repositories and local boards.
