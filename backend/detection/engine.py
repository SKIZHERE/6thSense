"""Contextual scam detection engine (multilingual, rule/NLP based)."""

from __future__ import annotations

import re
from typing import Dict, List
from .dictionaries import ALL_INDICATORS, find_highlight_spans
from .scoring import RiskResult, score_to_level, level_label, recommended_action


def _normalize(text: str) -> str:
    return " ".join(text.lower().split())


def analyze(text: str) -> RiskResult:
    """Analyze a rolling transcript window and return a risk assessment."""
    raw = text or ""
    norm = _normalize(raw)
    if not norm:
        return RiskResult(
            level="GREEN",
            score=0,
            label="SAFE — Monitoring conversation",
            reasons=[],
            indicators=[],
            recommended_action=recommended_action("GREEN", []),
            highlight_spans=[],
        )

    matched = []
    score = 0
    reasons: List[str] = []
    indicator_names: List[str] = []

    for ind in ALL_INDICATORS:
        hits = []
        for pat in ind.patterns:
            m = pat.search(norm)
            if m:
                hits.append(m.group(0))
        if hits:
            # base + small boost for multiple hits within same category (cap)
            cat_score = ind.severity + min(10, (len(set(hits)) - 1) * 4)
            score += cat_score
            matched.append({"name": ind.name, "label": ind.label, "evidence": list(dict.fromkeys(hits))[:3]})
            reasons.append(ind.label)
            indicator_names.append(ind.name)

    names = set(indicator_names)

    # Contextual combination boosts (this is the "context, not just keywords" layer)
    combo_boost = 0
    if "financial_demand" in names and "urgency" in names:
        combo_boost += 20
        reasons.append("Pressure + payment request combination")
    if "financial_demand" in names and "recruitment_lure" in names:
        combo_boost += 18
        reasons.append("Recruitment fee/payment pattern")
    if "credential_theft" in names and "impersonation" in names:
        combo_boost += 25
        reasons.append("Impersonation + credential theft pattern")
    if "sensitive_info_request" in names and "impersonation" in names:
        combo_boost += 22
        reasons.append("Impersonation + sensitive information request pattern")
    if "threat_or_loss" in names and "impersonation" in names:
        combo_boost += 15
        reasons.append("Authority threat pattern")
    if "credential_theft" in names and "urgency" in names:
        combo_boost += 15
    if "sensitive_info_request" in names and "urgency" in names:
        combo_boost += 15
    if "financial_demand" in names and "threat_or_loss" in names:
        combo_boost += 12
    if "manipulation" in names and ("credential_theft" in names or "sensitive_info_request" in names or "financial_demand" in names):
        combo_boost += 18
        reasons.append("Manipulation + sensitive request pattern")
    if "manipulation" in names and "urgency" in names:
        combo_boost += 10
        reasons.append("Manipulative urgency pattern")
    if len(names) >= 3:
        combo_boost += 10
    if len(names) >= 4:
        combo_boost += 10

    score = min(100, score + combo_boost)

    # Light dampening: single weak category alone shouldn't go red
    if len(names) == 1 and not (names & {"financial_demand", "credential_theft", "sensitive_info_request"}):
        score = min(score, 35)

    level = score_to_level(score)
    label = level_label(level, reasons)
    action = recommended_action(level, indicator_names)
    spans = find_highlight_spans(raw)

    # de-dup reasons but keep order
    seen = set()
    dedup_reasons = []
    for r in reasons:
        k = r.lower()
        if k in seen:
            continue
        seen.add(k)
        dedup_reasons.append(r)

    return RiskResult(
        level=level,
        score=score,
        label=label,
        reasons=dedup_reasons,
        indicators=matched,
        recommended_action=action,
        highlight_spans=spans,
    )


def result_to_dict(r: RiskResult) -> Dict:
    return {
        "level": r.level,
        "score": r.score,
        "label": r.label,
        "reasons": r.reasons,
        "indicators": r.indicators,
        "recommended_action": r.recommended_action,
        "highlight_spans": r.highlight_spans,
    }


