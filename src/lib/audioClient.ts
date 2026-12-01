const TARGET_INPUT_SAMPLE_RATE = 16000;
const TARGET_OUTPUT_SAMPLE_RATE = 24000;
const WORKLET_FRAME_SAMPLES = 640; // 40ms at 16kHz

const PCM_WORKLET_PROCESSOR_CODE = `
class ShiftDeskPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = ${TARGET_INPUT_SAMPLE_RATE};
    this.frameSize = ${WORKLET_FRAME_SAMPLES};
    this.outBuffer = new Float32Array(this.frameSize);
    this.outIndex = 0;
    this.phase = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel || channel.length === 0) {
      return true;
    }

    if (sampleRate === this.targetRate) {
      for (let i = 0; i < channel.length; i += 1) {
        this.outBuffer[this.outIndex++] = channel[i];
        if (this.outIndex === this.frameSize) {
          this.port.postMessage(this.outBuffer.slice());
          this.outIndex = 0;
        }
      }
      return true;
    }

    const step = sampleRate / this.targetRate;
    let pos = this.phase;
    while (pos < channel.length) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = channel[idx];
      const s1 = idx + 1 < channel.length ? channel[idx + 1] : s0;
      this.outBuffer[this.outIndex++] = s0 + (s1 - s0) * frac;
      if (this.outIndex === this.frameSize) {
        this.port.postMessage(this.outBuffer.slice());
        this.outIndex = 0;
      }
      pos += step;
    }
    this.phase = pos - channel.length;
    return true;
  }
}

registerProcessor("shiftdesk-pcm-processor", ShiftDeskPcmProcessor);
`;

export function resampleTo16kHz(samples: Float32Array, sourceSampleRate: number): Float32Array {
  if (sourceSampleRate === TARGET_INPUT_SAMPLE_RATE || samples.length === 0) {
    return samples;
  }
  const ratio = sourceSampleRate / TARGET_INPUT_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.floor(samples.length / ratio));
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = samples[Math.min(idx, samples.length - 1)];
    const s1 = samples[Math.min(idx + 1, samples.length - 1)];
    output[i] = s0 + (s1 - s0) * frac;
  }
  return output;
}

export function float32ToBase64Pcm16(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i += 1) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(new ArrayBuffer(int16.length * 4));
  for (let i = 0; i < int16.length; i += 1) {
    float32[i] = int16[i] / 0x8000;
  }
  return float32;
}

export class VoiceAudioEngine {
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private outputAnalyser: AnalyserNode | null = null;
  private inputFreqBuffer: Uint8Array<ArrayBuffer> | null = null;
  private outputFreqBuffer: Uint8Array<ArrayBuffer> | null = null;
  private smoothedInputLevel = 0;
  private smoothedOutputLevel = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private bargeInCount = 0;

  public getActiveSourceCount(): number {
    return this.activeSources.size;
  }

  public getBargeInCount(): number {
    return this.bargeInCount;
  }

  private ensureOutputAnalyser(): AudioNode | null {
    if (!this.outputCtx) return null;
    if (!this.outputAnalyser && typeof this.outputCtx.createAnalyser === "function") {
      try {
        this.outputAnalyser = this.outputCtx.createAnalyser();
        this.outputAnalyser.fftSize = 256;
        this.outputAnalyser.smoothingTimeConstant = 0.78;
        this.outputAnalyser.connect(this.outputCtx.destination);
        this.outputFreqBuffer = new Uint8Array(
          new ArrayBuffer(this.outputAnalyser.frequencyBinCount)
        );
      } catch {
        this.outputAnalyser = null;
        this.outputFreqBuffer = null;
      }
    }
    return this.outputAnalyser ?? this.outputCtx.destination;
  }

  private sampleAnalyserLevel(
    analyser: AnalyserNode | null,
    buffer: Uint8Array<ArrayBuffer> | null
  ): number {
    if (!analyser || !buffer) return 0;
    analyser.getByteFrequencyData(buffer);
    let sum = 0;
    for (let i = 0; i < buffer.length; i += 1) {
      sum += buffer[i];
    }
    const avg = sum / Math.max(1, buffer.length) / 255;
    return Math.min(1, avg * 2.4);
  }

  public getInputLevel(): number {
    if (!this.analyser || !this.inputFreqBuffer) {
      this.smoothedInputLevel *= 0.85;
      return this.smoothedInputLevel < 0.005 ? 0 : this.smoothedInputLevel;
    }
    const raw = this.sampleAnalyserLevel(this.analyser, this.inputFreqBuffer);
    this.smoothedInputLevel = this.smoothedInputLevel * 0.65 + raw * 0.35;
    return this.smoothedInputLevel;
  }

  public getOutputLevel(): number {
    if (!this.outputAnalyser || !this.outputFreqBuffer || this.activeSources.size === 0) {
      this.smoothedOutputLevel *= 0.82;
      return this.smoothedOutputLevel < 0.005 ? 0 : this.smoothedOutputLevel;
    }
    const raw = this.sampleAnalyserLevel(this.outputAnalyser, this.outputFreqBuffer);
    this.smoothedOutputLevel = this.smoothedOutputLevel * 0.55 + raw * 0.45;
    return Math.max(0.12, this.smoothedOutputLevel);
  }

