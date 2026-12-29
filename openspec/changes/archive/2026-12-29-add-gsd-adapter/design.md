# Design: GSD spec-source adapter

Built in `jatwell93/software-factory` (PR #95). The header of `adapters/gsd.js` there is the full record.

- **Change and task:** a change is a phase directory under `.planning/phases/`; a task is a plan file
  (`01-02-PLAN.md` is task `1.2`). The plan files decide, not `ROADMAP.md`, which can say `Plans: TBD`.
- **Sidecar files:** `factory.yml` (settings) and `ARCHIVED` (written by `archive()`), both in the phase
  directory. Phases of a shipped milestone count as archived.
- **Tick:** the GSD `run-spec` skill records a plan in its SUMMARY, `ROADMAP.md`, STATE and REQUIREMENTS.
  It never marks a phase complete.

Task 1.3 (live run): the owner confirmed on 2026-12-29 that the GSD work is complete.
