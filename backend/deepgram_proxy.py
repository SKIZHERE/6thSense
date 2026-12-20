"""Deepgram realtime streaming proxy helpers."""

from __future__ import annotations

import json
from urllib.parse import urlencode
from config import DEEPGRAM_API_KEY, DEEPGRAM_MODEL, DEEPGRAM_LANGUAGE


def build_deepgram_url() -> str:
    params = {
        "model": DEEPGRAM_MODEL,
        "language": DEEPGRAM_LANGUAGE,  # 'multi' for code-switching (Nova-3)
        "smart_format": "true",
        "punctuate": "true",
        "diarize": "true",
        "interim_results": "true",
        "endpointing": "300",
        "utterance_end_ms": "1200",
        "vad_events": "true",
        "encoding": "linear16",
        "sample_rate": "16000",
        "channels": "1",
    }
    # if a specific language is forced, keep it; 'multi' enables multilingual/code-switching
    return "wss://api.deepgram.com/v1/listen?" + urlencode(params)


def deepgram_headers() -> dict:
    return {"Authorization": f"Token {DEEPGRAM_API_KEY}"}


def normalize_deepgram_message(raw: str) -> dict | None:
    """Convert Deepgram transcript message to a frontend-friendly event."""
    try:
        msg = json.loads(raw)
    except Exception:
        return None

    mtype = msg.get("type")
    if mtype == "Error":
        return {"type": "error", "message": msg.get("description") or msg.get("message") or "Deepgram error"}
    if mtype != "Results":
        # Metadata, UtteranceEnd, SpeechStarted etc. can be forwarded as status
        if mtype in ("UtteranceEnd", "SpeechStarted", "Metadata"):
            return {"type": "status", "event": mtype.lower()}
        return None

    channel = (msg.get("channel") or {})
    alts = channel.get("alternatives") or []
    if not alts:
        return None
    alt = alts[0]
    transcript = (alt.get("transcript") or "").strip()
    if not transcript:
        return None

    is_final = bool(msg.get("is_final"))
    speech_final = bool(msg.get("speech_final"))
    start = msg.get("start", 0.0)
    duration = msg.get("duration", 0.0)

    # Speaker: take dominant speaker from words when diarization is enabled
    words = alt.get("words") or []
    speaker = 0
    if words:
        counts: dict[int, int] = {}
        for w in words:
            sp = int(w.get("speaker", 0))
            counts[sp] = counts.get(sp, 0) + 1
        speaker = max(counts, key=counts.get)

    # confidence average (optional)
    confidence = None
    if words:
        confs = [w.get("confidence") for w in words if isinstance(w.get("confidence"), (int, float))]
        if confs:
            confidence = sum(confs) / len(confs)

    return {
        "type": "transcript",
        "text": transcript,
        "is_final": is_final,
        "speech_final": speech_final,
        "speaker": speaker,
        "start": start,
        "duration": duration,
        "confidence": confidence,
    }

