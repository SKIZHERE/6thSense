# 6thSense — Call Shield (MVP)

Real-time call scam detection using a laptop microphone. A phone call plays on loudspeaker; the laptop listens, transcribes live, separates speakers, and flags scam signals in real time.

> No direct phone integration. No audio recordings stored. No automatic call/payment blocking. Works with consent; audio is processed temporarily in memory only.

## How it works

Loudspeaker call -> Laptop mic (getUserMedia + AudioWorklet) -> WebSocket -> FastAPI -> Deepgram Nova-3 (live multilingual STT + diarization) -> live speaker-separated transcript -> contextual scam/risk engine -> GREEN / AMBER / RED alert with highlighted phrases and recommended action.

## Features

- Live microphone capture with consent gate and session timer
- Real-time speech-to-text (Deepgram Nova-3, streaming, interim + final)
- Speaker differentiation (Speaker 1 / Speaker 2) via diarization
- Multilingual: English, Hindi, Hinglish (code-switching supported)
- Contextual scam detection (financial demand, urgency, OTP/PIN, impersonation, threats, remote-access asks) — works even when speaker attribution is uncertain
- Risk engine with GREEN / AMBER / RED severity, highlighted risky phrases, indicators, and recommended action
- Call summary after session
- Privacy-first: no database, no audio storage, temporary in-memory processing only
- Responsive UI (desktop + mobile)

## Tech stack

| Component | Technology |
|---|---|
| Frontend | Next.js (React, TypeScript) |
| Styling | Tailwind CSS |
| Backend | Python, FastAPI |
| Microphone access | getUserMedia |
| Audio processing | AudioWorklet (PCM16 16kHz) |
| Real-time communication | WebSockets |
| Live transcription | Deepgram Nova-3 (streaming) |
| Speaker differentiation | Deepgram diarization |
| Scam detection | Python NLP + contextual rules (multilingual dictionaries) |
| Testing | Pytest |

## Prerequisites

- Node.js 18+ and npm
- Python 3.10+
- A [Deepgram](https://deepgram.com/) API key (**free signup credits available** — enough for the demo)
- A laptop microphone and a stable internet connection

## Setup

### 1. Clone / open the project

`ash
cd "6th sense"
`

### 2. Configure environment

Copy the example env and add your Deepgram key:

`ash
# Windows PowerShell
Copy-Item .env.example .env
`

Edit .env and set DEEPGRAM_API_KEY.

.env.example (kept in repo):

`env
# Required: Deepgram API key (free credits at https://console.deepgram.com/signup)
DEEPGRAM_API_KEY=

# Deepgram model
DEEPGRAM_MODEL=nova-3
DEEPGRAM_LANGUAGE=multi

# Backend
BACKEND_HOST=127.0.0.1
BACKEND_PORT=8000
FRONTEND_ORIGIN=http://localhost:3000

# Frontend (public)
NEXT_PUBLIC_WS_URL=ws://127.0.0.1:8000/ws/transcribe
NEXT_PUBLIC_API_URL=http://127.0.0.1:8000
`

> Never commit .env. The Deepgram key is used **server-side only** (the browser never sees it).

### 3. Backend

`ash
cd backend
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --reload --host 127.0.0.1 --port 8000
`

### 4. Frontend

`ash
cd frontend
npm install
npm run dev
`

Open http://localhost:3000, click **Start Monitoring** (grant mic permission), and put the phone call on loudspeaker.

## Project structure

`	ext
6th sense/
  .env.example
  .env                 # local only (gitignored)
  .gitignore
  README.md
  backend/
    main.py            # FastAPI app + WS endpoint
    deepgram_proxy.py  # Server-side Deepgram streaming proxy
    config.py          # Env config
    detection/
      __init__.py
      engine.py        # Contextual risk engine
      rules.py         # Rule definitions
      dictionaries.py  # Multilingual scam indicators (EN/HI/Hinglish)
      scoring.py       # Risk scoring
    tests/
      test_engine.py
    requirements.txt
  frontend/
    app/
      page.tsx         # Main dashboard
      layout.tsx
      globals.css
    components/
      MicControl.tsx
      TranscriptFeed.tsx
      RiskBanner.tsx
      Indicators.tsx
      CallSummary.tsx
      StatusPill.tsx
    lib/
      audio/pcm-processor.js  # AudioWorklet processor
      ws.ts
      types.ts
    public/
`

## Detection logic (MVP)

The engine scores a rolling transcript window (works on interim + final text, and even when speaker labels are uncertain):

- **Financial demand**: payment/UPI/transfer/gift-card/fee requests (EN/HI/Hinglish)
- **Urgency / pressure**: “abhi/now/immediately/last chance/slot jayega”
- **OTP / credentials**: OTP/PIN/CVV/password/remote-access app requests
- **Impersonation / authority**: bank/police/CBI/customs/HR/recruiter claims
- **Threat / opportunity loss**: account block, arrest, legal action, offer expiry
- **Contextual combo boost**: e.g. (impersonation + OTP) or (fee + urgency) escalates to HIGH

Risk levels: GREEN (monitoring), AMBER (caution), RED (high risk) with a recommended action.

## Privacy & safety

- Microphone audio is streamed for transcription and **not stored**.
- No call recordings, no database in the MVP.
- API keys are kept server-side in .env (never exposed to the browser).
- The tool provides risk signals; it does **not** auto-block calls or payments. Always verify independently.

## Running tests

`ash
cd backend
.\.venv\Scripts\Activate.ps1
pytest -q
`

## Limitations (MVP)

- A single laptop mic captures both sides of a loudspeaker call; diarization can err on overlap — detection still runs on full transcript.
- Accuracy depends on audio quality and network latency.
- Detection is signal-based assistance, not a legal/authoritative determination.

## 7-day roadmap (reference)

1. Project setup, frontend and microphone capture
2. Live transcription and WebSocket integration
3. Speaker differentiation and conversation feed
4. Multilingual scam detection engine
5. Contextual risk assessment and red alerts
6. Integration, privacy and accuracy testing
7. Bug fixes, UI refinement and demo rehearsal