  public async startCapture(
    onPcmBase64: (base64Audio: string) => void,
    onMicLevel?: (level: number) => void
  ): Promise<void> {
    this.inputCtx = new AudioContext({ sampleRate: TARGET_INPUT_SAMPLE_RATE });
    this.outputCtx = new AudioContext({ sampleRate: TARGET_OUTPUT_SAMPLE_RATE });
    await Promise.all([
      this.inputCtx.resume().catch(() => {}),
      this.outputCtx.resume().catch(() => {}),
    ]);
    this.nextStartTime = this.outputCtx.currentTime;
    this.ensureOutputAnalyser();

    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        sampleRate: TARGET_INPUT_SAMPLE_RATE,
        echoCancellation: true,
        noiseSuppression: true,
      },
    });

    this.source = this.inputCtx.createMediaStreamSource(this.mediaStream);
    this.analyser = this.inputCtx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.78;
    this.inputFreqBuffer = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

    this.silentGain = this.inputCtx.createGain();
    this.silentGain.gain.value = 0;

    const emitMicLevel = () => {
      if (onMicLevel) {
        onMicLevel(this.getInputLevel());
      }
    };

    this.source.connect(this.analyser);

    // Prefer AudioWorklet for deterministic 16kHz 40ms PCM16 frames; fall back to ScriptProcessorNode
    if (
      typeof AudioWorkletNode !== "undefined" &&
      this.inputCtx.audioWorklet &&
      typeof this.inputCtx.audioWorklet.addModule === "function"
    ) {
      let blobUrl: string | null = null;
      try {
        const blob = new Blob([PCM_WORKLET_PROCESSOR_CODE], {
          type: "application/javascript",
        });
        blobUrl = URL.createObjectURL(blob);
        await this.inputCtx.audioWorklet.addModule(blobUrl);

        this.workletNode = new AudioWorkletNode(this.inputCtx, "shiftdesk-pcm-processor", {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
        });

        this.workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
          const frame = event.data;
          if (!frame || frame.length === 0) return;
          onPcmBase64(float32ToBase64Pcm16(frame));
          emitMicLevel();
        };

        this.analyser.connect(this.workletNode);
        this.workletNode.connect(this.silentGain);
        this.silentGain.connect(this.inputCtx.destination);
        return;
      } catch {
        // Fall through to ScriptProcessorNode fallback
        if (this.workletNode) {
          this.workletNode.disconnect();
          this.workletNode = null;
        }
      } finally {
        if (blobUrl) {
          URL.revokeObjectURL(blobUrl);
        }
      }
    }

    // Fallback ScriptProcessorNode path with explicit 16kHz resampling if browser ignores sampleRate
    const actualSampleRate = this.inputCtx.sampleRate;
    this.processor = this.inputCtx.createScriptProcessor(4096, 1, 1);
    this.analyser.connect(this.processor);
    this.processor.connect(this.silentGain);
    this.silentGain.connect(this.inputCtx.destination);

    let pendingSamples = new Float32Array(0);

    this.processor.onaudioprocess = (event) => {
      const channelData = event.inputBuffer.getChannelData(0);
      const resampled = resampleTo16kHz(channelData, actualSampleRate);

      const combined = new Float32Array(pendingSamples.length + resampled.length);
      combined.set(pendingSamples, 0);
      combined.set(resampled, pendingSamples.length);

      let offset = 0;
      while (offset + WORKLET_FRAME_SAMPLES <= combined.length) {
        const frame = combined.subarray(offset, offset + WORKLET_FRAME_SAMPLES);
        onPcmBase64(float32ToBase64Pcm16(frame));
        offset += WORKLET_FRAME_SAMPLES;
      }
      pendingSamples = combined.slice(offset);

      emitMicLevel();
    };
  }

  public enqueueOutputChunk(base64Pcm: string): void {
    if (!this.outputCtx) {
      this.outputCtx = new AudioContext({ sampleRate: TARGET_OUTPUT_SAMPLE_RATE });
      void this.outputCtx.resume().catch(() => {});
      this.nextStartTime = this.outputCtx.currentTime;
    }

    if (this.outputCtx.state === "suspended") {
      void this.outputCtx.resume().catch(() => {});
    }

    const destinationNode = this.ensureOutputAnalyser() ?? this.outputCtx.destination;

    const float32 = base64Pcm16ToFloat32(base64Pcm);
    if (float32.length === 0) return;

    const audioBuffer = this.outputCtx.createBuffer(1, float32.length, TARGET_OUTPUT_SAMPLE_RATE);
    audioBuffer.copyToChannel(float32, 0);

    const bufferSource = this.outputCtx.createBufferSource();
    bufferSource.buffer = audioBuffer;
    bufferSource.connect(destinationNode);

    const now = this.outputCtx.currentTime;
    if (this.nextStartTime < now) {
      this.nextStartTime = now + 0.02;
    }

    bufferSource.start(this.nextStartTime);
    this.nextStartTime += audioBuffer.duration;
    this.activeSources.add(bufferSource);

    bufferSource.onended = () => {
      this.activeSources.delete(bufferSource);
    };
  }

  public clearOutputQueue(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // ignore if already stopped
      }
    }
    this.activeSources.clear();
    this.smoothedOutputLevel = 0;
    this.bargeInCount += 1;
    if (this.outputCtx) {
      this.nextStartTime = this.outputCtx.currentTime;
    }
  }

  public stop(): void {
    this.clearOutputQueue();
    this.smoothedInputLevel = 0;
    this.smoothedOutputLevel = 0;

    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.processor) {
      this.processor.onaudioprocess = null;
      this.processor.disconnect();
      this.processor = null;
    }
    if (this.silentGain) {
      this.silentGain.disconnect();
      this.silentGain = null;
    }
    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }
    this.inputFreqBuffer = null;
    if (this.outputAnalyser) {
      this.outputAnalyser.disconnect();
      this.outputAnalyser = null;
    }
    this.outputFreqBuffer = null;
    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    if (this.inputCtx) {
      void this.inputCtx.close();
      this.inputCtx = null;
    }
    if (this.outputCtx) {
      void this.outputCtx.close();
      this.outputCtx = null;
    }
  }
}
