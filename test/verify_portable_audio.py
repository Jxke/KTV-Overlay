"""Run under the isolated portable interpreter. Never opens an audio device."""
import runpy
import sys
from pathlib import Path

root = Path(sys.executable).resolve().parent
assert sys.flags.isolated and sys.flags.no_site
assert all(Path(entry).resolve().is_relative_to(root) for entry in sys.path), sys.path
worker = root.parent / "audio_worker.py"
if not worker.is_file():
    worker = Path(__file__).resolve().parents[1] / "src" / "audio_worker.py"
sys.argv = [str(worker), "en", str(root)]
audio = runpy.run_path(str(worker))
np = audio["np"]

for rate in (44100, 48000):
    # A passband tone must retain its phase and amplitude. A tone above the
    # new Nyquist frequency must be filtered out rather than aliased.
    t = np.arange(rate) / rate
    signal = 0.5 * (np.sin(2 * np.pi * 440 * t) + np.sin(2 * np.pi * 12000 * t))
    result = audio["resample_mono"](signal.astype(np.float32), rate)
    assert result.shape == (16000,) and result.dtype == np.float32
    expected = 0.5 * np.sin(2 * np.pi * 440 * np.arange(16000) / 16000)
    np.testing.assert_allclose(result[64:-64], expected[64:-64], atol=0.001)
    print(f"{rate} Hz to 16000 Hz duration, phase and alias rejection OK")

model = audio["load_model"]()
assert audio["recognize"](model, np.zeros_like(result), "en") == []
assert isinstance(audio["recognize"](model, result, "en"), list)
print("Isolated imports, local model and synthetic inference OK")
