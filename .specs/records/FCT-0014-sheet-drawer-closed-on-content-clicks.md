---
id: FCT-0014
title: A sheet Drawer closed whenever its own content was clicked
status: active
evidence: "Observed in net-watch on 2026-12-01: in the 'Add a person' sheet Drawer, clicking the name field, a device checkbox, a day chip or an add button closed the Drawer, so a person could not be filled in by hand. The Drawer treated a click as a backdrop press when the clicked element was not inside the panel's own shadow tree, which is never true for content placed in the Drawer by the page."
---

## Statement
Content shown in a Drawer is placed there by the page, so it lives outside the panel's own tree. Deciding whether a click landed on the backdrop by checking which tree holds the clicked element misreads every click on that content as a backdrop press.
