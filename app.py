"""Root WSGI entrypoint for platforms (such as Render) running `gunicorn app:app`."""

from __future__ import annotations

import importlib.util
import os
import sys
from pathlib import Path

_FLASK_DIR = Path(__file__).resolve().parent / "flask_backend"
if str(_FLASK_DIR) not in sys.path:
    sys.path.insert(0, str(_FLASK_DIR))

_SPEC = importlib.util.spec_from_file_location("roadguard_flask_app", _FLASK_DIR / "app.py")
if _SPEC is None or _SPEC.loader is None:
    raise RuntimeError(f"Unable to load Flask application from {_FLASK_DIR / 'app.py'}")

_MODULE = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_MODULE)

app = _MODULE.app

if __name__ == "__main__":
    port = int(os.environ.get("PORT", os.environ.get("FLASK_PORT", "5001")))
    app.run(host="0.0.0.0", port=port, debug=False)
