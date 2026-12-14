"""Run API or browser checks in a private PostgreSQL schema."""

from contextlib import contextmanager
from os import environ
from uuid import uuid4

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo


@contextmanager
def disposable_schema():
    url = environ.get("DATABASE_URL", "")
    name = "opencad_test_" + uuid4().hex
    identifier = sql.Identifier(name)
    with psycopg.connect(url, autocommit=True, connect_timeout=5) as connection:
        connection.execute(sql.SQL("CREATE SCHEMA {}").format(identifier))
        try:
            # Exclude public so that a missing table can never resolve to a real project.
            yield make_conninfo(url, options=f"-csearch_path={name}")
        finally:
            connection.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(identifier))


if __name__ == "__main__":
    import sys
    from threading import Thread

    import uvicorn

    from .main import create_app

    with disposable_schema() as dsn:
        host = "0.0.0.0" if "--compose" in sys.argv else "127.0.0.1"
        server = uvicorn.Server(uvicorn.Config(create_app(dsn), host=host, port=18765, log_level="warning"))

        def stop_on_eof():
            # The browser runner owns this pipe, including through Compose's non-TTY mode.
            sys.stdin.buffer.read()
            server.should_exit = True

        Thread(target=stop_on_eof, daemon=True).start()
        server.run()
