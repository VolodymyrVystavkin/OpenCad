# Architecture decision record

**Status** — STEP-01 approved. STEP-02 implements decisions 001–003 and the read path of 005. Decision 004 and upgraded writes remain future work.

The engineering reference is the ability to [reuse a sketch](https://help.solidworks.com/2026/english/SolidWorks/Sldworks/t_Sharing_Sketches.htm) and [inspect parent and child relationships](https://help.solidworks.com/2026/english/SolidWorks/Sldworks/HIDD_PARENT_CHILD_REL_2_features.htm) described in SOLIDWORKS Design Help. OpenCad defines its own data and implementation.

| ID | Decision | Reason and consequence |
| --- | --- | --- |
| 001 | Use one typed, versioned document. Store sketch geometry once and reference it by ID | Editing a shared profile updates every consumer. The UI and backend need matching contract fixtures |
| 002 | Keep ordered history and explicit, typed input references. Derive reverse links | Boolean order affects the result. Reject invalid order and missing inputs before replay |
| 003 | Derive exact solids with Open CASCADE. Use Three.js for display and interaction | Mesh indexes change on rebuild. Persistent references require a separate identity strategy |
| 004 | Validate candidates before commit. Check the stored revision on save | Prevents failed edits and stale writes from replacing valid work. Offline changes remain drafts until validated |
| 005 | Migrate on read, then write only on a deliberate save after validation | Protects existing parts and allows rollback. Both legacy and new readers must coexist during rollout |
| 006 | Generate deterministic IDs for legacy sketches and entities with SHA-256 | Independent readers obtain the same IDs without changing stored records. Existing feature IDs and native IDs remain intact |
| 007 | Keep the v2 library outside the production save and editing paths during STEP-02 | Exact parity can be tested without a database change. The current API still rejects v2 payloads |

## Open risks

- **Migration** — Shared fixtures passed [verification](docs/testing/step-02-verification.md). The saved project corpus has not been inspected. Test representative copies before enabling migration writes.
- **STEP-03** — Decide how to present conflicting browser and server copies. Measure full replay time and memory at the current limits before choosing caching or incremental rebuilds.
- **STEP-04** — Decide when empty results, disconnected bodies and ineffective cuts deserve warnings for new designs. Preserve legacy behavior during migration.
- **STEP-05 onward** — Splits and merges can invalidate face and edge references. Define reselection rules before face-based features, mates or drawing dimensions depend on them.
