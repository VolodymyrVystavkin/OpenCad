# Working on OpenCad

Start with [PROJECT_PLAN.md](PROJECT_PLAN.md) for scope and [ARCHITECTURE.md](ARCHITECTURE.md) for the current data flow. Check Git status and preserve unrelated changes. Use one agent by default. Inspect a subsystem again only when a change or an open question requires it.

## Engineering rules

- Keep one editable CAD document. Preserve IDs, units, feature order, dependencies and saved projects.
- Use Open CASCADE for exact solids. Keep Three.js meshes, picks and offline previews separate from design data.
- The target is to validate edits before commit and retain the last valid model on failure. See [the current gaps](ARCHITECTURE.md#failure-modes).
- Use SOLIDWORKS as a functional reference only. Use original code and assets. Keep dependencies open.
- Work within the approved step. Keep design proposals separate from shipped behavior.

## Verification

Use the [test commands](docs/testing/step-01-baseline.md) from the repository root. Use isolated PostgreSQL schemas. Protect the project volume, saved browser copies and private `.env` values. Record commands, results, failures and untested cases. Write short technical English.
