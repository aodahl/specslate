# From a Specslate snapshot to Autobuild tickets

Design proposal for Autobuild 2.x

| Stage | Scope | Status |
| --- | --- | --- |
| 1 | Compare a snapshot with a Git commit and board, then review proposed tickets | Implemented |
| 2 | Publish the snapshot, create or revise selected tickets and save receipts | Implemented |
| 3A | Track tickets, dependencies, builds and verification receipts | Implemented |
| 3B | Match implementation evidence to a snapshot and Git target | Implemented |
| 3C | Establish acceptance evidence for individual criteria | Deferred |
| 4 | Propose spec iterations from build decisions | Implemented |

See [setup and usage](../README.md#preparing-an-autobuild-handoff) for the current workflow.

Use **Prepare build** beside **Publish spec** on a completed snapshot. The review should answer three questions before anyone starts work. What already works? What will change? Which decisions are still open?

Specslate owns the intended behavior and its rationale. The target Git revision shows what exists. Autobuild owns implementation, verification and delivery. Keep these records separate so a new iteration, a partially finished build and a manual code change can all coexist.

## What the user would see

Suppose snapshot 8 shortens invitation lifetimes and introduces resending. The user chooses the Git target `main`. Specslate shows the target commit and the configured ticket destination, then proposes the following review.

| Criterion | Evidence on the target or board | Proposal |
| --- | --- | --- |
| AC-INV-001.1 · Send an invitation | Existing invitation flow and delivery test in the target tree | Preserve as a regression check |
| AC-INV-001.2 · Expire new invitations after 48 hours | Existing rule and test specify 7 days | Change in ticket A |
| AC-INV-001.3 · Keep existing expiry dates | Existing invitations store an expiry date | Verify in A, including an invitation sent before the change |
| AC-INV-002.1 · Resend an invitation | No matching flow found | Create in ticket B |
| AC-INV-002.2 · Show delivery history | Open ticket T-17 covers this criterion | Link T-17 and check its scope |
| Removed · Export invitations | No explanation for its omission | Ask whether to retire it or leave it alone |

An example of ticket A after review follows.

> **Shorten the lifetime of new invitations to 48 hours**
>
> Reduce the time an unused link can grant access. Today links last seven days. Administrators must be able to rely on expiry dates already communicated.
>
> - AC-INV-001.2 — A new link works immediately before the 48-hour mark and fails at and after it.
> - AC-INV-001.3 — An existing link keeps its original expiry, even when more than 48 hours remain.
> - Preserve AC-INV-001.1 — Sending a valid invitation still delivers a usable link.
>
> Resending and delivery history are separate work. The owner chose to honor existing links in round 6 because the original email specifies a date.
>
> Source — Invitations, snapshot 8, req-invitations, REQ-INV-001. Include the immutable worksheet and snapshot IDs and a unique handoff item reference here.

If resends depend on the new expiry rule, B has A as a blocker. If both can ship independently, leave them unblocked. The removal question only holds up work affected by its answer.

## How Specslate prepares the review

1. **Pin the inputs.** Capture the worksheet, branch and snapshot IDs, repository, Git target and its commit. A Specslate branch need not have a corresponding Git branch. Inspect the target tree, excluding changes that exist only in the editor's checkout. If the target moves before filing, stop and require a fresh review.
2. **Enumerate scope in code.** Walk the selected snapshot's stories and criteria. Use worksheet ID, document key and item ID together. Check for duplicate IDs. Compare each open Specslate ticket’s recorded version of its criteria and applicable architecture decisions with the selected snapshot. Compare previous deliveries and flag stale evidence. Include removals for review. The worksheet's previous-round diff and small-change flag are display aids. Even a one-word edit can change behavior.
3. **Assess coverage with a read-only agent.** Give it the current spec, relevant code, tests, and matching open and completed tickets. On first use examine every criterion. The review agent sees the selected snapshot separately from the implementation at the review commit. Git searches exclude prior publications for this feature. Observations about older files belong in review evidence. Specslate supplies the authoritative file paths and pins the publication commit when filing or revising tickets. Distinguish code inspection from a passing behavior check. Show uncertainty when evidence is weak. A missing test alone does not establish a missing feature.
4. **Group by independently testable outcome.** Start with one story, combine closely coupled stories, and split large ones where separate changes can be verified and merged independently. Give each gap one owning ticket. Other tickets may cite it as a constraint. A binding ADR change can justify separate migration work even when the stories are unchanged. Ask for a checkable outcome in that case.
5. **Validate the proposal.** Every criterion must be accounted for, including preserved behavior, work already underway, explicit deferrals and open questions. Reject unknown IDs, duplicate ownership and dependency cycles. Require an explicit decision before removing behavior. Show the proposed ticket bodies and destination before writing.

Use normal work tickets by default. For a group that must land together, Autobuild also supports an [integration branch](https://github.com/defrex/autobuild/blob/main/skills/guide/references/system.md#integration-branches) with a parent node and a final combined review. Reserve that for a later release.

## Which history travels

The selected snapshot defines the desired result. Each ticket should stand alone in a fresh worktree. Include the exact criteria it owns, behavior to preserve, relevant terms, binding constraints, non-goals, and a short explanation of consequential choices. Let Autobuild's [planner](https://github.com/defrex/autobuild/blob/main/skills/planner/SKILL.md) choose the implementation.

- Use architecture `supports` and wireframe `covers` to find relevant material. Include the relevant states or a revision-pinned reference accessible to the build. Ordinary exports can be overwritten. Pin any related feature's snapshot too. A wireframe illustrates behavior. Raise a conflict if it implies a different requirement.
- Use the snapshot's ancestry, including merged parents, to find earlier decisions. Prefer a short explanation with the source round and who decided it. Label agent assumptions. Where earlier discussion conflicts with current requirements, surface the discrepancy for review and keep superseded instructions out of the ticket.
- Keep the worksheet as the archive. Offer **Show why** in the preview to expand the original question, answer or prompt locally. Copy excerpts into a ticket only by explicit selection. The first release keeps raw prompts and answers out of ticket generation. A worksheet already committed to Git may still be readable by build agents.
- Keep the existing [ADR convention](../rules/architecture.md). Clarifications retain their IDs. A reversed decision gets a new ADR. The new ADR records a `supersedes` list. Each entry requires the prior document key, ADR ID and a reason explaining what changed and why the old choice no longer fits. A single decision can replace several earlier ones for different reasons. Preserve the old records and derive their status from the links in that snapshot. Show the reason alongside the active decision in relevant tickets. For example, when actual traffic falls well below forecasts, a shared PostgreSQL instance may meet the throughput target and eliminate the cost of running Redis. Review ambiguous legacy prose. For product decisions, add optional links from existing round decisions to affected criteria. Avoid duplicating the entire discussion as ADRs.

## Filing and repeat builds

The first version targets an initialized local Autobuild 2.x board. Use the repository's [CLI](https://github.com/defrex/autobuild/blob/main/skills/guide/references/cli.md#tickets) from the server. **Commit snapshot and file in triage** publishes the reviewed snapshot before writing to the board. A temporary Git index starts at the reviewed commit, so unrelated working and staged changes are excluded. The selected local branch fast-forwards to the snapshot commit. No push is performed. Identical files reuse the target commit. A conflicting edit stops submission.

**Publish spec** and submission write the same `specs/<feature>/` folder. Its README describes intended behavior and `.specslate.json` records the snapshot and managed file identities. Use Git history for earlier publications. Preserve legacy archives while tickets still reference them.

Keep the latest design on each Specslate branch, the published snapshot on each Git branch, and filed ticket receipts distinct. Publication precedes ticket creation, so it can succeed even when filing fails. Implementation stays unverified until evidence is available. A future verification step should track individual criteria and identify the last fully implemented snapshot only when all of its criteria have been verified.

Save the candidate commit ID before advancing the branch so a retry can recognize it after an interruption. Record the original code review commit separately. Before creating the first ticket, pin every body to the full specification commit and save the bodies. Each ticket lists the index and relevant requirements, architecture and wireframe paths. Read them with `git show <commit>:<path>` even when the current checkout has newer files.

The CLI reads the complete Markdown ticket body from standard input via `--body -`. Keep the worksheet agent read-only. Pass arguments directly and feed the body over stdin.

```sh
ab --json ticket create "Shorten the lifetime of new invitations" --status triage --target main --body -
```

File prerequisites first and pass their returned IDs via `--blocked-by`. Leave promotion to `ready` in Autobuild. Its [ticket guide](https://www.autobuild.run/docs/tickets/) treats that status as permission to start. The CLI in 2.1.1 defaults to it.

Persist a local handoff record separately from the snapshot. Save the reviewed inputs, ticket bodies, dependencies and stable item references before filing. Record each returned board and ticket ID immediately. Serialize submissions for the same plan. On an interrupted write, search the board for the exact reference and reconcile it before retrying. Stop on an ambiguous result.

On the next preview, match open work across snapshots by criterion and compare its scope. Flag stale or overlapping work for review. Never silently rewrite running tickets. Use the recorded version of each item and its constraints, the landed revision and available build results. A ticket marked done is a lead to investigate. Recheck against the current target if evidence is absent, stale or contradicted. An unchanged snapshot can still need work after a revert.

### In-place ticket revisions

Derive eligible IDs from saved receipts for the selected snapshot and its ancestors, the board and build history. Require the same board, target, title and body, a triage or icebox state, and no build attempts. Follow supersession links to transfer an ADR’s ownership to its replacement. Flag ambiguous matches and completely retired scope for manual review. A revision must retain every still-active owned item. With unchanged scope, require a content issue. Check the original snapshot identity, commit pin and required file links against the receipt and detect conflicting publication guidance. Ask the reviewer to quote and explain any other contradictory prose against the governing criterion or ADR. Show the reason and diff before submission. Flag unresolved issues as questions. Keep existing dependencies and order revisions by those edges.

The reviewer proposes a complete replacement. The server supplies the original title and body for the diff and generates the new ownership markers, review reference and commit pin. Before publishing, validate the board and selected builds. Immediately before each update, check the live ticket and build history again. Run `ab --json ticket update --title=… --body - -- <id>` and confirm the returned ID, status, target, blockers and contents. The CLI provides no atomic compare-and-swap.

On retry, match the new reference and exact body to the original ticket ID. Reconstruct the reviewed board fingerprint with the previous title and body so completed revisions can coexist with pending creations. Keep historical receipts and use the nearest filing of each ticket for tracking.

## Tracking and implementation evidence

Use the [Builds view](../README.md#tracking-builds) for a read-only projection of local filings. Follow the selected snapshot’s parents, including merged designs. Within each snapshot, prefer the newest filing for a given item. Check the board identity, target and saved ticket contents before attributing work. Match `ab --json ticket list --all` and `ab --json build list --all` by ticket ID and target. Keep all attempts visible and assess the newest attempt. Fetch the latest receipt with `ab --json build show <slug>`.

For a local merge, confirm the merged revision is reachable from the selected tip. Check the receipt’s clean flag, commands, Git tree and commit, including ancestry from publication through verification to merge. The tested commit and the merge commit may differ. Compare files changed between publication and verification against subsequent differences on the target, excluding specification and worksheet files. This conservative check can flag unrelated edits in shared files and miss behavioral regressions elsewhere. Unavailable history, including an untraceable squash, requires review.

Recompute on refresh from the local review archive, board and Git history. A missing local archive means coverage is unknown. Build receipts can show passing checks while leaving acceptance unverified. Stage 3C is deferred. Autobuild owns testing and review. Specslate reports delivery evidence and leaves criterion acceptance unverified.

## Decisions during a build

Answer questions in [Autobuild](https://www.autobuild.run/docs/operating/). Keep an internal helper choice there. A new permission rule, visible interaction or ADR reversal may warrant a spec update. For example, invalidating the original link on resend changes what recipients can do.

**Build discussion** reads a selected attempt’s messages on demand. Resolve the channel through the filed ticket, board, target, build ID and `ab --json build show`. Use `ab --json msg read` to preview messages, including a reply’s thread root when available. Recheck both source texts before starting the proposal. The agent receives the reviewed text. Keep attachments and unrelated messages out of the round.

**Start proposal round** creates a Specslate branch from the filed snapshot and its first round together. Persist the source snapshot, Git target and pinned revision, ticket, build, channel, message, thread, author and timestamp. Reusing a build and message ID opens the original branch. Failed steps can be retried there. A new message can start a different proposal.

Review the diff and explicitly merge into the destination design branch. A diverged branch goes through normal merge reconciliation. Check the active ticket in Autobuild before filing further work. No messages, ticket changes, publication or Git operations are triggered by accepting a design change.

## First release checks

- A partially implemented feature produces only the missing work, with existing behavior listed for regression checks.
- An unchanged repeat submission produces no duplicate tickets, even after interruption between creation and saving the ID.
- When only A has landed, a new preview shows evidence for A and the existing ticket for B.
- A reverted change, an ADR reversal and a deleted criterion each surface for review.
- A discarded branch's prompts stay out of tickets. Filing creates no ready work. An unrelated build decision creates no spec iteration.
