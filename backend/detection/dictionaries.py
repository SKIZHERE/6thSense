"""Multilingual scam indicator dictionaries (EN / HI / Hinglish)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import List, Pattern


@dataclass
class Indicator:
    name: str
    label: str
    severity: int  # base points
    patterns: List[Pattern[str]]
    description: str


def _p(terms: List[str]) -> List[Pattern[str]]:
    pats: List[Pattern[str]] = []
    for t in terms:
        pats.append(re.compile(t, re.IGNORECASE))
    return pats


# Financial demand / payment request
FINANCIAL = Indicator(
    name="financial_demand",
    label="Financial demand",
    severity=28,
    description="Request for money, fees, transfers, or payment.",
    patterns=_p([
        r"\b(?:pay|payment|send|transfer|deposit|fee|charge|money|rupees|rs\.?|inr|₹)\b",
        r"\b(?:bhejo|bhej do|paisa|paise|payment karo|fees? bhar(?:o|na)|paise do|rupaye|turant bhejo)\b",
        r"\b(?:upi|gpay|google pay|phonepe|paytm|neft|immediate payment|processing fee|registration fee|security deposit)\b",
        r"\b\d{2,3,4,5}\b\s*(?:rupees|rs|inr|₹)",  # small/fee-like amounts often used in scams
        r"₹\s*\d+",
    ]),
)

# Urgency / pressure
URGENCY = Indicator(
    name="urgency",
    label="Artificial urgency",
    severity=22,
    description="Pressure to act immediately without thinking.",
    patterns=_p([
        r"\b(?:urgent|immediately|right now|now|hurry|quick|fast|within|last chance|final warning|deadline|expire[sd]?|only today)\b",
        r"\b(?:abhi|turant|jaldi|fatafat|isi waqt|aakhri mauka|last chance|warna|nahi toh|time nahi hai)\b",
        r"\b(?:slot (?:kisi aur|chala jayega|gone)|offer expire|miss ho jayega)\b",
    ]),
)

# OTP / credentials / remote access
CREDENTIALS = Indicator(
    name="credential_theft",
    label="OTP / credential request",
    severity=35,
    description="Request for OTP, PIN, passwords, or remote access.",
    patterns=_p([
        r"\b(?:otp|one time password|pin|cvv|password|passcode|bank details|card number|account number)\b",
        r"\b(?:otp batao|otp share|pin batao|cvv batao|password batao|code batao)\b",
        r"\b(?:anydesk|teamviewer|quicksupport|remote app|screen share|screen sharing)\b",
        r"\b(?:link pe click|click the link|install this app)\b",
    ]),
)

# Impersonation / authority
IMPERSONATION = Indicator(
    name="impersonation",
    label="Impersonation / authority claim",
    severity=20,
    description="Claims to be bank, police, government, recruiter, or company official.",
    patterns=_p([
        r"\b(?:bank|rbi|reserve bank|police|cbi|customs|income tax|government|officer|inspector|cyber cell)\b",
        r"\b(?:hr|recruiter|interview|company|official|support team|customer care|technical support)\b",
        r"\b(?:main (?:bank|police|officer)|company se bol raha|hr bol raha)\b",
    ]),
)

# Threat / fear / opportunity loss
THREAT = Indicator(
    name="threat_or_loss",
    label="Threat / opportunity loss",
    severity=24,
    description="Threats of arrest/block or fear of losing an opportunity.",
    patterns=_p([
        r"\b(?:arrest|jail|legal action|fir|case|block(?:ed)?|freeze|suspend(?:ed)?|penalty|fine)\b",
        r"\b(?:account block|band ho jayega|giraftar|police case|legal notice)\b",
        r"\b(?:lose (?:this|the) (?:chance|opportunity|slot|job|offer)|kisi aur ko milega|mauka chala jayega)\b",
        r"\b(?:warna|nahi toh|otherwise)\b",
    ]),
)

# Job/recruitment scam specific
RECRUITMENT = Indicator(
    name="recruitment_lure",
    label="Recruitment lure",
    severity=16,
    description="Job/interview bait often used in recruitment scams.",
    patterns=_p([
        r"\b(?:job|interview|selection|selected|offer letter|joining|work from home|salary|hiring)\b",
        r"\b(?:naukri|interview slot|selection ho gaya|job confirm)\b",
    ]),
)

# Investment / guaranteed returns
INVESTMENT = Indicator(
    name="investment_bait",
    label="Investment / guaranteed returns",
    severity=18,
    description="Too-good-to-be-true investment or return promises.",
    patterns=_p([
        r"\b(?:guaranteed|double|triple|profit|returns|investment|crypto|trading|earn)\b",
        r"\b(?:guarantee profit|paisa double|return milega)\b",
    ]),
)

ALL_INDICATORS: List[Indicator] = [
    FINANCIAL,
    URGENCY,
    CREDENTIALS,
    IMPERSONATION,
    THREAT,
    RECRUITMENT,
    INVESTMENT,
]

# Phrases that should be highlighted red in transcript (high-signal)
HIGHLIGHT_TERMS: List[Pattern[str]] = _p([
    r"₹\s*\d+",
    r"\b\d{2,6}\b(?=\s*(?:rupees|rs|inr|bhejo|send|pay|deposit|fee))",
    r"\b(?:otp|pin|cvv|password|anydesk|teamviewer|quicksupport)\b",
    r"\b(?:abhi|turant|immediately|right now|last chance|aakhri mauka|jaldi)\b",
    r"\b(?:bhejo|bhej do|send money|transfer|payment karo|pay now|deposit)\b",
    r"\b(?:account block|band ho jayega|giraftar|arrest|fir|legal action)\b",
    r"\b(?:interview slot|kisi aur ko milega|slot chala jayega|processing fee|registration fee|security deposit)\b",
    r"\b(?:bank details|card number|account number|screen share)\b",
    r"\b(?:varna|warna|nahi toh|otherwise)\b",
])


def find_highlight_spans(text: str) -> List[dict]:
    spans = []
    seen = set()
    for pat in HIGHLIGHT_TERMS:
        for m in pat.finditer(text):
            start, end = m.start(), m.end()
            key = (start, end, m.group(0).lower())
            if key in seen or end <= start:
                continue
            seen.add(key)
            spans.append({"start": start, "end": end, "text": text[start:end]})
    spans.sort(key=lambda s: (s["start"], -(s["end"] - s["start"])))
    # remove overlaps preferring longer/earlier
    merged = []
    last_end = -1
    for s in spans:
        if s["start"] < last_end:
            continue
        merged.append(s)
        last_end = s["end"]
    return merged

