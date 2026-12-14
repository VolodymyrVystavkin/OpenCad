# STEP-02 · Native part document

**Implemented for owner review.** The standalone library reads legacy and native data. Production editing, API routes and writes keep the original format. See [verification](../testing/step-02-verification.md).

## 02.1 · Contract

The external project key is stable. The schema version describes the JSON format. A storage revision is future work. See the [shared example](../../contracts/part-v2.json) and matching [Python](../../backend/document.py) and [TypeScript](../../frontend/src/app/document.ts) models.

| Field | Meaning |
| --- | --- |
| `schemaVersion`, `documentType`, `name`, `units` | Numeric 2, `part`, project name and `mm` |
| `data.material` | Existing material key |
| `data.sketches[]` | Each has an ID, name, XY plane, origin and local entities. Zero or many recipes may reference a sketch |
| `entities[]` | Identified rectangle with width, depth and corner radius, circle with radius, or polygon with ordered local points |
| `data.features[]` | Ordered recipes with `id`, `name`, `operation`, `sketchId`, `entityId`, `inputFeatureId`, `requires`, `startZ`, `height`, `suppressed` and XY `copies` |

Coordinates are right-handed. X cross Y gives positive Z. Add the sketch origin and each copy offset to local XY coordinates. Rectangles and circles are centered at the origin. An add or cut starts at absolute `startZ` and extends along positive Z. XZ, YZ, assemblies and drawings remain reserved and are rejected.

## 02.2 · Validation

- IDs are nonblank, at most 80 characters and unique per project and object type. Entity IDs are unique across all sketches. Names have 1–120 characters after trimming.
- An entity must belong to its referenced sketch. `inputFeatureId` is null for the first operation and otherwise identifies the immediately preceding result. Suppression passes that result through.
- `requires` names distinct earlier design parents. An active child cannot require a suppressed parent. Strict backward order excludes self-links, forward links and cycles.
- Allow up to 512 sketches, 1,024 entities, 65,536 total polygon points, 3–256 points per polygon, 256 recipes, 128 copies per recipe and 512 total extrusion instances. Count suppressed operations too.
- Compact UTF-8 JSON has an 8 MiB budget. Both readers reserve 24 bytes per number to avoid differences in exponent and decimal formatting.
- Coordinates are within ±100,000 mm. Positive lengths range from 0.0001 to 100,000 mm. Corner radius ranges from zero to half the shorter side. Reject nonfinite values and degenerate or intersecting polygon edges. An explicit closing point is preserved.

## 02.3 · Read-only migration

1. Read the PostgreSQL row or the browser record at `opencad:part:<id>`. Preserve the key and metadata. Treat the existing unversioned shape as legacy. Validate versioned input directly.
2. For each legacy feature create one XY sketch and one entity. Prefix the lowercase SHA-256 digest with `sketch-` or `entity-`. Hash compact UTF-8 JSON of `["opencad/v2", role, projectId, featureId]`. Reopening v2 uses stored IDs.
3. Keep names, material, feature IDs, order, dimensions, relative points and copy offsets. Map X and Y to origin, Z to start, height to depth and hidden to suppression. Omitted values default to aluminum, zero corner radius, visible and no copies.
4. Link the preceding result and leave `requires` empty. Preserve independent mirrors, fixed depths and coincident profiles. No inferred sharing or through-all behavior.
5. Return a diagnostic on malformed data. Keep the original recoverable. The PostgreSQL reader also checks the exact build. The browser reader performs local validation only. Neither reader resolves conflicts or saves automatically.

## 02.4–02.6 · Compatibility and verification

Resolve sketch and entity IDs into temporary inputs paired with their source recipes. The existing Open CASCADE builder applies the original sequence, including initial cuts, empty results and disconnected solids. Browser adapters reuse preview and DXF code. No second editable profile is stored.

[A–C](../testing/acceptance.md) cover migration, exact parity and rejection. Production upgrades require separate approval and a safe write path.
