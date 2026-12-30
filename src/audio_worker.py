"""Local Chrome audio alignment. Send transient word timings only to the parent."""
import json
import os
import sys
import time
from pathlib import Path

os.environ.update(HF_HUB_OFFLINE="1", OMP_NUM_THREADS="2", OPENBLAS_NUM_THREADS="1", MKL_NUM_THREADS="1")

import psutil

psutil.Process().nice(psutil.BELOW_NORMAL_PRIORITY_CLASS)
import numpy as np
from faster_whisper import WhisperModel
from proctap._native import ProcessLoopback
import av

MODEL = (Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parents[1] / ".local") / "sync-model"
SMALL = MODEL.parent / "sync-small"


def emit(**event):
    print(json.dumps(event, allow_nan=False), flush=True)


def chrome_root():
    # Chrome's audio service runs in a child process. Include its entire tree.
    roots = []
    for proc in psutil.process_iter(["name", "ppid"]):
        if (proc.info["name"] or "").lower() != "chrome.exe":
            continue
        try:
            parent = proc.parent()
            if not parent or parent.name().lower() != "chrome.exe":
                roots.append(proc)
        except psutil.Error:
            continue
    if len(roots) != 1:
        raise RuntimeError("No unique Chrome instance")
    return roots[0]


def capture(process, seconds):
    if not process.is_running():
        raise RuntimeError("Browser closed")
    stream = ProcessLoopback(process.pid)
    # Windows activation can fall back to a system device. Never start that stream.
    if not stream.is_process_specific():
        raise RuntimeError("Per-process loopback unavailable")
    fmt = stream.get_format()
    rate, channels, bits = (fmt[k] for k in ("sample_rate", "channels", "bits_per_sample"))
    if (rate, channels, bits) not in ((48000, 2, 32), (44100, 2, 16)):
        raise RuntimeError("Unsupported PCM format")
    raw = bytearray()
    target = int(rate * channels * bits / 8 * seconds)
    stream.start()
    start_ms = time.time_ns() // 1_000_000
    started = time.monotonic()
    try:
        while len(raw) < target:
            packet = stream.read()
            if packet:
                raw.extend(packet)
            else:
                time.sleep(0.008)
            if time.monotonic() - started > seconds + 0.3:
                raise RuntimeError("Audio discontinuity")
    finally:
        stream.stop()
    if abs(time.monotonic() - started - seconds) > 0.3:
        raise RuntimeError("Unstable device clock")
    pcm = np.frombuffer(raw, dtype="<f4" if bits == 32 else "<i2").reshape(-1, 2)
    mono = pcm.mean(axis=1, dtype=np.float32)
    if bits == 16:
        mono /= 32768
    return start_ms, resample_mono(mono, rate)


def resample_mono(mono, rate):
    # libswresample is already required by faster-whisper through PyAV.
    frame = av.AudioFrame.from_ndarray(
        np.ascontiguousarray(mono.reshape(1, -1), dtype=np.float32),
        format="flt", layout="mono",
    )
    frame.sample_rate = rate
    resampler = av.AudioResampler(format="flt", layout="mono", rate=16000)
    frames = list(resampler.resample(frame)) + list(resampler.resample(None))
    return np.concatenate([part.to_ndarray().reshape(-1) for part in frames])



def refine_starts(audio, words):
    # Word timestamps can include several hundred milliseconds of leading
    # silence. Only trim a clear quiet gap, never chase beats in a backing track.
    frames = audio[:len(audio) // 160 * 160].reshape(-1, 160)
    levels = np.sqrt(np.mean(frames ** 2, axis=1))
    for word in words:
        first, last = round(word["start"] * 100), round(word["end"] * 100)
        window = levels[first:last]
        if len(window) < 15:
            continue
        threshold = max(0.0001, float(window.max()) * 0.012)
        active = np.flatnonzero(window > threshold)
        if len(active) and 9 <= active[0] < min(65, len(window) - 4):
            word["start"] = float(first + active[0]) / 100
    return words


def recognize(model, audio, language):
    if not np.isfinite(audio).all() or np.max(np.abs(audio)) < 0.0001:
        return []
    segments, _ = model.transcribe(
        audio, language=language, beam_size=3, temperature=0, word_timestamps=True,
        condition_on_previous_text=False, vad_filter=False, max_new_tokens=160,
        no_repeat_ngram_size=4, repetition_penalty=1.05, no_speech_threshold=None,
    )
    return refine_starts(audio, [
        dict(word=w.word, start=w.start, end=w.end, probability=float(w.probability))
        # Singing over music often scores as non-speech even with clear words.
        # Keep plausible segments and let independent timed lyric matches decide.
        for segment in segments if segment.avg_logprob > -1.2 and segment.compression_ratio < 2.4
        for w in segment.words or [] if 0 <= w.start < w.end <= len(audio) / 16000 + 0.1
    ])


def load_model():
    selected = SMALL if (SMALL / 'model.bin').is_file() else MODEL
    return WhisperModel(str(selected), local_files_only=True, device="cpu", compute_type="int8",
                        cpu_threads=2, num_workers=1)


def main():
    language = sys.argv[1] if sys.argv[1] in {"ja", "zh", "en", "ko", "th"} else None
    chrome = chrome_root()
    model = load_model()
    # The parent requests one window at a time, and kills this process on pause or seek.
    for _ in range(4):
        if sys.stdin.readline().strip() != "sample":
            break
        emit(listening=True)
        start, audio = capture(chrome, 18)
        emit(listening=False)
        words = recognize(model, audio, language)
        del audio
        emit(start=start, words=words)
        del words


if __name__ == "__main__":
    try:
        main()
    except Exception:
        emit(error=True)
        sys.exit(1)
