"""Sessions and results on disk: one SQLite file plus PNGs.

Layout under the storage root:
  agemachine.db
  sessions/<session_id>/original.png
  sessions/<session_id>/results/<result_id>.png
"""
from __future__ import annotations

import errno
import json
import shutil
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image

from .imaging import save_png
from .schemas import PhotoCheck, ResultRecord, SessionRecord

SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions(
  id TEXT PRIMARY KEY, created_at TEXT, current_age INT, gender TEXT,
  shot_type TEXT, width INT, height INT, check_json TEXT);
CREATE TABLE IF NOT EXISTS results(
  id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
  created_at TEXT, mode TEXT, target_age INT, weight_step TEXT, seed INT,
  settings_json TEXT, likeness REAL);
CREATE INDEX IF NOT EXISTS results_session ON results(session_id);
"""


class StorageError(Exception):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


class Storage:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.db_path = self.root / "agemachine.db"
        self.sessions_dir = self.root / "sessions"
        self._lock = threading.RLock()
        with self._db() as con:
            con.executescript(SCHEMA)

    @contextmanager
    def _db(self):
        with self._lock:
            con = sqlite3.connect(self.db_path)
            con.row_factory = sqlite3.Row
            con.execute("PRAGMA foreign_keys=ON")
            try:
                yield con
                con.commit()
            finally:
                con.close()

    def _plain(self, e: OSError) -> StorageError:
        if e.errno == errno.ENOSPC:
            return StorageError("Your disk is full. Free some space and try again.")
        if e.errno in (errno.EACCES, errno.EPERM, errno.EROFS):
            return StorageError(
                f"Age Machine can't write to {self.root}. "
                "Pick another storage folder in Settings.")
        return StorageError(f"Age Machine couldn't save the file ({e.strerror or e}).")

    def _write(self, img: Image.Image, path: Path) -> None:
        try:
            save_png(img, path)
        except OSError as e:
            path.unlink(missing_ok=True)
            raise self._plain(e) from e

    # paths
    def original_path(self, session_id: str) -> Path:
        return self.sessions_dir / session_id / "original.png"

    def result_path(self, session_id: str, result_id: str) -> Path:
        return self.sessions_dir / session_id / "results" / f"{result_id}.png"

    # sessions
    def create_session(self, img: Image.Image, current_age: int, gender: str,
                       check: PhotoCheck) -> SessionRecord:
        rec = SessionRecord(id=uuid.uuid4().hex, created_at=_now(), current_age=current_age,
                            gender=gender, shot_type=check.shot_type, width=img.width,
                            height=img.height, check=check)
        with self._lock:
            try:
                self._write(img, self.original_path(rec.id))
                with self._db() as con:
                    con.execute("INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?)",
                                (rec.id, rec.created_at, rec.current_age, rec.gender,
                                 rec.shot_type, rec.width, rec.height,
                                 check.model_dump_json()))
            except Exception:
                shutil.rmtree(self.sessions_dir / rec.id, ignore_errors=True)
                raise
        return rec

    @staticmethod
    def _session(row: sqlite3.Row) -> SessionRecord:
        return SessionRecord(id=row["id"], created_at=row["created_at"],
                             current_age=row["current_age"], gender=row["gender"],
                             shot_type=row["shot_type"], width=row["width"],
                             height=row["height"],
                             check=PhotoCheck.model_validate_json(row["check_json"]))

    def get_session(self, session_id: str) -> SessionRecord | None:
        with self._db() as con:
            row = con.execute("SELECT * FROM sessions WHERE id=?", (session_id,)).fetchone()
        return self._session(row) if row else None

    def list_sessions(self) -> list[SessionRecord]:
        with self._db() as con:
            rows = con.execute("SELECT * FROM sessions ORDER BY created_at DESC").fetchall()
        return [self._session(r) for r in rows]

    def delete_session(self, session_id: str) -> None:
        with self._lock:
            with self._db() as con:
                con.execute("DELETE FROM sessions WHERE id=?", (session_id,))
            shutil.rmtree(self.sessions_dir / session_id, ignore_errors=True)

    def delete_all(self) -> int:
        with self._lock:
            with self._db() as con:
                n = con.execute("SELECT count(*) FROM sessions").fetchone()[0]
                con.execute("DELETE FROM results")
                con.execute("DELETE FROM sessions")
            con = sqlite3.connect(self.db_path)
            con.execute("VACUUM")
            con.close()
            shutil.rmtree(self.sessions_dir, ignore_errors=True)
        return n

    # results
    def add_result(self, session_id: str, img: Image.Image, fields: dict) -> ResultRecord:
        rec = ResultRecord(id=uuid.uuid4().hex, session_id=session_id, created_at=_now(),
                           **fields)
        # Under the lock, so a delete can't run between the check and the write:
        # a result for a deleted photo must never land on disk.
        with self._lock:
            if self.get_session(session_id) is None:
                raise StorageError("This photo was deleted, so the result wasn't saved.")
            path = self.result_path(session_id, rec.id)
            self._write(img, path)
            try:
                with self._db() as con:
                    con.execute("INSERT INTO results VALUES(?,?,?,?,?,?,?,?,?)",
                                (rec.id, session_id, rec.created_at, rec.mode, rec.target_age,
                                 rec.weight_step, rec.seed, json.dumps(rec.settings),
                                 rec.likeness))
            except Exception:
                path.unlink(missing_ok=True)
                raise
        return rec

    def list_results(self, session_id: str) -> list[ResultRecord]:
        with self._db() as con:
            rows = con.execute("SELECT * FROM results WHERE session_id=? ORDER BY created_at",
                               (session_id,)).fetchall()
        return [ResultRecord(id=r["id"], session_id=r["session_id"], created_at=r["created_at"],
                             mode=r["mode"], target_age=r["target_age"],
                             weight_step=r["weight_step"], seed=r["seed"],
                             settings=json.loads(r["settings_json"] or "{}"),
                             likeness=r["likeness"]) for r in rows]

    def delete_result(self, session_id: str, result_id: str) -> None:
        with self._db() as con:
            con.execute("DELETE FROM results WHERE id=? AND session_id=?",
                        (result_id, session_id))
        self.result_path(session_id, result_id).unlink(missing_ok=True)
