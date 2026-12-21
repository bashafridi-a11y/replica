"""Data shapes shared by the API and the modules."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

Gender = Literal["man", "woman", "other"]
ShotType = Literal["face", "half_body", "full_body"]
Mode = Literal["slider", "timeline", "weight"]


class FaceBox(BaseModel):
    x: float
    y: float
    w: float
    h: float
    score: float = 1.0
    yaw_deg: float | None = None


class Detection(BaseModel):
    faces: list[FaceBox] = Field(default_factory=list)
    people: int = 0
    pose_visible: set[str] = Field(default_factory=set)

    def largest_face(self) -> FaceBox | None:
        return max(self.faces, key=lambda f: f.w * f.h, default=None)


class CheckIssue(BaseModel):
    code: str
    message: str
    blocking: bool


class PhotoCheck(BaseModel):
    shot_type: ShotType | None
    width: int
    height: int
    faces: int
    people: int
    blur_score: float
    yaw_deg: float | None
    estimated_age: float | None
    age_check_available: bool
    issues: list[CheckIssue] = Field(default_factory=list)

    @property
    def blocked(self) -> bool:
        return any(i.blocking for i in self.issues)


class SessionRecord(BaseModel):
    id: str
    created_at: str
    current_age: int
    gender: Gender
    shot_type: ShotType | None
    width: int
    height: int
    check: PhotoCheck


class ResultRecord(BaseModel):
    id: str
    session_id: str
    created_at: str
    mode: Mode
    target_age: int
    weight_step: str | None = None
    seed: int
    settings: dict = Field(default_factory=dict)
    likeness: float | None = None


class TransformRequest(BaseModel):
    current_age: int
    target_age: int
    gender: Gender
    shot_type: ShotType | None
    seed: int
    options: dict = Field(default_factory=dict)
