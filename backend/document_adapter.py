"""Project validated recipes into short-lived inputs for the existing OCCT builder."""

from collections.abc import Iterator

from OCP.TopoDS import TopoDS_Shape
from pydantic import TypeAdapter

from . import geometry
from .document import PartDocument, Recipe
from .models import Document, Feature

_feature = TypeAdapter(Feature)


def resolve_recipes(part: PartDocument) -> Iterator[tuple[Recipe, Feature]]:
    """Keep the source recipe (including dependencies) alongside each projection."""
    sketches = {s.id: s for s in part.data.sketches}
    entities = {(s.id, e.id): e for s in part.data.sketches for e in s.entities}
    for recipe in part.data.features:
        sketch = sketches[recipe.sketchId]
        entity = entities[sketch.id, recipe.entityId]
        x, y = sketch.origin
        yield recipe, _feature.validate_python({
            **entity.model_dump(exclude={"id"}),
            "id": recipe.id, "name": recipe.name, "operation": recipe.operation,
            "x": x, "y": y, "z": recipe.startZ, "height": recipe.height,
            "hidden": recipe.suppressed, "copies": recipe.copies,
        })


def kernel_input(part: PartDocument) -> Document:
    return Document(name=part.name, material=part.data.material,
                    features=[f for _, f in resolve_recipes(part)])


def build_part(part: PartDocument) -> TopoDS_Shape | None:
    return geometry.build(kernel_input(part))
