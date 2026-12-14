"""Integration tests against isolated PostgreSQL schemas and the real OCCT kernel."""

from datetime import datetime
from math import pi
from struct import unpack_from

import psycopg
import pytest
from fastapi.testclient import TestClient
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_Reader

from .main import create_app
from .testing import disposable_schema


@pytest.fixture
def database():
    with disposable_schema() as dsn:
        yield dsn


@pytest.fixture
def client(database):
    with TestClient(create_app(database)) as session:
        yield session


def feature(key, kind="rectangle", **parameters):
    return dict(id=key, name=key, x=0, y=0, z=0, height=5, operation="add", kind=kind) | parameters


def document(*features):
    return dict(name="Plate", features=list(features), material="steel")


plate = feature("Plate", width=30, depth=20, cornerRadius=2)
bore = feature("Bore", "circle", operation="cut", radius=3)
sample = document(plate, bore)
volume = (30 * 20 - (4 - pi) * 2**2 - pi * 3**2) * 5


def test_persistence(database):
    with TestClient(create_app(database)) as first:
        assert first.get("/api/health").json() == {"status": "ok"}
        assert first.get("/api/documents").json() == []
        assert first.get("/api/documents/plate").status_code == 404
        assert first.put("/api/documents/plate", json=document()).is_success
        assert first.put("/api/documents/test-2", json=document(plate)).is_success
        saved = first.put("/api/documents/plate", json=sample).json()
    with TestClient(create_app(database)) as second:
        items = second.get("/api/documents").json()
        assert [item["id"] for item in items] == ["plate", "test-2"]
        assert items[0] == saved
        assert saved["name"] == sample["name"]
        assert datetime.fromisoformat(saved["updatedAt"]).utcoffset().total_seconds() == 0
        assert second.get("/api/documents/plate").json() == sample


def test_postgres_document_type_and_isolation(client, database):
    part = sample | {"name": "Roller's seat — Ø6"}
    assert client.put("/api/documents/abc", json=part).is_success
    with psycopg.connect(database) as connection:
        row = connection.execute(
            "SELECT pg_typeof(document)::text, document->>'name' FROM documents"
        ).fetchone()
        assert row == ("jsonb", part["name"])
    with disposable_schema() as isolated, TestClient(create_app(isolated)) as other:
        assert other.get("/api/documents").json() == []


def test_health_checks_postgres(client, monkeypatch):
    def disconnected(*args, **kwargs):
        raise psycopg.OperationalError("offline")

    monkeypatch.setattr(psycopg, "connect", disconnected)
    assert client.get("/api/health").status_code == 503
    assert client.get("/api/documents").status_code == 503


def test_serves_angular_build_alongside_api(tmp_path, monkeypatch, database):
    build_dir = tmp_path / "browser"
    build_dir.mkdir()
    (build_dir / "index.html").write_text("<app-root></app-root>")
    monkeypatch.setattr("backend.main.FRONTEND", build_dir)
    with TestClient(create_app(database)) as session:
        assert session.get("/").text == "<app-root></app-root>"
        assert session.get("/api/health").json() == {"status": "ok"}


