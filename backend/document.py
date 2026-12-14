"""Native v2 part data. The project key stays outside the document."""

import json
from math import dist
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

# Right-handed millimeters. XY local (u, v) maps to (X, Y). Positive depth follows +Z.
# XZ and YZ are reserved and deliberately absent from the plane discriminator.
MAX_SKETCHES = 512
MAX_ENTITIES = 1024
MAX_POINTS = 256 * 256
MAX_BYTES = 8 * 1024 * 1024
MAX_FEATURES = 256
MAX_INSTANCES = 512
Identifier = Annotated[str, StringConstraints(min_length=1, max_length=80, pattern=r"\S")]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Coordinate = Annotated[float, Field(ge=-100_000, le=100_000, strict=True)]
Length = Annotated[float, Field(ge=0.0001, le=100_000, strict=True)]
Point = tuple[Coordinate, Coordinate]


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Rectangle(Contract):
    id: Identifier
    kind: Literal["rectangle"]
    width: Length
    depth: Length
    cornerRadius: float = Field(ge=0, strict=True)

    @model_validator(mode="after")
    def check_radius(self):
        if self.cornerRadius > min(self.width, self.depth) / 2:
            raise ValueError("Corner radius exceeds half the shorter side")
        return self


class Circle(Contract):
    id: Identifier
    kind: Literal["circle"]
    radius: Length


class Polygon(Contract):
    id: Identifier
    kind: Literal["polygon"]
    points: list[Point] = Field(min_length=3, max_length=256)


Entity = Annotated[Rectangle | Circle | Polygon, Field(discriminator="kind")]


class Sketch(Contract):
    id: Identifier
    name: Name
    plane: Literal["XY"]
    origin: Point
    entities: list[Entity] = Field(max_length=MAX_ENTITIES)


class Recipe(Contract):
    id: Identifier
    name: Name
    operation: Literal["add", "cut"]
    sketchId: Identifier
    entityId: Identifier
    inputFeatureId: Identifier | None
    requires: list[Identifier] = Field(max_length=MAX_FEATURES)
    startZ: Coordinate
    height: Length
    suppressed: bool = Field(strict=True)
    copies: list[Point] = Field(max_length=128)


class PartData(Contract):
    material: Literal["aluminum", "steel", "brass", "plastic", "titanium"]
    sketches: list[Sketch] = Field(max_length=MAX_SKETCHES)
    features: list[Recipe] = Field(max_length=MAX_FEATURES)


class PartDocument(Contract):
    schemaVersion: Literal[2]
    documentType: Literal["part"]
    name: Name
    units: Literal["mm"]
    data: PartData

    @model_validator(mode="after")
    def check_document(self):
        sketches = self.data.sketches
        if sum(len(s.entities) for s in sketches) > MAX_ENTITIES:
            raise ValueError("Too many entities")
        if sum(len(e.points) for s in sketches for e in s.entities if isinstance(e, Polygon)) > MAX_POINTS:
            raise ValueError("Too many polygon points")
        if document_size(self.model_dump(mode="json")) > MAX_BYTES:
            raise ValueError("Document exceeds 8 MiB")
        sketch_ids = set()
        owners = {}
        for sketch in sketches:
            if sketch.id in sketch_ids:
                raise ValueError(f"Duplicate sketch ID {sketch.id}")
            sketch_ids.add(sketch.id)
            for entity in sketch.entities:
                if entity.id in owners:
                    raise ValueError(f"Duplicate entity ID {entity.id}")
                owners[entity.id] = sketch.id
                if isinstance(entity, Polygon):
                    check_polygon(entity)

        features = self.data.features
        if sum(1 + len(f.copies) for f in features) > MAX_INSTANCES:
            raise ValueError("Too many extrusion instances")
        by_id = {f.id: f for f in features}
        if len(by_id) != len(features):
            raise ValueError("Duplicate feature ID")
        earlier = set()
        previous = None
        for f in features:
            if f.sketchId not in sketch_ids:
                raise ValueError(f"{f.id}: missing sketch {f.sketchId}")
            if f.entityId not in owners:
                raise ValueError(f"{f.id}: missing entity {f.entityId}")
            if owners[f.entityId] != f.sketchId:
                raise ValueError(f"{f.id}: wrong entity owner")
            if f.inputFeatureId != previous:
                raise ValueError(f"{f.id}: input must be the preceding feature ({previous})")
            if len(set(f.requires)) != len(f.requires):
                raise ValueError(f"{f.id}: duplicate dependency")
            # Every edge points backwards in the same order, which also excludes cycles.
            for parent in f.requires:
                if parent == f.id:
                    raise ValueError(f"{f.id}: self-reference")
                if parent not in by_id:
                    raise ValueError(f"{f.id}: missing dependency {parent}")
                if parent not in earlier:
                    raise ValueError(f"{f.id}: forward or cyclic dependency {parent}")
                if not f.suppressed and by_id[parent].suppressed:
                    raise ValueError(f"{f.id}: suppressed dependency {parent}")
            earlier.add(f.id)
            previous = f.id
        return self


def document_size(document: dict) -> int:
    """Charge 24 UTF-8 bytes per number, independent of float and exponent formatting."""
    def budget(value):
        if isinstance(value, dict):
            return {k: budget(v) for k, v in value.items()}
        if isinstance(value, list):
            return [budget(v) for v in value]
        if type(value) in (int, float):
            return "0" * 22  # plus the two JSON quotes
        return value

    return len(json.dumps(budget(document), ensure_ascii=False, separators=(",", ":")).encode())


def check_polygon(entity: Polygon) -> None:
    """Match sketch.geometry.ts before replay, including explicit legacy closure."""
    points = entity.points
    if points[-1] == points[0]:
        points = points[:-1]
    n = len(points)

    def side(a, b, p):
        cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
        return 0 if abs(cross) < 1e-8 else (1 if cross > 0 else -1)

    def intersects(a, b, c, d):
        for k in (0, 1):
            if (max(a[k], b[k]) < min(c[k], d[k]) or max(c[k], d[k]) < min(a[k], b[k])):
                return False
        return side(a, b, c) * side(a, b, d) <= 0 and side(c, d, a) * side(c, d, b) <= 0

    if n < 3:
        raise ValueError(f"{entity.id}: polygon needs three distinct points")
    for i, a in enumerate(points):
        b, c = points[(i + 1) % n], points[(i + 2) % n]
        dot = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])
        if dist(a, b) <= 1e-7 or (not side(a, b, c) and dot < 0):
            raise ValueError(f"{entity.id}: degenerate polygon edge")
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue
            if intersects(a, b, points[j], points[(j + 1) % n]):
                raise ValueError(f"{entity.id}: polygon edges intersect")
