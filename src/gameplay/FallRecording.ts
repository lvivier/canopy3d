import * as THREE from 'three';
import type { TreeFellStage, TreeRuntime } from '../types';
import { syncTrunkCutVisuals } from '../graphics/TreeGenerator';

export interface FallVec3 {
  x: number;
  y: number;
  z: number;
}

export interface FallQuat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface FallBranchSnapshot {
  id: string;
  pruned: boolean;
  cutProgress: number;
  meshVisible: boolean;
  collarVisible: boolean;
  colliderVisible: boolean;
  hazardVisible: boolean;
}

export interface FallSegmentSnapshot {
  index: number;
  detached: boolean;
  parentName: string | null;
  position: FallVec3;
  quaternion: FallQuat;
  scale: FallVec3;
  topCapVisible: boolean;
  bottomCapVisible: boolean;
}

export interface FallTreeSnapshot {
  treeId: string;
  stage: TreeFellStage;
  fallAngle: number;
  fallVelocity: number;
  actualFallDirection: number;
  fallBounce: number;
  fallHold: number;
  fallReleased: boolean;
  fallImpacted: boolean;
  fallBounceTime: number;
  fallTwist: number;
  landedFallAngle: number;
  hingeIntegrity: number;
  completed: boolean;
  currentHeight: number;
  hingeReleaseAngle: number | null;
  hingePoint: FallVec3 | null;
  fallPose: FallVec3 | null;
  pivotPosition: FallVec3;
  pivotQuaternion: FallQuat;
  collarOpen: number;
  strapVisible: boolean;
  notchVisible: boolean;
  backCutVisible: boolean;
  branches: FallBranchSnapshot[];
  segments: FallSegmentSnapshot[];
  stubIds: string[];
  buckRingVisible: boolean[];
}

export interface FallPoseSample {
  /** Seconds of fall motion since the stem started tipping. */
  t: number;
  stage: TreeFellStage;
  fallAngle: number;
  fallVelocity: number;
  actualFallDirection: number;
  fallReleased: boolean;
  fallImpacted: boolean;
  fallHold: number;
  fallBounce: number;
  fallBounceTime: number;
  fallTwist: number;
  hingeReleaseAngle: number | null;
  pivotPosition: FallVec3;
  pivotQuaternion: FallQuat;
  segmentQuaternions: FallQuat[];
  collarOpen: number;
  strapVisible: boolean;
  brokenBranchIds: string[];
}

export interface FallRecording {
  treeId: string;
  severedHinge: boolean;
  currentHeight: number;
  start: FallTreeSnapshot;
  samples: FallPoseSample[];
  impactIndex: number;
}

function vec3(v: THREE.Vector3): FallVec3 {
  return { x: v.x, y: v.y, z: v.z };
}

function quat(q: THREE.Quaternion): FallQuat {
  return { x: q.x, y: q.y, z: q.z, w: q.w };
}

function applyVec3(target: THREE.Vector3, v: FallVec3): void {
  target.set(v.x, v.y, v.z);
}

function applyQuat(target: THREE.Quaternion, q: FallQuat): void {
  target.set(q.x, q.y, q.z, q.w);
}

function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

function lerpVec3(a: FallVec3, b: FallVec3, u: number): FallVec3 {
  return { x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), z: lerp(a.z, b.z, u) };
}

function slerpQuat(a: FallQuat, b: FallQuat, u: number): FallQuat {
  const qa = new THREE.Quaternion(a.x, a.y, a.z, a.w);
  const qb = new THREE.Quaternion(b.x, b.y, b.z, b.w);
  qa.slerp(qb, u);
  return quat(qa);
}

function stubIdsOnTree(tree: TreeRuntime): string[] {
  const ids: string[] = [];
  tree.rootGroup.traverse((obj) => {
    if (obj.name.startsWith('stub-')) ids.push(obj.name.slice(5));
  });
  return ids;
}

