"""STEP-02 A–C. Use the same wire fixtures as document.spec.ts."""

import json
from copy import deepcopy
from math import pi
from pathlib import Path

import psycopg
import pytest
from fastapi.testclient import TestClient
from OCP.Bnd import Bnd_Box
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_Reader
from OCP.TopAbs import TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from psycopg.types.json import Jsonb
from pydantic import ValidationError

from . import geometry
from .document import PartDocument
from .document_adapter import build_part, kernel_input, resolve_recipes
from .document_reader import read_document, read_postgres
from .main import create_app
from .models import Document
from .testing import disposable_schema


def fixture(name):
    path = Path(__file__).resolve().parents[1] / "contracts" / (name + ".json")
    return json.loads(path.read_text(encoding="utf-8"))


NATIVE = fixture("part-v2")
LEGACY = fixture("legacy-parts")
BROKEN = fixture("invalid-legacy")
INVALID = fixture("invalid-v2")
TOL = 1e-6


def change(path, value):
    result = node = deepcopy(NATIVE)
    *keys, last = path.split(".")
    for key in keys:
        node = node[int(key)] if isinstance(node, list) else node[key]
    node[last] = value
    return result


@pytest.mark.parametrize("case,path,bad", INVALID, ids=[row[0] for row in INVALID])
def test_invalid_contract(case, path, bad):
    with pytest.raises(ValidationError) as exc:
        read_document("invalid", change(path, bad))
    assert exc.value.errors()[0]["msg"]


@pytest.mark.parametrize("item", BROKEN, ids=lambda item: item["id"])
def test_bad_legacy_is_recoverable(item):
    original = deepcopy(item)
    with pytest.raises(ValueError):
        read_document(item["id"], item["document"])
    assert item == original


def test_contract_limits():
    s = NATIVE["data"]["sketches"][0]
    e = s["entities"][0]
    recipe = NATIVE["data"]["features"][0]
    for path, bad in [
        ("data.sketches", [s] * 513),
        ("data.sketches.0.entities", [e] * 1025),
        ("data.sketches.2.entities.0.points", [[0, 0]] * 257),
        ("data.features", [recipe] * 257),
        ("data.features.0.id", "a" * 81),
        ("data.features.0.copies", [[0, 1]] * 129),
        ("data.features.0.height", float("inf")),
    ]:
        with pytest.raises(ValidationError):
            PartDocument.model_validate(change(path, bad))

    def history(count, copies, wide=False):
        recipes, ids = [], []
        for i in range(count):
            key = str(i).ljust(80, "🔧" if wide else "x")
            recipes.append(recipe | dict(id=key, inputFeatureId=ids[-1] if ids else None,
                                         requires=ids.copy(), copies=[[1, 2]] * copies))
            ids.append(key)
        return change("data.features", recipes)

    PartDocument.model_validate(history(4, 127))
    with pytest.raises(ValidationError, match="instances"):
        PartDocument.model_validate(history(4, 128))
    with pytest.raises(ValidationError, match="8 MiB"):
        PartDocument.model_validate(history(256, 0, wide=True))


def test_document_wide_limits():
    idle = NATIVE["data"]["sketches"][2]
    entities = [dict(id=str(i), kind="circle", radius=5) for i in range(1022)]
    data = change("data.sketches.2.entities", entities)
    PartDocument.model_validate(data)
    entities.append(dict(id="extra", kind="circle", radius=5))
    with pytest.raises(ValidationError, match="Too many entities"):
        PartDocument.model_validate(data)
    polygons = [dict(id=str(i), kind="polygon", points=[[0, 0]] * 256) for i in range(257)]
    with pytest.raises(ValidationError, match="Too many polygon points"):
        PartDocument.model_validate(change("data.sketches", [idle | {"entities": polygons}]))


def test_project_identity_and_defaults():
    raw = next(x["document"] for x in LEGACY if x["id"] == "defaults")
    part = read_document("defaults", raw)
    sketch = part.data.sketches[0]
    assert sketch.id == "sketch-ad01bf86b56cd7558ff57872f1ac579e48c77e575b259ae90b9c350c9eda55bd"
    assert sketch.entities[0].id == "entity-f40d5ea8a1666c6abcc57b33beb31a77eb00bdc28ea4afd67f783833c3f87142"
    assert part.data.material == "aluminum" and sketch.entities[0].cornerRadius == 0
    assert read_document("copy", raw).data.sketches[0].id != sketch.id
    assert read_document("copy", part.model_dump(mode="json")) == part
    with pytest.raises(ValueError, match="project ID"):
        read_document("../bad", raw)


