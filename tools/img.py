"""Picture reading and WebP writing through ffmpeg, for the machines that have no ImageMagick.

Only what the texture scripts need: read a picture as a numpy array at a chosen size, and
write an array (or a source file, resized) as WebP or PNG.
"""
import subprocess

import numpy as np


def size_of(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", path],
                         capture_output=True, text=True, check=True).stdout.split(",")
    return int(out[0]), int(out[1])


def read(path, size=None, channels=4):
    """The picture as an array [height, width, channels] of uint8; `size` resizes it (Lanczos) to size x size."""
    w, h = size_of(path)
    if size:
        w = h = size
    fmt = {1: "gray", 3: "rgb24", 4: "rgba"}[channels]
    vf = (f"scale={w}:{h}:flags=lanczos," if size else "") + f"format={fmt}"
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-vf", vf, "-f", "rawvideo", "-pix_fmt", fmt, "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(h, w, channels).copy()


def write(image, path, quality=86, lossless=False):
    """Saves an array [h, w] (grey), [h, w, 3] or [h, w, 4] as WebP, or as PNG when the name ends in .png."""
    image = np.ascontiguousarray(image, np.uint8)
    h, w = image.shape[:2]
    channels = 1 if image.ndim == 2 else image.shape[2]
    fmt = {1: "gray", 3: "rgb24", 4: "rgba"}[channels]
    codec = ["-c:v", "png"] if path.endswith(".png") else ["-c:v", "libwebp", "-quality", str(quality), "-compression_level", "6",
                                                          *(["-lossless", "1"] if lossless else [])]
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", fmt, "-s", f"{w}x{h}", "-i", "-", *codec, "-frames:v", "1", "-update", "1", path],
                   input=image.tobytes(), check=True)
