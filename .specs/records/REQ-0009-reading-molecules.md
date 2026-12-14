---
id: REQ-0009
title: Article, Comic Strip, Date Stepper and Verdict Molecules with serif reading type
status: active
because: [FCT-0010, FCT-0013, FCT-0015]
---

## Statement
The design system MUST offer an Article Molecule (kicker, headline that links out only when given a destination, deck, byline and body in serif reading type, in a lead, standard and compact size), a Comic Strip Molecule (one image of several panels with one caption under each panel, which scrolls sideways on a narrow screen), a Date Stepper Molecule (earlier and later through a given list of dates, with the date's age spelled out) and a Verdict Molecule (like or dislike in one tap, then an optional reason). Each composes existing Atoms within the limit of three kinds besides text Atoms. The text styles for reading and the icons these need MUST be tokens and glyphs of the system.

## Acceptance
- Given an Article Molecule with a headline and a destination
- When it is shown
- Then the headline is a real heading that links to the destination, and without a destination it is plain text

- Given a Comic Strip Molecule with four captions on a narrow screen
- When it is shown
- Then the captions sit one under each panel and the strip can be scrolled sideways

- Given a Date Stepper Molecule on the oldest of its dates
- When the user steps later
- Then it shows the next listed date, emits one change event with it, and stepping earlier is impossible only at the oldest date

- Given a Verdict Molecule
- When the user taps like and then gives a reason
- Then it reports the verdict once for the tap and once with the reason, and tapping like again clears it
