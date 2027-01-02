/**
 * Boot and frame timings for the title path, plus optional cut, fall, and retry samples.
 * Marks stay on the performance timeline. A dev overlay and `window.__canopy3dPerf`
 * report the same numbers. Title frames always sample for about five seconds after
 * the diorama starts. Cut, heavy-fall, and retry samples run when launch config
 * enables them.
 */

export type FrameSamplePhase = 'title' | 'cut' | 'fall' | 'retry';

export interface FramePhaseStats {
  p95Ms: number;
  count: number;
}

export interface CanopyPerfReport {
  engineMs?: number;
  titleMs?: number;
  dioramaMs?: number;
  jobMs?: number;
  frameP95Ms?: number;
  frameCount?: number;
  title?: FramePhaseStats;
  cut?: FramePhaseStats;
  fall?: FramePhaseStats;
  retry?: FramePhaseStats;
}

interface FrameWindow {
  phase: FrameSamplePhase;
  samples: number[];
  start: number;
  last: number;
  durationMs: number | null;
}

const TITLE_SAMPLE_MS = 5000;
const RETRY_SAMPLE_MS = 5000;

const stamps = new Map<string, number>();

let overlay: HTMLDivElement | null = null;
let extraPhasesEnabled = false;
const windows = new Map<FrameSamplePhase, FrameWindow>();

function report(): CanopyPerfReport {
  const w = window as Window & { __canopy3dPerf?: CanopyPerfReport };
  if (!w.__canopy3dPerf) w.__canopy3dPerf = {};
  return w.__canopy3dPerf;
}

function overlayText(lines: string[]): void {
  const dev = (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV === true;
  if (!dev) return;
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'canopy-boot-perf';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.cssText = [
      'position:fixed',
      'left:12px',
      'bottom:12px',
      'z-index:80',
      'pointer-events:none',
      'font:12px/1.45 ui-monospace,monospace',
      'color:#f4efe4',
      'background:rgba(20,24,18,0.72)',
      'padding:8px 10px',
      'border-radius:8px',
      'white-space:pre',
    ].join(';');
    document.body.appendChild(overlay);
  }
  overlay.textContent = lines.join('\n');
}

function publish(lines: string[]): void {
  console.info(`[canopy] ${lines.join(' · ')}`);
  overlayText(lines);
}

function phaseLine(label: string, stats: FramePhaseStats | undefined): string {
  if (!stats) return `${label} –`;
  return `${label} p95 ${stats.p95Ms} ms (n=${stats.count})`;
}

function publishFrameReport(): void {
  const perf = report();
  const lines = [
    `engine ${perf.engineMs ?? '–'} ms`,
    `title ${perf.titleMs ?? '–'} ms`,
    `diorama ${perf.dioramaMs ?? '–'} ms`,
    phaseLine(
      'title frame',
      perf.title ??
        (perf.frameP95Ms !== undefined && perf.frameCount !== undefined
          ? { p95Ms: perf.frameP95Ms, count: perf.frameCount }
          : undefined)
    ),
  ];
  if (extraPhasesEnabled) {
    lines.push(phaseLine('cut', perf.cut), phaseLine('fall', perf.fall), phaseLine('retry', perf.retry));
  }
  publish(lines);
}

export function markBoot(name: string): void {
  stamps.set(name, performance.now());
  performance.mark(name);
}

export function bootDelta(start: string, end: string): number {
  const a = stamps.get(start);
  const b = stamps.get(end);
  if (a === undefined || b === undefined) return 0;
  try {
    performance.measure(`${start}→${end}`, start, end);
  } catch {
    // Marks can already have been measured once.
  }
  return b - a;
}

export function noteEngineAndTitle(): void {
  const perf = report();
  perf.engineMs = Math.round(bootDelta('canopy:boot-start', 'canopy:engine-ready'));
  perf.titleMs = Math.round(bootDelta('canopy:engine-ready', 'canopy:title-painted'));
}

export function noteDiorama(): void {
  const perf = report();
  perf.dioramaMs = Math.round(bootDelta('canopy:diorama-start', 'canopy:diorama-end'));
  publish([
    `engine ${perf.engineMs ?? '–'} ms`,
    `title ${perf.titleMs ?? '–'} ms`,
    `diorama ${perf.dioramaMs} ms`,
  ]);
}

export function noteJobLoad(): void {
  const perf = report();
  perf.jobMs = Math.round(bootDelta('canopy:job-start', 'canopy:job-end'));
  console.info(`[canopy] job ${perf.jobMs} ms`);
}

/** Extra cut, fall, and retry windows. Title sampling stays on either way. */
export function setExtraFramePhasesEnabled(on: boolean): void {
  extraPhasesEnabled = on;
}

function defaultDuration(phase: FrameSamplePhase): number | null {
  if (phase === 'title') return TITLE_SAMPLE_MS;
  if (phase === 'retry') return RETRY_SAMPLE_MS;
  return null;
}

export function beginFrameSample(
  phase: FrameSamplePhase = 'title',
  durationMs: number | null = defaultDuration(phase)
): void {
  if (phase !== 'title' && !extraPhasesEnabled) return;
  windows.set(phase, {
    phase,
    samples: [],
    start: performance.now(),
    last: 0,
    durationMs,
  });
}

export function endFrameSample(phase: FrameSamplePhase): void {
  const win = windows.get(phase);
  if (!win) return;
  windows.delete(phase);
  finishWindow(win);
}

export function pushFrameSample(now: number): void {
  if (windows.size === 0) return;
  for (const win of [...windows.values()]) {
    if (win.last > 0) win.samples.push(now - win.last);
    win.last = now;
    if (win.durationMs !== null && now - win.start >= win.durationMs) {
      windows.delete(win.phase);
      finishWindow(win);
    }
  }
}

function finishWindow(win: FrameWindow): void {
  const stats: FramePhaseStats = {
    p95Ms: Math.round(percentile(win.samples, 0.95) * 10) / 10,
    count: win.samples.length,
  };
  const perf = report();
  perf[win.phase] = stats;
  if (win.phase === 'title') {
    perf.frameCount = stats.count;
    perf.frameP95Ms = stats.p95Ms;
  }
  publishFrameReport();
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}
