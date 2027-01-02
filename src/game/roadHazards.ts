import { ROUTE_STOPS } from './types';
import { ROAD_HALF_WIDTH, hash1D, roadCenterX } from './worldMath';

export type PotholeVariant = 'shallow' | 'deep' | 'wide';

export interface MudPatchZone {
  id: string;
  chunkIdx: number;
  x: number;
  z: number;
  rx: number; // lateral half-width (meters)
  rz: number; // longitudinal half-length (meters)
  slipperiness: number; // 0.55..0.95
  rotY: number;
}

export interface MudSample {
  inMud: boolean;
  slipperiness: number;
  intensity: number; // 0..1 smoothly blended toward center of patch
}

const HAZARD_CHUNK_LEN = 120;

function isNearStopOrStart(z: number, pad = 28): boolean {
  if (Math.abs(z) < 55) return true;
  for (const s of ROUTE_STOPS) {
    if (Math.abs(s.z - z) < pad) return true;
  }
  return false;
}

/**
 * Deterministic mud patch zones placed along the kacha village road.
 * Shared identically by RuralWorldManager (wet mud decals) and engine physics (slip & mud spray).
 */
export function getMudPatchesForChunk(chunkIdx: number): MudPatchZone[] {
  if (chunkIdx < 0) return [];
  const patches: MudPatchZone[] = [];
  const zStart = chunkIdx * HAZARD_CHUNK_LEN;
  const count = 2 + (hash1D(chunkIdx * 43.1 + 7.2) > 0.52 ? 1 : 0);

  for (let i = 0; i < count; i++) {
    const r1 = hash1D(chunkIdx * 37.9 + i * 19.7 + 3.1);
    const r2 = hash1D(chunkIdx * 51.3 + i * 11.1 + 8.4);
    const r3 = hash1D(chunkIdx * 17.5 + i * 29.3 + 5.7);

    const z = zStart + 18 + r1 * (HAZARD_CHUNK_LEN - 36);
    if (isNearStopOrStart(z, 26)) continue;

    const lateralOffset = (r2 - 0.5) * (ROAD_HALF_WIDTH * 1.15);
    const rx = 1.65 + r3 * 1.15;
    const rz = 4.2 + r1 * 3.1;
    patches.push({
      id: `mud_${chunkIdx}_${i}`,
      chunkIdx,
      x: roadCenterX(z) + lateralOffset,
      z,
      rx,
      rz,
      slipperiness: 0.58 + r3 * 0.37,
      rotY: (r2 - 0.5) * 0.24,
    });
  }
  return patches;
}

/** Fast O(1) deterministic check whether a wheel world coordinate sits inside a mud patch. */
export function sampleMudAt(x: number, z: number): MudSample {
  const chunkIdx = Math.floor(z / HAZARD_CHUNK_LEN);
  let maxIntensity = 0;
  let maxSlip = 0;

  for (let c = Math.max(0, chunkIdx - 1); c <= chunkIdx + 1; c++) {
    const patches = getMudPatchesForChunk(c);
    for (const p of patches) {
      const dx = x - p.x;
      const dz = z - p.z;
      if (Math.abs(dx) > p.rx + 0.4 || Math.abs(dz) > p.rz + 0.4) continue;
      const nx = dx / p.rx;
      const nz = dz / p.rz;
      const distSq = nx * nx + nz * nz;
      if (distSq < 1) {
        const intensity = 1 - distSq;
        if (intensity > maxIntensity) {
          maxIntensity = intensity;
          maxSlip = p.slipperiness;
        }
      }
    }
  }

  return {
    inMud: maxIntensity > 0.04,
    slipperiness: maxSlip,
    intensity: maxIntensity,
  };
}

export function classifyPothole(depth: number, roughness: number): PotholeVariant | null {
  if (roughness < 0.16 && Math.abs(depth) < 0.08) return null;
  if (Math.abs(depth) >= 0.2 || roughness >= 0.62) return 'deep';
  if (roughness >= 0.36) return 'wide';
  return 'shallow';
}
