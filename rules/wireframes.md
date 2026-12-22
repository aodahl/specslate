# Drawing wireframes

Wireframes let the user click through what the requirements describe. Each snapshot shows them below its documents.

- **Scope**: one wireframe per requirements document that has a user interface. Split one only when its requirement groups are separate surfaces or journeys that are reviewed separately; never one per requirement. No wireframe for behavior with no user interface.
- **Derived from the requirements**: every screen, state, action and branch comes from the requirements or the user's decisions. A wireframe never adds product behavior. If drawing one shows a missing decision, settle it in the requirements first.
- **Low fidelity**: greyscale boxes, system fonts, simple placeholders for images and icons (CSS shapes or inline SVG), and realistic sample content that is clearly example data. Design for a 1280x800 window and a narrow 320–390px preview. On small screens, stack the preview above the guide and state controls. Let the page scroll vertically so the first and last controls remain reachable.
- **Scenarios first**: when roles or entry points lead to materially different journeys, a scenario selector comes before the pages, and each scenario shows only its own pages.
- **Navigation**: page tabs named with the requirements' terminology, with the current one marked. Add a guided journey: a numbered step guide ("Step 2/5" and the instruction), the current click target highlighted, the primary action moving to the next page, the alternate actions the requirements define, and a completion state with a replay.
- **States**: show the loading, empty, error, permission and confirmation states the requirements define, as pages or through a small state switcher.
- **Traceability**: give key regions a small, unobtrusive tag with the ID of the requirement they show.
