import * as THREE from 'three';
import { ProceduralTextureSet } from './textures';
import { ArticulatedCharacter, createCharacter } from './characters';

export interface SeatAnchor {
  index: number;
  position: THREE.Vector3; // local inside chassisGroup
}

export interface BusRig {
  root: THREE.Group; // Positioned at road plane (y = ground center, oriented along +Z)
  chassisGroup: THREE.Group; // Bounces, pitches, rolls on suspension
  wheelMeshes: THREE.Group[]; // [FL, FR, RL, RR]
  wheelSteerPivots: THREE.Group[]; // [FL, FR]
  steeringWheelGroup: THREE.Group;
  driver: ArticulatedCharacter;
  helper: ArticulatedCharacter;
  doorPivot: THREE.Group;
  wiperLeft: THREE.Group;
  wiperRight: THREE.Group;
  contactShadow: THREE.Mesh;
  speedNeedle: THREE.Mesh;
  rpmNeedle: THREE.Mesh;
  seatAnchors: SeatAnchor[];
  exhaustWorldOrigin: THREE.Object3D;
  doorOuterAnchorLocal: THREE.Vector3;
  doorStepLocal: THREE.Vector3;
  doorInsideAnchorLocal: THREE.Vector3;
  aisleEntryLocal: THREE.Vector3;
  cockpitEyeLocal: THREE.Vector3;
  gearLeverPivot: THREE.Group;
  setDoorOpenRatio: (ratio: number) => void;
  setSteeringVisual: (steerNormalized: number, gearShiftBlend?: number, gearLeverTilt?: number) => void;
  setLights: (headlightsOn: boolean, braking: boolean, nightBlend: number) => void;
  setRoofCargo: (cargoWeightKg: number, sackCount: number, swayRoll: number, swayPitch: number) => void;
  setMudSplatter: (muddiness0to100: number, stampStrength?: number) => void;
  disposeMudSplatter: () => void;
}

/**
 * Vintage 1990s rural Bangladeshi bus "ইতিহাস পরিবহন".
 * Right-hand drive (driver at +X? Wait: bus faces +Z, right side when looking forward is -X!).
 * Let's keep coordinates crystal clear:
 *   Forward: +Z
 *   Up:      +Y
 *   Left:    +X (passenger folding door & left-hand traffic kerbside!)
 *   Right:   -X (driver seat & steering wheel — authentic Bangladesh RHD!)
 */
