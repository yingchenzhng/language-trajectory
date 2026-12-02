import unicodedata
from functools import lru_cache
from lingua import Language, LanguageDetectorBuilder

LANGUAGES = {
    "en": Language.ENGLISH,
    "zh": Language.CHINESE,
    "ja": Language.JAPANESE,
    "ko": Language.KOREAN,
    "es": Language.SPANISH,
    "ar": Language.ARABIC,
}

SECONDARY_LANGUAGES = {"zh", "ja", "ko", "es", "ar"}

SCRIPT_MAP = {
    "zh": {"han"},
    "ja": {"han", "kana"},
    "ko": {"hangul"},
    "es": {"latin"},
    "ar": {"arabic"},
}

def detect_scripts(text):
    scripts = set()

    for char in text:
        if not char.isalpha():
            continue

        name = unicodedata.name(char, "")

        if "HIRAGANA" in name or "KATAKANA" in name:
            scripts.add("kana")
        elif "CJK UNIFIED" in name or "CJK COMPATIBILITY" in name:
            scripts.add("han")
        elif "HANGUL" in name:
            scripts.add("hangul")
        elif "ARABIC" in name:
            scripts.add("arabic")
        elif "LATIN" in name:
            scripts.add("latin")
        else:
            scripts.add("other")

    return scripts

@lru_cache(maxsize=5)
def get_detector(secondary):
    return LanguageDetectorBuilder.from_languages(
        Language.ENGLISH,
        LANGUAGES[secondary]
    ).build()

def classify_language(text, secondary="zh", context=None):
    if secondary not in SECONDARY_LANGUAGES:
        raise ValueError("Unsupported secondary language")

    text = unicodedata.normalize("NFKC", text).strip()
    scripts = detect_scripts(text)

    if not scripts:
        return {
            "language": "unknown",
            "confidence": 0.0,
            "method": "no_letters"
        }

    allowed = {"latin"} | SCRIPT_MAP[secondary]

    if not scripts.issubset(allowed):
        return {
            "language": "unknown",
            "confidence": 0.0,
            "method": "outside_candidate_scripts"
        }

    if secondary != "es":
        if scripts == {"latin"}:
            return {
                "language": "en",
                "confidence": 1.0,
                "method": "unicode"
            }

        if scripts.issubset(SCRIPT_MAP[secondary]):
            return {
                "language": secondary,
                "confidence": 1.0,
                "method": "unicode"
            }

        return {
            "language": "mixed",
            "confidence": 1.0,
            "method": "unicode"
        }

    detector = get_detector(secondary)

    if len(text) <= 2:
        return classify_from_context(text, secondary, context)

    scores = detector.compute_language_confidence_values(text)

    if not scores:
        return {
            "language": "unknown",
            "confidence": 0.0,
            "method": "lingua"
        }

    best = scores[0]
    margin = best.value - scores[1].value if len(scores) > 1 else 1.0

    if best.value < 0.70 or margin < 0.25:
        return classify_from_context(text, secondary, context)

    language = "en" if best.language == Language.ENGLISH else secondary

    return {
        "language": language,
        "confidence": round(best.value, 4),
        "method": "lingua"
    }


def classify_from_context(text, secondary, context):
    if context:
        scores = get_detector(secondary).compute_language_confidence_values(context)

        if scores:
            best = scores[0]
            margin = best.value - scores[1].value if len(scores) > 1 else 1.0

            if best.value >= 0.80 and margin >= 0.40:
                return {
                    "language": "en" if best.language == Language.ENGLISH else secondary,
                    "confidence": round(best.value, 4),
                    "method": "context"
                }

    return {
        "language": "unknown",
        "confidence": 0.0,
        "method": "uncertain"
    }
