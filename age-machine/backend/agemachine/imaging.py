"""Loading, cleaning and resizing photos.

Every imported photo is rebuilt from its pixels only, so EXIF (incl. GPS),
XMP and other metadata never reach the disk. The colour profile is kept.
"""
from __future__ import annotations

import io
from pathlib import Path

import numpy as np
import pillow_heif
from PIL import Image, ImageOps, UnidentifiedImageError

pillow_heif.register_heif_opener()
Image.MAX_IMAGE_PIXELS = 200_000_000

MAX_IMPORT_SIDE = 4096


class ImageLoadError(ValueError):
    pass


_UNREADABLE = "This file isn't a photo we can open (JPG, PNG, HEIC or WebP)."


def _to_rgb(img: Image.Image) -> Image.Image:
    if img.mode in ("I;16", "I;16B", "I;16L", "I"):
        a = np.asarray(img, dtype=np.float64)
        top = 65535.0 if a.max() > 255 else 255.0
        img = Image.fromarray(np.clip(a / top * 255.0, 0, 255).astype(np.uint8), "L")
    if img.mode == "P":
        img = img.convert("RGBA")
    if img.mode in ("RGBA", "LA", "PA"):
        img = img.convert("RGBA")
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.getchannel("A"))
        return bg
    return img.convert("RGB")


def load_upload(data: bytes) -> Image.Image:
    try:
        src = Image.open(io.BytesIO(data))
        src.load()
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as e:
        raise ImageLoadError(_UNREADABLE) from e
    icc = src.info.get("icc_profile")
    try:
        img = ImageOps.exif_transpose(src) or src
    except Exception:  # broken EXIF: keep pixels as they are
        img = src
    img = _to_rgb(img)
    if max(img.size) > MAX_IMPORT_SIDE:
        img.thumbnail((MAX_IMPORT_SIDE, MAX_IMPORT_SIDE), Image.LANCZOS)
    clean = Image.frombytes("RGB", img.size, img.tobytes())
    if icc:
        clean.info["icc_profile"] = icc
    return clean


def save_png(img: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    kw = {}
    if img.info.get("icc_profile"):
        kw["icc_profile"] = img.info["icc_profile"]
    tmp = path.with_name(path.name + ".part")
    img.save(tmp, "PNG", **kw)
    tmp.replace(path)


def fit_for_model(img: Image.Image, long_side: int) -> tuple[Image.Image, tuple[int, int]]:
    w, h = img.size
    scale = long_side / max(w, h)
    nw = max(8, int(w * scale) // 8 * 8)
    nh = max(8, int(h * scale) // 8 * 8)
    return img.resize((nw, nh), Image.LANCZOS), (w, h)


def restore_size(img: Image.Image, size: tuple[int, int]) -> Image.Image:
    return img if img.size == size else img.resize(size, Image.LANCZOS)
