import type { DropZoneSpec } from '../types';

/**
 * Shared allowance for the aim preview and the scored landing.
 * A green fall path and a bullseye drop use the same length, width, and heading limits.
 */
export const DROP_ZONE_ALLOWANCE = {
  /** Fall midpoint may sit this fraction of zone length from the strip center. */
  length: 0.52,
  /** Fall midpoint may sit this fraction of zone width from the strip center. */
  width: 0.62,
  /** Fall heading may differ from the zone heading by this many radians. */
  angleRad: 0.45,
} as const;

/** Stem fraction used as the landing midpoint by both the preview and the score. */
const FALL_MIDPOINT = 0.52;

export type LandingKind = 'clean' | 'safe_miss' | 'property_hit';

export interface FallLandingMeasure {
  midX: number;
  midZ: number;
  /** Horizontal meters from the stem midpoint to the drop-zone center. */
  distanceM: number;
  localX: number;
  localZ: number;
  angleDiff: number;
  fits: boolean;
}

/** World point of the scored stem midpoint along a fall heading. */
export function fallMidpoint(
  treeX: number,
  treeZ: number,
  height: number,
  fallAngle: number
): { x: number; z: number } {
  return {
    x: treeX + Math.cos(fallAngle) * (height * FALL_MIDPOINT),
    z: treeZ + Math.sin(fallAngle) * (height * FALL_MIDPOINT),
  };
}

/** Where the scored stem midpoint sat relative to the drop-zone center. */
export function measureFallLanding(
  treeX: number,
  treeZ: number,
  height: number,
  fallAngle: number,
  zone: DropZoneSpec
): FallLandingMeasure {
  const mid = fallMidpoint(treeX, treeZ, height, fallAngle);
  const relX = mid.x - zone.x;
  const relZ = mid.z - zone.z;
  const cosA = Math.cos(-zone.angle);
  const sinA = Math.sin(-zone.angle);
  const localX = relX * cosA - relZ * sinA;
  const localZ = relX * sinA + relZ * cosA;
  const angleDiff = Math.abs(
    Math.atan2(Math.sin(fallAngle - zone.angle), Math.cos(fallAngle - zone.angle))
  );
  const fits =
    Math.abs(localX) < zone.length * DROP_ZONE_ALLOWANCE.length &&
    Math.abs(localZ) < zone.width * DROP_ZONE_ALLOWANCE.width &&
    angleDiff < DROP_ZONE_ALLOWANCE.angleRad;
  return {
    midX: mid.x,
    midZ: mid.z,
    distanceM: Math.hypot(relX, relZ),
    localX,
    localZ,
    angleDiff,
    fits,
  };
}

/** True when a fall along `fallAngle` sits inside the scored drop zone. */
export function fallFitsDropZone(
  treeX: number,
  treeZ: number,
  height: number,
  fallAngle: number,
  zone: DropZoneSpec
): boolean {
  return measureFallLanding(treeX, treeZ, height, fallAngle, zone).fits;
}

/** Property hits outrank a clean fit, so the three outcomes stay distinct. */
export function classifyLanding(fits: boolean, hitProperty: boolean): LandingKind {
  if (hitProperty) return 'property_hit';
  if (fits) return 'clean';
  return 'safe_miss';
}

export function landingKindLabel(kind: LandingKind): string {
  if (kind === 'clean') return 'Clean landing';
  if (kind === 'safe_miss') return 'Safe miss';
  return 'Property hit';
}

export function formatLandingDistance(distanceM: number): string {
  if (distanceM < 0.05) return 'on the drop-zone center';
  return `${distanceM.toFixed(1)} m from the drop-zone center`;
}

export function landingReadoutSentence(kind: LandingKind, distanceM: number): string {
  return `${landingKindLabel(kind)}. Stem sat ${formatLandingDistance(distanceM)}.`;
}
