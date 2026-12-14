# Long-term mechanical CAD functionality

This plan preserves the SOLIDWORKS-style engineering goals separately from the [approved work](../../PROJECT_PLAN.md). It describes future capabilities. Use original implementations, open dependencies and original graphical assets.

| Area | Functionality to develop |
| --- | --- |
| STEP-03 · Safe editing | Candidate builds, transactional commit, cancel, undo and redo, revision checks, failure recovery, explicit upgrade and offline reconciliation |
| STEP-04 · History | Independent sketch editing and reuse, parent and child inspection, rebuild diagnostics, suppression, rollback, reorder and dependency-aware removal |
| STEP-05 · Sketches | XY, XZ, YZ and reference planes, axes, points, lines, arcs, splines, construction geometry, inferred relations, trim, extend, offsets and contour selection |
| Dimensions and constraints | Driving and driven dimensions, geometric constraints, degrees of freedom, conflict diagnostics, equations, parameters and design tables |
| Solid modeling | Extrude, revolve, sweep, loft, cuts, end conditions, holes, threads, fillets, chamfers, shell, draft, ribs, linked patterns and mirrors |
| Part design | Stable topology references, multibody operations, direct editing, surfaces, split and combine, materials, configurations and reusable feature libraries |
| Specialized workflows | Sheet metal bends and flat patterns, welded frames, cut lists, mold tooling and routing |
| STEP-06 · Assemblies | Versioned components, subassemblies, mates, motion, interference, clearance, component patterns, exploded views and large model performance |
| STEP-07 · Drawings | Associative projected, section, detail and auxiliary views, dimensions, tolerances, annotations, tables, balloons, bills of materials, title blocks and print output |
| Inspection and analysis | Exact measurements, mass, center of mass, inertia, section properties and independently verified analysis integrations |
| Interoperability | Validated STEP import and export, STL, DXF, drawing PDF, repair diagnostics and automated exchange tests with independent readers |
| Project lifecycle | Templates, metadata, revision history, data recovery, permissions, review, collaboration, automation and extensions |

A future assembly should reference source revisions through stable instance IDs. A drawing should reference model revisions and identify missing targets. Validate each capability with a reference model, numerical tolerance where applicable, edit and reopen tests, and failure recovery.
