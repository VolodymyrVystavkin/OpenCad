# STEP-01 verification · 2026-12-14

Tested the working tree on `main` at `08f3554`. It matched `origin/main` at inspection. Fourteen unstaged files already differed from HEAD, covering the Angular UI, browser workflow, README and screenshot. No changes were staged. This run includes those edits.

## Existing suites run from the repository root

| Command | Observed result | Coverage |
| --- | --- | --- |
| `docker compose --profile test run --rm --build tests` | Exit 0. **20 passed in 1.25 s** | FastAPI, PostgreSQL persistence and isolation, Open CASCADE geometry, invalid profiles, empty and disconnected solids, STEP volume round trip and binary STL |
| `npm --prefix frontend test` | Exit 0. **13 passed in 3 files, 226 ms** | Vitest 4.0.18. Five sketch, five preview and three DXF tests |
| `npm --prefix frontend run e2e -- --compose` | Exit 0. **OpenCad browser checks passed** | One Chrome workflow covering tree filtering, keyboard controls, edit validation, undo/redo, suppression, material, picking, measurement, sketching, patterns, save/reopen and STEP, STL and DXF downloads |

Compose ran through the Podman-backed Docker CLI with PostgreSQL 18. [The fixture](../../backend/testing.py) creates disposable schemas with a private search path. The browser used a temporary app at `127.0.0.1:18765`. PostgreSQL stayed on the Compose network.

[The browser runner](../../frontend/e2e.mjs) used Node 22.22.0 and headless Chrome 158.0.8127.107 with SwiftShader. Viewports were 1440 × 900, 850 × 480, 390 × 844 and 320 × 640. Ten screenshots were written to the temporary directory `/tmp/opencad-ocHW4x`. There was no pixel comparison.

The run did not exercise physical touch hardware, other browsers, an independent STEP reader, migration of real projects or rollback after a server-side build failure. [Future acceptance tests](acceptance.md) are separate.
