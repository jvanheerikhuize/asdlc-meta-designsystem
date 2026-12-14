# Brief: asdlc-meta-designsystem

Zero-build design system in plain HTML, CSS and JavaScript: tokens and Web Components from atoms to templates,
consumed by lumen, net-watch, gatehouse, mentor, scope-cam, wayforge and llm-wiki. Published to GitHub Pages as `/latest/`.

## Map
```text
asdlc-meta-designsystem/
├── src/tokens/         tokens.css (the only place for raw colors, lengths, layers, durations), mkdocs-theme.css
├── src/atoms/          one HTML element each, styled only with tokens
├── src/molecules/      at most three kinds of atom for one task
├── src/organisms/      self-contained regions with their own focus, loading and empty states
├── src/templates/      content-agnostic skeletons with slots
├── src/index.js        package entry
├── catalog.json        machine-readable contract of every token, element, attribute, slot, event and ARIA rule
├── catalog.md          the same for people and agents
├── showcase/           the one page in this repo, a consumer of src/ and catalog.json
├── scripts/build-site.sh  assembles the Pages site
├── .specs/records/     spec records: the source of truth
└── tests/              test_designsystem.py, test_spec.py, test_browser.mjs
```

## Check
`python3 -m unittest discover -s tests -v`

## Do not edit
1. `specs/`: rendered from `.specs/records/` with `python3 ~/.agents/skills/asdlc-spec-workflow/scripts/sync_specs.py --apply --repo .`.

## Rules
1. Dependencies go one way: a tier never knows a higher one. Raw values only in tokens.
2. Change `catalog.json` and `catalog.md` in the same commit as the component; the tests compare them.
3. Records stay stack-agnostic; every REQ cites its grounds in `because`.