export function createItihashBus(textures: ProceduralTextureSet): BusRig {
  const root = new THREE.Group();
  const chassisGroup = new THREE.Group();
  root.add(chassisGroup);

  const busLen = 10.2; // z: -5.1 .. +5.1
  const busWidth = 2.48; // x: -1.24 .. +1.24
  const floorY = 0.88; // cabin floor height above ground
  const roofY = 3.16;

  // Materials with realistic roughness/metalness contrast
  const sideBodyMat = new THREE.MeshStandardMaterial({
    map: textures.busSideMap,
    bumpMap: textures.busSideBump,
    bumpScale: 0.035,
    roughnessMap: textures.busSideRough,
    roughness: 0.86,
    metalness: 0.28,
  });

  const frontBodyMat = new THREE.MeshStandardMaterial({
    map: textures.busFrontMap,
    bumpMap: textures.rustMetalBump,
    bumpScale: 0.025,
    roughness: 0.78,
    metalness: 0.26,
  });

  const rearBodyMat = new THREE.MeshStandardMaterial({
    map: textures.busRearMap,
    bumpMap: textures.rustMetalBump,
    bumpScale: 0.025,
    roughness: 0.82,
    metalness: 0.24,
  });

  const rustMat = new THREE.MeshStandardMaterial({
    map: textures.rustMetalMap,
    bumpMap: textures.rustMetalBump,
    bumpScale: 0.04,
    roughnessMap: textures.rustMetalRough,
    roughness: 0.92,
    metalness: 0.42,
  });

  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: '#252624',
    roughness: 0.68,
    metalness: 0.68,
  });

  const trimChromeMat = new THREE.MeshStandardMaterial({
    color: '#8f8b80',
    roughness: 0.42,
    metalness: 0.82,
  });

  const greenBodyMat = new THREE.MeshStandardMaterial({
    color: '#2a523f',
    roughness: 0.78,
    metalness: 0.22,
  });

  const interiorWallMat = new THREE.MeshStandardMaterial({
    color: '#6b6759',
    roughness: 0.9,
    metalness: 0.1,
  });

  const floorWoodMat = new THREE.MeshStandardMaterial({
    color: '#3c342b',
    roughness: 0.94,
    metalness: 0.05,
  });

  const seatMat = new THREE.MeshStandardMaterial({
    map: textures.seatWovenMap,
    bumpMap: textures.seatWovenBump,
    bumpScale: 0.025,
    roughness: 0.82,
    metalness: 0.05,
  });

  // Cracked front windshield (layered transparent glass with scratches/fracture)
  const windshieldMat = new THREE.MeshPhysicalMaterial({
    map: textures.windshieldCrackMap,
    bumpMap: textures.windshieldCrackBump,
    bumpScale: 0.045,
    color: '#d8e4df',
    transparent: true,
    opacity: 0.84,
    roughness: 0.18,
    metalness: 0.05,
    clearcoat: 0.8,
    clearcoatRoughness: 0.16,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const sideGlassMat = new THREE.MeshStandardMaterial({
    color: '#9db3ad',
    transparent: true,
    opacity: 0.28,
    roughness: 0.22,
    metalness: 0.15,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // 1. CONTACT SHADOW (prevents floating appearance on kacha road)
  const shadowGeo = new THREE.PlaneGeometry(3.8, 12.2);
  shadowGeo.rotateX(-Math.PI / 2);
  const contactShadow = new THREE.Mesh(
    shadowGeo,
    new THREE.MeshBasicMaterial({
      map: textures.contactShadowMap,
      transparent: true,
      depthWrite: false,
      opacity: 0.52,
    })
  );
  contactShadow.position.y = 0.04;
  root.add(contactShadow);

  // 2. UNDERCARRIAGE CHASSIS FRAME, AXLES & EXHAUST
  const frameLeft = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, 9.6), rustMat);
  frameLeft.position.set(0.55, 0.66, 0);
  chassisGroup.add(frameLeft);

  const frameRight = frameLeft.clone();
  frameRight.position.x = -0.55;
  chassisGroup.add(frameRight);

  const floorDeck = new THREE.Mesh(new THREE.BoxGeometry(busWidth - 0.08, 0.16, busLen - 0.1), floorWoodMat);
  floorDeck.position.set(0, floorY, 0);
  floorDeck.receiveShadow = true;
  chassisGroup.add(floorDeck);

  // Front & rear axle housings
  for (const az of [3.05, -2.75]) {
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.1, 10), darkMetalMat);
    axle.rotation.z = Math.PI / 2;
    axle.position.set(0, 0.5, az);
    chassisGroup.add(axle);

    const diff = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), rustMat);
    diff.position.set(0, 0.5, az);
    chassisGroup.add(diff);
  }

  // Fuel tank hanging under right side
  const fuelTank = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.42, 1.15), rustMat);
  fuelTank.position.set(-0.92, 0.6, 0.35);
  chassisGroup.add(fuelTank);

  // Exhaust pipe at rear left
  const exhaustPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 1.2, 8), rustMat);
  exhaustPipe.rotation.x = Math.PI / 2;
  exhaustPipe.position.set(0.86, 0.56, -4.85);
  chassisGroup.add(exhaustPipe);

  const exhaustWorldOrigin = new THREE.Object3D();
  exhaustWorldOrigin.position.set(0.86, 0.56, -5.45);
  chassisGroup.add(exhaustWorldOrigin);

  // Mudflaps behind rear wheels
  const flapGeo = new THREE.BoxGeometry(0.46, 0.48, 0.04);
  for (const sx of [-1.02, 1.02]) {
    const flap = new THREE.Mesh(flapGeo, darkMetalMat);
    flap.position.set(sx, 0.42, -3.55);
    chassisGroup.add(flap);
  }

  // 3. LOWER BODY SHELL (contoured coach silhouette with doorway cutout on front-left +X)
  const lowerH = 1.08; // y: 0.96 .. 2.04
  const lowerY = floorY + 0.08 + lowerH / 2;

  const rubberTrimMat = new THREE.MeshStandardMaterial({
    color: '#1e1f1e',
    roughness: 0.88,
    metalness: 0.14,
  });

  // Right side full lower wall (-X, driver side)
  const rightLowerGeo = new THREE.PlaneGeometry(busLen - 0.56, lowerH);
  rightLowerGeo.rotateY(-Math.PI / 2);
  const rightLowerOuter = new THREE.Mesh(rightLowerGeo, sideBodyMat);
  rightLowerOuter.position.set(-busWidth / 2 - 0.01, lowerY, 0);
  rightLowerOuter.castShadow = true;
  chassisGroup.add(rightLowerOuter);

  const rightLowerInner = new THREE.Mesh(new THREE.BoxGeometry(0.08, lowerH, busLen - 0.56), interiorWallMat);
  rightLowerInner.position.set(-busWidth / 2 + 0.04, lowerY, 0);
  chassisGroup.add(rightLowerInner);

  // Left side lower wall (+X) — starts behind doorway (z: -4.82 .. +3.25)
  const leftMainLen = 8.07;
  const leftMainCenterZ = -4.82 + leftMainLen / 2;
  const leftLowerOuterGeo = new THREE.PlaneGeometry(leftMainLen, lowerH);
  leftLowerOuterGeo.rotateY(Math.PI / 2);
  const leftLowerOuter = new THREE.Mesh(leftLowerOuterGeo, sideBodyMat);
  leftLowerOuter.position.set(busWidth / 2 + 0.01, lowerY, leftMainCenterZ);
  leftLowerOuter.castShadow = true;
  chassisGroup.add(leftLowerOuter);

  const leftLowerInner = new THREE.Mesh(new THREE.BoxGeometry(0.08, lowerH, leftMainLen), interiorWallMat);
  leftLowerInner.position.set(busWidth / 2 - 0.04, lowerY, leftMainCenterZ);
  chassisGroup.add(leftLowerInner);

  // Short rounded corner cheek panel in front of doorway on left side (+X, z: +4.45 .. +4.82)
  const leftFrontStub = new THREE.Mesh(new THREE.BoxGeometry(0.09, lowerH, 0.37), greenBodyMat);
  leftFrontStub.position.set(busWidth / 2 - 0.04, lowerY, 4.64);
  chassisGroup.add(leftFrontStub);

  // Lower rocker skirt panels along bottom edge for planted vintage stance
  const rightSkirt = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, busLen - 0.62), darkMetalMat);
  rightSkirt.position.set(-busWidth / 2 + 0.01, 0.88, 0);
  chassisGroup.add(rightSkirt);
  const leftSkirt = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, leftMainLen - 0.04), darkMetalMat);
  leftSkirt.position.set(busWidth / 2 - 0.01, 0.88, leftMainCenterZ);
  chassisGroup.add(leftSkirt);

  // Rounded vertical corner fillets (eliminates boxy 90° front & rear corners!)
  const cornerR = 0.28;
  const frontCornerGeo = new THREE.CylinderGeometry(cornerR, cornerR, lowerH, 10, 1, false, 0, Math.PI / 2);
  for (const sx of [-1, 1]) {
    // Front rounded cheeks (+Z)
    const fCheek = new THREE.Mesh(frontCornerGeo, greenBodyMat);
    fCheek.position.set(sx * (busWidth / 2 - cornerR), lowerY, busLen / 2 - cornerR);
    fCheek.rotation.y = sx === 1 ? 0 : -Math.PI / 2;
    fCheek.castShadow = true;
    chassisGroup.add(fCheek);

    // Front upper rounded A-pillar corner columns (raked backward to follow windshield slope)
    const fUpper = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.22, 1.06, 8, 1, false, 0, Math.PI / 2),
      rustMat
    );
    fUpper.position.set(sx * (busWidth / 2 - 0.18), 2.52, busLen / 2 - 0.24);
    fUpper.rotation.y = sx === 1 ? 0 : -Math.PI / 2;
    fUpper.rotation.x = -0.14;
    fUpper.castShadow = true;
    chassisGroup.add(fUpper);

    // Rear rounded cheeks (tapered inward slightly toward back)
    const rCheek = new THREE.Mesh(
      new THREE.CylinderGeometry(cornerR * 0.94, cornerR * 1.06, lowerH + 0.94, 10, 1, false, 0, Math.PI / 2),
      rearBodyMat
    );
    rCheek.position.set(sx * (busWidth / 2 - cornerR), lowerY + 0.46, -busLen / 2 + cornerR);
    rCheek.rotation.y = sx === 1 ? Math.PI / 2 : Math.PI;
    rCheek.castShadow = true;
    chassisGroup.add(rCheek);
  }

  // Contoured front lower nose shell (beveled extrusion for curved vintage coach face)
  const noseShape = new THREE.Shape();
  const nw = busWidth - cornerR * 1.65;
  const nh = lowerH;
  noseShape.moveTo(-nw / 2, 0);
  noseShape.lineTo(nw / 2, 0);
  noseShape.lineTo(nw / 2, nh - 0.16);
  noseShape.quadraticCurveTo(nw / 2, nh, nw / 2 - 0.16, nh);
  noseShape.lineTo(-nw / 2 + 0.16, nh);
  noseShape.quadraticCurveTo(-nw / 2, nh, -nw / 2, nh - 0.16);
  noseShape.closePath();

  const noseGeo = new THREE.ExtrudeGeometry(noseShape, {
    depth: 0.22,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 3,
    curveSegments: 6,
  });
  const frontLower = new THREE.Mesh(noseGeo, frontBodyMat);
  frontLower.position.set(0, floorY + 0.08, busLen / 2 - 0.2);
  frontLower.castShadow = true;
  chassisGroup.add(frontLower);

  // Sculpted lower chin valence connecting nose cleanly to front bumper
  const frontChin = new THREE.Mesh(new THREE.BoxGeometry(busWidth - 0.36, 0.22, 0.28), greenBodyMat);
  frontChin.position.set(0, 0.94, busLen / 2 - 0.02);
  chassisGroup.add(frontChin);

  // Tapered contoured rear wall (slight inward slope above beltline)
  const rearLower = new THREE.Mesh(new THREE.BoxGeometry(busWidth - cornerR * 1.72, lowerH, 0.2), rearBodyMat);
  rearLower.position.set(0, lowerY, -busLen / 2 + 0.06);
  rearLower.castShadow = true;
  chassisGroup.add(rearLower);

  const rearUpper = new THREE.Mesh(new THREE.BoxGeometry(busWidth - cornerR * 1.82, 0.98, 0.18), rearBodyMat);
  rearUpper.position.set(0, lowerY + 0.98, -busLen / 2 + 0.13);
  rearUpper.rotation.x = 0.085; // authentic gentle forward taper at rear crown
  rearUpper.castShadow = true;
  chassisGroup.add(rearUpper);

  // Side rub-rails (multi-layer horizontal protective molding + chrome accent strip)
  const addRubRail = (x: number, y: number, zStart: number, zEnd: number) => {
    const len = zEnd - zStart;
    const zMid = (zStart + zEnd) * 0.5;
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.085, len), rubberTrimMat);
    base.position.set(x, y, zMid);
    chassisGroup.add(base);
    const chrome = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.026, len - 0.08), trimChromeMat);
    chrome.position.set(x, y, zMid);
    chassisGroup.add(chrome);
  };
  for (const ry of [1.14, 1.98]) {
    addRubRail(-busWidth / 2 - 0.025, ry, -busLen / 2 + 0.36, busLen / 2 - 0.34);
    addRubRail(busWidth / 2 + 0.025, ry, -busLen / 2 + 0.36, 3.24);
  }
  // Short stub rail ahead of doorway on left side
  addRubRail(busWidth / 2 + 0.025, 1.14, 4.46, busLen / 2 - 0.34);

  // Sculpted flared fender arches around all 4 wheels
  const archR = 0.62;
  const archGeo = new THREE.TorusGeometry(archR, 0.085, 8, 18, Math.PI);
  archGeo.rotateY(Math.PI / 2);
  const wellBackGeo = new THREE.CylinderGeometry(archR + 0.01, archR + 0.01, 0.42, 14, 1, true, 0, Math.PI);
  wellBackGeo.rotateZ(Math.PI / 2);
  const wellInnerMat = new THREE.MeshStandardMaterial({
    color: '#181817',
    roughness: 0.96,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  for (const [wx, wz] of [[1.18, 3.05], [-1.18, 3.05], [1.18, -2.75], [-1.18, -2.75]]) {
    const sign = Math.sign(wx);
    const archLip = new THREE.Mesh(archGeo, rubberTrimMat);
    archLip.position.set(sign * (busWidth / 2 - 0.01), 0.56, wz);
    archLip.scale.set(1.0, 1.0, 1.1);
    chassisGroup.add(archLip);

    const archFlare = new THREE.Mesh(
      new THREE.TorusGeometry(archR + 0.06, 0.04, 6, 16, Math.PI),
      rustMat
    );
    archFlare.rotation.y = Math.PI / 2;
    archFlare.position.set(sign * (busWidth / 2 - 0.015), 0.56, wz);
    archFlare.scale.set(1.0, 1.0, 1.12);
    chassisGroup.add(archFlare);

    const well = new THREE.Mesh(wellBackGeo, wellInnerMat);
    well.position.set(sign * (busWidth / 2 - 0.22), 0.56, wz);
    chassisGroup.add(well);
  }

  // 4. FRONT FACE DETAILS: Recessed Grille, Twin Headlights, Rounded Wrap-Around Bumpers & License Plate
  // Contoured chrome-trimmed radiator grille nestled slightly inside curved nose
  const grilleBezel = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.56, 0.08), rustMat);
  grilleBezel.position.set(0, 1.38, busLen / 2 + 0.08);
  chassisGroup.add(grilleBezel);
  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.46, 0.09), darkMetalMat);
  grille.position.set(0, 1.38, busLen / 2 + 0.095);
  chassisGroup.add(grille);
  for (let gy = -0.15; gy <= 0.15; gy += 0.075) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.024, 0.05), trimChromeMat);
    bar.position.set(0, 1.38 + gy, busLen / 2 + 0.125);
    chassisGroup.add(bar);
  }

  const headlightGlassMat = new THREE.MeshStandardMaterial({
    color: '#fff5d4',
    emissive: '#f7d88b',
    emissiveIntensity: 0.45,
    roughness: 0.12,
    metalness: 0.2,
  });
  const headlightHaloMat = new THREE.SpriteMaterial({
    map: textures.glowSpriteMap,
    color: '#ffebb0',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const beamConeMat = new THREE.MeshBasicMaterial({
    map: textures.beamConeMap,
    color: '#ffebc0',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const groundPoolMat = new THREE.MeshBasicMaterial({
    map: textures.glowSpriteMap,
    color: '#ffe5a8',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  // Note: CylinderGeometry(top, bottom) rotated so narrow top (UV.y=1 -> flip via openEnded + rotateX(-PI/2) puts narrow end at -Z? Let's verify:
  // default Cylinder y=-h/2 (bottom, UV.y=0) to y=+h/2 (top, UV.y=1).
  // In canvas gradient, y=0 (top of canvas) = UV.y=1 in WebGL (flipY=true default) = bright lamp!
  // Rotating cylinder by -PI/2 around X moves +Y (UV.y=1, bright) to -Z and -Y (UV.y=0, dark) to +Z.
  // So rotating by +PI/2 around X moves +Y (bright) to +Z, OR keep narrow bright end at lamp (z=busLen/2+0.1) facing +Z:
  // topRadius = 0.18 (at y=+h/2, UV.y=1, bright), bottomRadius = 2.6 (at y=-h/2, UV.y=0, fade to 0).
  // RotateX(-Math.PI/2): +Y -> -Z (near lamp), -Y -> +Z (far ahead)!
  const beamConeGeo = new THREE.CylinderGeometry(0.18, 2.75, 24, 14, 1, true);
  beamConeGeo.translate(0, -12, 0);
  beamConeGeo.rotateX(-Math.PI / 2);

  const headlightBeams: THREE.Object3D[] = [];
  const headlightHalos: THREE.Sprite[] = [];

  for (const hx of [-0.9, 0.9]) {
    const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.12, 14), rustMat);
    bezel.rotation.x = Math.PI / 2;
    bezel.position.set(hx, 1.34, busLen / 2 + 0.09);
    chassisGroup.add(bezel);

    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.07, 14), headlightGlassMat);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(hx, 1.34, busLen / 2 + 0.12);
    chassisGroup.add(lens);

    // Warm halo sprite
    const halo = new THREE.Sprite(headlightHaloMat);
    halo.position.set(hx, 1.34, busLen / 2 + 0.28);
    halo.scale.set(1.25, 1.25, 1);
    chassisGroup.add(halo);
    headlightHalos.push(halo);

    // Volumetric forward beam cone (slightly angled downward onto kacha road)
    const beam = new THREE.Mesh(beamConeGeo, beamConeMat);
    beam.position.set(hx, 1.28, busLen / 2 + 0.14);
    beam.rotation.x = 0.085;
    beam.renderOrder = 6;
    beam.visible = false;
    chassisGroup.add(beam);
    headlightBeams.push(beam);

    // Amber turn indicator
    const ind = new THREE.Mesh(
      new THREE.BoxGeometry(0.17, 0.09, 0.06),
      new THREE.MeshStandardMaterial({ color: '#d87b22', emissive: '#b55610', emissiveIntensity: 0.25, roughness: 0.3 })
    );
    ind.position.set(hx * 1.1, 1.58, busLen / 2 + 0.09);
    chassisGroup.add(ind);
  }

  // Soft stretched headlight illumination pool on the road surface ahead
  const poolGeo = new THREE.PlaneGeometry(7.2, 22);
  poolGeo.rotateX(-Math.PI / 2);
  const headlightGroundPool = new THREE.Mesh(poolGeo, groundPoolMat);
  headlightGroundPool.position.set(0, 0.09, busLen / 2 + 12.2);
  headlightGroundPool.renderOrder = 3;
  headlightGroundPool.visible = false;
  root.add(headlightGroundPool);

  // Real SpotLight mounted at front grille to illuminate kacha road, potholes & passengers at night
  const headlightSpot = new THREE.SpotLight('#ffe7b0', 0, 62, 0.48, 0.68, 1.25);
  headlightSpot.position.set(0, 1.55, busLen / 2 + 0.25);
  headlightSpot.target.position.set(0, 0.0, busLen / 2 + 24);
  headlightSpot.castShadow = false;
  chassisGroup.add(headlightSpot);
  chassisGroup.add(headlightSpot.target);

  // Rounded wrap-around front & rear bumpers (pill-profile Extrude + curved fender end-caps!)
  const makeRoundedBumper = (width: number, height: number, depth: number, mat: THREE.Material) => {
    const bg = new THREE.Group();
    const core = new THREE.Mesh(new THREE.BoxGeometry(width - 0.54, height, depth), mat);
    core.castShadow = true;
    bg.add(core);
    const barTop = new THREE.Mesh(new THREE.CylinderGeometry(depth * 0.48, depth * 0.48, width - 0.46, 8), mat);
    barTop.rotation.z = Math.PI / 2;
    barTop.position.set(0, height * 0.34, depth * 0.14);
    bg.add(barTop);
    const barBot = barTop.clone();
    barBot.position.y = -height * 0.34;
    bg.add(barBot);
    for (const sx of [-1, 1]) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, height, 10, 1, false, 0, Math.PI), mat);
      cap.position.set(sx * (width / 2 - 0.26), 0, -0.04);
      cap.rotation.y = sx === 1 ? 0 : Math.PI;
      bg.add(cap);
      const wrap = new THREE.Mesh(new THREE.BoxGeometry(0.16, height * 0.92, 0.38), mat);
      wrap.position.set(sx * (width / 2 - 0.1), 0, -0.22);
      bg.add(wrap);
    }
    return bg;
  };

  const frontBumper = makeRoundedBumper(busWidth + 0.18, 0.27, 0.24, rustMat);
  frontBumper.position.set(0, 0.89, busLen / 2 + 0.18);
  chassisGroup.add(frontBumper);
  // Subtle rubber overrider bumperettes & chrome tow bar
  for (const bx of [-0.52, 0.52]) {
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.36, 0.1), rubberTrimMat);
    guard.position.set(bx, 0.92, busLen / 2 + 0.33);
    chassisGroup.add(guard);
  }

  const rearBumper = makeRoundedBumper(busWidth + 0.16, 0.25, 0.22, rustMat);
  rearBumper.position.set(0, 0.89, -busLen / 2 - 0.13);
  rearBumper.rotation.y = Math.PI;
  chassisGroup.add(rearBumper);

  // Sculpted Rear Taillight Housing Pods (recessed dark bezels holding brake + amber + reverse lenses)
  const tailMat = new THREE.MeshStandardMaterial({
    color: '#a82b24',
    emissive: '#ff2419',
    emissiveIntensity: 0.35,
    roughness: 0.25,
  });
  const amberRearMat = new THREE.MeshStandardMaterial({
    color: '#d87b22',
    emissive: '#a64d0c',
    emissiveIntensity: 0.22,
    roughness: 0.28,
  });
  const revLensMat = new THREE.MeshStandardMaterial({
    color: '#e5e8e3',
    emissive: '#9ca89e',
    emissiveIntensity: 0.12,
    roughness: 0.2,
  });
  const brakeGlowMat = new THREE.SpriteMaterial({
    map: textures.glowSpriteMap,
    color: '#ff3024',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const brakeHalos: THREE.Sprite[] = [];
  for (const tx of [-0.94, 0.94]) {
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.44, 0.11), darkMetalMat);
    pod.position.set(tx, 1.32, -busLen / 2 - 0.04);
    chassisGroup.add(pod);

    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.14, 0.06), tailMat);
    tl.position.set(tx, 1.44, -busLen / 2 - 0.085);
    chassisGroup.add(tl);

    const al = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.055), amberRearMat);
    al.position.set(tx, 1.3, -busLen / 2 - 0.085);
    chassisGroup.add(al);

    const rl = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.08, 0.05), revLensMat);
    rl.position.set(tx, 1.18, -busLen / 2 - 0.085);
    chassisGroup.add(rl);

    const bHalo = new THREE.Sprite(brakeGlowMat);
    bHalo.position.set(tx, 1.44, -busLen / 2 - 0.24);
    bHalo.scale.set(1.35, 0.95, 1);
    chassisGroup.add(bHalo);
    brakeHalos.push(bHalo);
  }

  // License plates (front & rear)
  const plateMat = new THREE.MeshStandardMaterial({ map: textures.licensePlateMap, roughness: 0.65, metalness: 0.3 });
  const frontPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.2), plateMat);
  frontPlate.position.set(0, 0.89, busLen / 2 + 0.32);
  chassisGroup.add(frontPlate);

  const rearPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.2), plateMat);
  rearPlate.rotation.y = Math.PI;
  rearPlate.position.set(0, 0.89, -busLen / 2 - 0.26);
  chassisGroup.add(rearPlate);

  // 5. WINDOW PILLARS, GLASS, CRACKED FRONT WINDSHIELD & HEADER
  const winBottom = 2.04;
  const winTop = 2.98;
  const winH = winTop - winBottom;
  const winMid = (winBottom + winTop) / 2;

  // Front A-pillars & center divider (raked backward at -0.14 rad to lose the flat boxy face!)
  for (const px of [-busWidth / 2 + 0.16, 0, busWidth / 2 - 0.16]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(px === 0 ? 0.075 : 0.12, winH + 0.1, 0.13), rustMat);
    pillar.position.set(px, winMid, busLen / 2 - 0.13);
    pillar.rotation.x = -0.14;
    pillar.castShadow = true;
    chassisGroup.add(pillar);
  }

  // Sloped cracked front windshield (facing +Z, angled gracefully back toward roofline)
  const frontWindshield = new THREE.Mesh(new THREE.PlaneGeometry(busWidth - 0.34, winH + 0.02), windshieldMat);
  frontWindshield.position.set(0, winMid, busLen / 2 - 0.11);
  frontWindshield.rotation.x = -0.14;
  frontWindshield.renderOrder = 5;
  chassisGroup.add(frontWindshield);

  // Wipers mounted flush against sloped windshield
  const makeWiper = (x: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, winBottom + 0.05, busLen / 2 - 0.01);
    pivot.rotation.x = -0.14;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.62, 0.02), darkMetalMat);
    arm.position.y = 0.31;
    pivot.add(arm);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.42, 0.025), darkMetalMat);
    blade.position.y = 0.44;
    pivot.add(blade);
    chassisGroup.add(pivot);
    return pivot;
  };
  const wiperLeft = makeWiper(0.54);
  const wiperRight = makeWiper(-0.54);

  // Side window pillars
  for (let pz = -4.95; pz <= 3.25; pz += 1.36) {
    // Right side pillars (-X)
    const pR = new THREE.Mesh(new THREE.BoxGeometry(0.1, winH, 0.1), greenBodyMat);
    pR.position.set(-busWidth / 2 + 0.05, winMid, pz);
    chassisGroup.add(pR);

    // Left side pillars (+X)
    const pL = pR.clone();
    pL.position.x = busWidth / 2 - 0.05;
    chassisGroup.add(pL);
  }
  // Extra right-side front window pillar
  const pRFront = new THREE.Mesh(new THREE.BoxGeometry(0.1, winH, 0.1), greenBodyMat);
  pRFront.position.set(-busWidth / 2 + 0.05, winMid, 4.4);
  chassisGroup.add(pRFront);

  // Side window glass bands
  const glassRight = new THREE.Mesh(new THREE.PlaneGeometry(busLen - 0.4, winH - 0.08), sideGlassMat);
  glassRight.rotation.y = -Math.PI / 2;
  glassRight.position.set(-busWidth / 2 + 0.04, winMid, 0);
  chassisGroup.add(glassRight);

  const glassLeft = new THREE.Mesh(new THREE.PlaneGeometry(leftMainLen - 0.1, winH - 0.08), sideGlassMat);
  glassLeft.rotation.y = Math.PI / 2;
  glassLeft.position.set(busWidth / 2 - 0.04, winMid, leftMainCenterZ);
  chassisGroup.add(glassLeft);

  // Side upper header bands
  const rightHeader = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.24, busLen), greenBodyMat);
  rightHeader.position.set(-busWidth / 2 + 0.06, 3.06, 0);
  chassisGroup.add(rightHeader);

  const leftHeader = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.24, busLen), greenBodyMat);
  leftHeader.position.set(busWidth / 2 - 0.06, 3.06, 0);
  chassisGroup.add(leftHeader);

  // Front contoured header + rounded brow fairing & Destination signboard ("ঢাকা → দিনাজপুর")
  const frontHeader = new THREE.Mesh(new THREE.BoxGeometry(busWidth - 0.28, 0.3, 0.22), greenBodyMat);
  frontHeader.position.set(0, 3.06, busLen / 2 - 0.2);
  frontHeader.rotation.x = -0.22;
  chassisGroup.add(frontHeader);

  // Sun visor brow curved above windshield
  const visor = new THREE.Mesh(new THREE.BoxGeometry(busWidth - 0.34, 0.06, 0.28), darkMetalMat);
  visor.position.set(0, 2.97, busLen / 2 - 0.06);
  visor.rotation.x = 0.14;
  chassisGroup.add(visor);

  const destSignMat = new THREE.MeshStandardMaterial({
    map: textures.destinationBoardMap,
    roughness: 0.65,
    emissive: '#f5d285',
    emissiveMap: textures.destinationBoardMap,
    emissiveIntensity: 0.18,
  });
  const destSign = new THREE.Mesh(
    new THREE.PlaneGeometry(1.72, 0.27),
    destSignMat
  );
  destSign.position.set(0, 3.1, busLen / 2 - 0.08);
  destSign.rotation.x = -0.22;
  chassisGroup.add(destSign);

  // Rear tapered window with molded rubber bezel
  const rearWinBezel = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.78, 0.08), rubberTrimMat);
  rearWinBezel.position.set(0, 2.52, -busLen / 2 + 0.04);
  rearWinBezel.rotation.x = 0.085;
  chassisGroup.add(rearWinBezel);
  const rearWinGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.74, 0.66), sideGlassMat);
  rearWinGlass.rotation.y = Math.PI;
  rearWinGlass.rotation.x = -0.085;
  rearWinGlass.position.set(0, 2.52, -busLen / 2 - 0.01);
  chassisGroup.add(rearWinGlass);

  // 6. CONTOURED DOMED ROOF, REALISTIC LUGGAGE CARRIER RACK & DYNAMIC CARGO
  // Extrude curved cross-section along Z so roof edges are smoothly beveled instead of a flat box
  const roofHalfW = busWidth * 0.5 + 0.02;
  const roofProfile = new THREE.Shape();
  roofProfile.moveTo(-roofHalfW, 0);
  roofProfile.quadraticCurveTo(-roofHalfW, 0.19, -roofHalfW + 0.34, 0.23);
  roofProfile.quadraticCurveTo(0, 0.31, roofHalfW - 0.34, 0.23);
  roofProfile.quadraticCurveTo(roofHalfW, 0.19, roofHalfW, 0);
  roofProfile.closePath();

  const roofGeo = new THREE.ExtrudeGeometry(roofProfile, {
    depth: busLen - 0.58,
    bevelEnabled: true,
    bevelThickness: 0.22,
    bevelSize: 0.05,
    bevelSegments: 4,
    curveSegments: 8,
  });
  roofGeo.translate(0, 0, -(busLen - 0.58) / 2);
  const roofMain = new THREE.Mesh(roofGeo, rustMat);
  roofMain.position.set(0, roofY - 0.04, -0.08);
  roofMain.castShadow = true;
  roofMain.receiveShadow = true;
  chassisGroup.add(roofMain);

  // Smooth green center crown panel atop domed roof
  const roofCrownShape = new THREE.Shape();
  const cw = busWidth * 0.5 - 0.28;
  roofCrownShape.moveTo(-cw, 0);
  roofCrownShape.quadraticCurveTo(0, 0.1, cw, 0);
  roofCrownShape.lineTo(cw, -0.03);
  roofCrownShape.lineTo(-cw, -0.03);
  roofCrownShape.closePath();
  const roofCrownGeo = new THREE.ExtrudeGeometry(roofCrownShape, {
    depth: busLen - 1.15,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.03,
    bevelSegments: 3,
    curveSegments: 6,
  });
  roofCrownGeo.translate(0, 0, -(busLen - 1.15) / 2);
  const roofCrown = new THREE.Mesh(roofCrownGeo, greenBodyMat);
  roofCrown.position.set(0, roofY + 0.19, -0.1);
  chassisGroup.add(roofCrown);

  // Front & rear marker clearance lamps along curved roofline
  for (const mx of [-0.94, 0.94]) {
    const fMarker = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 6), amberRearMat);
    fMarker.position.set(mx, roofY + 0.18, busLen / 2 - 0.24);
    chassisGroup.add(fMarker);
    const rMarker = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 6), tailMat);
    rMarker.position.set(mx, roofY + 0.16, -busLen / 2 + 0.22);
    chassisGroup.add(rMarker);
  }

  // Tubular steel Roof Luggage Carrier Rack (guard rails, stanchions, rounded corners & slatted floor)
  const rackBaseY = roofY + 0.23;
  const rackTopY = rackBaseY + 0.26;
  const rackMidY = rackBaseY + 0.13;
  const rackZMin = -4.25;
  const rackZMax = 2.05;
  const rackLen = rackZMax - rackZMin;
  const rackZCenter = (rackZMin + rackZMax) * 0.5;
  const rackHalfW = 0.98;

  // Transverse slatted carrier deck bars
  for (let bz = rackZMin + 0.18; bz <= rackZMax - 0.12; bz += 0.62) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(rackHalfW * 1.98, 0.032, 0.055), darkMetalMat);
    slat.position.set(0, rackBaseY + 0.015, bz);
    chassisGroup.add(slat);
  }

  // Support stanchions anchored cleanly onto the curved roof
  for (const sx of [-rackHalfW, rackHalfW]) {
    for (let sz = rackZMin; sz <= rackZMax + 0.01; sz += 1.05) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.28, 6), rustMat);
      post.position.set(sx, rackBaseY + 0.12, sz);
      chassisGroup.add(post);
    }
    // Top + mid longitudinal guard rails
    for (const ry of [rackTopY, rackMidY]) {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, rackLen, 6), trimChromeMat);
      rail.rotation.x = Math.PI / 2;
      rail.position.set(sx, ry, rackZCenter);
      chassisGroup.add(rail);
    }
  }
  // Front & rear guard bars
  for (const sz of [rackZMin, rackZMax]) {
    for (const ry of [rackTopY, rackMidY]) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, rackHalfW * 2, 6), trimChromeMat);
      bar.rotation.z = Math.PI / 2;
      bar.position.set(0, ry, sz);
      chassisGroup.add(bar);
    }
  }

  // Dynamic swaying Roof Cargo Group (inertia wobble during turns, braking & potholes)
  const cargoSwayGroup = new THREE.Group();
  cargoSwayGroup.position.set(0, rackBaseY + 0.03, rackZCenter);
  chassisGroup.add(cargoSwayGroup);

  const ropeMat = new THREE.MeshStandardMaterial({ color: '#c9a66b', roughness: 0.96 });
  const tarpMat = new THREE.MeshStandardMaterial({ color: '#2b5882', roughness: 0.72 });
  const trunkMat1 = new THREE.MeshStandardMaterial({ color: '#5c3c28', roughness: 0.62, metalness: 0.28 });
  const trunkMat2 = new THREE.MeshStandardMaterial({ color: '#2b5244', roughness: 0.56, metalness: 0.35 });
  const basketMat = new THREE.MeshStandardMaterial({ color: '#a8834d', roughness: 0.92 });
  const sackGeoSculpt = new THREE.SphereGeometry(0.32, 10, 8);
  const sackColors = ['#a68859', '#947448', '#b59868', '#8c5347', '#3f6e5c', '#c29238'];

  const makeBurlapSack = (colorHex: string, sx: number, sy: number, sz: number) => {
    const sg = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.95 });
    const body = new THREE.Mesh(sackGeoSculpt, mat);
    body.scale.set(sx, sy, sz);
    body.castShadow = true;
    sg.add(body);
    // Rope cinch tie band around sack belly
    const cinch = new THREE.Mesh(new THREE.TorusGeometry(0.28 * sx, 0.018, 5, 12), ropeMat);
    cinch.rotation.x = Math.PI / 2;
    cinch.position.y = sy * 0.08;
    cinch.scale.set(1, sz / sx, 1);
    sg.add(cinch);
    return sg;
  };

  const makeTrunk = (mat: THREE.Material, w: number, h: number, d: number) => {
    const tg = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    box.castShadow = true;
    tg.add(box);
    // Brass straps across trunk
    for (const bx of [-w * 0.3, w * 0.3]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.05, h + 0.02, d + 0.02), trimChromeMat);
      strap.position.x = bx;
      tg.add(strap);
    }
    return tg;
  };

  const makeBasket = (r: number, h: number) => {
    const bg = new THREE.Group();
    const tub = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.76, h, 12), basketMat);
    tub.castShadow = true;
    bg.add(tub);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(r, 0.025, 6, 12), ropeMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = h * 0.48;
    bg.add(rim);
    return bg;
  };

  // Base always-visible authentic village roof luggage (rear tarpaulin, steel trunk, woven basket, rope tie-downs)
  const baseTarp = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.42, 1.56), tarpMat);
  baseTarp.position.set(0.0, 0.21, -1.95);
  baseTarp.castShadow = true;
  cargoSwayGroup.add(baseTarp);

  const baseTrunk = makeTrunk(trunkMat1, 0.86, 0.34, 0.56);
  baseTrunk.position.set(-0.32, 0.17, -0.58);
  baseTrunk.rotation.y = 0.08;
  cargoSwayGroup.add(baseTrunk);

  const baseBasket = makeBasket(0.32, 0.34);
  baseBasket.position.set(0.52, 0.17, -0.45);
  cargoSwayGroup.add(baseBasket);

  const baseSack = makeBurlapSack(sackColors[0], 1.15, 0.72, 1.35);
  baseSack.position.set(0.35, 0.21, 0.65);
  baseSack.rotation.y = -0.18;
  cargoSwayGroup.add(baseSack);

  // Diagonal criss-cross tarpaulin tie-down ropes anchored to rack rails
  const ropeGeo = new THREE.CylinderGeometry(0.015, 0.015, 2.02, 5);
  for (const rz of [-2.45, -1.45, -0.45, 0.75, 1.85]) {
    const r = new THREE.Mesh(ropeGeo, ropeMat);
    r.rotation.z = Math.PI / 2;
    r.rotation.y = rz % 2 === 0 ? 0.14 : -0.14;
    r.position.set(0, 0.42, rz);
    cargoSwayGroup.add(r);
  }

  // 10 dynamic layered cargo slots synced with boarding passengers' cloth sacks / cargoWeightKg!
  const dynamicCargoSlots: THREE.Object3D[] = [];
  const slotDefs: Array<{ kind: 'sack' | 'bundle' | 'trunk' | 'basket'; x: number; y: number; z: number; ry: number; col: string }> = [
    { kind: 'sack', x: -0.44, y: 0.22, z: 0.55, ry: 0.2, col: '#a88a5b' },
    { kind: 'bundle', x: -0.25, y: 0.22, z: 1.55, ry: -0.14, col: '#a34252' },
    { kind: 'basket', x: 0.48, y: 0.18, z: 1.68, ry: 0, col: '#a8834d' },
    { kind: 'sack', x: 0.02, y: 0.55, z: -1.9, ry: 0.35, col: '#947448' },
    { kind: 'trunk', x: 0.22, y: 0.17, z: 2.38, ry: 0.06, col: '#2b5244' },
    { kind: 'bundle', x: -0.48, y: 0.21, z: 2.42, ry: -0.25, col: '#c29238' },
    { kind: 'sack', x: -0.35, y: 0.49, z: -0.52, ry: -0.18, col: '#b59868' },
    { kind: 'bundle', x: 0.38, y: 0.52, z: 0.65, ry: 0.12, col: '#3a6c5a' },
    { kind: 'sack', x: -0.45, y: 0.46, z: 1.6, ry: 0.28, col: '#8c5347' },
    { kind: 'basket', x: 0.15, y: 0.54, z: -1.25, ry: 0, col: '#a8834d' },
  ];
  for (const def of slotDefs) {
    let mesh: THREE.Object3D;
    if (def.kind === 'sack') {
      mesh = makeBurlapSack(def.col, 1.05, 0.72, 1.28);
    } else if (def.kind === 'bundle') {
      mesh = makeBurlapSack(def.col, 0.92, 0.68, 0.98);
    } else if (def.kind === 'trunk') {
      mesh = makeTrunk(trunkMat2, 0.78, 0.3, 0.5);
    } else {
      mesh = makeBasket(0.29, 0.3);
    }
    mesh.position.set(def.x, def.y, def.z);
    mesh.rotation.y = def.ry;
    mesh.visible = false;
    cargoSwayGroup.add(mesh);
    dynamicCargoSlots.push(mesh);
  }

  // Rear iron ladder to roof
  for (const lx of [0.68, 0.98]) {
    const sideRail = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 2.35, 6), rustMat);
    sideRail.position.set(lx, 2.1, -busLen / 2 - 0.14);
    chassisGroup.add(sideRail);
  }
  for (let ly = 1.15; ly <= 3.1; ly += 0.34) {
    const rung = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.34, 6), rustMat);
    rung.rotation.z = Math.PI / 2;
    rung.position.set(0.83, ly, -busLen / 2 - 0.12);
    chassisGroup.add(rung);
  }

  // Side rear-view mirrors on bent steel arms
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.46, 6), darkMetalMat);
    arm.rotation.z = Math.PI / 2;
    arm.position.set(side * (busWidth / 2 + 0.2), 2.52, busLen / 2 - 0.24);
    chassisGroup.add(arm);

    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.34, 0.18), darkMetalMat);
    mirror.position.set(side * (busWidth / 2 + 0.4), 2.38, busLen / 2 - 0.24);
    chassisGroup.add(mirror);
  }

  // 7. ARTICULATED FOLDING PASSENGER DOOR (+X front left, z: 3.25 .. 4.45)
  const doorPivot = new THREE.Group();
  doorPivot.position.set(busWidth / 2 - 0.02, floorY, 4.42);
  chassisGroup.add(doorPivot);

  const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.07, 2.02, 1.12), rustMat);
  doorPanel.position.set(0, 1.01, -0.56);
  doorPivot.add(doorPanel);

  const doorWin = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.78), sideGlassMat);
  doorWin.rotation.y = Math.PI / 2;
  doorWin.position.set(0.04, 1.44, -0.56);
  doorPivot.add(doorWin);

  // Brass doorway grab pole for helper
  const grabPole = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 1.98, 8), trimChromeMat);
  grabPole.position.set(busWidth / 2 - 0.22, floorY + 0.99, 3.38);
  chassisGroup.add(grabPole);

  // Door step
  const doorStep = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 1.15), rustMat);
  doorStep.position.set(busWidth / 2 - 0.1, floorY - 0.28, 3.85);
  chassisGroup.add(doorStep);

  // 7b. PERSISTENT MUD SPLATTER DECALS (single pooled CanvasTexture across lower body, arches, bumpers & door)
  const mudCanvas = document.createElement('canvas');
  mudCanvas.width = 512;
  mudCanvas.height = 128;
  const mudCtx = mudCanvas.getContext('2d')!;
  const mudTex = new THREE.CanvasTexture(mudCanvas);
  mudTex.colorSpace = THREE.SRGBColorSpace;
  mudTex.needsUpdate = true;

  const mudSplatterMat = new THREE.MeshStandardMaterial({
    map: mudTex,
    color: '#ffffff',
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.0,
    emissive: '#000000',
    emissiveIntensity: 0.0,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.NormalBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const mudMeshes: THREE.Mesh[] = [];
  const mudGeos: THREE.BufferGeometry[] = [];
  const addMudOverlay = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    px: number,
    py: number,
    pz: number,
    ry = 0
  ) => {
    const mesh = new THREE.Mesh(geo, mudSplatterMat);
    mesh.position.set(px, py, pz);
    mesh.rotation.y = ry;
    mesh.visible = false;
    mesh.renderOrder = 2;
    mesh.receiveShadow = true;
    parent.add(mesh);
    mudMeshes.push(mesh);
    mudGeos.push(geo);
    return mesh;
  };

  // Right lower side wall (-X, full length)
  addMudOverlay(chassisGroup, new THREE.PlaneGeometry(busLen - 0.62, 0.78), -busWidth / 2 - 0.024, 1.33, 0, -Math.PI / 2);
  // Left lower side wall (+X, behind doorway)
  addMudOverlay(chassisGroup, new THREE.PlaneGeometry(leftMainLen - 0.08, 0.78), busWidth / 2 + 0.024, 1.33, leftMainCenterZ, Math.PI / 2);
  // Lower folding passenger door (attached to doorPivot so splatter swings with the door!)
  addMudOverlay(doorPivot, new THREE.PlaneGeometry(1.08, 0.74), 0.044, 0.43, -0.56, Math.PI / 2);
  // Front bumper / chin valence lower mud band
  addMudOverlay(chassisGroup, new THREE.PlaneGeometry(busWidth - 0.24, 0.34), 0, 0.92, busLen / 2 + 0.312, 0);
  // Rear bumper / lower skirt mud band
  addMudOverlay(chassisGroup, new THREE.PlaneGeometry(busWidth - 0.24, 0.48), 0, 1.02, -busLen / 2 - 0.252, Math.PI);
  // Wheel-arch outer fender splatter strips (all 4 wheel wells)
  const archMudGeo = new THREE.PlaneGeometry(1.52, 0.42);
  for (const [wx, wz] of [[1.18, 3.05], [-1.18, 3.05], [1.18, -2.75], [-1.18, -2.75]]) {
    const sign = Math.sign(wx);
    addMudOverlay(
      chassisGroup,
      archMudGeo,
      sign * (busWidth / 2 + 0.046),
      1.04,
      wz,
      sign > 0 ? Math.PI / 2 : -Math.PI / 2
    );
  }

  let paintedMudLevel = 0;
  let lastMudUploadTime = 0;
  const mudPalette = ['#2b1d12', '#332215', '#3a2618', '#26190f'];

  const stampMudBlobCluster = (count: number) => {
    const w = mudCanvas.width;
    const h = mudCanvas.height;
    for (let i = 0; i < count; i++) {
      // Bias splatter heavily around front/rear wheel zones (u ~ 0.19, 0.79) & bottom edge
      const pick = Math.random();
      const u =
        pick < 0.34
          ? 0.18 + (Math.random() - 0.5) * 0.24
          : pick < 0.68
            ? 0.78 + (Math.random() - 0.5) * 0.26
            : Math.random();
      const x = ((u % 1) + 1) % 1 * w;
      const spreadUp = Math.pow(Math.random(), 1.65);
      const y = h - 4 - spreadUp * (h * 0.88);
      const rx = 4 + Math.random() * 14;
      const ry = 2.5 + Math.random() * 8.5;

      mudCtx.fillStyle = mudPalette[Math.floor(Math.random() * mudPalette.length)];
      mudCtx.globalAlpha = 0.58 + Math.random() * 0.34;
      mudCtx.beginPath();
      mudCtx.ellipse(x, y, rx, ry, (Math.random() - 0.5) * 0.8, 0, Math.PI * 2);
      mudCtx.fill();

      // Small satellite droplets flung backward/upward
      if (Math.random() < 0.7) {
        const dx = (Math.random() - 0.5) * 26;
        const dy = -4 - Math.random() * 18;
        mudCtx.beginPath();
        mudCtx.arc(x + dx, Math.max(4, y + dy), 1.4 + Math.random() * 3.1, 0, Math.PI * 2);
        mudCtx.fill();
      }
    }
    mudCtx.globalAlpha = 1;
  };

  const setMudSplatter = (muddiness0to100: number, stampStrength = 0) => {
    const level = THREE.MathUtils.clamp(muddiness0to100, 0, 100);
    if (level <= 0.25) {
      if (paintedMudLevel > 0 || mudMeshes[0].visible) {
        mudCtx.clearRect(0, 0, mudCanvas.width, mudCanvas.height);
        mudTex.needsUpdate = true;
        paintedMudLevel = 0;
        mudSplatterMat.opacity = 0;
        for (const m of mudMeshes) m.visible = false;
      }
      return;
    }

    const now = performance.now();
    // Stamp additional rich dark brown mud splatters when muddiness climbs or active spray hits
    if (level > paintedMudLevel + 0.5 || stampStrength > 0) {
      const targetGain = Math.max(level - paintedMudLevel, stampStrength * 4.5);
      const blobs = Math.min(28, Math.max(2, Math.round(targetGain * 2.2)));
      if (now - lastMudUploadTime > 160 || paintedMudLevel === 0) {
        // Subtle lower skirt grime coat grows gradually as mud accumulates
        if (level > paintedMudLevel + 2) {
          const bandH = Math.min(mudCanvas.height * 0.42, (level / 100) * mudCanvas.height * 0.42);
          const grad = mudCtx.createLinearGradient(0, mudCanvas.height - bandH, 0, mudCanvas.height);
          grad.addColorStop(0, 'rgba(43, 29, 18, 0)');
          grad.addColorStop(1, 'rgba(43, 29, 18, 0.22)');
          mudCtx.fillStyle = grad;
          mudCtx.fillRect(0, mudCanvas.height - bandH, mudCanvas.width, bandH);
        }
        stampMudBlobCluster(blobs);
        mudTex.needsUpdate = true;
        lastMudUploadTime = now;
        paintedMudLevel = Math.max(paintedMudLevel, level);
      }
    }

    // Smooth visual fade during garage wash cycle while preserving stamped texture
    const washRatio = paintedMudLevel > 0 ? Math.min(1, level / paintedMudLevel) : 1;
    const baseOpacity = Math.min(0.95, 0.35 + (level / 100) * 0.6);
    mudSplatterMat.opacity = baseOpacity * (0.35 + 0.65 * washRatio);
    for (const m of mudMeshes) m.visible = true;
  };

  const disposeMudSplatter = () => {
    mudTex.dispose();
    mudSplatterMat.dispose();
    const seen = new Set<THREE.BufferGeometry>();
    for (const g of mudGeos) {
      if (!seen.has(g)) {
        seen.add(g);
        g.dispose();
      }
    }
  };

  // 8. 4 WHEELS WITH GROOVED TREAD TIRES & RUSTED STEEL RIMS
  const wheelTireMat = new THREE.MeshStandardMaterial({
    map: textures.tireTreadMap,
    bumpMap: textures.tireTreadBump,
    bumpScale: 0.055,
    roughness: 0.92,
    metalness: 0.04,
  });
  const sidewallMat = new THREE.MeshStandardMaterial({
    color: '#2b2824',
    roughness: 0.9,
    metalness: 0.05,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: '#6b4f3a',
    roughness: 0.65,
    metalness: 0.58,
  });

  const wheelRadius = 0.52;
  const wheelWidth = 0.34;
  const wheelSpecs: Array<[number, number, boolean]> = [
    [1.12, 3.05, true],   // FL
    [-1.12, 3.05, true],  // FR
    [1.12, -2.75, false], // RL
    [-1.12, -2.75, false],// RR
  ];

  const wheelMeshes: THREE.Group[] = [];
  const wheelSteerPivots: THREE.Group[] = [];

  for (const [wx, wz, isFront] of wheelSpecs) {
    const steerPivot = new THREE.Group();
    steerPivot.position.set(wx, wheelRadius, wz);
    root.add(steerPivot);
    if (isFront) wheelSteerPivots.push(steerPivot);

    const spinGroup = new THREE.Group();
    steerPivot.add(spinGroup);

    // Grooved cylinder tire
    const tireGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, wheelWidth, 24, 1, true);
    tireGeo.rotateZ(Math.PI / 2);
    const tireTread = new THREE.Mesh(tireGeo, wheelTireMat);
    tireTread.castShadow = true;
    spinGroup.add(tireTread);

    // Tire sidewalls
    const wallGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, wheelWidth - 0.02, 24);
    wallGeo.rotateZ(Math.PI / 2);
    const wall = new THREE.Mesh(wallGeo, sidewallMat);
    spinGroup.add(wall);

    // Rusted steel wheel rim & lug bolts
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, wheelWidth + 0.03, 14), rimMat);
    rim.rotation.z = Math.PI / 2;
    spinGroup.add(rim);

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, wheelWidth + 0.11, 10), darkMetalMat);
    hub.rotation.z = Math.PI / 2;
    spinGroup.add(hub);

    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const lug = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, wheelWidth + 0.06, 6), trimChromeMat);
      lug.rotation.z = Math.PI / 2;
      lug.position.set(0, Math.sin(a) * 0.19, Math.cos(a) * 0.19);
      spinGroup.add(lug);
    }

    wheelMeshes.push(spinGroup);
  }

  // 9. INTERIOR COCKPIT: RHD Dashboard, Analog Gauges, Steering Wheel, Engine Hump
  const dash = new THREE.Mesh(new THREE.BoxGeometry(busWidth - 0.2, 0.62, 0.56), darkMetalMat);
  dash.position.set(0, floorY + 0.72, busLen / 2 - 0.42);
  chassisGroup.add(dash);

  const engineHump = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.52, 1.38), rustMat);
  engineHump.position.set(0.05, floorY + 0.26, 4.1);
  chassisGroup.add(engineHump);

  // Dashboard instrument cluster (right side = -X)
  const gaugePlane = new THREE.Mesh(
    new THREE.PlaneGeometry(0.68, 0.18),
    new THREE.MeshBasicMaterial({ map: textures.dashboardGaugeMap })
  );
  gaugePlane.rotation.y = Math.PI;
  gaugePlane.rotation.x = -0.35;
  gaugePlane.position.set(-0.62, floorY + 1.01, busLen / 2 - 0.68);
  chassisGroup.add(gaugePlane);

  const needleMat = new THREE.MeshBasicMaterial({ color: '#ff5238' });
  const speedNeedle = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.068, 0.01), needleMat);
  speedNeedle.position.set(-0.48, floorY + 1.01, busLen / 2 - 0.695);
  chassisGroup.add(speedNeedle);

  const rpmNeedle = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.068, 0.01), needleMat);
  rpmNeedle.position.set(-0.62, floorY + 1.01, busLen / 2 - 0.695);
  chassisGroup.add(rpmNeedle);

  // Gear shifter lever inside floor-mounted pivot so driver's left hand can push/pull realistically
  const gearLeverPivot = new THREE.Group();
  gearLeverPivot.position.set(-0.22, floorY + 0.09, 4.15);
  chassisGroup.add(gearLeverPivot);

  const gearBoot = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.14, 8), darkMetalMat);
  gearBoot.position.set(0, 0.05, 0);
  gearLeverPivot.add(gearBoot);

  const gearStick = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.72, 6), darkMetalMat);
  gearStick.position.set(0.03, 0.36, 0);
  gearStick.rotation.z = -0.14;
  gearLeverPivot.add(gearStick);

  const gearKnob = new THREE.Mesh(
    new THREE.SphereGeometry(0.048, 8, 8),
    new THREE.MeshStandardMaterial({ color: '#8b2f24', roughness: 0.4 })
  );
  gearKnob.position.set(0.08, 0.71, 0);
  gearLeverPivot.add(gearKnob);

  // RHD Steering Column & Wheel (-X = right side when facing +Z)
  const steeringCol = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.78, 8), darkMetalMat);
  steeringCol.position.set(-0.68, floorY + 0.84, 4.34);
  steeringCol.rotation.x = 0.62;
  chassisGroup.add(steeringCol);

  const steeringWheelGroup = new THREE.Group();
  steeringWheelGroup.position.set(-0.68, floorY + 1.12, 4.02);
  steeringWheelGroup.rotation.x = 0.62;
  chassisGroup.add(steeringWheelGroup);

  const wheelRim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.026, 8, 22), darkMetalMat);
  steeringWheelGroup.add(wheelRim);

  const hornHub = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.04, 12), rustMat);
  hornHub.rotation.x = Math.PI / 2;
  steeringWheelGroup.add(hornHub);

  for (const angle of [0, Math.PI, -Math.PI / 2]) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.24, 0.02), darkMetalMat);
    spoke.rotation.z = angle;
    spoke.position.set(Math.sin(angle) * 0.11, -Math.cos(angle) * 0.11, 0);
    steeringWheelGroup.add(spoke);
  }

  // Hanging marigold garland / amulet charm on upper windshield center
  const charmMat = new THREE.MeshStandardMaterial({ color: '#e59a28', roughness: 0.85 });
  const charm = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.025, 6, 12), charmMat);
  charm.position.set(-0.18, 2.74, busLen / 2 - 0.18);
  chassisGroup.add(charm);

  // Overhead interior grab rails
  for (const rx of [-0.45, 0.45]) {
    const overheadRail = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 8.2, 6), trimChromeMat);
    overheadRail.rotation.x = Math.PI / 2;
    overheadRail.position.set(rx, floorY + 1.98, -0.5);
    chassisGroup.add(overheadRail);
  }

  // Minimal warm interior dome lantern bulb + subtle cabin PointLight for night readability
  const cabinBulbMat = new THREE.MeshStandardMaterial({
    color: '#ffdf9e',
    emissive: '#ffaa44',
    emissiveIntensity: 0.1,
    roughness: 0.3,
  });
  for (const bz of [3.55, 0.5, -2.5]) {
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.16), cabinBulbMat);
    bulb.position.set(0, floorY + 2.22, bz);
    chassisGroup.add(bulb);
  }
  const cabinLight = new THREE.PointLight('#ffb966', 0, 9.5, 1.4);
  cabinLight.position.set(0, floorY + 1.95, 2.2);
  chassisGroup.add(cabinLight);

  // 10. 35 PASSENGER SEATS (2+2 rows + rear bench)
  const seatAnchors: SeatAnchor[] = [];
  const rowZPositions = [2.6, 1.72, 0.84, -0.04, -0.92, -1.8, -2.68, -3.56]; // 8 rows × 4 = 32 seats
  const seatXPositions = [-0.88, -0.44, 0.44, 0.88];

  const makeSeat = (x: number, z: number, width = 0.4) => {
    const g = new THREE.Group();
    g.position.set(x, floorY + 0.08, z);

    const cushion = new THREE.Mesh(new THREE.BoxGeometry(width, 0.09, 0.42), seatMat);
    cushion.position.y = 0.42;
    g.add(cushion);

    const back = new THREE.Mesh(new THREE.BoxGeometry(width, 0.56, 0.08), seatMat);
    back.position.set(0, 0.72, -0.19);
    back.rotation.x = -0.1;
    g.add(back);

    const leg = new THREE.Mesh(new THREE.BoxGeometry(width - 0.06, 0.4, 0.06), darkMetalMat);
    leg.position.set(0, 0.2, 0);
    g.add(leg);

    chassisGroup.add(g);
    seatAnchors.push({
      index: seatAnchors.length,
      position: new THREE.Vector3(x, floorY + 0.08, z),
    });
  };

  for (const rz of rowZPositions) {
    for (const sx of seatXPositions) {
      makeSeat(sx, rz, 0.41);
    }
  }
  // 3 extra seats on back bench (total 35 capacity!)
  for (const bx of [-0.72, 0, 0.72]) {
    makeSeat(bx, -4.46, 0.46);
  }

  // Driver seat (-X = right side, facing +Z)
  const driverSeatBase = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.46, 0.46), seatMat);
  driverSeatBase.position.set(-0.68, floorY + 0.3, 3.48);
  chassisGroup.add(driverSeatBase);
  const driverSeatBack = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.58, 0.09), seatMat);
  driverSeatBack.position.set(-0.68, floorY + 0.78, 3.24);
  chassisGroup.add(driverSeatBack);

  // 11. ANIMATED DRIVER (hands grip & rotate in sync with steering wheel!)
  const driver = createCharacter({
    seed: 101,
    lungiMaps: textures.lungiMaps,
    isDriver: true,
  });
  driver.group.position.set(-0.68, floorY + 0.14, 3.46);
  driver.poseSit();
  chassisGroup.add(driver.group);

  // 12. ANIMATED HELPER (standing beside doorway behind threshold so passengers never clip him)
  const helper = createCharacter({
    seed: 202,
    lungiMaps: textures.lungiMaps,
    isHelper: true,
    lungiIndex: 1,
  });
  helper.group.position.set(0.84, floorY + 0.06, 3.40);
  helper.group.rotation.y = Math.PI * 0.42; // angled toward open doorway
  helper.poseStand();
  chassisGroup.add(helper.group);

  // Visual helpers for door & steering-hand sync
  const setDoorOpenRatio = (ratio: number) => {
    const r = Math.max(0, Math.min(1, ratio));
    doorPivot.rotation.y = r * (Math.PI * 0.58);
  };

  const setSteeringVisual = (steerNormalized: number, gearShiftBlend = 0, gearLeverTilt = 0) => {
    // Steer -1 = left (+rotation around wheel axis), +1 = right
    const wheelRot = steerNormalized * 1.65;
    steeringWheelGroup.rotation.z = -wheelRot;

    // Physical gear lever tilt forward/backward in sync with driver's left hand
    gearLeverPivot.rotation.x = gearLeverTilt;

    // Front wheels turn realistically
    for (const pivot of wheelSteerPivots) {
      pivot.rotation.y = -steerNormalized * 0.44;
    }

    // Sync driver right hand to steering wheel; blend left hand smoothly toward gear lever during shifts!
    const armShift = Math.sin(wheelRot) * 0.28;
    const armLift = (1 - Math.cos(wheelRot)) * 0.12;
    const steerLX = -0.92 + armShift * 0.65;
    const steerLY = 0.15;
    const steerLZ = 0.18 + armLift * 0.4;
    const steerForeLX = -0.42 - Math.abs(armShift) * 0.25;
    const steerForeLZ = -wheelRot * 0.14;

    // Left hand reach pose gripping the red gear knob (+X inward from RHD seat, slightly forward/down)
    const gearBlend = Math.max(0, Math.min(1, gearShiftBlend));
    const shiftLX = -0.78 + gearLeverTilt * 0.72;
    const shiftLY = -0.62;
    const shiftLZ = 0.46;
    const shiftForeLX = -0.35 + gearLeverTilt * 0.35;
    const shiftForeLZ = 0.18;

    driver.leftArmPivot.rotation.set(
      THREE.MathUtils.lerp(steerLX, shiftLX, gearBlend),
      THREE.MathUtils.lerp(steerLY, shiftLY, gearBlend),
      THREE.MathUtils.lerp(steerLZ, shiftLZ, gearBlend)
    );
    driver.leftForearmPivot.rotation.set(
      THREE.MathUtils.lerp(steerForeLX, shiftForeLX, gearBlend),
      0,
      THREE.MathUtils.lerp(steerForeLZ, shiftForeLZ, gearBlend)
    );
    driver.rightArmPivot.rotation.set(-0.92 - armShift * 0.65, -0.15, -0.18 - armLift * 0.4);
    driver.rightForearmPivot.rotation.set(-0.42 - Math.abs(armShift) * 0.25, 0, -wheelRot * 0.14);
    driver.head.rotation.y = -steerNormalized * 0.22 + gearBlend * 0.14;
  };

  const setLights = (headlightsOn: boolean, braking: boolean, nightBlend: number) => {
    const n = THREE.MathUtils.clamp(nightBlend, 0, 1);

    // Front headlights, halos, volumetric beam cones & real SpotLight
    headlightGlassMat.emissiveIntensity = headlightsOn ? 2.6 + n * 1.4 : 0.25;
    headlightHaloMat.opacity = headlightsOn ? 0.32 + n * 0.55 : 0;
    beamConeMat.opacity = headlightsOn ? 0.08 + n * 0.22 : 0;
    groundPoolMat.opacity = headlightsOn ? 0.07 + n * 0.28 : 0;
    headlightSpot.intensity = headlightsOn ? (6.5 + n * 28.0) : 0;

    for (const h of headlightHalos) h.visible = headlightsOn;
    for (const b of headlightBeams) b.visible = headlightsOn;
    headlightGroundPool.visible = headlightsOn;

    // Bright red brake lights + subtle red glow whenever braking or stopped
    if (braking) {
      tailMat.emissiveIntensity = 3.2 + n * 1.2;
      brakeGlowMat.opacity = 0.42 + n * 0.48;
      for (const s of brakeHalos) {
        s.visible = true;
        s.scale.set(1.55, 1.15, 1);
      }
    } else if (headlightsOn) {
      tailMat.emissiveIntensity = 0.95 + n * 0.65;
      brakeGlowMat.opacity = 0.14 + n * 0.24;
      for (const s of brakeHalos) {
        s.visible = true;
        s.scale.set(0.95, 0.72, 1);
      }
    } else {
      tailMat.emissiveIntensity = 0.15;
      brakeGlowMat.opacity = 0;
      for (const s of brakeHalos) s.visible = false;
    }

    // Minimal warm interior lantern light + glowing destination board at night
    cabinLight.intensity = n * 4.8;
    cabinBulbMat.emissiveIntensity = 0.12 + n * 1.85;
    destSignMat.emissiveIntensity = 0.16 + n * 0.95;
  };

  const setRoofCargo = (cargoWeightKg: number, sackCount: number, swayRoll: number, swayPitch: number) => {
    // Base load stays visible; show extra stacked sacks/bundles/trunks smoothly proportional to cargo
    const activeCount = Math.min(
      dynamicCargoSlots.length,
      Math.max(0, Math.round(sackCount + cargoWeightKg / 28))
    );
    for (let i = 0; i < dynamicCargoSlots.length; i++) {
      dynamicCargoSlots[i].visible = i < activeCount;
    }
    cargoSwayGroup.rotation.z = THREE.MathUtils.clamp(swayRoll, -0.09, 0.09);
    cargoSwayGroup.rotation.x = THREE.MathUtils.clamp(swayPitch, -0.07, 0.07);
  };

  setSteeringVisual(0);
  setLights(false, true, 0);
  setRoofCargo(0, 0, 0, 0);

  return {
    root,
    chassisGroup,
    wheelMeshes,
    wheelSteerPivots,
    steeringWheelGroup,
    driver,
    helper,
    doorPivot,
    wiperLeft,
    wiperRight,
    contactShadow,
    speedNeedle,
    rpmNeedle,
    seatAnchors,
    exhaustWorldOrigin,
    doorOuterAnchorLocal: new THREE.Vector3(busWidth / 2 + 0.72, 0.0, 3.92),
    doorStepLocal: new THREE.Vector3(busWidth / 2 + 0.04, floorY - 0.22, 3.92),
    doorInsideAnchorLocal: new THREE.Vector3(0.76, floorY + 0.08, 3.92),
    aisleEntryLocal: new THREE.Vector3(0.0, floorY + 0.08, 3.10),
    cockpitEyeLocal: new THREE.Vector3(-0.68, floorY + 1.38, 3.68),
    gearLeverPivot,
    setDoorOpenRatio,
    setSteeringVisual,
    setLights,
    setRoofCargo,
    setMudSplatter,
    disposeMudSplatter,
  };
}
