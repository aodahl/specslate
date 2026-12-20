# Writing architecture documents

An architecture document records the lasting technical decisions behind one capability of the system, as Architecture Decision Records (ADRs).

## Scope

- One document per architectural capability, such as "Data storage", "Authentication" or "Real-time sync", not one per requirement. A product usually gets a few.
- Each document supports the requirements documents whose behavior its decisions enable or constrain. Name all of them.
- Make a child document (with a parent) only when a capability has a distinct sub-area with its own set of decisions.

## Capability summary

One concise paragraph: the capability's purpose, scope and boundaries, meaning what it is responsible for and what it is not. It should stay true when individual decisions change.

## Terminology

Define the technical terms the ADRs use, once. Use the same terms as the requirements documents for anything both describe.

## ADRs

- One decision per ADR, numbered ADR-001, ADR-002, and so on within the document. Never renumber. To reverse a decision, keep the old ADR intact and add a new one. In the new ADR's supersedes list, give each replaced ADR’s documentKey, adrId and reason. Explain what changed and why each previous decision no longer fits. Ask if the reason is unknown. Preserve these links on subsequent edits.
- **Decision**: what was decided, in one or two sentences, stated as a fact ("Recipes are stored in PostgreSQL.").
- **Context**: the forces behind it: the requirements it serves, constraints, the user's decisions, and what the project folder already uses.
- **Consequences**: what follows, good and bad: what becomes easy, what becomes hard, and what it rules out.
- Record decisions that last and are costly to reverse: technology choices, who owns which data, integration boundaries, the security and permission model, consistency, and how the system is deployed. Leave out choices any competent engineer would make on the spot.
- Prefer the technology the project folder already uses. Departing from it needs an ADR that says why.
- An ADR never contradicts the requirements. If a decision limits what the product can do, the requirements must say so too.
