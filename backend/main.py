"""FastAPI backend: Deepgram WS proxy + scam detection engine."""

from __future__ import annotations

import asyncio
import json
from typing import List

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import websockets
from websockets.exceptions import ConnectionClosed

from config import DEEPGRAM_API_KEY, FRONTEND_ORIGIN
from deepgram_proxy import build_deepgram_url, deepgram_headers, normalize_deepgram_message
from detection import analyze, result_to_dict, analyze_line

app = FastAPI(title="6thSense Call Shield API", version="0.1.0")

# CORS for local dev (frontend on localhost:3000)
origins = [FRONTEND_ORIGIN, "http://localhost:3000", "http://127.0.0.1:3000"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
async def root():
    return {
        "status": "ok",
        "service": "6thSense Call Shield API",
        "message": "Backend is running. Use the frontend at http://localhost:3000.",
        "health": "/api/health",
        "websocket": "/api/ws/transcribe",
    }


@app.get("/health")
async def health():
    return {"status": "ok", "service": "6thsense-call-shield", "deepgram_configured": bool(DEEPGRAM_API_KEY)}


@app.get("/api/health")
async def health_api():
    return await health()


@app.post("/analyze")
async def analyze_text(payload: dict):
    text = (payload or {}).get("text", "")
    result = analyze(text)
    return JSONResponse(result_to_dict(result))


@app.post("/api/analyze")
async def analyze_text_api(payload: dict):
    return await analyze_text(payload)


async def _handle_transcribe_ws(client_ws: WebSocket):
    await client_ws.accept()

    if not DEEPGRAM_API_KEY:
        await client_ws.send_json({
            "type": "error",
            "message": "DEEPGRAM_API_KEY is not set. Add it to .env (see .env.example)."
        })
        await client_ws.close()
        return

    dg_url = build_deepgram_url()
    rolling_lines: List[str] = []
    max_lines = 60

    async def send_analysis():
        window = "\n".join(rolling_lines[-max_lines:])
        res = result_to_dict(analyze(window))
        await client_ws.send_json({"type": "risk", **res, "window_text": window})

    try:
        async with websockets.connect(
            dg_url,
            additional_headers=deepgram_headers(),
            ping_interval=20,
            ping_timeout=20,
            max_size=10 * 1024 * 1024,
        ) as dg_ws:
            await client_ws.send_json({"type": "status", "event": "deepgram_connected"})

            async def client_to_deepgram():
                try:
                    while True:
                        msg = await client_ws.receive()
                        if "bytes" in msg and msg["bytes"] is not None:
                            await dg_ws.send(msg["bytes"])
                        elif "text" in msg and msg["text"] is not None:
                            # allow control messages e.g. {"type":"close"}
                            try:
                                data = json.loads(msg["text"])
                            except Exception:
                                data = None
                            if isinstance(data, dict) and data.get("type") == "close":
                                break
                            # ignore other text messages
                except WebSocketDisconnect:
                    pass
                except Exception:
                    pass
                finally:
                    try:
                        await dg_ws.send(json.dumps({"type": "CloseStream"}))
                    except Exception:
                        pass

            async def deepgram_to_client():
                try:
                    async for raw in dg_ws:
                        if isinstance(raw, bytes):
                            continue
                        event = normalize_deepgram_message(raw)
                        if not event:
                            continue

                        if event.get("type") == "transcript":
                            text = event.get("text", "").strip()
                            is_final = event.get("is_final")
                            speaker = int(event.get("speaker", 0) or 0)
                            if text:
                                line_risk = analyze_line(text)
                                event["line_risk"] = line_risk
                                event["speaker"] = speaker
                            await client_ws.send_json(event)

                            if text:
                                # For rolling context: keep finals as committed lines; include latest interim as a preview.
                                line = f"Speaker {speaker + 1}: {text}"
                                if is_final:
                                    rolling_lines.append(line)
                                    if len(rolling_lines) > max_lines:
                                        del rolling_lines[: len(rolling_lines) - max_lines]
                                    window = "\n".join(rolling_lines[-max_lines:])
                                else:
                                    window = "\n".join((rolling_lines + [line])[-max_lines:])
                                res = result_to_dict(analyze(window))
                                await client_ws.send_json({"type": "risk", **res, "window_text": window})
                        elif event.get("type") == "error":
                            await client_ws.send_json(event)
                            # forward and stop
                            break
                        else:
                            await client_ws.send_json(event)
                except ConnectionClosed:
                    pass
                except Exception as e:
                    try:
                        await client_ws.send_json({"type": "error", "message": f"Deepgram stream error: {e}"})
                    except Exception:
                        pass

            await asyncio.gather(client_to_deepgram(), deepgram_to_client())

    except Exception as e:
        try:
            await client_ws.send_json({"type": "error", "message": f"Could not connect to Deepgram: {e}"})
        except Exception:
            pass
    finally:
        try:
            # send final summary analysis
            window = "\n".join(rolling_lines[-max_lines:])
            res = result_to_dict(analyze(window))
            await client_ws.send_json({"type": "summary", **res, "window_text": window})
        except Exception:
            pass
        try:
            await client_ws.close()
        except Exception:
            pass


@app.websocket("/ws/transcribe")
async def ws_transcribe(client_ws: WebSocket):
    await _handle_transcribe_ws(client_ws)


@app.websocket("/api/ws/transcribe")
async def ws_transcribe_api(client_ws: WebSocket):
    await _handle_transcribe_ws(client_ws)
