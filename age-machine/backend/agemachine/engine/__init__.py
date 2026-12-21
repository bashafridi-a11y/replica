from .base import AgeTransformer, Cancelled  # noqa: F401


def get_engine(name: str) -> "AgeTransformer":
    if name == "mock":
        from .mock import MockEngine
        return MockEngine()
    if name == "sdxl_instantid":
        raise ValueError("The SDXL + InstantID engine arrives in phase 2.")
    raise ValueError(f"Unknown engine {name!r}.")
