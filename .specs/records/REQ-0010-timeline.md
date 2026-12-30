---
id: REQ-0010
title: Timeline Organism shows who did what when and grows while work goes on
status: active
because: [FCT-0010, FCT-0016]
---

## Statement
The design system MUST offer a Timeline Organism with one lane per track on a shared time axis, built from a Timeline Bar Atom. It MUST show finished, running, failed and waiting time apart without relying on colour alone, let an item carry a short caption and a colour of its own, stack work of one track that overlaps in time, show named sections above the lanes when given and stack those that overlap, shorten long pauses when asked, and keep focus and choice while new work arrives. It MUST fit in a low space without losing a lane, and let the page ask for taller lanes where there is room.

## Acceptance
- Given work with a start and an end on two tracks
- When the Timeline is shown
- Then each bar sits in the lane of its track, and its place and width follow its times

- Given items on one track that overlap in time
- When the Timeline is shown
- Then they sit above each other in their lane without covering one another, and work that overlaps nothing keeps the full height

- Given sections that overlap in time
- When the Timeline is shown
- Then each has a row of its own, so every name can be read, and all rows are equally high, also of a section that overlaps nothing

- Given an item with a caption
- When its bar is wide and high enough for it
- Then the caption stands in the bar, and in a narrower or lower bar it is left out as a whole, also a caption with a hyphen

- Given a failed item with a caption
- When its bar is too narrow or too low for the caption
- Then the caption is left out and the sign of the failure stays

- Given an item that waits for somebody
- When the Timeline is shown
- Then its bar is hatched, is named as waiting, and a long wait stretches the axis no more than a pause does, with the length of the whole wait under it

- Given a wait that still goes on
- When it lasts longer than the longest pause allowed
- Then it stays a wait and not running work, reaches up to now, and the axis says how long it has lasted

- Given a bar whose track had a colour
- When the bar comes to stand on a track without one
- Then it takes the neutral colour

- Given a page that asks for a lane height
- When there is room for it
- Then the lanes grow to that height, and in a low space they still shrink to fit

- Given a running item and a bar that has focus
- When time passes and new items arrive
- Then the running bar grows, the new bars appear and the focus stays on the same bar

- Given a chosen bar
- When the user presses the right arrow key
- Then the next item in order of time gets the focus, is chosen, and is reported once

- Given a pause longer than the longest pause allowed
- When the Timeline is shown
- Then the pause takes a short fixed stretch of the axis, with its real length under it where there is room, and no two labels of the axis cover each other at any width

- Given running work on a Timeline that is wider than its space
- When it is shown and time passes
- Then the newest work is in view, until the reader scrolls back

- Given a Timeline without items
- When it is shown
- Then it shows an empty message
