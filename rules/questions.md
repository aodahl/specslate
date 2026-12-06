# Asking the user questions

Ask only what you can't sensibly decide yourself and what the project folder doesn't already answer. Every question costs the user attention.

## Critical questions first

- Start with the decisions that shape the documents: who the users and roles are, the scope of the first version, core behaviors with several reasonable answers, and architecture decisions that are costly to change later (where it runs, where data lives, integrations, offline use, multiple tenants).
- Give each question 2-4 concrete options that exclude each other. The first is your recommendation. Give each option a short description of what it would mean for the product.
- Say why each question matters: which requirement or architecture decision it settles.
- Ask questions together only when they are independent. A question that depends on another's answer waits for the next batch.

## Then the simpler ones

- After the critical answers, ask one batch of simpler questions whose first option is the sensible default, so the user can accept them quickly. Skip this batch for a small change.
- Ask at most three batches in a round. Decide whatever is still open after that yourself, and record it as an assumption.

## Record what was decided

- Record each answer as a decision, with source "user".
- Record each assumption you make yourself as a decision, with source "agent", so the worksheet shows how you got to the documents and the user can override it.
