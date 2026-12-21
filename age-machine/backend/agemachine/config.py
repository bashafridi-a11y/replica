"""Where Age Machine keeps its files, and the user's settings."""
from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Literal

from pydantic import BaseModel

APP_DIR = Path(__file__).resolve().parents[2]  # age-machine/
MODELS_DIR = APP_DIR / "models"
FRONTEND_DIST = APP_DIR / "frontend" / "dist"


class Settings(BaseModel):
    storage_dir: str | None = None
    engine: Literal["mock", "sdxl_instantid"] = "mock"
    low_memory: bool = False
    quality: Literal["fast", "balanced", "best"] = "balanced"
    face_restore: bool = True
    # Folders used before the current one; "Delete all my photos" empties them too.
    previous_storage_dirs: list[str] = []


def home() -> Path:
    """Settings live here; photos too unless Settings.storage_dir says otherwise."""
    p = Path(os.environ.get("AGEMACHINE_HOME") or Path.home() / "AgeMachine")
    p.mkdir(parents=True, exist_ok=True)
    return p


def storage_root(s: Settings) -> Path:
    p = Path(s.storage_dir).expanduser() if s.storage_dir else home()
    p.mkdir(parents=True, exist_ok=True)
    return p


def load_settings() -> Settings:
    f = home() / "settings.json"
    if not f.exists():
        return Settings()
    try:
        return Settings.model_validate_json(f.read_text())
    except ValueError:
        return Settings()


def save_settings(s: Settings) -> None:
    f = home() / "settings.json"
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(s.model_dump(), indent=2))
    tmp.replace(f)
