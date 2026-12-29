"""
SoundFrame Audio Feature Extraction & Whisper Transcription Worker
Optional Python microservice invoked by BullMQ for full-track offline DSP analysis.

Dependencies:
  pip install librosa soundfile numpy openai-whisper fastapi uvicorn
"""

from __future__ import annotations
from dataclasses import dataclass, asdict
from typing import List, Dict, Any
import numpy as np
import librosa

KEY_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def estimate_musical_key(y: np.ndarray, sr: int) -> str:
    chroma = librosa.feature.chroma_cqt(y=y, sr=sr).mean(axis=1)
    major_profile = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
    minor_profile = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])

    best_score = -1.0
    best_label = "A Minor"
    for shift in range(12):
        maj_corr = float(np.corrcoef(chroma, np.roll(major_profile, shift))[0, 1])
        min_corr = float(np.corrcoef(chroma, np.roll(minor_profile, shift))[0, 1])
        if maj_corr > best_score:
            best_score = maj_corr
            best_label = f"{KEY_NAMES[shift]} Major"
        if min_corr > best_score:
            best_score = min_corr
            best_label = f"{KEY_NAMES[shift]} Minor"
    return best_label


def analyze_audio_file(file_path: str) -> Dict[str, Any]:
    y, sr = librosa.load(file_path, sr=22050, mono=True)
    duration_sec = float(librosa.get_duration(y=y, sr=sr))

    tempo, beat_frames = librosa.beat.beat_track(y=y, sr=sr)
    bpm = float(np.atleast_1d(tempo)[0])
    beat_timestamps = librosa.frames_to_time(beat_frames, sr=sr).round(3).tolist()

    rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=512)[0]
    norm_rms = rms / (rms.max() + 1e-9)
    curve_indices = np.linspace(0, len(norm_rms) - 1, 120).astype(int)
    energy_curve = norm_rms[curve_indices].round(3).tolist()

    key_label = estimate_musical_key(y, sr)
    mean_energy = float(norm_rms.mean())
    mood = "Euphoric & Driving" if bpm > 118 and mean_energy > 0.45 else "Atmospheric & Moody"

    return {
        "durationSec": round(duration_sec, 3),
        "sampleRate": int(sr),
        "bpm": round(bpm, 1),
        "musicalKey": key_label,
        "mood": mood,
        "beatTimestamps": beat_timestamps,
        "energyCurve": energy_curve,
    }


def transcribe_with_word_timestamps(file_path: str, model_size: str = "base") -> List[Dict[str, Any]]:
    import whisper

    model = whisper.load_model(model_size)
    result = model.transcribe(file_path, word_timestamps=True)
    lines: List[Dict[str, Any]] = []
    for seg in result.get("segments", []):
        lines.append({
            "startSec": round(float(seg["start"]), 2),
            "endSec": round(float(seg["end"]), 2),
            "text": str(seg["text"]).strip(),
            "words": [
                {
                    "word": str(w["word"]).strip(),
                    "startSec": round(float(w["start"]), 2),
                    "endSec": round(float(w["end"]), 2),
                }
                for w in seg.get("words", [])
            ],
        })
    return lines
