"""The ordered feature history is the source of truth. All lengths are in mm."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Coordinate = Annotated[float, Field(ge=-100_000, le=100_000)]
Length = Annotated[float, Field(ge=0.0001, le=100_000)]
Point = tuple[Coordinate, Coordinate]


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Extrusion(Model):
    id: str = Field(min_length=1, max_length=80)
    name: Name
    operation: Literal["add", "cut"]
    x: Coordinate
    y: Coordinate
    z: Coordinate
    height: Length
    hidden: bool = False
    copies: list[Point] = Field(default_factory=list, max_length=128)


class Rectangle(Extrusion):
    kind: Literal["rectangle"]
    width: Length
    depth: Length
    cornerRadius: float = Field(default=0, ge=0)

    @model_validator(mode="after")
    def check_radius(self):
        if self.cornerRadius > min(self.width, self.depth) / 2:
            raise ValueError("Corner radius cannot exceed half the shorter side")
        return self


class Circle(Extrusion):
    kind: Literal["circle"]
    radius: Length


class Polygon(Extrusion):
    kind: Literal["polygon"]
    points: list[Point] = Field(min_length=3, max_length=256)


Feature = Annotated[Rectangle | Circle | Polygon, Field(discriminator="kind")]


class Document(Model):
    material: Literal["aluminum", "steel", "brass", "plastic", "titanium"] = "aluminum"
    name: Name
    features: list[Feature] = Field(max_length=256)

    @model_validator(mode="after")
    def check_history(self):
        if len({feature.id for feature in self.features}) != len(self.features):
            raise ValueError("Feature IDs must be unique")
        if sum(1 + len(feature.copies) for feature in self.features) > 512:
            raise ValueError("This document exceeds the limit of 512 extrusions")
        return self


class Bounds(Model):
    min: tuple[float, float, float]
    max: tuple[float, float, float]


class Mesh(Model):
    """Flat XYZ coordinates and normals, indexed triangles, and XYZ line pairs."""

    positions: list[float] = Field(default_factory=list)
    normals: list[float] = Field(default_factory=list)
    indices: list[int] = Field(default_factory=list)
    edges: list[float] = Field(default_factory=list)
    bounds: Bounds | None = None
    volume: float = 0
    area: float = 0