def test_mesh_has_exact_measurements_and_outward_faces(client):
    result = client.post("/api/mesh", json=sample).json()
    assert result["volume"] == pytest.approx(volume)
    perimeter = 2 * (30 + 20 - 4 * 2) + 2 * pi * (2 + 3)
    assert result["area"] == pytest.approx(2 * volume / 5 + perimeter * 5)

    # The only hard edges are in the top and bottom planes. No vertical seams.
    edges = result["edges"]
    assert len(edges) > 0 and len(edges) % 6 == 0
    assert edges[2::6] == edges[5::6]

    positions, normals, indices = result["positions"], result["normals"], result["indices"]
    assert len(positions) == len(normals)
    assert len(indices) % 3 == 0
    assert min(indices) == 0 and (max(indices) + 1) * 3 == len(positions)
    for i in range(0, len(indices), 3):
        a, b, c = [index * 3 for index in indices[i:i + 3]]
        ux, uy, uz = (positions[b + j] - positions[a + j] for j in range(3))
        vx, vy, vz = (positions[c + j] - positions[a + j] for j in range(3))
        nx, ny, nz = normals[a:a + 3]
        assert (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz > 0


def test_copies_relative_polygons_and_suppression(client):
    slots = feature("Slots", width=4, depth=6, x=-8, copies=[[16, 0]], operation="cut")
    triangle = feature("Rib", "polygon", points=[[0, 0], [0, 6], [4, 0]], z=5, height=3)
    shape = document(plate, slots, bore | {"hidden": True}, triangle)
    model = client.post("/api/mesh", json=shape).json()
    assert model["volume"] == pytest.approx(volume + pi * 3**2 * 5 - 2 * 4 * 6 * 5 + 12 * 3)
    assert max(model["positions"][2::3]) == 8


def test_circle_bounds_use_exact_surface(client):
    cylinder = feature("Cylinder", "circle", radius=100, x=10, y=20, z=-2)
    model = client.post("/api/mesh", json=document(cylinder)).json()
    assert model["bounds"] == {"min": [-90, -80, -2], "max": [110, 120, 3]}


def test_maximum_corner_radius_generates_slot(client):
    slot = feature("Slot", width=20, depth=10, cornerRadius=5)
    model = client.post("/api/mesh", json=document(slot)).json()
    assert model["volume"] == pytest.approx((10 * 10 + pi * 5**2) * 5)


def test_disconnected_bodies_and_rebuild_from_empty(client):
    blank = feature("Box", width=4, depth=4, copies=[[20, 0]])
    clear = feature("Delete", width=100, depth=100, operation="cut")
    cut = bore | {"x": 50}
    assert client.post("/api/mesh", json=document(blank, cut)).json()["volume"] == pytest.approx(160)
    rebuilt = client.post("/api/mesh", json=document(blank, clear, plate, bore))
    assert rebuilt.json()["volume"] == pytest.approx(volume)


@pytest.mark.parametrize("model", [document(), document(bore), document(plate | {"hidden": True})])
def test_empty_model(client, model):
    response = client.post("/api/mesh", json=model)
    assert response.json() == dict(positions=[], normals=[], indices=[], edges=[], volume=0, area=0)
    assert client.post("/api/export/stl", json=model).status_code == 422


@pytest.mark.parametrize("model", [
    document(plate | {"height": 0}),
    document(plate | {"cornerRadius": 11}),
    document(plate, plate),
    document(feature("Cross", "polygon", points=[[0, 0], [2, 2], [0, 2], [2, 0]])),
    document(feature("Duplicate", "polygon", points=[[0, 0], [0, 0], [2, 2]])),
    document(feature("Line", "polygon", points=[[0, 0], [2, 2], [0, 0]])),
])
def test_invalid_model(client, model):
    response = client.post("/api/mesh", json=model)
    assert response.status_code == 422
    assert response.json()["detail"]
    assert client.post("/api/export/step", json=model).status_code == 422


def test_step_preserves_solid_volume(client, tmp_path):
    response = client.post("/api/export/step", json=sample)
    assert response.headers["content-type"] == "model/step"
    path = tmp_path / "plate.step"
    path.write_bytes(response.content)
    reader = STEPControl_Reader()
    assert reader.ReadFile(str(path)) == IFSelect_RetDone
    assert reader.TransferRoots()
    props = GProp_GProps()
    BRepGProp.VolumeProperties_s(reader.OneShape(), props)
    assert props.Mass() == pytest.approx(volume)


def test_binary_stl(client):
    response = client.post("/api/export/stl", json=sample)
    assert response.headers["content-type"] == "model/stl"
    count, = unpack_from("<I", response.content, 80)
    assert len(response.content) == 84 + 50 * count
    assert count > 0