export function captureTreeSnapshot(tree: TreeRuntime): FallTreeSnapshot {
  const strap = tree.stumpGroup.userData.hingeStrap as THREE.Mesh | undefined;
  const hingePoint = tree.trunkPivot.userData.hingePoint as THREE.Vector3 | undefined;
  const fallPose =
    typeof tree.trunkPivot.userData.fallPoseY === 'number'
      ? {
          x: tree.trunkPivot.userData.fallPoseX as number,
          y: tree.trunkPivot.userData.fallPoseY as number,
          z: tree.trunkPivot.userData.fallPoseZ as number,
        }
      : null;
  return {
    treeId: tree.spec.id,
    stage: tree.stage,
    fallAngle: tree.fallAngle,
    fallVelocity: tree.fallVelocity,
    actualFallDirection: tree.actualFallDirection,
    fallBounce: tree.fallBounce,
    fallHold: tree.fallHold,
    fallReleased: tree.fallReleased,
    fallImpacted: tree.fallImpacted,
    fallBounceTime: tree.fallBounceTime,
    fallTwist: tree.fallTwist,
    landedFallAngle: tree.landedFallAngle,
    hingeIntegrity: tree.hingeIntegrity,
    completed: tree.completed,
    currentHeight: tree.currentHeight,
    hingeReleaseAngle:
      typeof tree.trunkPivot.userData.hingeReleaseAngle === 'number'
        ? (tree.trunkPivot.userData.hingeReleaseAngle as number)
        : null,
    hingePoint: hingePoint ? vec3(hingePoint) : null,
    fallPose,
    pivotPosition: vec3(tree.trunkPivot.position),
    pivotQuaternion: quat(tree.trunkPivot.quaternion),
    collarOpen: tree.collarCutUniforms.uCollarOpen.value,
    strapVisible: strap?.visible === true,
    notchVisible: tree.notchCutoutGroup.visible,
    backCutVisible: tree.backCutGroup.visible,
    branches: tree.branches.map((b) => ({
      id: b.id,
      pruned: b.pruned,
      cutProgress: b.cutProgress,
      meshVisible: b.meshGroup.visible,
      collarVisible: b.collarRing.visible,
      colliderVisible: b.colliderMesh.visible,
      hazardVisible: b.hazardFlag?.visible === true,
    })),
    segments: tree.segments.map((seg) => ({
      index: seg.index,
      detached: seg.detached,
      parentName: seg.group.parent?.name ?? null,
      position: vec3(seg.group.position),
      quaternion: quat(seg.group.quaternion),
      scale: { x: seg.group.scale.x, y: seg.group.scale.y, z: seg.group.scale.z },
      topCapVisible: seg.topCap.visible,
      bottomCapVisible: seg.bottomCap.visible,
    })),
    stubIds: stubIdsOnTree(tree),
    buckRingVisible: tree.buckRings.map((r) => r.ringMesh.visible),
  };
}

export function captureFallSample(
  tree: TreeRuntime,
  t: number,
  brokenBranchIds: string[]
): FallPoseSample {
  const strap = tree.stumpGroup.userData.hingeStrap as THREE.Mesh | undefined;
  return {
    t,
    stage: tree.stage,
    fallAngle: tree.fallAngle,
    fallVelocity: tree.fallVelocity,
    actualFallDirection: tree.actualFallDirection,
    fallReleased: tree.fallReleased,
    fallImpacted: tree.fallImpacted,
    fallHold: tree.fallHold,
    fallBounce: tree.fallBounce,
    fallBounceTime: tree.fallBounceTime,
    fallTwist: tree.fallTwist,
    hingeReleaseAngle:
      typeof tree.trunkPivot.userData.hingeReleaseAngle === 'number'
        ? (tree.trunkPivot.userData.hingeReleaseAngle as number)
        : null,
    pivotPosition: vec3(tree.trunkPivot.position),
    pivotQuaternion: quat(tree.trunkPivot.quaternion),
    segmentQuaternions: tree.segments.map((seg) => quat(seg.group.quaternion)),
    collarOpen: tree.collarCutUniforms.uCollarOpen.value,
    strapVisible: strap?.visible === true,
    brokenBranchIds: [...brokenBranchIds],
  };
}

export function interpolateFallSample(a: FallPoseSample, b: FallPoseSample, u: number): FallPoseSample {
  const clamped = THREE.MathUtils.clamp(u, 0, 1);
  const pick = clamped < 1 ? a : b;
  return {
    t: lerp(a.t, b.t, clamped),
    stage: pick.stage,
    fallAngle: lerp(a.fallAngle, b.fallAngle, clamped),
    fallVelocity: lerp(a.fallVelocity, b.fallVelocity, clamped),
    actualFallDirection: lerpAngle(a.actualFallDirection, b.actualFallDirection, clamped),
    fallReleased: pick.fallReleased,
    fallImpacted: pick.fallImpacted,
    fallHold: lerp(a.fallHold, b.fallHold, clamped),
    fallBounce: lerp(a.fallBounce, b.fallBounce, clamped),
    fallBounceTime: lerp(a.fallBounceTime, b.fallBounceTime, clamped),
    fallTwist: lerp(a.fallTwist, b.fallTwist, clamped),
    hingeReleaseAngle: pick.hingeReleaseAngle,
    pivotPosition: lerpVec3(a.pivotPosition, b.pivotPosition, clamped),
    pivotQuaternion: slerpQuat(a.pivotQuaternion, b.pivotQuaternion, clamped),
    segmentQuaternions: a.segmentQuaternions.map((qa, i) =>
      slerpQuat(qa, b.segmentQuaternions[i] ?? qa, clamped)
    ),
    collarOpen: pick.collarOpen,
    strapVisible: pick.strapVisible,
    brokenBranchIds: pick.brokenBranchIds,
  };
}

