---
id: REQ-0011
title: Cue Atom plays short, quiet sounds for changes of state
status: active
because: [FCT-0010, FCT-0016]
---

## Statement
The design system MUST offer a Cue Atom that plays short glass bells for choosing, starting, being done, failing, success, asking for attention, completion and an alarm that work went wrong, without sound files. Each tone of the data colours MUST have its own note, so that a listener can tell workers apart. A cue MUST stay well below full loudness, MUST be silent when muted, and MUST NOT be played late when the browser held it back. Sound only adds to what is visible.

## Acceptance
- Given each cue
- When it is rendered
- Then it can be heard and its peak stays below a third of full level

- Given a muted Cue
- When a page plays a cue
- Then nothing sounds

- Given two cues at almost the same moment
- When a page plays them
- Then only the first one sounds
