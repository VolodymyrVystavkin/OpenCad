# STEP-02 proposal · CAD document

**Pending owner approval.** Define the contract, compatibility readers and test fixtures first. Keep the current UI, kernel and production write format during STEP-02.

## One document

The resource key identifies the project. Keep it stable across save and reopen. Save As creates a new project key. The schema version describes the JSON format. A separate storage revision will detect concurrent writes.

| Field | Proposed meaning |
| --- | --- |
| `schemaVersion`, `documentType`, `name`, `units` | Version 2, type `part`, project name and `mm` |
| `data.material` | Existing material key |
| `data.sketches[]` | Independent sketches with `id`, `name`, `plane`, XY `origin` and `entities[]`. A sketch may have zero or many consumers |
| `entities[]` | Each entity has an immutable ID, kind and local geometry. Start with closed rectangles, circles and polygons. Preserve radius and ordered local points |
| `data.features[]` | Ordered recipes with `id`, `name`, `operation` (add or cut), `sketchId`, `entityId`, `inputFeatureId`, `requires`, `startZ`, `height`, `suppressed` and XY `copies` |

For example, a sketch at XY origin (20, 10) owns a circle of radius 3. A cut references that sketch and circle, takes the previous plate as input and starts at Z = 0 with depth 5. Editing the radius changes the sketch. Editing the depth changes only the cut.

- Generate opaque IDs once. Keep IDs stable through rename, reorder, undo and save. Scope IDs by document and object type. Give new copies of independent objects fresh IDs.
- Each recipe references an entity in its sketch. `inputFeatureId` identifies the preceding result, or null for the first recipe. Suppression passes that result through unchanged.
- `requires` lists earlier feature IDs needed by the design, such as the seed of a future linked pattern. Reordering changes the input chain and preserves these links. Derive child lists from references.
- Reject duplicate IDs, missing inputs, wrong entity ownership, forward links and cycles. Block deletion or suppression that breaks a required reference. Validate the rebuilt chain before accepting a move or deletion.
- Resolve profiles into temporary extrusion inputs for the existing kernel, preview, picking and DXF paths. Never persist a second editable profile, mesh or camera state.
- Reserve `assembly` for component instances, transforms and mates, and `drawing` for sheets, views and annotations. Both will reference source document IDs and revisions. Reject unsupported types without changing the source.

## Backward-compatible migration

1. Detect the current unversioned shape as legacy v1. Read both PostgreSQL `documents.document` and browser `opencad:part:<id>` records containing `{info, doc}`. Keep the record ID and metadata. Do not rewrite on open.
2. Preserve feature IDs, names and array order. Create one XY sketch and one closed entity per old feature. Derive their IDs deterministically from a fixed namespace, document key, original feature ID and object role. Validate uniqueness. Reopening v2 reuses the stored IDs.
3. Move X and Y to the sketch origin. Keep rectangle width, depth and corner radius, circle radius, and polygon point order and offsets. Map Z to `startZ` and `hidden` to suppression. Preserve operation, height and every relative copy offset. Apply legacy defaults of aluminum, zero corner radius, visible and no copies when omitted.
4. Link the body chain in original order. Set `requires` to an empty list because legacy files record no design parents. Preserve fixed depths, initial cuts, empty results and disconnected solids. Never infer shared sketches, through-all intent or linked mirrors.
5. Check references and compare the legacy and migrated exact builds. Keep malformed records recoverable with a diagnostic. Leave unknown versions untouched. Keep distinct local and server copies until a conflict is resolved.
6. After STEP-03 validation, allow an explicit upgraded save through a version-aware API. Retain the original record for rollback. Reject stale or legacy overwrites of v2. With an older server, use the legacy path for representable parts and block lossy saves. Keep new offline work separately recoverable.

The older SQLite file mentioned in the README remains outside this migration. The [acceptance tests](../testing/acceptance.md) define parity and recovery.
