"""A fast stand-in engine for tests and test mode. Its images are not real."""
from __future__ import annotations

import time

from PIL import Image, ImageDraw, ImageEnhance

from ..schemas import TransformRequest
from .base import Cancelled, IsCancelled, Progress

STEPS = 5


class MockEngine:
    name = "mock"
    is_mock = True

    def __init__(self, delay: float = 0.2):
        self.delay = delay

    def load(self, settings=None) -> None:
        pass

    def unload(self) -> None:
        pass

    def transform(self, img: Image.Image, req: TransformRequest, progress: Progress,
                  cancelled: IsCancelled) -> Image.Image:
        for i in range(STEPS):
            if cancelled():
                raise Cancelled()
            time.sleep(self.delay / STEPS)
            progress((i + 1) / STEPS)
        gap = (req.target_age - req.current_age) / 42.0
        out = img.convert("RGB")
        if gap >= 0:  # older: wash towards grey
            grey = Image.new("RGB", out.size, (150, 150, 150))
            out = Image.blend(out, grey, min(0.8, 0.15 + gap * 0.6))
        else:  # younger: warmer and brighter
            warm = Image.new("RGB", out.size, (255, 200, 160))
            out = ImageEnhance.Brightness(Image.blend(out, warm, min(0.6, 0.15 - gap * 0.4))
                                          ).enhance(1.1)
        d = ImageDraw.Draw(out)
        label = f"MOCK {req.target_age}"
        size = max(12, out.width // 18)
        d.rectangle([0, 0, size * len(label) * 0.62 + 8, size + 8], fill=(0, 0, 0))
        d.text((4, 4), label, fill=(255, 200, 0), font_size=size)
        return out
