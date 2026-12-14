# Architecture decision record

**Status** — STEP-01 proposals for owner review. The current kernel and renderer stay in place.

The engineering reference is the ability to [reuse a sketch](https://help.solidworks.com/2026/english/SolidWorks/Sldworks/t_Sharing_Sketches.htm) and [inspect parent and child relationships](https://help.solidworks.com/2026/english/SolidWorks/Sldworks/HIDD_PARENT_CHILD_REL_2_features.htm) described in SOLIDWORKS Design Help. OpenCad defines its own data and implementation.

| ID | Proposed decision | Reason and consequence |
| --- | --- | --- |
| 001 | Use one typed, versioned document. Store sketch geometry once and reference it by ID | Editing a shared profile updates every consumer. The UI and backend need matching contract fixtures |
| 002 | Keep ordered history and explicit, typed input references. Derive reverse links | Boolean order affects the result. Reject invalid order and missing inputs before replay |
| 003 | Derive exact solids with Open CASCADE. Use Three.js for display and interaction | Mesh indexes change on rebuild. Persistent references require a separate identity strategy |
| 004 | Validate candidates before commit. Check the stored revision on save | Prevents failed edits and stale writes from replacing valid work. Offline changes remain drafts until validated |
| 005 | Migrate on read, then write only on a deliberate save after validation | Protects existing parts and allows rollback. Both legacy and new readers must coexist during rollout |

## Open risks

- **STEP-02** — Legacy data may contain invalid profiles or missing optional fields. The saved project corpus has not been inspected. Test representative copies before enabling migration writes.
- **STEP-03** — Decide how to present conflicting browser and server copies. Measure full replay time and memory at the current limits before choosing caching or incremental rebuilds.
- **STEP-04** — Decide when empty results, disconnected bodies and ineffective cuts deserve warnings for new designs. Preserve legacy behavior during migration.
- **STEP-05 onward** — Splits and merges can invalidate face and edge references. Define reselection rules before face-based features, mates or drawing dimensions depend on them.
