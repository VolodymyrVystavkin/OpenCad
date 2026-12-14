# Engineering acceptance tests

**A–C implemented.** See [STEP-02 verification](step-02-verification.md). D–J remain planned. Keep the [STEP-01 regressions](step-01-baseline.md) passing. Use isolated schemas and copies of fixtures. Compare exact kernel results before display rounding.

## STEP-02 · Document and migration

| ID | Test | Pass condition |
| --- | --- | --- |
| A | Read the same legacy fixtures twice from JSONB and browser storage. Include the Bearing Mount, missing defaults, rounded rectangles, offset polygons, mirrored copies, suppression and nonuniform patterns | Identical generated IDs both times. Reopening v2 preserves IDs, values, order and links. Zero source writes |
| B | Build each fixture through the old and proposed input paths. Include empty, cut-first, all-suppressed and disconnected cases | Equal empty state and solid count. Every nonempty shape passes the kernel validity check. Bounds agree within 0.000001 mm. Area and volume agree within 0.000001 mm² and 0.000001 mm³ respectively |
| C | Test duplicate IDs, a missing sketch, an entity in the wrong sketch, a future parent, a cycle, an unknown version and an invalid legacy polygon | Each fails with an identifiable cause. No record changes. Both TypeScript and Python accept the same valid contract fixtures and reject the same invalid references |

Use a 100 × 60 × 10 mm plate centered on XY, starting at Z = 0, with a central through bore of radius 5 mm. Expect one solid, bounds (−50, −30, 0) to (50, 30, 10), volume `60000 − 250π` mm³ and surface area `15200 + 50π` mm². Apply test B tolerances. Reimport STEP and require relative volume error ≤ 0.000001.

## STEP-03 · Transactions

| ID | Test | Pass condition |
| --- | --- | --- |
| D | Submit a crossing polygon after a valid build. Also send it directly to the save endpoint | Geometry rejection, HTTP 422 on invalid save. Committed JSON, mesh, properties, selection, undo/redo and stored revision stay unchanged. A corrected edit creates exactly one undo step |
| E | Return candidate A after newer B succeeds. Repeat with a cancellation and a switch to another part | Zero stale commits. The active document, visible mesh, save and export all use the same accepted model |
| F | Save two changes against one revision, then reconnect a divergent offline draft | Exactly one write succeeds. The stale write reports a conflict. Both copies remain recoverable. A failed upgrade leaves the original readable |

## Later stages

| ID | Test | Pass condition |
| --- | --- | --- |
| G | Use one circle for two extrusions. Edit its radius, undo and redo. Try deleting the sketch. In a history with an explicit required parent, try placing its child first | Both consumers rebuild together and retain IDs. Undo and redo restore their exact volumes. Both invalid history operations leave the document unchanged |
| H | Extrude a 20 × 10 mm profile by 5 mm on XY, XZ and YZ. Add conflicting driving dimensions | Each volume is 1000 mm³ within test B tolerance. Extrusion follows the plane normal. The conflict identifies the dimensions and preserves the last valid geometry |
| I | Place two instances of one pinned part revision 100 mm apart, save and reopen | Two stable instance IDs reference one source. Separation remains 100 mm within 0.000001 mm. A missing source reports its ID |
| J | Dimension a 100 mm edge in a linked view. Change it to 120 mm, update the view, then remove the edge | The dimension updates to 120 mm. Removing its target marks it unresolved without silently selecting another edge |
