# OpenCad architecture

## Production system

OpenCad edits one part at a time. The design is an unversioned **ordered list of extrusions** in millimeters. The document contains a name, optional material and features. The document ID lives outside the JSON. A feature owns its profile, placement, operation, height, suppression flag and copy offsets.

| Layer | Current behavior | Limitation |
| --- | --- | --- |
| [Angular document](frontend/src/app/model.ts) and [workbench](frontend/src/app/app.ts) | Feature IDs survive edits. Add, cut, rename, delete, duplicate, suppress and undo or redo up to 100 snapshots | No sketch or entity IDs, explicit parents, document type or revision checks |
| [SVG sketch](frontend/src/app/sketch.ts) and [profile builder](frontend/src/app/sketch.geometry.ts) | Grid snap, dimensions and XY references. Finish a rectangle, circle or simple polygon to create an extrusion | Draft vertices disappear. No reusable sketch, geometric solver or independent plane |
| [Feature editor](frontend/src/app/editor.ts) | Edit dimensions and position. Fillet sets rectangle corner radius. Patterns store XY offsets. Mirror creates a separate copy | Start Z and depth are fixed values. A hole uses the current bounds once. Later base edits do not move or extend it |
| [Pydantic](backend/models.py) and [Open CASCADE](backend/geometry.py) | Validate fields and unique feature IDs. Build exact primitives or prisms, fuse or cut in order, check the final shape and derive bounds, area and volume | Full replay. A cut with no body is skipped. Empty results and disconnected solids are supported |
| [Three.js viewport](frontend/src/app/viewport.ts) and [scene](frontend/src/app/scene.ts) | Orthographic views, orbit, pan, zoom, display modes and two-point measurement | Rays hit triangles. Picking estimates the feature from profiles in reverse order. No persistent face or edge identity |
| [FastAPI](backend/main.py) and [browser API](frontend/src/app/api.ts) | List, open and save PostgreSQL JSONB records. Build meshes and export STEP or binary STL on demand. Generate [DXF](frontend/src/app/dxf.ts) from visible profiles in the browser | DXF represents profiles. No associative drawing views, assembly references or mates |

The backend allows 256 features, 128 copies per feature and 512 total instances. A polygon has 3–256 points. The browser estimates mass from volume and material density.

## Native document library · STEP-02

The [v2 part contract](docs/roadmap/step-02-document.md) is available through standalone Python and TypeScript modules. The production workbench, routes, database table and save payloads are unchanged.

| Stage | Python | TypeScript |
| --- | --- | --- |
| Read | [read_postgres / read_document](backend/document_reader.py) | [readBrowserPart / readDocument](frontend/src/app/document-reader.ts) |
| Validate the native document | [PartDocument](backend/document.py) | [parsePart](frontend/src/app/document.ts) |
| Resolve references | [build_part](backend/document_adapter.py) calls the existing exact builder | [previewPart and partDxf](frontend/src/app/document-adapter.ts) use the existing preview and DXF code |

The resource key identifies the project. A sketch owns local geometry. Each recipe names one sketch entity, the preceding body result and any required parents. Resolution pairs the recipe with temporary extrusion inputs. Only the native document owns editable v2 data.

PostgreSQL reads also run the exact build. Browser reads validate the contract and profile geometry locally. A valid preview gives no guarantee of a valid boolean result. Neither reader writes or repairs the source.

## Failure modes

1. **Document and geometry can disagree.** `App.commit()` changes the document and undo history first. A separate effect requests `POST /api/mesh` after 50 ms and cancels superseded requests. A 422 keeps the previous mesh while the tree contains the rejected edit. Undo is manual.
2. **Save can preserve an invalid recipe.** `PUT /api/documents/{id}` checks the schema and upserts JSONB without calling `geometry.build()`. A crossing polygon can pass field checks and fail solid construction. Concurrent saves can overwrite one another.
3. **Offline state can obscure the server copy.** A non-validation service failure can trigger [approximate geometry](frontend/src/app/preview.ts) or a browser save. A local entry with the same ID takes precedence in the list. No revision comparison resolves the two copies.

These findings come from the code paths above. The [baseline](docs/testing/step-01-baseline.md) identifies which behaviors the existing tests exercise.

## Proposed edit transaction

Keep one committed document per open model. Its exact result, display mesh and measurements belong to the same accepted edit. A draft is temporary. The last saved database revision tracks persistence separately.

1. Copy the committed document into a candidate. Give the request a document ID, base generation and unique edit ID.
2. Validate the schema, limits, references and history order. Resolve sketches into transient kernel inputs. Replay with Open CASCADE and check the shape and derived output. Accept an intentional empty part under the existing empty-model rules.
3. Accept only the latest matching result. Replace the document, mesh and properties together. Push one undo entry and clear redo on a successful new edit. Apply the same validation to open, undo and redo before replacing state.
4. On failure, cancellation or stale response, preserve the committed document, selection, geometry, measurements and both history stacks. Report the failing reference or feature when known. Keep any correctable draft separate.
5. Save and export the committed snapshot only. On save, the server must independently validate that exact payload and conditionally write against the expected stored revision. A rejected save keeps the old row and the user's valid unsaved work. Keep offline drafts recoverable until exact validation succeeds.

Transactional editing is planned for STEP-03.
