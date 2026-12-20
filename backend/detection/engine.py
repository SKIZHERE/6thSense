"""Contextual scam detection engine (multilingual, rule/NLP based)."""

from __future__ import annotations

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
    if "threat_or_loss" in names and "impersonation" in names:
        combo_boost += 15
        reasons.append("Authority threat pattern")
    if "credential_theft" in names and "urgency" in names:
        combo_boost += 15
    if "financial_demand" in names and "threat_or_loss" in names:
        combo_boost += 12
    if len(names) >= 3:
        combo_boost += 10
    if len(names) >= 4:
        combo_boost += 10

    score = min(100, score + combo_boost)

    # Light dampening: single weak category alone shouldn't go red
    if len(names) == 1 and "financial_demand" not in names and "credential_theft" not in names:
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
