/**
 * Boot and frame timings for the title path.
 * Marks stay on the performance timeline. A dev overlay and `window.__canopy3dPerf`
 * report the same numbers.
 */

export interface CanopyPerfReport {
  engineMs?: number;
  titleMs?: number;
  dioramaMs?: number;
  jobMs?: number;
  frameP95Ms?: number;
  frameCount?: number;
}

const stamps = new Map<string, number>();

let overlay: HTMLDivElement | null = null;
let frameSamples: number[] | null = null;
let frameSampleStart = 0;
let frameSampleLast = 0;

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

export function beginFrameSample(): void {
  frameSamples = [];
  frameSampleStart = performance.now();
  frameSampleLast = 0;
}

export function pushFrameSample(now: number): void {
  if (!frameSamples) return;
  if (frameSampleLast > 0) frameSamples.push(now - frameSampleLast);
  frameSampleLast = now;
  if (now - frameSampleStart < 5000) return;
  const samples = frameSamples;
  frameSamples = null;
  const perf = report();
  perf.frameCount = samples.length;
  perf.frameP95Ms = Math.round(percentile(samples, 0.95) * 10) / 10;
  publish([
    `engine ${perf.engineMs ?? '–'} ms`,
    `title ${perf.titleMs ?? '–'} ms`,
    `diorama ${perf.dioramaMs ?? '–'} ms`,
    `frame p95 ${perf.frameP95Ms} ms (n=${perf.frameCount})`,
  ]);
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}