function lerpAngle(a: number, b: number, u: number): number {
  let delta = b - a;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return a + delta * u;
}

export function sampleFallRecording(recording: FallRecording, t: number): FallPoseSample {
  const samples = recording.samples;
  if (samples.length === 0) {
    throw new Error('Fall recording has no samples');
  }
  if (t <= samples[0].t) return samples[0];
  const last = samples[samples.length - 1];
  if (t >= last.t) return last;
  let i = 1;
  while (i < samples.length && samples[i].t < t) i++;
  const a = samples[i - 1];
  const b = samples[i];
  const span = Math.max(1e-6, b.t - a.t);
  return interpolateFallSample(a, b, (t - a.t) / span);
}

export function applyFallSample(tree: TreeRuntime, sample: FallPoseSample): void {
  tree.stage = sample.stage === 'fallen' ? 'fallen' : 'falling';
  tree.fallAngle = sample.fallAngle;
  tree.fallVelocity = sample.fallVelocity;
  tree.actualFallDirection = sample.actualFallDirection;
  tree.fallReleased = sample.fallReleased;
  tree.fallImpacted = sample.fallImpacted;
  tree.fallHold = sample.fallHold;
  tree.fallBounce = sample.fallBounce;
  tree.fallBounceTime = sample.fallBounceTime;
  tree.fallTwist = sample.fallTwist;
  if (sample.hingeReleaseAngle !== null) {
    tree.trunkPivot.userData.hingeReleaseAngle = sample.hingeReleaseAngle;
  }
  applyVec3(tree.trunkPivot.position, sample.pivotPosition);
  applyQuat(tree.trunkPivot.quaternion, sample.pivotQuaternion);
  tree.trunkPivot.userData.fallPoseX = sample.pivotPosition.x;
  tree.trunkPivot.userData.fallPoseY = sample.pivotPosition.y;
  tree.trunkPivot.userData.fallPoseZ = sample.pivotPosition.z;
  for (let i = 0; i < tree.segments.length; i++) {
    const q = sample.segmentQuaternions[i];
    if (!q || tree.segments[i].detached) continue;
    applyQuat(tree.segments[i].group.quaternion, q);
  }
  const strap = tree.stumpGroup.userData.hingeStrap as THREE.Mesh | undefined;
  if (strap) strap.visible = sample.strapVisible;
  tree.notchCutoutGroup.visible = tree.notchDepth > 0.015;
  tree.backCutGroup.visible = tree.backCutDepth > 0.015;
  syncTrunkCutVisuals(tree);
  tree.collarCutUniforms.uCollarOpen.value = sample.collarOpen;
}

