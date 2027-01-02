/**
 * Deterministic rural Bangladesh terrain, winding kacha road, and pothole math.
 * Shared identically by mesh builders and 4-wheel suspension physics.
 */

export const ROAD_HALF_WIDTH = 5.4;
export const SHOULDER_WIDTH = 2.8;

export function hash2D(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function hash1D(n: number): number {
  const s = Math.sin(n * 91.3458 + 17.13) * 47453.5453;
  return s - Math.floor(s);
}

/** Smooth winding horizontal centerline X(z) of the rural kacha road. */
export function roadCenterX(z: number): number {
  return (
    Math.sin(z * 0.00145) * 42 +
    Math.sin(z * 0.0038 + 1.2) * 18 +
    Math.cos(z * 0.00072 - 0.5) * 28
  );
}

/** First derivative dX/dZ of road centerline. */
export function roadSlopeX(z: number): number {
  return (
    Math.cos(z * 0.00145) * 42 * 0.00145 +
    Math.cos(z * 0.0038 + 1.2) * 18 * 0.0038 -
    Math.sin(z * 0.00072 - 0.5) * 28 * 0.00072
  );
}

/** Road forward heading angle (rotation around Y, 0 faces +Z). */
export function roadHeadingAt(z: number): number {
  return Math.atan2(roadSlopeX(z), 1);
}

/** Gentle base rolling height along the road centerline. */
export function roadBaseHeight(z: number): number {
  return (
    Math.sin(z * 0.0018) * 1.45 +
    Math.cos(z * 0.0046 + 0.8) * 0.65 +
    Math.sin(z * 0.011) * 0.22
  );
}

export interface PotholeSample {
  depth: number; // negative = dip, positive = tiny ridge
  roughness: number; // 0..1 bump severity
  variant?: 'shallow' | 'deep' | 'wide';
}

/** Deterministic broken kacha road pothole & rut profile (shallow, deep, and wide variants). */
export function potholeAt(x: number, z: number): PotholeSample {
  const cx = roadCenterX(z);
  const lx = x - cx;
  if (Math.abs(lx) > ROAD_HALF_WIDTH + 0.8) {
    return { depth: 0, roughness: 0 };
  }

  // Keep starting pad near Dhaka relatively calm for smooth onboarding
  const startEase = Math.min(1, Math.max(0, (Math.abs(z) - 25) / 60));

  // Dual tire ruts along the road
  const leftRut = Math.exp(-Math.pow((lx + 1.45) / 0.72, 2));
  const rightRut = Math.exp(-Math.pow((lx - 1.45) / 0.72, 2));
  const rutDepth = -(leftRut + rightRut) * (0.045 + 0.03 * Math.sin(z * 0.08));

  // Periodic uneven washboard/kacha corrugations
  const wash = Math.sin(z * 0.24 + lx * 0.6) * 0.035;

  // Deterministic potholes in grid cells along the road with shallow / deep / wide varieties
  const cellZ = Math.floor(z / 11.5);
  const cellX = lx < -0.2 ? -1 : lx > 0.2 ? 1 : 0;
  const rng = hash2D(cellX * 3.7 + 11.2, cellZ * 5.3);
  let holeDepth = 0;
  let roughness = 0;
  let variant: 'shallow' | 'deep' | 'wide' | undefined;

  if (rng > 0.56) {
    const typeRoll = hash1D(cellZ * 29.7 + cellX * 4.1);
    const holeZ = (cellZ + 0.2 + hash1D(cellZ * 19.3) * 0.6) * 11.5;
    const holeX = cx + (hash1D(cellZ * 7.1 + cellX) - 0.5) * 6.8;

    let radius = 1.05;
    let maxSeverity = 0.16;
    if (typeRoll > 0.72) {
      // Deep sharp pothole
      variant = 'deep';
      radius = 0.9 + hash1D(cellZ * 13.7) * 0.55;
      maxSeverity = 0.27 + (rng - 0.56) * 0.32;
    } else if (typeRoll > 0.38) {
      // Wide broken road depression
      variant = 'wide';
      radius = 1.85 + hash1D(cellZ * 13.7) * 0.95;
      maxSeverity = 0.17 + (rng - 0.56) * 0.24;
    } else {
      // Shallow kacha dip
      variant = 'shallow';
      radius = 1.0 + hash1D(cellZ * 13.7) * 0.65;
      maxSeverity = 0.1 + (rng - 0.56) * 0.18;
    }

    const dx = x - holeX;
    const dz = z - holeZ;
    const distSq = dx * dx + dz * dz;
    const rSq = radius * radius;
    if (distSq < rSq) {
      const t = 1 - distSq / rSq;
      holeDepth = -maxSeverity * t * t;
      roughness = Math.min(1, t * (maxSeverity / 0.24));
    }
  }

  return {
    depth: (rutDepth + wash + holeDepth) * startEase,
    roughness: roughness * startEase,
    variant: startEase > 0.1 ? variant : undefined,
  };
}

/**
 * Full ground elevation including flat kacha road bed, dusty shoulders,
 * paddy plain, and flanking light-reddish hills (হালকা লাল পাহাড়).
 */
export function groundHeightAt(x: number, z: number): number {
  const cx = roadCenterX(z);
  const distFromCenter = Math.abs(x - cx);
  const baseY = roadBaseHeight(z);

  if (distFromCenter <= ROAD_HALF_WIDTH) {
    return baseY + potholeAt(x, z).depth;
  }

  const shoulderBlend = Math.min(1, (distFromCenter - ROAD_HALF_WIDTH) / 4.5);
  const shoulderSmooth = shoulderBlend * shoulderBlend * (3 - 2 * shoulderBlend);

  // Subtle rural plain undulation outside shoulders
  const plain =
    Math.sin(x * 0.032 + z * 0.025) * 0.65 +
    Math.cos(x * 0.071 - z * 0.048) * 0.32;

  // Flanking small & large light-reddish hills starting past ~24m from road centerline
  let hill = 0;
  if (distFromCenter > 22) {
    const hillMask = Math.min(1, (distFromCenter - 22) / 28);
    const hillEase = hillMask * hillMask * (3 - 2 * hillMask);
    const smallMound = Math.max(0, Math.sin(z * 0.017 + x * 0.024) + 0.15) * 7.5;
    const largeHill =
      Math.max(0, Math.sin(z * 0.0068 + (x > cx ? 0.6 : 3.2)) * Math.cos(x * 0.011)) * 28.0;
    const ridge = Math.max(0, Math.sin(z * 0.029 - x * 0.018)) * 5.2;
    hill = hillEase * (smallMound + largeHill + ridge);
  }

  // Keep slight drainage dip along road shoulder edge
  const ditch =
    distFromCenter > ROAD_HALF_WIDTH + 0.8 && distFromCenter < ROAD_HALF_WIDTH + 4.8
      ? -0.28 * Math.sin(((distFromCenter - ROAD_HALF_WIDTH - 0.8) / 4.0) * Math.PI)
      : 0;

  return baseY + ditch + shoulderSmooth * (plain + hill);
}

/** Smooth surface height used strictly for prop grounding (skips pothole dips). */
export function propGroundHeightAt(x: number, z: number): number {
  const cx = roadCenterX(z);
  const distFromCenter = Math.abs(x - cx);
  const baseY = roadBaseHeight(z);
  if (distFromCenter <= ROAD_HALF_WIDTH + 1.0) return baseY;
  return groundHeightAt(x, z);
}
