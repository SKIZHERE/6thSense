// AudioWorklet processor: converts Float32 mic audio to 16-bit PCM and posts chunks.
class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = [];
    this._sampleRate = sampleRate; // AudioWorklet global
    this._targetRate = 16000;
    this._ratio = this._sampleRate / this._targetRate;
    this._pos = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const channel = input[0];

    // Simple downsample to 16kHz (linear) then convert to Int16
    const out = [];
    while (this._pos < channel.length) {
      const idx = Math.floor(this._pos);
      const next = Math.min(idx + 1, channel.length - 1);
      const frac = this._pos - idx;
      const sample = channel[idx] + (channel[next] - channel[idx]) * frac;
      // clamp
      let s = Math.max(-1, Math.min(1, sample));
      out.push(s < 0 ? s * 0x8000 : s * 0x7fff);
      this._pos += this._ratio;
    }
    this._pos -= channel.length;

    if (out.length > 0) {
      const int16 = new Int16Array(out);
      this.port.postMessage(int16.buffer, [int16.buffer]);
    }
    return true;
  }
}

registerProcessor("pcm-processor", PCMProcessor);
