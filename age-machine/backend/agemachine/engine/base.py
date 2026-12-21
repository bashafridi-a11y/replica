"""The one interface every image engine implements, so engines can be swapped."""
from __future__ import annotations

from typing import Callable, Protocol

from PIL import Image

from ..schemas import TransformRequest

Progress = Callable[[float], None]
IsCancelled = Callable[[], bool]


class Cancelled(Exception):
    pass


class AgeTransformer(Protocol):
    name: str
    is_mock: bool

    def load(self, settings) -> None: ...

    def transform(self, img: Image.Image, req: TransformRequest, progress: Progress,
                  cancelled: IsCancelled) -> Image.Image: ...

    def unload(self) -> None: ...
