export type RiskLevel = "GREEN" | "AMBER" | "RED";

export type Indicator = {
  name: string;
  label: string;
  evidence?: string[];
};

export type HighlightSpan = {
  start: number;
  end: number;
  text: string;
};

export type RiskPayload = {
  type: "risk" | "summary";
  level: RiskLevel;
  score: number;
  label: string;
  reasons: string[];
  indicators: Indicator[];
  recommended_action: string;
  highlight_spans: HighlightSpan[];
  window_text: string;
};

export type LineRisk = {
  flagged: boolean;
  display?: "YELLOW" | "RED";
  level?: RiskLevel;
  score?: number;
  message?: string;
  reasons?: string[];
  indicators?: string[];
};

export type TranscriptEvent = {
  type: "transcript";
  text: string;
  is_final: boolean;
  speech_final: boolean;
  speaker: number;
  start: number;
  duration: number;
  confidence?: number | null;
  line_risk?: LineRisk;
};

export type StatusEvent = {
  type: "status";
  event: string;
};

export type ErrorEvent = {
  type: "error";
  message: string;
};

export type ServerEvent = TranscriptEvent | RiskPayload | StatusEvent | ErrorEvent | { type: string; [k: string]: unknown };

export type TranscriptLine = {
  id: string;
  speaker: number;
  text: string;
  start: number;
  isFinal: boolean;
  updatedAt: number;
  lineRisk?: LineRisk;
};
