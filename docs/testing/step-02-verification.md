# STEP-02 verification · 2026-12-14

**Baseline** — Clean `main` at `41d9ac138b1e92065cd088328e8d86d8adadd472` before implementation. The results below include STEP-02 changes.

## Regression results

| Command from repository root | Observed result |
| --- | --- |
| `docker compose --profile test run --rm --build tests` | **91 passed** in 1.66 s. 20 existing and 71 new |
| `npm --prefix frontend test` | **85 passed** in four files. 13 existing and 72 new |
| `npm --prefix frontend run build` | **Passed**. Angular production build, 864.12 kB initial bundle |
| `npm --prefix frontend run e2e -- --compose` | **Passed**. Existing Chrome workflow and isolated storage migration check |

Focused runs passed 70 Python checks without PostgreSQL, the isolated JSONB check, 72 TypeScript tests and a strict TypeScript compile of the new suite. The first preview comparison passed raw JSON with an omitted corner radius into the old display function. That function requires a numeric radius. The corrected comparison applies the documented zero default independently and checks the full converted payload, preview and DXF.

## A · Deterministic migration

[Python](../../backend/test_document.py) and [TypeScript](../../frontend/src/app/document.spec.ts) share [13 legacy parts](../../contracts/legacy-parts.json) and a [native part](../../contracts/part-v2.json) with two consumers of one entity and an unused sketch. Repeated reads preserved IDs, order, values and links. Both languages matched the same expected IDs for a Unicode feature key.

After seeding an isolated PostgreSQL 18 schema, the reader ran under a read-only transaction. Row IDs, names, timestamps, JSONB and transaction IDs remained unchanged. [Chrome](../../frontend/document-browser.mjs) used a fresh context, blocked storage mutations and compared storage snapshots. **Zero source writes** in both checks. The unchanged production PUT rejected a v2 body with HTTP 422 and created no row.

## B · Exact geometry

The comparator used Open CASCADE validity checks, solid enumeration, optimal bounds without triangulation, and surface and volume properties. All 13 legacy fixtures and the separate shared-sketch projection matched the original build. Maximum absolute differences were **0 mm** for all six bounds, **0 mm²** for area and **0 mm³** for volume. The tolerance was 0.000001 in each corresponding unit.

| Fixture | Solid count on both paths |
| --- | --- |
| Empty, cut-only, all suppressed, fully cut away | 0 each |
| Bearing Mount, benchmark, legacy defaults, rounded slot with suppression, cut-first then add, coincident profiles, shared-profile equivalents | 1 each |
| Disconnected pattern | 3 |
| Mirrored offset polygons with nonuniform copies | 6 |

The 100 × 60 × 10 mm plate with a central Ø10 mm bore gave one solid. Bounds were (−50, −30, 0) to (50, 30, 10) mm. Area was **15,357.079633 mm²** and volume was **59,214.601837 mm³**. Open CASCADE reimported the STEP file as one valid solid. Relative volume error was **4.915 × 10⁻¹⁶** against a limit of 10⁻⁶.

## C · Rejection and recovery

Both validators rejected all [45 native invalid cases](../../contracts/invalid-v2.json) and [seven malformed legacy fixtures](../../contracts/invalid-legacy.json). Tests cover ownership, duplicate IDs, missing and cyclic inputs, unsupported versions and planes, invalid dimensions, polygon errors and resource limits. The Chrome reader also rejected malformed JSON. Original records stayed available.

## Limits of this evidence

Only isolated fixtures were used. No user project was migrated. The kernel also served as the STEP reader. Independent readers, other browser engines and worst-case rebuild performance remain unverified. Browser validation cannot certify exact boolean geometry. Production still has the [STEP-01 failure modes](../../ARCHITECTURE.md#failure-modes). Transactional editing, conflict resolution and v2 writes remain outside this step.

## Changed files

| Location | Files |
| --- | --- |
| `backend/` | `document.py`, `document_reader.py`, `document_adapter.py`, `test_document.py` |
| `frontend/src/app/` | `document.ts`, `document-reader.ts`, `document-adapter.ts`, `document.spec.ts`, `sketch.geometry.ts` (export existing polygon check) |
| `contracts/` | `part-v2.json`, `invalid-v2.json`, `legacy-parts.json`, `invalid-legacy.json` |
| Browser and container tests | `frontend/document-browser.mjs`, `frontend/e2e.mjs`, `Dockerfile`, `.dockerignore` |
| Project documents | `PROJECT_PLAN.md`, `ARCHITECTURE.md`, `ADR.md` |
| `docs/roadmap/` | `step-02-document.md`, `long-term-plan.md` |
| `docs/testing/` | `acceptance.md`, `step-02-verification.md` |