def exact(shape):
    if shape is None:
        return 0, (0.,) * 8
    assert BRepCheck_Analyzer(shape).IsValid()
    solids = TopExp_Explorer(shape, TopAbs_SOLID)
    count = 0
    while solids.More():
        count += 1
        solids.Next()
    box = Bnd_Box()
    BRepBndLib.AddOptimal_s(shape, box, False, False)
    area, volume = GProp_GProps(), GProp_GProps()
    BRepGProp.SurfaceProperties_s(shape, area)
    BRepGProp.VolumeProperties_s(shape, volume)
    return count, (*box.Get(), area.Mass(), volume.Mass())


def compare(item, native):
    legacy = Document.model_validate(item["document"])
    assert kernel_input(native) == legacy
    old, new = geometry.build(legacy), build_part(native)
    assert (old is None) == (new is None)
    count, before = exact(old)
    current, after = exact(new)
    assert current == count == item["solids"]
    assert after == pytest.approx(before, abs=TOL, rel=0)
    errors = [abs(a - b) for a, b in zip(after, before)]
    print(item["id"], "solids", count, "max bounds/area/volume deltas", max(errors[:6]), *errors[6:])


@pytest.mark.parametrize("item", LEGACY, ids=lambda item: item["id"])
def test_migration_and_exact_parity(item):
    key, src = item["id"], item["document"]
    before = deepcopy(src)
    native = read_document(key, src)
    assert native == read_document(key, src)
    assert native == read_document(key, native.model_dump(mode="json"))
    assert len(native.data.sketches) == len(src["features"])
    assert all(not f.requires for f in native.data.features)
    assert [f.id for f in native.data.features] == [f["id"] for f in src["features"]]
    compare(item, native)
    assert src == before


def test_shared_and_unused_sketch():
    part = read_document("shared", NATIVE)
    assert part.model_dump(mode="json") == NATIVE
    assert len(part.data.sketches) == 3
    assert part.data.features[1].entityId == part.data.features[2].entityId
    assert [r.requires for r, _ in resolve_recipes(part)] == [[], ["body"], ["body"]]
    compare(next(x for x in LEGACY if x["id"] == "shared"), part)
    assert part.model_dump(mode="json") == NATIVE


def test_plate_step_round_trip(tmp_path):
    raw = next(x["document"] for x in LEGACY if x["id"] == "benchmark")
    shape = build_part(read_document("benchmark", raw))
    count, values = exact(shape)
    assert count == 1
    assert values[:6] == pytest.approx((-50, -30, 0, 50, 30, 10), abs=TOL, rel=0)
    assert values[6] == pytest.approx(15200 + 50 * pi, abs=TOL, rel=0)
    assert values[7] == pytest.approx(60000 - 250 * pi, abs=TOL, rel=0)
    path = tmp_path / "benchmark.step"
    path.write_bytes(geometry.step(shape))
    reader = STEPControl_Reader()
    assert reader.ReadFile(str(path)) == IFSelect_RetDone
    assert reader.TransferRoots()
    solids, imported = exact(reader.OneShape())
    relative_error = abs(imported[7] - values[7]) / values[7]
    print("plate bounds, area, volume", values, "STEP relative volume error", relative_error)
    assert solids == 1 and relative_error <= 1e-6


def test_read_only_jsonb_and_unchanged_api():
    with disposable_schema() as dsn, TestClient(create_app(dsn)) as client, psycopg.connect(dsn) as db:
        assert client.put("/api/documents/native", json=NATIVE).status_code == 422
        assert client.get("/api/documents/native").status_code == 404
        rejected = BROKEN + [{"id": f"invalid-{i}", "document": change(path, bad)}
                             for i, (_, path, bad) in enumerate(INVALID)]
        for item in LEGACY + rejected + [dict(id="native", document=NATIVE)]:
            obj = item["document"]
            db.execute("INSERT INTO documents (id, name, document) VALUES (%s, %s, %s)",
                       (item["id"], obj["name"], Jsonb(obj)))
        db.commit()
        db.read_only = True
        snapshot = "SELECT id, name, updated_at, document, xmin::text FROM documents ORDER BY id"
        rows = db.execute(snapshot).fetchall()
        assert db.execute("SHOW transaction_read_only").fetchone() == ("on",)
        for item in LEGACY + [dict(id="native", document=NATIVE)]:
            key = item["id"]
            record = read_postgres(db, key)
            assert record == read_postgres(db, key)
            assert record.id == key and record.name == item["document"]["name"]
            assert record.document == read_document(key, item["document"])
        for item in rejected:
            with pytest.raises(ValueError):
                read_postgres(db, item["id"])
        with pytest.raises(LookupError):
            read_postgres(db, "absent")
        assert db.execute(snapshot).fetchall() == rows
