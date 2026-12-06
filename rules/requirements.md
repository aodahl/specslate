# Writing requirements documents

A requirements document describes one feature: what the product does for the people who use it, never how it is built.

## Scope

- One document per feature: a coherent capability that a user would name, such as "Checkout" or "Team invitations". Organize by feature, not by the order the user asked for things. A whole product gets several documents; a small change usually touches one.
- Before adding a document, check whether an existing one already covers the feature, in the draft or in the project folder. Extend it instead of starting a new one.
- The acronym is short and unique among the documents (2-4 capital letters, e.g. "CO" for Checkout).

## Overview

One or two narrative paragraphs: what the feature does, who uses it, and why they need it. No implementation detail.

## Terminology

- Define each domain term the requirements use that a newcomer could misread. Define it once, then use it the same way everywhere: in requirements, acceptance criteria, wireframes and architecture documents.
- Reuse the terms the project folder already uses rather than inventing synonyms.

## Requirements

- Each requirement is one user story: "As a [role], I want to [action], so that I can [outcome]." Use the product's real roles, not "user" when a sharper role exists.
- Keep requirements atomic: one capability each. A story that needs "and" to say what it does is usually two requirements.
- Name each requirement with a short verb phrase, such as "Vote on a recipe".
- Number them in order within the document: REQ-[ACRONYM]-001, REQ-[ACRONYM]-002, and so on. Never renumber or reuse an ID. When you drop a requirement, its number stays retired, and new requirements continue after the highest number used.

## Acceptance criteria

- Each criterion is one testable statement of behavior someone can observe, numbered AC-[ACRONYM]-NNN.N under its requirement (AC-CO-003.1, AC-CO-003.2, ...).
- Write them with "shall", in one of these forms:
  - Always: "The [system] shall [response]."
  - Event: "When [trigger], the [system] shall [response]."
  - State: "While [state], the [system] shall [response]."
  - Unwanted: "If [unwanted condition], then the [system] shall [response]."
  - Optional feature: "Where [feature is included], the [system] shall [response]."
- Cover more than the happy path: empty states, validation errors, permission denials, limits, concurrent changes and failures, wherever they apply.
- Be specific. Give numbers, limits and timings the user decided; where they decided none, describe the behavior without inventing numbers.
- No implementation detail (databases, frameworks, endpoints, libraries): that belongs in architecture documents.
