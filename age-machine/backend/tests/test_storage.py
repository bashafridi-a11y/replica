import errno
import sqlite3

import pytest
from PIL import Image

from agemachine import storage as st
from agemachine.schemas import PhotoCheck


def _check():
    return PhotoCheck(shot_type="face", width=64, height=48, faces=1, people=1,
                      blur_score=100.0, yaw_deg=0.0, estimated_age=30.0,
                      age_check_available=True, issues=[])


def _img():
    return Image.new("RGB", (64, 48), "green")


@pytest.fixture
def s(tmp_path):
    return st.Storage(tmp_path / "root")


def _counts(s):
    con = sqlite3.connect(s.db_path)
    try:
        return tuple(con.execute(f"select count(*) from {t}").fetchone()[0]
                     for t in ("sessions", "results"))
    finally:
        con.close()


def test_create_and_get_session(s):
    rec = s.create_session(_img(), 30, "man", _check())
    got = s.get_session(rec.id)
    assert got == rec
    assert got.current_age == 30 and got.check.faces == 1
    assert s.original_path(rec.id).exists()
    assert len(rec.id) == 32


def test_get_missing_session_is_none(s):
    assert s.get_session("0" * 32) is None


def test_add_and_list_results(s):
    rec = s.create_session(_img(), 30, "woman", _check())
    r = s.add_result(rec.id, _img(), {"mode": "slider", "target_age": 50, "seed": 7,
                                      "settings": {"a": 1}, "likeness": 0.8})
    assert s.result_path(rec.id, r.id).exists()
    assert s.list_results(rec.id) == [r]
    assert r.settings == {"a": 1} and r.weight_step is None


def test_list_sessions_newest_first(s):
    a = s.create_session(_img(), 30, "man", _check())
    b = s.create_session(_img(), 31, "man", _check())
    assert [x.id for x in s.list_sessions()] == [b.id, a.id]


def test_delete_result(s):
    rec = s.create_session(_img(), 30, "man", _check())
    r = s.add_result(rec.id, _img(), {"mode": "slider", "target_age": 50, "seed": 1})
    s.delete_result(rec.id, r.id)
    assert s.list_results(rec.id) == []
    assert not s.result_path(rec.id, r.id).exists()


def test_delete_session_removes_files_and_rows(s):
    rec = s.create_session(_img(), 30, "man", _check())
    s.add_result(rec.id, _img(), {"mode": "slider", "target_age": 50, "seed": 1})
    s.delete_session(rec.id)
    assert not (s.root / "sessions" / rec.id).exists()
    assert _counts(s) == (0, 0)


def test_delete_all_empties_db_and_dir(s):
    for _ in range(3):
        rec = s.create_session(_img(), 30, "man", _check())
        s.add_result(rec.id, _img(), {"mode": "slider", "target_age": 50, "seed": 1})
    assert s.delete_all() == 3
    assert _counts(s) == (0, 0)
    assert not any(p.is_file() for p in (s.root / "sessions").rglob("*"))


def test_storage_path_with_spaces(tmp_path):
    s = st.Storage(tmp_path / "My Photos")
    rec = s.create_session(_img(), 30, "other", _check())
    assert s.get_session(rec.id) is not None


def test_disk_full_plain_message(s, monkeypatch):
    def boom(*a, **k):
        raise OSError(errno.ENOSPC, "No space left on device")
    monkeypatch.setattr(st, "save_png", boom)
    with pytest.raises(st.StorageError) as e:
        s.create_session(_img(), 30, "man", _check())
    assert str(e.value) == "Your disk is full. Free some space and try again."
    assert _counts(s) == (0, 0)


def test_no_permission_plain_message(s, monkeypatch):
    def boom(*a, **k):
        raise PermissionError(errno.EACCES, "denied")
    monkeypatch.setattr(st, "save_png", boom)
    with pytest.raises(st.StorageError) as e:
        s.create_session(_img(), 30, "man", _check())
    assert "can't write to" in str(e.value) and "Settings" in str(e.value)


def test_add_result_after_session_deleted_writes_nothing(s):
    rec = s.create_session(_img(), 30, "man", _check())
    s.delete_session(rec.id)
    with pytest.raises(st.StorageError):
        s.add_result(rec.id, _img(), {"mode": "slider", "target_age": 50, "seed": 1})
    assert not (s.root / "sessions" / rec.id).exists()
