import os

from flask import Flask, request, jsonify
from flask_cors import CORS
from faster_whisper import WhisperModel
from faster_whisper.vad import get_speech_timestamps, VadOptions

import numpy as np
import re
import threading
import unicodedata
import math
import time
import faulthandler
import sys
from language_classifier import classify_language

app = Flask(__name__)
CORS(app)

SAMPLE_RATE = 16000

MIN_WORD_CONFIDENCE = 0.40
MIN_SPEECH_DURATION = 0.25
MIN_SEGMENT_LOGPROB = -1.2
MAX_COMPRESSION_RATIO = 2.4
MAX_REPEAT = 2

SUPPORTED_SECONDARY = {
    "zh": "Mandarin Chinese",
    "ja": "Japanese",
    "ko": "Korean",
    "es": "Spanish",
    "ar": "Arabic"
}

VAD_OPTIONS = VadOptions(
    threshold=0.5,
    min_speech_duration_ms=180,
    min_silence_duration_ms=250,
    speech_pad_ms=150
)

print("Loading bilingual recognition model...")

model = WhisperModel(
    os.environ.get("WHISPER_MODEL", "small"),
    device="cpu",
    compute_type="int8",
    cpu_threads=int(os.environ.get("CPU_THREADS", "6")),
    num_workers=1
)

model_lock = threading.Lock()

print("Live recognition model ready.")


def is_chinese(char):

    code = ord(char)

    return (
        0x3400 <= code <= 0x4DBF
        or 0x4E00 <= code <= 0x9FFF
        or 0x20000 <= code <= 0x2FA1F
    )


def is_english(char):

    return (
        "a" <= char <= "z"
        or "A" <= char <= "Z"
    )


def detect_word_language(text):

    has_chinese = False
    has_english = False

    for char in text:

        if is_chinese(char):

            has_chinese = True

        elif is_english(char):

            has_english = True

        elif char.isalpha():

            return None

        elif unicodedata.category(char).startswith("M"):

            return None

    if has_chinese and has_english:

        return "mixed"

    if has_chinese:

        return "zh"

    if has_english:

        return "en"

    return None


def normalize_text(text):

    return unicodedata.normalize(
        "NFKC",
        text
    ).strip()


def repetition_key(text):

    return re.sub(
        r"[\W_]+",
        "",
        text.lower()
    )


def is_repetitive(text):

    compact = re.sub(
        r"\s+",
        "",
        text
    )

    if re.search(r"(.)\1{4,}", compact):

        return True

    if re.search(r"(.{2,12})\1{3,}", compact):

        return True

    return False


def overlaps_speech(start, end, regions):

    for region in regions:

        region_start = (
            region["start"] / SAMPLE_RATE
        )

        region_end = (
            region["end"] / SAMPLE_RATE
        )

        if (
            end >= region_start
            and start <= region_end
        ):

            return True

    return False


def empty_result(duration):

    return jsonify({
        "speech": False,
        "duration": duration,
        "speech_duration": 0,
        "detected_language": None,
        "language_probability": 0,
        "speech_regions": [],
        "words": [],
        "text": ""
    })


@app.route("/api/live/health", methods=["GET"])
def health():

    return jsonify({
        "status": "ready",
        "model": os.environ.get("WHISPER_MODEL", "small"),
        "sample_rate": SAMPLE_RATE,
        "languages": ["en", "zh", "ja", "ko", "es", "ar"],
        "cpu_threads": int(os.environ.get("CPU_THREADS", "6")),
        "recommended_chunk_seconds": 5,
        "recognition_mode": "multilingual_pair_filtered"
    })


