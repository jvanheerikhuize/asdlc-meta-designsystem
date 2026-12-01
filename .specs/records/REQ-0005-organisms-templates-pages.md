---
id: REQ-0005
title: Organisms, Templates, and Pages assemble Molecules into responsive, accessible application views
status: active
because: [FCT-0001, FCT-0004, FCT-0007, FCT-0010, FCT-0012, FCT-0014]
---

## Statement
Organisms (Site Header, Modal Dialog with blurred backdrop and focus containment, Catalog Grid, and Data Table), Templates (structural page blueprints), and Pages (live showcase instances with realistic content) MUST compose lower-tier components into responsive views that preserve keyboard navigation, overlay dismissal, and clean slot boundaries. An Organism MUST use an existing Atom for each scroll area, live region, grid or text it shows; Templates contain no components.

## Acceptance
- Given a Modal Dialog Organism opened from a Catalog Grid item
- When the user presses the escape key or activates the backdrop close control
- Then the modal closes cleanly and restores keyboard focus to the triggering element

- Given a Data Table wider than the available space
- When a keyboard user focuses its labelled region
- Then the table scrolls inside that region, the page itself does not scroll sideways, and header and cell semantics stay intact

- Given a Popover with a heading
- When the user activates its close control
- Then the Popover closes, focus returns to the trigger, and the close is reported once

- Given a Modal Dialog, Drawer or Toast
- When the user activates its close control
- Then the close is reported once

- Given a Data Table or Catalog Grid that is loading or has no items
- When it is rendered
- Then it shows a loading placeholder or an empty message in place of its items

- Given a Template in a narrow view
- When its slots are filled
- Then they stack without sideways scrolling, and a footer without content takes no space

- Given a Drawer Organism open as a sheet
- When the user clicks or types in its content, including controls the page placed in it
- Then it stays open, and only a press on the backdrop outside the panel closes it

- Given a Drawer Organism, docked or as a sheet
- When its content is taller than the panel
- Then the content is a labelled region that scrolls and can be reached with the keyboard, and otherwise is not an extra keyboard stop

- Given a Toast Organism
- When it opens
- Then its title and message are announced
