# OpenCad

OpenCad is a local, browser-based CAD editor. The Angular frontend uses an SVG sketch plane and an orthographic Three.js viewport. A Python FastAPI service builds solids using Open CASCADE (OCP) and stores editable feature histories as JSONB documents in PostgreSQL 18.

![OpenCad editing the bearing mount example](docs/editor.png)

## Run with Docker Compose

From the repository root on a machine with Docker Compose, Bash and OpenSSL, run

```bash
./run.sh
```

Open [OpenCad](http://127.0.0.1:8765). The launcher creates a private `.env` file with random passwords on first use. It then builds and starts both services in the background and waits for their health checks. The app image includes Angular, FastAPI and Open CASCADE. The `db` service runs PostgreSQL on the Compose network with no published database port. The editor binds to localhost only and has no user authentication.

You can also use Compose directly. For a fresh checkout, set both passwords in a private `.env` using `.env.example` as a template, or use the launcher once. Set `OPENCAD_PORT` to change the host port.

```bash
docker compose up -d --build --wait
docker compose ps
docker compose logs --tail=50 app
docker compose down
```

### Saved parts and backups

PostgreSQL uses the named volume `opencad_postgres_data`. Ordinary restarts, rebuilds and `docker compose down` preserve it. **Adding `-v` to the down command deletes that volume.** Keep the original `.env` with the project. PostgreSQL reads the initial passwords when creating a new cluster. Editing `.env` alone will not rotate existing database credentials.

To back up all OpenCad projects from the running database, run

```bash
docker compose exec -T db pg_dump -U postgres -d opencad -Fc > opencad.dump
```

The previous local SQLite file, if present, remains untouched. Compose does not import it.

## Try the editor

1. The **Bearing Mount** example opens first. Click the hub or choose **Hub** in the tree, change the diameter, and press Enter. **Done** closes the editor. Changes apply immediately and can be undone.
2. For a blank document, click the part name in the header and choose **New part**. Sketch a rectangle, circle or closed polygon. For polygons, click the first point again or press Enter to finish. Backspace removes the last vertex.
3. A finished profile creates an extrusion. Edit its height, center and start elevation in millimeters. Choose **Cut** while sketching to subtract the profile through the current model. **Hole** starts a circular cut. **Fillet** adjusts the corner radius of a rectangular profile.
4. **Move** edits position. **Pattern** repeats a feature at fixed X and Y offsets. **Mirror** creates a reflected copy across the X or Y axis. The eye icon suppresses an operation, including its effect on measurements and exports.
5. Set a material in **Part properties** for a mass estimate. Use **Save** and reopen from the part menu. Reloading the page opens the example again.
6. Export a STEP solid, a binary STL mesh, or a layered DXF of visible profiles at their original elevations. DXF preserves circles and rounded corners. It does not generate hidden-line drawing views.

Drag to orbit, Shift-drag or right-drag to pan, and scroll to zoom. Click a cube face for an orthographic view. **F** fits the model, **M** measures between two picked surface points, and **Esc** exits the current tool. For more shortcuts use the help button.

Use the magnifying glass in **Model tree** to filter features by name. With no feature selected, hover over a row to see its outline on the model. On phones, open **More** for editing and measurement tools. Use the expand button beside **Feature properties** to give the fields more room.

## Scope

Sketches use XY coordinates. Extrusions extend in positive Z from an absolute starting elevation. Features rebuild in order. Changing one height does not reposition later operations. General 3D edge fillets, assemblies, arbitrary sketch planes and a geometric constraint solver are outside this version.

The browser can approximate the solid when the API is unavailable. The status bar shows **Local preview** and saved parts use browser storage in that mode. Reopen the browser copy and save again with the service online to store it in PostgreSQL. STEP and STL require the service.

## Development and checks

To run the backend tests on the private network while OpenCad is running, use

```bash
docker compose --profile test run --rm --build tests
```

The test runner creates a unique PostgreSQL schema for each test and removes it afterward. With Node.js 22, npm and Chrome installed, you can also check the frontend and browser workflow without publishing a PostgreSQL port.

```bash
npm --prefix frontend ci
npm --prefix frontend test
npm --prefix frontend run e2e -- --compose
```

The Compose browser check runs a temporary copy of the web application on `127.0.0.1:18765`. It uses its own PostgreSQL schema for saving and reopening parts.

Use the default stack above for normal use. For host-side development use Python 3.13, Node.js 22.22, npm 10 and Chrome with WebGL 2. After initializing `.env` with the launcher, these commands stop the web container and temporarily expose PostgreSQL on loopback for the development tools.

```bash
docker compose stop app
docker compose -f compose.yaml -f compose.dev.yaml up -d --wait db
export PGHOST=127.0.0.1 PGPORT=55432 PGDATABASE=opencad PGUSER=opencad
export PGPASSWORD="$(sed -n 's/^OPENCAD_DB_PASSWORD=//p' .env)"
unset DATABASE_URL
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements-dev.txt
npm --prefix frontend ci
```

The password command reads the hex value generated by the launcher. For an external PostgreSQL server, set `DATABASE_URL` instead of the PG variables. The application role needs permission to create tables in its schema. Tests also need permission to create isolated schemas in the database.

```bash
.venv/bin/python -m pytest backend -q
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix frontend run e2e
```

The browser test starts an API on port 18765 with the production build. Set `CHROME_PATH` if Chrome is installed somewhere other than `/usr/bin/google-chrome`. The test prints the directory containing desktop and mobile screenshots.

For live editing, run `.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8765 --reload --reload-dir backend` in the configured shell. In another terminal run `npm --prefix frontend start` and open the URL printed by Angular. Stop those processes and run `./run.sh` to restore the default stack with a private database.
