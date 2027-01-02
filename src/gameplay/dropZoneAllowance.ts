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

/** True when a fall along `fallAngle` sits inside the scored drop zone. */
export function fallFitsDropZone(
  treeX: number,
  treeZ: number,
  height: number,
  fallAngle: number,
  zone: DropZoneSpec
): boolean {
  const midX = treeX + Math.cos(fallAngle) * (height * FALL_MIDPOINT);
  const midZ = treeZ + Math.sin(fallAngle) * (height * FALL_MIDPOINT);
  const relX = midX - zone.x;
  const relZ = midZ - zone.z;
  const cosA = Math.cos(-zone.angle);
  const sinA = Math.sin(-zone.angle);
  const localX = relX * cosA - relZ * sinA;
  const localZ = relX * sinA + relZ * cosA;
  const angleDiff = Math.abs(
    Math.atan2(Math.sin(fallAngle - zone.angle), Math.cos(fallAngle - zone.angle))
  );
  return (
    Math.abs(localX) < zone.length * DROP_ZONE_ALLOWANCE.length &&
    Math.abs(localZ) < zone.width * DROP_ZONE_ALLOWANCE.width &&
    angleDiff < DROP_ZONE_ALLOWANCE.angleRad
  );
}
