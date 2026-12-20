"""Risk scoring logic."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import List, Dict


@dataclass
class RiskResult:
    level: str  # GREEN | AMBER | RED
    score: int
    label: str
    reasons: List[str] = field(default_factory=list)
    indicators: List[Dict[str, str]] = field(default_factory=list)
    recommended_action: str = ""
    highlight_spans: List[Dict] = field(default_factory=list)


def score_to_level(score: int) -> str:
    if score >= 60:
        return "RED"
    if score >= 30:
        return "AMBER"
    return "GREEN"


def level_label(level: str, reasons: List[str]) -> str:
    if level == "RED":
        # try to make a specific label
        joined = " ".join(reasons).lower()
        if "recruitment" in joined or "interview" in joined or "job" in joined:
            return "HIGH RISK — Potential recruitment scam"
        if "otp" in joined or "credential" in joined or "pin" in joined:
            return "HIGH RISK — Potential credential/OTP fraud"
        if "impersonation" in joined or "bank" in joined or "police" in joined:
            return "HIGH RISK — Potential impersonation scam"
        if "investment" in joined:
            return "HIGH RISK — Potential investment scam"
        return "HIGH RISK — Potential scam detected"
    if level == "AMBER":
        return "CAUTION — Suspicious conversation signals"
    return "SAFE — Monitoring conversation"


def recommended_action(level: str, indicator_names: List[str]) -> str:
    if level == "GREEN":
        return "Continue monitoring. Do not share OTP, PIN, passwords, or make payments to unverified callers."
    names = set(indicator_names)
    if "credential_theft" in names:
        return "Do NOT share OTP/PIN/password or install remote-access apps. Hang up and contact the organization via its official number/website."
    if "sensitive_info_request" in names:
        return "Do NOT share ID, password, address, bank details, or documents. Verify the caller via an official channel before giving any information."
    if "financial_demand" in names and "recruitment_lure" in names:
        return "Avoid making any payment. Independently verify the recruiter through the company's official website or known contact number."
    if "financial_demand" in names:
        return "Do not send money or share payment details. Verify the request independently using an official channel."
    if "threat_or_loss" in names:
        return "Do not panic or act immediately. Hang up and verify the claim through official sources."
    if "manipulation" in names:
        return "Slow down. Do not follow instructions to keep secrets, stay on the call, or act immediately. Verify independently."
    return "Stay cautious. Verify the caller independently and avoid sharing sensitive information or making payments."

