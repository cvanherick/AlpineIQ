# Runtime dependency review

Last checked: 2026-12-11

## FastAPI

- Purpose: HTTP API, request validation, and serving the static frontend.
- Package: https://pypi.org/project/fastapi/
- Documentation: https://fastapi.tiangolo.com/
- License: MIT.
- The repository uses the minimal FastAPI dependency rather than its optional standard extra. Its runtime dependencies are Starlette and Pydantic.
- Compatibility: the current release line has raised its minimum Python version over time. FastAPI 0.115.0 declares Python 3.8+, while later releases have declared 3.10+ and the latest release declares 3.11+. The dependency resolver must select a version compatible with the active Python runtime; the local environment currently has Python 3.9.
- Cost: open-source package; no paid account or service required.

## Uvicorn

- Purpose: local ASGI server for the FastAPI application.
- Package/documentation: https://pypi.org/project/uvicorn/ and https://www.uvicorn.org/
- License: BSD.
- The minimal install is pure Python; the optional standard extra adds performance and development packages. The initial local app does not require that extra.
- Cost: open-source package; no paid account or service required.

## Frontend

The browser UI uses plain HTML, CSS, and JavaScript with system-font fallbacks. It does not depend on a front-end package manager, map tiles, paid chart service, external font service, or visualization library.

## Runtime verification

Unit and syntax checks run without the API framework installed. HTTP route checks require installing `backend/requirements.txt` into a virtual environment. The project should re-check package compatibility and terms when upgrading these dependencies.