def analyze_line(text: str) -> Dict:
    """Analyze a single transcript line/sentence for user-facing warning flags."""
    r = analyze(text)
    raw = (text or "").strip()
    norm = _normalize(raw)
    if not norm:
        return {"flagged": False}

    names = {i["name"] for i in r.indicators}
    manipulative = bool(names & {"urgency", "threat_or_loss", "impersonation", "recruitment_lure", "investment_bait", "manipulation"})
    sensitive_ask = bool(names & {"credential_theft", "financial_demand", "sensitive_info_request"})

    # Heuristic catch: suspicious/manipulative ASK with no obvious keyword hit (e.g. "just confirm your details for me")
    request_cue = bool(re.search(r"\b(?:share|tell|send|give|provide|confirm|verify|update|inform|mention|read out|say|dictate)\b|(?:batao|bata do|batana|bhejo|bhej do|do|dijiye|de do|dikhao|share karo|confirm karo|verify karo)\b", norm))
    sensitive_cue = bool(re.search(r"\b(?:detail|details|information|info|credential|credentials|login|account|access|code|number|id|identity|document|documents|form|profile)\b|(?:jaankari|jankari|details|document|dastavez|pehchaan|khata)\b", norm))
    secrecy_cue = bool(re.search(r"\b(?:secret|confidential|between us|don't tell|do not tell|dont tell|kisi ko mat batana|kisiko nahi batana)\b", norm))
    action_cue = bool(re.search(r"\b(?:click|open|install|download|visit|log in|login|sign in|transfer|pay|send)\b|(?:click karo|install karo|kholo|login karo|transfer karo|bhejo)\b", norm))
    pressure_cue = bool(re.search(r"\b(?:right now|now|immediately|quick|hurry|urgent|fast|abhi|turant|jaldi|fatafat)\b", norm))

    heuristic_flags = []
    if request_cue and sensitive_cue:
        sensitive_ask = True
        heuristic_flags.append("Sensitive information request")
        names.add("sensitive_info_request")
    if secrecy_cue:
        manipulative = True
        heuristic_flags.append("Secrecy / manipulation")
        names.add("manipulation")
    if request_cue and action_cue and (pressure_cue or manipulative):
        manipulative = True
        heuristic_flags.append("Manipulative instruction")
        names.add("manipulation")

    flagged = r.score >= 18 or len(r.indicators) > 0 or bool(heuristic_flags)
    if not flagged:
        return {"flagged": False}

    categories = [i["label"] for i in r.indicators]
    for h in heuristic_flags:
        if h not in categories:
            categories.append(h)

    if "sensitive_info_request" in names or "credential_theft" in names:
        # ensure category is present for UI
        label = "OTP / credential request" if "credential_theft" in names else "Sensitive information request"
        if label not in categories:
            categories.insert(0, label)

    if sensitive_ask and manipulative:
        message = "Warning: may be manipulative and asking for sensitive information you should not share."
        level = "RED" if r.level == "RED" else "AMBER"
    elif "credential_theft" in names:
        message = "Warning: asking for OTP/PIN/password or credentials you should not share."
        level = "RED" if r.level == "RED" else "AMBER"
    elif "sensitive_info_request" in names:
        message = "Warning: asking for ID/password or sensitive personal details you should not share."
        level = "AMBER"
    elif "financial_demand" in names:
        message = "Warning: asking for money/payment you should not make to an unverified caller."
        level = "RED" if r.level == "RED" else "AMBER"
    elif manipulative:
        message = "Caution: this sentence may be manipulative or pressuring you to act."
        level = "AMBER"
    else:
        message = "Caution: this sentence contains suspicious signals."
        level = "AMBER"

    # User asked to flag as yellow on the sentence
    display = "YELLOW"

    return {
        "flagged": True,
        "display": display,
        "level": r.level,
        "score": r.score,
        "message": message,
        "reasons": r.reasons[:3],
        "indicators": categories[:4],
    }
