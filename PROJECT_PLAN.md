# OpenCad project plan

**STEP-01 is ready for owner review.** The audit covers the existing part editor. Only documentation changed in this step. STEP-02 is a proposal.

The goal is a parametric mechanical CAD system where edits rebuild dependent geometry predictably and a failed edit leaves the previous part usable.

## Delivery order

| Step | Scope | Exit evidence |
| --- | --- | --- |
| 01 · Audit | Record existing behavior, limits and risks | [Architecture](ARCHITECTURE.md), [decisions](ADR.md) and [test results](docs/testing/step-01-baseline.md) |
| 02 · Document | Define versioned parts, independent sketches, stable IDs, references and a legacy reader | Document and migration tests A–C. Keep production writes unchanged |
| 03 · Safe editing | Validate candidates with the existing kernel, commit atomically and protect saves against stale revisions | Failure, concurrency and recovery tests D–F before enabling new writes |
| 04 · Parametric history | Edit and reuse sketches, inspect parents and children, safely reorder, suppress and remove operations | Shared sketch and history test G |
| 05 · Mechanical modeling | Add work planes, dimensional constraints and linked operations in small increments | Plane and constraint test H, then a reference test per operation |
| 06 · Assemblies | Reference part revisions, place instances and solve mates | Assembly test I |
| 07 · Drawings | Link projected views and dimensions to model revisions | Drawing test J |

Each proposed step must pass the existing regression suites and its [engineering acceptance tests](docs/testing/acceptance.md). Later stages are provisional.

## Owner review

Review the [STEP-02 proposal](docs/roadmap/step-02-document.md), especially the ID policy, explicit history links, read-only migration and handling of unvalidated offline edits. Resolve the [open risks](ADR.md#open-risks) before the affected stages. Stop here until the owner approves STEP-02.
