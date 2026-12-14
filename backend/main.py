"""HTTP endpoints for the local Angular workbench."""

from contextlib import asynccontextmanager
from os import environ
from pathlib import Path
from typing import Annotated, Literal

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from fastapi import FastAPI, HTTPException, Path as PathParam, Request, Response
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import geometry
from .models import Document, Mesh

BACKEND = Path(__file__).resolve().parent
FRONTEND = BACKEND.parent / "frontend/dist/opencad/browser"
DocumentId = Annotated[str, PathParam(pattern=r"^[A-Za-z0-9_-]{1,80}$")]


def create_app(database_url: str = "") -> FastAPI:
    def connect():
        # An empty connection string uses libpq's PGHOST, PGUSER and related variables.
        return psycopg.connect(database_url, connect_timeout=3, row_factory=dict_row)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        with connect() as connection:
            connection.execute(
                """CREATE TABLE IF NOT EXISTS documents (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    document JSONB NOT NULL
                )"""
            )
        yield

    app = FastAPI(title="OpenCad", lifespan=lifespan)

    @app.exception_handler(geometry.GeometryError)
    async def geometry_error(_request: Request, error: geometry.GeometryError):
        return JSONResponse(status_code=422, content={"detail": str(error)})

    @app.exception_handler(psycopg.OperationalError)
    async def unavailable(_request: Request, _error: psycopg.OperationalError):
        return JSONResponse(status_code=503, content={"detail": "PostgreSQL is unavailable."})

    @app.get("/api/health")
    def health():
        with connect() as connection:
            connection.execute("SELECT 1")
        return {"status": "ok"}

    @app.get("/api/documents")
    def documents():
        with connect() as connection:
            return connection.execute(
                """SELECT id, name, updated_at AS "updatedAt"
                   FROM documents ORDER BY updated_at DESC, id"""
            ).fetchall()

    @app.get("/api/documents/{document_id}")
    def get_document(document_id: DocumentId):
        with connect() as connection:
            row = connection.execute(
                "SELECT document FROM documents WHERE id = %s", (document_id,)
            ).fetchone()
        if row is None:
            raise HTTPException(404, "Document not found.")
        return row["document"]

    @app.put("/api/documents/{document_id}")
    def save_document(document_id: DocumentId, document: Document):
        with connect() as connection:
            return connection.execute(
                """INSERT INTO documents (id, name, document)
                   VALUES (%s, %s, %s)
                   ON CONFLICT (id) DO UPDATE SET
                       name = excluded.name, updated_at = excluded.updated_at,
                       document = excluded.document
                   RETURNING id, name, updated_at AS "updatedAt"
                """,
                (document_id, document.name, Jsonb(document.model_dump(exclude_unset=True))),
            ).fetchone()

    @app.post("/api/mesh", response_model_exclude_none=True)
    def mesh(document: Document) -> Mesh:
        return geometry.mesh(geometry.build(document))

    @app.post("/api/export/{format}")
    def export(format: Literal["step", "stl"], document: Document):
        part = geometry.build(document)
        if part is None:
            raise HTTPException(422, "Add a visible solid before exporting.")
        data = geometry.step(part) if format == "step" else geometry.stl(part)
        return Response(
            data,
            media_type=f"model/{format}",
            headers={"Content-Disposition": f'attachment; filename="model.{format}"'},
        )

    if FRONTEND.is_dir():
        app.mount("/", StaticFiles(directory=FRONTEND, html=True), name="workbench")
    return app


app = create_app(environ.get("DATABASE_URL", ""))
