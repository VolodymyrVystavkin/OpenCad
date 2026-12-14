# OpenCad project plan

**STEP-01 approved. STEP-02 ready for owner review.** The reviewed baseline is `41d9ac138b1e92065cd088328e8d86d8adadd472`. Production still reads and writes the unversioned part format.

The goal is a parametric mechanical CAD system where edits rebuild dependent geometry predictably and a failed edit leaves the previous part usable.

## Delivery order

| Step | Scope | Exit evidence |
| --- | --- | --- |
| 01 · Audit | Record existing behavior, limits and risks | [Architecture](ARCHITECTURE.md), [decisions](ADR.md) and [test results](docs/testing/step-01-baseline.md) |
| 02 · Document | Implement versioned parts, independent sketches, references and read-only migration | [Contract](docs/roadmap/step-02-document.md) and [A–C results](docs/testing/step-02-verification.md) |
| 03 · Safe editing | Validate candidates with the existing kernel, commit atomically and protect saves against stale revisions | Failure, concurrency and recovery tests D–F before enabling new writes |
| 04 · Parametric history | Edit and reuse sketches, inspect parents and children, safely reorder, suppress and remove operations | Shared sketch and history test G |
| 05 · Mechanical modeling | Add work planes, dimensional constraints and linked operations in small increments | Plane and constraint test H, then a reference test per operation |
| 06 · Assemblies | Reference part revisions, place instances and solve mates | Assembly test I |
| 07 · Drawings | Link projected views and dimensions to model revisions | Drawing test J |

Each proposed step must pass the existing regression suites and its [engineering acceptance tests](docs/testing/acceptance.md). See the separate [long-term functionality plan](docs/roadmap/long-term-plan.md) for future scope.

## Owner review

Review the STEP-02 evidence and [open risks](ADR.md#open-risks). STEP-03 has not started. New writes, automatic upgrades and changes to production editing need separate approval.
