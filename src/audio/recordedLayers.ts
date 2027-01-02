/**
 * Recorded chainsaw and fall layers that sit under the responsive synth.
 * Buffers load after AudioContext init. Missing files leave the synth alone.
 */

export interface RecordedLayerBuffers {
  chainsawStart: AudioBuffer;
  chainsawIdle: AudioBuffer;
  chainsawLoad: AudioBuffer;
  fallCreak: AudioBuffer;
  fallRush: AudioBuffer;
  fallCrash: AudioBuffer;
}

const RECORDED_FILES: Record<keyof RecordedLayerBuffers, string> = {
  chainsawStart: 'chainsaw-start.mp3',
  chainsawIdle: 'chainsaw-idle.mp3',
  chainsawLoad: 'chainsaw-load.mp3',
  fallCreak: 'fall-creak.mp3',
  fallRush: 'fall-rush.mp3',
  fallCrash: 'fall-crash.mp3',
};

function assetUrl(file: string): string {
  const baseRaw =
    (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
  const basePrefix = baseRaw.endsWith('/') ? baseRaw : `${baseRaw}/`;
  return `${basePrefix}assets/audio/${file}`;
}

export async function loadRecordedLayerBuffers(
  ctx: AudioContext
): Promise<RecordedLayerBuffers | null> {
  try {
    const entries = await Promise.all(
      (Object.keys(RECORDED_FILES) as (keyof RecordedLayerBuffers)[]).map(async (key) => {
        const response = await fetch(assetUrl(RECORDED_FILES[key]));
        if (!response.ok) {
          throw new Error(`HTTP ${response.status} for ${RECORDED_FILES[key]}`);
        }
        const bytes = await response.arrayBuffer();
        const buffer = await ctx.decodeAudioData(bytes.slice(0));
        return [key, buffer] as const;
      })
    );
    return Object.fromEntries(entries) as unknown as RecordedLayerBuffers;
  } catch {
    return null;
  }
}

interface LoopVoice {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

export class RecordedLayers {
  private buffers: RecordedLayerBuffers | null = null;
  private idle: LoopVoice | null = null;
  private load: LoopVoice | null = null;
  private rush: LoopVoice | null = null;
  private startSrc: AudioBufferSourceNode | null = null;
  private creakSrc: AudioBufferSourceNode | null = null;
  private crashSrc: AudioBufferSourceNode | null = null;
  private startGain: GainNode | null = null;
  private creakGain: GainNode | null = null;
  private crashGain: GainNode | null = null;

  public get ready(): boolean {
    return this.buffers !== null;
  }

  public setBuffers(buffers: RecordedLayerBuffers | null): void {
    this.buffers = buffers;
  }

  public playChainsawStart(ctx: AudioContext, dest: AudioNode): void {
    if (!this.buffers) return;
    this.stopStart(ctx);
    const src = ctx.createBufferSource();
    src.buffer = this.buffers.chainsawStart;
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.02);
    src.connect(gain);
    gain.connect(dest);
    src.start(now);
    this.startSrc = src;
    this.startGain = gain;
    src.onended = () => {
      if (this.startSrc === src) {
        this.startSrc = null;
        this.startGain = null;
      }
    };
  }

  public setIdleActive(ctx: AudioContext, dest: AudioNode, active: boolean, level: number): void {
    if (!this.buffers) return;
    if (active) {
      this.idle = this.ensureLoop(ctx, dest, this.idle, this.buffers.chainsawIdle);
      this.idle.gain.gain.setTargetAtTime(Math.max(0.0001, level), ctx.currentTime, 0.06);
    } else if (this.idle) {
      this.idle.gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.05);
    }
  }

  public setLoadActive(
    ctx: AudioContext,
    dest: AudioNode,
    active: boolean,
    level: number,
    playbackRate: number
  ): void {
    if (!this.buffers) return;
    if (active) {
      this.load = this.ensureLoop(ctx, dest, this.load, this.buffers.chainsawLoad);
      this.load.src.playbackRate.setTargetAtTime(playbackRate, ctx.currentTime, 0.05);
      this.load.gain.gain.setTargetAtTime(Math.max(0.0001, level), ctx.currentTime, 0.04);
    } else if (this.load) {
      this.load.gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.04);
    }
  }

  public startFall(
    ctx: AudioContext,
    dest: AudioNode,
    weight: number,
    timing: number,
    sizeScale: number
  ): void {
    if (!this.buffers) return;
    this.stopFall(ctx);
    const now = ctx.currentTime;
    const creak = ctx.createBufferSource();
    creak.buffer = this.buffers.fallCreak;
    creak.playbackRate.value = Math.max(0.72, Math.min(1.18, 1 / timing));
    const creakGain = ctx.createGain();
    creakGain.gain.setValueAtTime(0.0001, now);
    creakGain.gain.linearRampToValueAtTime(Math.min(0.34, 0.18 * weight), now + 0.04);
    creak.connect(creakGain);
    creakGain.connect(dest);
    creak.start(now);
    this.creakSrc = creak;
    this.creakGain = creakGain;

    this.rush = this.ensureLoop(ctx, dest, this.rush, this.buffers.fallRush);
    this.rush.src.playbackRate.setValueAtTime(Math.max(0.78, Math.min(1.2, sizeScale)), now);
    this.rush.gain.gain.setValueAtTime(0.0001, now);
  }

  public updateFallRush(ctx: AudioContext, rushEnergy: number, sizeScale: number): void {
    if (!this.rush) return;
    const level = Math.min(0.3, rushEnergy * 0.22 * sizeScale);
    this.rush.gain.gain.setTargetAtTime(Math.max(0.0001, level), ctx.currentTime, 0.04);
  }

  public playCrash(
    ctx: AudioContext,
    dest: AudioNode,
    weight: number,
    timing: number
  ): void {
    if (!this.buffers) return;
    this.stopFall(ctx);
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.buffers.fallCrash;
    src.playbackRate.value = Math.max(0.7, Math.min(1.15, 1 / timing));
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.min(0.55, 0.28 * weight), now);
    src.connect(gain);
    gain.connect(dest);
    src.start(now);
    this.crashSrc = src;
    this.crashGain = gain;
    src.onended = () => {
      if (this.crashSrc === src) {
        this.crashSrc = null;
        this.crashGain = null;
      }
    };
  }

  public stopFall(ctx: AudioContext): void {
    const now = ctx.currentTime;
    this.stopOneShot(now, this.creakSrc, this.creakGain);
    this.creakSrc = null;
    this.creakGain = null;
    if (this.rush) {
      this.rush.gain.gain.setTargetAtTime(0.0001, now, 0.03);
    }
  }

  public stopChainsaw(ctx: AudioContext): void {
    this.stopStart(ctx);
    this.setIdleActive(ctx, ctx.destination, false, 0);
    this.setLoadActive(ctx, ctx.destination, false, 0, 1);
  }

  public dispose(ctx: AudioContext | null): void {
    if (!ctx) return;
    this.stopStart(ctx);
    this.stopFall(ctx);
    this.stopLoop(this.idle);
    this.stopLoop(this.load);
    this.stopLoop(this.rush);
    this.idle = null;
    this.load = null;
    this.rush = null;
    this.stopOneShot(ctx.currentTime, this.crashSrc, this.crashGain);
    this.crashSrc = null;
    this.crashGain = null;
  }

  private ensureLoop(
    ctx: AudioContext,
    dest: AudioNode,
    current: LoopVoice | null,
    buffer: AudioBuffer
  ): LoopVoice {
    if (current) return current;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    src.connect(gain);
    gain.connect(dest);
    src.start();
    return { src, gain };
  }

  private stopStart(ctx: AudioContext): void {
    this.stopOneShot(ctx.currentTime, this.startSrc, this.startGain);
    this.startSrc = null;
    this.startGain = null;
  }

  private stopOneShot(
    now: number,
    src: AudioBufferSourceNode | null,
    gain: GainNode | null
  ): void {
    if (gain) {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0.0001, now, 0.03);
    }
    if (src) {
      try {
        src.stop(now + 0.08);
      } catch {
        // already stopped
      }
    }
  }

  private stopLoop(voice: LoopVoice | null): void {
    if (!voice) return;
    try {
      voice.src.stop();
    } catch {
      // already stopped
    }
  }
}
