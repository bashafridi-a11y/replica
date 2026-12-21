"""Checks an uploaded photo: face/body shot, size, blur, people, head turn, age."""
from __future__ import annotations

import math
import threading
from typing import Protocol

import cv2
import numpy as np
from PIL import Image

from . import age_gate
from .age_gate import AgeEstimator
from .schemas import CheckIssue, Detection, FaceBox, PhotoCheck, ShotType

MIN_SIDE = 512
MIN_FACE_PX = 128
BLUR_MIN = 60.0
MAX_YAW = 35.0


class Detector(Protocol):
    def detect(self, img: Image.Image) -> Detection: ...


def blur_score(img: Image.Image) -> float:
    g = img.convert("L")
    if max(g.size) != 1024:
        s = 1024 / max(g.size)
        g = g.resize((max(1, round(g.width * s)), max(1, round(g.height * s))))
    return float(cv2.Laplacian(np.asarray(g), cv2.CV_64F).var())


def classify_shot(det: Detection, img_h: int) -> ShotType:
    v = det.pose_visible
    if v & {"knees", "ankles"}:
        return "full_body"
    face = det.largest_face()
    small_face = face is None or face.h < 0.35 * img_h
    if v & {"hips", "shoulders"} and small_face:
        return "half_body"
    return "face"


def check_photo(img: Image.Image, detector: Detector, estimator: AgeEstimator | None,
                current_age: int) -> PhotoCheck:
    det = detector.detect(img)
    face = det.largest_face()
    issues: list[CheckIssue] = []
    blur = blur_score(img)

    if face is None:
        issues.append(CheckIssue(
            code="no_face", blocking=True,
            message="We couldn't find a face in this photo. Try a clearer photo "
                    "where your face is visible."))
    if min(img.size) < MIN_SIDE or (face is not None and face.h < MIN_FACE_PX):
        issues.append(CheckIssue(code="small", blocking=False,
                                 message="This photo is small, so results may look soft."))
    if blur < BLUR_MIN:
        issues.append(CheckIssue(code="blurry", blocking=False,
                                 message="This photo looks blurry, so results may lose detail."))
    people = max(det.people, len(det.faces))
    if people > 1:
        issues.append(CheckIssue(
            code="many_people", blocking=False,
            message="There seems to be more than one person. Age Machine will change "
                    "the largest face."))
    yaw = face.yaw_deg if face else None
    if yaw is not None and abs(yaw) > MAX_YAW:
        issues.append(CheckIssue(
            code="turned", blocking=False,
            message="Your face is turned away. A straight-on photo keeps your "
                    "likeness best."))

    estimates = None
    if estimator is not None and face is not None:
        estimates = estimator.estimate(img, face)
    age_issues = age_gate.evaluate(current_age, estimates)
    if face is None:  # already refused; only the entered-age rule still applies
        age_issues = [i for i in age_issues if i.code == "under_18_entered"]
    issues.extend(age_issues)

    return PhotoCheck(
        shot_type=classify_shot(det, img.height) if face else None,
        width=img.width, height=img.height, faces=len(det.faces), people=people,
        blur_score=round(blur, 1), yaw_deg=None if yaw is None else round(yaw, 1),
        estimated_age=(round(sum(estimates) / len(estimates), 1) if estimates else None),
        age_check_available=estimator is not None, issues=issues)


_POSE_GROUPS = {"shoulders": (11, 12), "hips": (23, 24), "knees": (25, 26), "ankles": (27, 28)}


class MediaPipeDetector:
    """Face + pose detection with the models bundled in the mediapipe wheel."""

    def __init__(self) -> None:
        import mediapipe as mp  # heavy import, only when used
        self._mp = mp
        self._lock = threading.Lock()
        self._face = mp.solutions.face_detection.FaceDetection(
            model_selection=1, min_detection_confidence=0.5)
        self._pose = mp.solutions.pose.Pose(static_image_mode=True)

    def detect(self, img: Image.Image) -> Detection:
        a = np.asarray(img.convert("RGB"))
        h, w = a.shape[:2]
        with self._lock:
            fr = self._face.process(a)
            pr = self._pose.process(a)
        faces: list[FaceBox] = []
        for d in fr.detections or []:
            bb = d.location_data.relative_bounding_box
            kp = [(k.x * w, k.y * h) for k in d.location_data.relative_keypoints]
            yaw = None
            if len(kp) >= 3:
                (rx, _), (lx, _), (nx, _) = kp[0], kp[1], kp[2]
                eye_dist = abs(lx - rx)
                if eye_dist > 1:
                    t = max(-1.0, min(1.0, (nx - (rx + lx) / 2) / (eye_dist * 0.9)))
                    yaw = math.degrees(math.asin(t))
            faces.append(FaceBox(x=bb.xmin * w, y=bb.ymin * h, w=bb.width * w,
                                 h=bb.height * h, score=float(d.score[0]), yaw_deg=yaw))
        visible: set[str] = set()
        if pr.pose_landmarks:
            lm = pr.pose_landmarks.landmark
            for name, idx in _POSE_GROUPS.items():
                if any(lm[i].visibility > 0.5 for i in idx):
                    visible.add(name)
        people = max(len(faces), 1 if pr.pose_landmarks else 0)
        return Detection(faces=faces, people=people, pose_visible=visible)
