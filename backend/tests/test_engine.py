import os
import sys

# ensure backend package importable when running from backend/
sys.path.insert(0, os.path.dirname(__file__))

from detection.engine import analyze


def test_safe_conversation():
    r = analyze("Hello, how are you? Yes the meeting is at 5 pm tomorrow.")
    assert r.level == "GREEN"
    assert r.score < 30


def test_recruitment_scam_red():
    text = "Interview ke liye payment kyun karni hai? Abhi 499 bhejo warna interview slot kisi aur ko milega."
    r = analyze(text)
    assert r.level == "RED"
    assert r.score >= 60
    names = {i["name"] for i in r.indicators}
    assert "financial_demand" in names
    assert "urgency" in names
    assert len(r.highlight_spans) > 0


def test_otp_impersonation_red():
    text = "Main bank se bol raha hoon. Aapka account block ho jayega. Abhi mujhe OTP batao."
    r = analyze(text)
    assert r.level == "RED"
    names = {i["name"] for i in r.indicators}
    assert "credential_theft" in names
    assert "impersonation" in names


def test_urgency_alone_not_red():
    r = analyze("Please do this now, it is urgent.")
    assert r.level in ("GREEN", "AMBER")
    assert r.level != "RED"


def test_empty():
    r = analyze("")
    assert r.level == "GREEN"
    assert r.score == 0