export function restoreTreeSnapshot(
  tree: TreeRuntime,
  snapshot: FallTreeSnapshot,
  scene: THREE.Scene
): void {
  tree.stage = snapshot.stage;
  tree.fallAngle = snapshot.fallAngle;
  tree.fallVelocity = snapshot.fallVelocity;
  tree.actualFallDirection = snapshot.actualFallDirection;
  tree.fallBounce = snapshot.fallBounce;
  tree.fallHold = snapshot.fallHold;
  tree.fallReleased = snapshot.fallReleased;
  tree.fallImpacted = snapshot.fallImpacted;
  tree.fallBounceTime = snapshot.fallBounceTime;
  tree.fallTwist = snapshot.fallTwist;
  tree.landedFallAngle = snapshot.landedFallAngle;
  tree.hingeIntegrity = snapshot.hingeIntegrity;
  tree.completed = snapshot.completed;
  tree.currentHeight = snapshot.currentHeight;
  if (snapshot.hingeReleaseAngle !== null) {
    tree.trunkPivot.userData.hingeReleaseAngle = snapshot.hingeReleaseAngle;
  }
  if (snapshot.hingePoint) {
    const stored = tree.trunkPivot.userData.hingePoint as THREE.Vector3 | undefined;
    if (stored) applyVec3(stored, snapshot.hingePoint);
    else tree.trunkPivot.userData.hingePoint = new THREE.Vector3(
      snapshot.hingePoint.x,
      snapshot.hingePoint.y,
      snapshot.hingePoint.z
    );
  }
  if (snapshot.fallPose) {
    tree.trunkPivot.userData.fallPoseX = snapshot.fallPose.x;
    tree.trunkPivot.userData.fallPoseY = snapshot.fallPose.y;
    tree.trunkPivot.userData.fallPoseZ = snapshot.fallPose.z;
  }
  applyVec3(tree.trunkPivot.position, snapshot.pivotPosition);
  applyQuat(tree.trunkPivot.quaternion, snapshot.pivotQuaternion);

  const branchById = new Map(snapshot.branches.map((b) => [b.id, b]));
  for (const branch of tree.branches) {
    const saved = branchById.get(branch.id);
    if (!saved) continue;
    branch.pruned = saved.pruned;
    branch.cutProgress = saved.cutProgress;
    branch.meshGroup.visible = saved.meshVisible;
    branch.collarRing.visible = saved.collarVisible;
    branch.colliderMesh.visible = saved.colliderVisible;
    if (branch.hazardFlag) branch.hazardFlag.visible = saved.hazardVisible;
  }

  const stubKeep = new Set(snapshot.stubIds);
  tree.rootGroup.traverse((obj) => {
    if (!obj.name.startsWith('stub-')) return;
    obj.visible = stubKeep.has(obj.name.slice(5));
  });

  for (const saved of snapshot.segments) {
    const seg = tree.segments[saved.index];
    if (!seg) continue;
    seg.detached = saved.detached;
    seg.topCap.visible = saved.topCapVisible;
    seg.bottomCap.visible = saved.bottomCapVisible;
    if (saved.detached) {
      if (seg.group.parent !== scene) {
        seg.group.parent?.remove(seg.group);
        scene.add(seg.group);
      }
    } else if (seg.group.parent !== tree.trunkPivot) {
      seg.group.parent?.remove(seg.group);
      tree.trunkPivot.add(seg.group);
    }
    applyVec3(seg.group.position, saved.position);
    applyQuat(seg.group.quaternion, saved.quaternion);
    seg.group.scale.set(saved.scale.x, saved.scale.y, saved.scale.z);
  }

  for (let i = 0; i < tree.buckRings.length; i++) {
    tree.buckRings[i].ringMesh.visible = snapshot.buckRingVisible[i] === true;
  }

  const strap = tree.stumpGroup.userData.hingeStrap as THREE.Mesh | undefined;
  if (strap) strap.visible = snapshot.strapVisible;
  tree.notchCutoutGroup.visible = snapshot.notchVisible;
  tree.backCutGroup.visible = snapshot.backCutVisible;
  syncTrunkCutVisuals(tree);
  tree.collarCutUniforms.uCollarOpen.value = snapshot.collarOpen;
}

/** Put the stem back in the pose it held when the recorded fall began. */
export function prepareTreeForRecordedFall(tree: TreeRuntime, recording: FallRecording): void {
  const start = recording.start;
  tree.stage = 'falling';
  tree.hingeIntegrity = start.hingeIntegrity;
  tree.currentHeight = start.currentHeight;
  tree.fallReleased = false;
  tree.fallImpacted = false;
  tree.completed = false;

  const startBranches = new Map(start.branches.map((b) => [b.id, b]));
  for (const branch of tree.branches) {
    const saved = startBranches.get(branch.id);
    if (!saved) continue;
    branch.pruned = saved.pruned;
    branch.cutProgress = saved.cutProgress;
    branch.meshGroup.visible = saved.meshVisible;
    branch.collarRing.visible = saved.collarVisible;
    branch.colliderMesh.visible = saved.colliderVisible;
    if (branch.hazardFlag) branch.hazardFlag.visible = saved.hazardVisible;
  }
  const stubKeep = new Set(start.stubIds);
  tree.rootGroup.traverse((obj) => {
    if (!obj.name.startsWith('stub-')) return;
    obj.visible = stubKeep.has(obj.name.slice(5));
  });

  for (const saved of start.segments) {
    const seg = tree.segments[saved.index];
    if (!seg) continue;
    if (saved.detached) continue;
    seg.detached = false;
    if (seg.group.parent !== tree.trunkPivot) {
      seg.group.parent?.remove(seg.group);
      tree.trunkPivot.add(seg.group);
    }
    applyVec3(seg.group.position, saved.position);
    applyQuat(seg.group.quaternion, saved.quaternion);
    seg.group.scale.set(saved.scale.x, saved.scale.y, saved.scale.z);
    seg.topCap.visible = saved.topCapVisible;
    seg.bottomCap.visible = saved.bottomCapVisible;
  }

  for (const ring of tree.buckRings) ring.ringMesh.visible = false;
  if (recording.samples[0]) applyFallSample(tree, recording.samples[0]);
}

export function hideBrokenBranches(tree: TreeRuntime, brokenBranchIds: string[]): void {
  if (brokenBranchIds.length === 0) return;
  const broken = new Set(brokenBranchIds);
  for (const branch of tree.branches) {
    if (!broken.has(branch.id)) continue;
    branch.pruned = true;
    branch.meshGroup.visible = false;
    branch.collarRing.visible = false;
    branch.colliderMesh.visible = false;
    if (branch.hazardFlag) branch.hazardFlag.visible = false;
    const stub = tree.rootGroup.getObjectByName(`stub-${branch.id}`);
    if (stub) stub.visible = true;
  }
}
