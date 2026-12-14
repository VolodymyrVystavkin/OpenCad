"""Read native or legacy parts without writing to the source project."""

import json
import re
from dataclasses import dataclass
from datetime import datetime
from hashlib import sha256

from psycopg import Connection
from psycopg.rows import dict_row

from .document import PartDocument
from .document_adapter import build_part
from .models import Document


def _derived_id(role: str, project_id: str, feature_id: str) -> str:
    # Match JSON.stringify on the browser. A tuple avoids delimiter collisions.
    key = json.dumps(["opencad/v2", role, project_id, feature_id],
                     ensure_ascii=False, separators=(",", ":"))
    return role + "-" + sha256(key.encode()).hexdigest()


def _check_key(project_id: str) -> None:
    if not isinstance(project_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", project_id):
        raise ValueError("Invalid project ID")


def read_document(project_id: str, source: object) -> PartDocument:
    _check_key(project_id)
    if not isinstance(source, dict):
        raise ValueError("Expected a document object")
    if "schemaVersion" in source:
        return PartDocument.model_validate(source)

    # Validate before filling legacy defaults. JSON arrays represent point tuples.
    old = Document.model_validate_json(json.dumps(source, allow_nan=False), strict=True)
    sketches = []
    recipes = []
    previous = None
    for f in old.features:
        sketch_id = _derived_id("sketch", project_id, f.id)
        entity_id = _derived_id("entity", project_id, f.id)
        profile = f.model_dump(include={"kind", "radius", "width", "depth", "cornerRadius", "points"})
        sketches.append({
            "id": sketch_id, "name": f.name, "plane": "XY", "origin": [f.x, f.y],
            "entities": [{"id": entity_id, **profile}],
        })
        recipes.append({
            "id": f.id, "name": f.name, "operation": f.operation,
            "sketchId": sketch_id, "entityId": entity_id,
            "inputFeatureId": previous, "requires": [],
            "startZ": f.z, "height": f.height, "suppressed": f.hidden, "copies": f.copies,
        })
        previous = f.id
    return PartDocument.model_validate({
        "schemaVersion": 2, "documentType": "part", "units": "mm", "name": old.name,
        "data": {"material": old.material, "sketches": sketches, "features": recipes},
    })


@dataclass(frozen=True)
class StoredPart:
    id: str
    name: str
    updated_at: datetime
    document: PartDocument


def read_postgres(connection: Connection, project_id: str) -> StoredPart:
    """Use the caller's schema and transaction. Leave the original JSONB in place."""
    _check_key(project_id)
    with connection.cursor(row_factory=dict_row) as cursor:
        row = cursor.execute(
            "SELECT name, updated_at, document FROM documents WHERE id = %s", (project_id,)
        ).fetchone()
    if row is None:
        raise LookupError(f"Project {project_id} not found")
    part = read_document(project_id, row["document"])
    # Propagate kernel diagnostics. An empty part is a valid result.
    build_part(part)
    return StoredPart(project_id, row["name"], row["updated_at"], part)