@app.route("/api/live/transcribe", methods=["POST"])
def transcribe():

    try:

        secondary = request.args.get("secondary", "zh")

        if secondary not in SUPPORTED_SECONDARY:
            return jsonify({
                "error": "Unsupported language pair"
            }), 400

        allowed_languages = {"en", secondary, "mixed"}

        raw = request.get_data()

        if not raw or len(raw) % 4 != 0:

            return jsonify({
                "error": "Invalid audio input"
            }), 400

        audio = np.frombuffer(
            raw,
            dtype="<f4"
        ).copy()

        if not np.isfinite(audio).all():

            return jsonify({
                "error": "Invalid audio samples"
            }), 400

        offset = float(
            request.args.get("offset", 0)
        )

        if not math.isfinite(offset) or offset < 0:

            return jsonify({
                "error": "Invalid offset"
            }), 400

        duration = len(audio) / SAMPLE_RATE

        if duration > 15:

            return jsonify({
                "error": "Audio chunk too long"
            }), 400

        if duration < 0.3:

            return empty_result(duration)

        audio = np.clip(audio, -1, 1)

        rms = float(
            np.sqrt(np.mean(audio ** 2))
        )

        if rms < 0.002:

            return empty_result(duration)

        print("[DEBUG] Waiting for model lock", flush=True)
        if not model_lock.acquire(timeout=10):
            print("[ERROR] Model lock timeout", flush=True)
            return jsonify({"error": "Recognition backend busy"}), 503

        try:
            print("[DEBUG] Model lock acquired", flush=True)

            print("[DEBUG] Starting VAD", flush=True)
            cloud_no_vad = os.environ.get("CLOUD_NO_VAD", "0") == "1"

            if cloud_no_vad:
                print("[DEBUG] Cloud VAD bypass enabled", flush=True)
                speech_regions = [{
                    "start": 0,
                    "end": len(audio)
                }]
            else:
                speech_regions = get_speech_timestamps(
                    audio,
                    vad_options=VAD_OPTIONS
                )

            print("[DEBUG] VAD completed", flush=True)
            speech_duration = sum(
                region["end"] - region["start"]
                for region in speech_regions
            ) / SAMPLE_RATE

            if speech_duration < MIN_SPEECH_DURATION:

                return empty_result(duration)

            print("[DEBUG] Starting Whisper", flush=True)
            whisper_start = time.perf_counter()
            faulthandler.dump_traceback_later(
                20, repeat=False, file=sys.stderr
            )
            segments, info = model.transcribe(
                audio,
                task="transcribe",
                language=None,
                multilingual=True,
                beam_size=1,
                word_timestamps=True,
                vad_filter=not cloud_no_vad,
                vad_parameters=VAD_OPTIONS,
                condition_on_previous_text=False,
                temperature=0.0,
                compression_ratio_threshold=2.4,
                log_prob_threshold=-1.0,
                no_speech_threshold=0.6,
                repetition_penalty=1.1,
                initial_prompt=(
                    "A bilingual conversation in English and "
                    + SUPPORTED_SECONDARY[secondary] + "."
                )
            )

            print(
                f"[DEBUG] Whisper initial call: "
                f"{time.perf_counter() - whisper_start:.2f}s",
                flush=True
            )

            print("[DEBUG] Decoding segments", flush=True)
            segments = list(segments)

            faulthandler.cancel_dump_traceback_later()
            print(
                f"[DEBUG] Whisper fully completed in "
                f"{time.perf_counter() - whisper_start:.2f}s; "
                f"{len(segments)} segments",
                flush=True
            )

            words = []

            previous_key = None
            repeat_count = 0

            print("[DEBUG] Iterating Whisper segments", flush=True)
            for segment in segments:
                print("[DEBUG] Segment received", flush=True)


                if (
                    segment.avg_logprob
                    < MIN_SEGMENT_LOGPROB
                ):

                    continue

                if (
                    segment.compression_ratio
                    > MAX_COMPRESSION_RATIO
                ):

                    continue

                if (
                    segment.no_speech_prob > 0.6
                    and segment.avg_logprob < -0.8
                ):

                    continue

                if is_repetitive(segment.text):

                    continue

                segment_words = list(segment.words or [])

                for i, word in enumerate(segment_words):

                    context = " ".join(
                        w.word.strip()
                        for w in segment_words[max(0, i-2):i+3]
                    )

                    text = normalize_text(
                        word.word
                    )

                    if not text:

                        continue

                    print("[DEBUG] Classifying language", flush=True)
                    classification = classify_language(text, secondary, context=context)
                    language = classification["language"]

                    if language not in allowed_languages:

                        continue

                    confidence = float(
                        word.probability
                    )

                    if not math.isfinite(confidence):

                        continue

                    if confidence < MIN_WORD_CONFIDENCE:

                        continue

                    if is_repetitive(text):

                        continue

                    if not overlaps_speech(
                        word.start,
                        word.end,
                        speech_regions
                    ):

                        continue

                    start = max(
                        0,
                        min(duration, word.start)
                    )

                    end = max(
                        start,
                        min(duration, word.end)
                    )

                    if end <= start:

                        continue

                    key = repetition_key(text)

                    if key == previous_key:

                        repeat_count += 1

                    else:

                        repeat_count = 1
                        previous_key = key

                    if repeat_count > MAX_REPEAT:

                        continue

                    words.append({
                        "text": text,
                        "language": language,
                        "start": round(
                            offset + start, 3
                        ),
                        "end": round(
                            offset + end, 3
                        ),
                        "confidence": round(
                            confidence, 4
                        )
                    })

        finally:
            faulthandler.cancel_dump_traceback_later()
            model_lock.release()

        if not words:

            return empty_result(duration)

        regions = [
            {
                "start": round(
                    offset +
                    region["start"] / SAMPLE_RATE,
                    3
                ),
                "end": round(
                    offset +
                    region["end"] / SAMPLE_RATE,
                    3
                )
            }
            for region in speech_regions
        ]

        detected_language = (
            info.language
            if info.language in {"en", secondary}
            else None
        )

        return jsonify({
            "speech": True,
            "duration": duration,
            "speech_duration": speech_duration,
            "detected_language": detected_language,
            "language_probability": (
                info.language_probability
                if detected_language
                else 0
            ),
            "speech_regions": regions,
            "words": words,
            "text": " ".join(
                word["text"] for word in words
            )
        })

    except Exception as error:

        print("Recognition error:", error)

        return jsonify({
            "error": str(error)
        }), 500


if __name__ == "__main__":

    app.run(
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "5002")),
        debug=False,
        threaded=True
    )
