import io

import pillow_heif
import pytest
from PIL import Image

from agemachine import imaging


def _jpeg(size=(200, 100), exif=None, mode="RGB"):
    img = Image.new(mode, size, "red" if mode == "RGB" else 128)
    buf = io.BytesIO()
    kw = {"exif": exif} if exif is not None else {}
    img.save(buf, "JPEG", **kw)
    return buf.getvalue()


def _exif_rotated_with_gps():
    ex = Image.Exif()
    ex[0x0112] = 6  # Orientation: rotate 90 CW
    ex[0x8825] = {1: "N", 2: (51.0, 30.0, 0.0)}  # GPSInfo
    ex[0x010F] = "PhoneMaker"
    return ex


def test_load_applies_orientation_then_strips(tmp_path):
    img = imaging.load_upload(_jpeg((200, 100), exif=_exif_rotated_with_gps()))
    assert img.size == (100, 200)
    assert "exif" not in img.info
    assert not img.getexif()
    out = tmp_path / "o.png"
    imaging.save_png(img, out)
    re = Image.open(out)
    assert not re.getexif()
    assert "exif" not in re.info


@pytest.mark.parametrize("mode", ["RGBA", "CMYK", "I;16", "P", "L", "LA"])
def test_load_converts_modes(mode):
    img = Image.new(mode, (64, 48))
    buf = io.BytesIO()
    img.save(buf, "TIFF" if mode == "CMYK" else "PNG")
    out = imaging.load_upload(buf.getvalue())
    assert out.mode == "RGB"
    assert out.size == (64, 48)


def test_rgba_flattened_on_white():
    img = Image.new("RGBA", (10, 10), (0, 0, 0, 0))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    assert imaging.load_upload(buf.getvalue()).getpixel((5, 5)) == (255, 255, 255)


def test_import_caps_long_side():
    out = imaging.load_upload(_jpeg((6000, 3000)))
    assert out.size == (4096, 2048)


def test_load_heic():
    heif = pillow_heif.from_pillow(Image.new("RGB", (64, 32), "blue"))
    buf = io.BytesIO()
    heif.save(buf, quality=90)
    out = imaging.load_upload(buf.getvalue())
    assert out.mode == "RGB" and out.size == (64, 32)


def test_load_garbage_raises():
    with pytest.raises(imaging.ImageLoadError) as e:
        imaging.load_upload(b"not an image")
    assert "JPG, PNG, HEIC or WebP" in str(e.value)


def test_fit_for_model_multiple_of_8():
    img, orig = imaging.fit_for_model(Image.new("RGB", (1000, 750)), 1024)
    assert img.size == (1024, 768)
    assert orig == (1000, 750)


def test_fit_for_model_portrait_rounds_down():
    img, _ = imaging.fit_for_model(Image.new("RGB", (750, 1001)), 1024)
    assert img.size[1] == 1024 and img.size[0] % 8 == 0 and img.size[0] <= 767


def test_restore_size_exact():
    out = imaging.restore_size(Image.new("RGB", (1024, 768)), (1000, 750))
    assert out.size == (1000, 750)
