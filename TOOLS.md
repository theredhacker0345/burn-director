# TOOLS.md — visual QA tooling

## agent-browser (the design-inspection tool)

Installed in the build sandbox: **agent-browser v0.45.0** — a fast headless-browser
automation CLI used to SEE the running app during the UI/UX improvement loop
(screenshot -> critique -> fix, repeated 12x).

Typical loop used during the build:

```bash
agent-browser open http://localhost:3000
agent-browser snapshot          # accessibility + DOM snapshot with element refs
agent-browser screenshot shots/round-07.png --full-page
agent-browser click @e42        # interact with a ref from snapshot
agent-browser eval "window.innerWidth"
```

What it caught during the loop (why you want it):
- real rendered contrast/spacing issues invisible in code review
- clipped lower-thirds at 1920x1080 preview size
- ticker overflow with long op names
- font-loading FOUC on the mono timecode labels

## Design skills (see skills/)

- `skills/openui-SKILL.md` (copied from thesysdev/skills — package map, OpenUI Lang DSL, defineComponent library rules)
- `skills/frontend-design_SKILL.md` (anthropics/skills frontend-design)
- `skills/ui-ux-pro-max_SKILL.md` (ui-ux-pro-max: design-system search + references)
