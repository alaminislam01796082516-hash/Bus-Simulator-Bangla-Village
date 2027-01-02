import * as THREE from 'three';
import {
  ROUTE_STOPS,
  TEA_STALL_VARIANTS,
  TeaStallVariant,
} from './types';
import { ProceduralTextureSet, createSignTexture } from './textures';
import {
  ROAD_HALF_WIDTH,
  groundHeightAt,
  hash1D,
  propGroundHeightAt,
  roadBaseHeight,
  roadCenterX,
  roadHeadingAt,
} from './worldMath';
import { ArticulatedCharacter, createCharacter } from './characters';
import { ServiceZone, getServiceZoneForChunk } from './villageSimulation';
import { getMudPatchesForChunk } from './roadHazards';

export interface AnimatedActor {
  char: ArticulatedCharacter;
  type: 'elder' | 'teaMaker' | 'walker' | 'child';
  basePos: THREE.Vector3;
  walkDir: number;
  walkRange: number;
  phaseOffset: number;
  ball?: THREE.Mesh;
}

export interface StaticCollider {
  x: number;
  z: number;
  halfW: number;
  halfL: number;
  label: string;
}

interface WorldChunk {
  index: number;
  group: THREE.Group;
  actors: AnimatedActor[];
  flags: THREE.Mesh[];
  colliders: StaticCollider[];
  lanterns: Array<{ pos: THREE.Vector3; glow: THREE.Sprite }>;
  signMats: THREE.MeshStandardMaterial[];
  disposables: Array<{ dispose: () => void }>;
}

const CHUNK_LEN = 120;
const CHUNK_AHEAD = 4; // 480m ahead
const CHUNK_BEHIND = 2; // 240m behind

export class RuralWorldManager {
  private scene: THREE.Scene;
  private textures: ProceduralTextureSet;
  private maxAnisotropy: number;
  private chunks = new Map<number, WorldChunk>();

  // Shared materials for instancing/reuse
  private roadMat: THREE.MeshStandardMaterial;
  private plainMat: THREE.MeshStandardMaterial;
  private redHillMat: THREE.MeshStandardMaterial;
  private tinMat: THREE.MeshStandardMaterial;
  private thatchMat: THREE.MeshStandardMaterial;
  private barkMat: THREE.MeshStandardMaterial;
  private bambooMat: THREE.MeshStandardMaterial;
  private brickCreamMat: THREE.MeshStandardMaterial;
  private madrasaGreenMat: THREE.MeshStandardMaterial;
  private darkWoodMat: THREE.MeshStandardMaterial;
  private puddleMat: THREE.MeshStandardMaterial;
  private mudPatchMat: THREE.MeshStandardMaterial;
  private potholeDarkMat: THREE.MeshStandardMaterial;

  // Shared foliage colors & geometries
  private leafMats: THREE.MeshStandardMaterial[];
  private lanternBulbMat: THREE.MeshStandardMaterial;
  private lanternGlowMat: THREE.SpriteMaterial;
  private lanternCordMat: THREE.MeshStandardMaterial;
  private warmLights: THREE.PointLight[] = [];
  private trunkGeo: THREE.CylinderGeometry;
  private branchGeo: THREE.CylinderGeometry;
  private foliageGeo: THREE.DodecahedronGeometry;
  private flagGeo: THREE.PlaneGeometry;

  constructor(scene: THREE.Scene, textures: ProceduralTextureSet, maxAnisotropy: number) {
    this.scene = scene;
    this.textures = textures;
    this.maxAnisotropy = maxAnisotropy;

    this.roadMat = new THREE.MeshStandardMaterial({
      map: textures.kachaRoadMap,
      bumpMap: textures.kachaRoadBump,
      bumpScale: 0.14,
      roughnessMap: textures.kachaRoadRough,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.0,
      vertexColors: true,
    });

    this.plainMat = new THREE.MeshStandardMaterial({
      map: textures.grassPlainMap,
      bumpMap: textures.grassPlainBump,
      bumpScale: 0.06,
      roughness: 0.95,
      metalness: 0.0,
    });

    this.redHillMat = new THREE.MeshStandardMaterial({
      map: textures.redHillMap,
      bumpMap: textures.redHillBump,
      bumpScale: 0.14,
      roughness: 0.94,
      metalness: 0.02,
    });

    this.tinMat = new THREE.MeshStandardMaterial({
      map: textures.corrugatedTinMap,
      bumpMap: textures.corrugatedTinBump,
      bumpScale: 0.05,
      roughness: 0.56,
      metalness: 0.62,
    });

    this.thatchMat = new THREE.MeshStandardMaterial({
      map: textures.thatchRoofMap,
      roughness: 0.96,
      metalness: 0.0,
    });

    this.barkMat = new THREE.MeshStandardMaterial({
      map: textures.barkMap,
      bumpMap: textures.barkBump,
      bumpScale: 0.07,
      roughness: 0.94,
      metalness: 0.0,
    });

    this.bambooMat = new THREE.MeshStandardMaterial({ color: '#9c834c', roughness: 0.9 });
    this.brickCreamMat = new THREE.MeshStandardMaterial({ color: '#d8c7a3', roughness: 0.88 });
    this.madrasaGreenMat = new THREE.MeshStandardMaterial({ color: '#2b6f50', roughness: 0.82 });
    this.darkWoodMat = new THREE.MeshStandardMaterial({ color: '#5c3f28', roughness: 0.92 });
    this.puddleMat = new THREE.MeshStandardMaterial({
      color: '#342215',
      roughness: 0.78,
      metalness: 0.0,
      envMapIntensity: 0.0,
      emissive: '#000000',
      emissiveIntensity: 0.0,
      fog: false,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.NormalBlending,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.mudPatchMat = new THREE.MeshStandardMaterial({
      color: '#2e1f14',
      roughness: 0.88,
      metalness: 0.0,
      envMapIntensity: 0.0,
      emissive: '#000000',
      emissiveIntensity: 0.0,
      fog: false,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      blending: THREE.NormalBlending,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.potholeDarkMat = new THREE.MeshStandardMaterial({
      color: '#2b1d12',
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: 0.0,
      emissive: '#000000',
      emissiveIntensity: 0.0,
      fog: false,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      blending: THREE.NormalBlending,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    this.leafMats = [
      new THREE.MeshStandardMaterial({ color: '#3b6431', roughness: 0.86 }),
      new THREE.MeshStandardMaterial({ color: '#4c7538', roughness: 0.88 }),
      new THREE.MeshStandardMaterial({ color: '#2f5327', roughness: 0.88 }),
      new THREE.MeshStandardMaterial({ color: '#617f3e', roughness: 0.86 }),
    ];

    this.lanternBulbMat = new THREE.MeshStandardMaterial({
      color: '#ffe5a8',
      emissive: '#ff9d3b',
      emissiveIntensity: 0.12,
      roughness: 0.25,
    });
    this.lanternGlowMat = new THREE.SpriteMaterial({
      map: textures.glowSpriteMap,
      color: '#ffaa4a',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.lanternCordMat = new THREE.MeshStandardMaterial({ color: '#2b251e', roughness: 0.9 });

    // 2 pooled warm PointLights snap to the closest tea stalls / bus stands at night
    for (let i = 0; i < 2; i++) {
      const pl = new THREE.PointLight('#ffa94d', 0, 26, 1.35);
      pl.castShadow = false;
      this.scene.add(pl);
      this.warmLights.push(pl);
    }

    this.trunkGeo = new THREE.CylinderGeometry(0.18, 0.34, 3.8, 7);
    this.branchGeo = new THREE.CylinderGeometry(0.08, 0.15, 2.2, 6);
    this.foliageGeo = new THREE.DodecahedronGeometry(1.5, 1);
    this.flagGeo = new THREE.PlaneGeometry(1.3, 0.78, 5, 2);
  }

  public update(busZ: number, timeSec: number, nightBlend = 0) {
    const centerIdx = Math.floor(busZ / CHUNK_LEN);
    const minIdx = Math.max(-2, centerIdx - CHUNK_BEHIND);
    const maxIdx = centerIdx + CHUNK_AHEAD;

    // Remove out-of-range chunks
    for (const [idx, chunk] of this.chunks.entries()) {
      if (idx < minIdx || idx > maxIdx) {
        this.disposeChunk(chunk);
        this.chunks.delete(idx);
      }
    }

    // Build newly visible chunks
    for (let idx = minIdx; idx <= maxIdx; idx++) {
      if (!this.chunks.has(idx)) {
        const chunk = this.buildChunk(idx);
        this.chunks.set(idx, chunk);
        this.scene.add(chunk.group);
      }
    }

    // Update roadside tea-stall & bus-stand lantern glow in Night Mode
    const n = THREE.MathUtils.clamp(nightBlend, 0, 1);
    const flicker = 0.94 + Math.sin(timeSec * 5.2) * 0.06;
    this.lanternBulbMat.emissiveIntensity = 0.15 + n * 2.6 * flicker;
    this.lanternGlowMat.opacity = n * 0.62 * flicker;
    const nearbyLanterns: Array<{ pos: THREE.Vector3; dist: number }> = [];

    // Animate roadside actors (elders drinking, tea makers pouring, walkers, playing children)
    for (const chunk of this.chunks.values()) {
      for (const l of chunk.lanterns) {
        l.glow.visible = n > 0.04;
        const d = Math.abs(l.pos.z - busZ);
        if (n > 0.04 && d < 78) {
          nearbyLanterns.push({ pos: l.pos, dist: d });
        }
      }
      for (const sm of chunk.signMats) {
        sm.emissiveIntensity = n * 0.36;
      }

      for (const a of chunk.actors) {
        const t = timeSec + a.phaseOffset;
        if (a.type === 'elder') {
          // Subtle sip tea cycle
          const sip = Math.max(0, Math.sin(t * 0.85));
          a.char.rightArmPivot.rotation.set(-0.6 - sip * 0.65, -0.1, -0.12);
          a.char.rightForearmPivot.rotation.set(-0.85 - sip * 0.55, 0, 0);
          a.char.head.rotation.x = sip * 0.18;
          a.char.head.rotation.y = Math.sin(t * 0.45) * 0.18;
        } else if (a.type === 'teaMaker') {
          // Pouring tea up-and-down motion between kettle and cup
          const pour = Math.sin(t * 2.2);
          a.char.leftArmPivot.rotation.set(-0.8 + pour * 0.25, 0.2, 0.2);
          a.char.rightArmPivot.rotation.set(-0.65 - pour * 0.35, -0.2, -0.2);
          a.char.leftForearmPivot.rotation.set(-0.55, 0, 0);
          a.char.rightForearmPivot.rotation.set(-0.7, 0, 0);
          a.char.body.rotation.x = 0.08 + Math.max(0, pour) * 0.08;
        } else if (a.type === 'walker') {
          const offset = Math.sin(t * 0.38) * a.walkRange;
          const dir = Math.cos(t * 0.38) >= 0 ? 1 : -1;
          const z = a.basePos.z + offset;
          const x = a.basePos.x;
          a.char.group.position.set(x, propGroundHeightAt(x, z), z);
          a.char.group.rotation.y = dir > 0 ? 0 : Math.PI;
          a.char.poseWalk(t * 5.2, 0.85);
        } else if (a.type === 'child') {
          const rad = 2.4;
          const cx = a.basePos.x + Math.cos(t * 1.15) * rad;
          const cz = a.basePos.z + Math.sin(t * 1.15) * rad;
          a.char.group.position.set(cx, propGroundHeightAt(cx, cz), cz);
          a.char.group.rotation.y = -t * 1.15;
          a.char.poseWalk(t * 8.4, 1.0);
          if (a.ball) {
            a.ball.position.y = Math.abs(Math.sin(t * 4.5)) * 1.15 + 0.16;
            a.ball.position.x = Math.sin(t * 1.2) * 1.4;
          }
        }
      }

      // Gentle Bangladesh flag wave at schools
      for (const flag of chunk.flags) {
        flag.rotation.y = Math.sin(timeSec * 2.4 + flag.position.x) * 0.22;
      }
    }

    // Snap the 2 pooled warm PointLights to the nearest roadside lanterns
    nearbyLanterns.sort((a, b) => a.dist - b.dist);
    for (let i = 0; i < this.warmLights.length; i++) {
      const pl = this.warmLights[i];
      const target = nearbyLanterns[i];
      if (target && n > 0.04) {
        pl.position.copy(target.pos);
        pl.intensity = n * 16.5 * flicker;
      } else {
        pl.intensity = 0;
      }
    }
  }

  public getActiveColliders(nearZ: number, range = 90): StaticCollider[] {
    const out: StaticCollider[] = [];
    for (const chunk of this.chunks.values()) {
      for (const c of chunk.colliders) {
        if (Math.abs(c.z - nearZ) <= range) out.push(c);
      }
    }
    return out;
  }

  private buildChunk(chunkIdx: number): WorldChunk {
    const group = new THREE.Group();
    const actors: AnimatedActor[] = [];
    const flags: THREE.Mesh[] = [];
    const colliders: StaticCollider[] = [];
    const lanterns: Array<{ pos: THREE.Vector3; glow: THREE.Sprite }> = [];
    const signMats: THREE.MeshStandardMaterial[] = [];
    const disposables: Array<{ dispose: () => void }> = [];

    const zStart = chunkIdx * CHUNK_LEN;
    const zEnd = zStart + CHUNK_LEN;
    const segZ = 24;

    // 1. KACHA DIRT ROAD RIBBON (feathered uneven shoulders, winding centerline + actual potholes)
    const segX = 14;
    const roadVerts: number[] = [];
    const roadColors: number[] = [];
    const roadUVs: number[] = [];
    const roadIndices: number[] = [];
    const rw = ROAD_HALF_WIDTH + 2.15; // wide soft dusty shoulder feather

    for (let iz = 0; iz <= segZ; iz++) {
      const tz = iz / segZ;
      const z = zStart + tz * CHUNK_LEN;
      const cx = roadCenterX(z);
      const edgeWaveL = Math.sin(z * 0.14) * 0.38 + Math.sin(z * 0.37) * 0.18;
      const edgeWaveR = Math.cos(z * 0.16) * 0.38 + Math.sin(z * 0.31 + 1.4) * 0.18;

      for (let ix = 0; ix <= segX; ix++) {
        const tx = ix / segX;
        let lx = (tx - 0.5) * 2 * rw;
        const absRatio = Math.min(1, Math.abs(lx) / rw);

        // Organic undulating shoulder width instead of a hard ruler-straight edge
        if (absRatio > 0.65) {
          const edgeBlend = (absRatio - 0.65) / 0.35;
          lx += (lx < 0 ? edgeWaveR : edgeWaveL) * edgeBlend;
        }

        const x = cx + lx;
        let y = groundHeightAt(x, z) + 0.018;
        // Uneven dusty shoulder settling down smoothly into flanking grass plain
        if (absRatio > 0.72) {
          const drop = (absRatio - 0.72) / 0.28;
          y -= drop * drop * 0.055 + Math.sin(z * 0.55 + ix * 1.3) * 0.018 * drop;
        }
        roadVerts.push(x, y, z);
        roadUVs.push(tx, tz);

        // Darken pothole dips & gently blend outer shoulders toward dry olive-brown grass/dust
        const baseY = roadBaseHeight(z);
        const diff = y - baseY;
        const potholeShade = Math.max(0.54, Math.min(1.06, 1.0 + diff * 1.55));
        const shoulderT = Math.max(0, (Math.abs(lx) - (ROAD_HALF_WIDTH - 0.3)) / 2.45);
        const clampedT = Math.min(1, shoulderT);
        const rCol = potholeShade * (1.0 - clampedT * 0.18);
        const gCol = potholeShade * (0.96 - clampedT * 0.08);
        const bCol = potholeShade * (0.89 - clampedT * 0.24);
        roadColors.push(rCol, gCol, bCol);
      }
    }
    for (let iz = 0; iz < segZ; iz++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = iz * (segX + 1) + ix;
        const b = a + 1;
        const c = (iz + 1) * (segX + 1) + ix;
        const d = c + 1;
        roadIndices.push(a, c, b, b, c, d);
      }
    }
    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadVerts, 3));
    roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUVs, 2));
    roadGeo.setAttribute('color', new THREE.Float32BufferAttribute(roadColors, 3));
    roadGeo.setIndex(roadIndices);
    roadGeo.computeVertexNormals();
    disposables.push(roadGeo);

    const roadMesh = new THREE.Mesh(roadGeo, this.roadMat);
    roadMesh.receiveShadow = true;
    group.add(roadMesh);

    // 2. FLANKING RURAL PLAINS & LIGHT-REDDISH HILLS (both sides)
    for (const side of [-1, 1]) {
      const pSegX = 16;
      const pSegZ = 14;
      const pVerts: number[] = [];
      const pUVs: number[] = [];
      const pIdx: number[] = [];
      const pColors: number[] = [];

      for (let iz = 0; iz <= pSegZ; iz++) {
        const tz = iz / pSegZ;
        const z = zStart + tz * CHUNK_LEN;
        const cx = roadCenterX(z);
        for (let ix = 0; ix <= pSegX; ix++) {
          const tx = ix / pSegX;
          const dist = ROAD_HALF_WIDTH + 0.25 + Math.pow(tx, 1.35) * 140;
          const x = cx + side * dist;
          const y = groundHeightAt(x, z) - 0.035;
          pVerts.push(x, y, z);
          pUVs.push(tx * 4, tz * 2);

          // Blend vertex color subtly toward light reddish (হালকা লাল) on elevated hills
          const elev = Math.max(0, y - roadBaseHeight(z) - 1.2);
          const hillBlend = Math.min(1, elev / 8.5);
          const r = THREE.MathUtils.lerp(0.86, 1.15, hillBlend);
          const g = THREE.MathUtils.lerp(0.95, 0.72, hillBlend);
          const b = THREE.MathUtils.lerp(0.78, 0.58, hillBlend);
          pColors.push(r, g, b);
        }
      }
      for (let iz = 0; iz < pSegZ; iz++) {
        for (let ix = 0; ix < pSegX; ix++) {
          const a = iz * (pSegX + 1) + ix;
          const b = a + 1;
          const c = (iz + 1) * (pSegX + 1) + ix;
          const d = c + 1;
          if (side === 1) {
            pIdx.push(a, c, b, b, c, d);
          } else {
            pIdx.push(a, b, c, b, d, c);
          }
        }
      }

      const plainGeo = new THREE.BufferGeometry();
      plainGeo.setAttribute('position', new THREE.Float32BufferAttribute(pVerts, 3));
      plainGeo.setAttribute('uv', new THREE.Float32BufferAttribute(pUVs, 2));
      plainGeo.setAttribute('color', new THREE.Float32BufferAttribute(pColors, 3));
      plainGeo.setIndex(pIdx);
      plainGeo.computeVertexNormals();
      disposables.push(plainGeo);

      const plainMat = this.plainMat.clone();
      plainMat.vertexColors = true;
      disposables.push(plainMat);
      const plainMesh = new THREE.Mesh(plainGeo, plainMat);
      plainMesh.receiveShadow = true;
      group.add(plainMesh);
    }

    // 3. SCULPTED LIGHT-REDDISH (হালকা লাল) ROCKY STRATA HILLS ON BOTH SIDES
    const hillCount = 3 + Math.floor(hash1D(chunkIdx * 4.7) * 3);
    for (let h = 0; h < hillCount; h++) {
      const hr = hash1D(chunkIdx * 13.1 + h * 7.7);
      const side = h % 2 === 0 ? 1 : -1;
      const z = zStart + (0.12 + hr * 0.78) * CHUNK_LEN;
      const isLarge = hr > 0.56;
      const dist = isLarge ? 56 + hash1D(chunkIdx * 5 + h) * 38 : 29 + hash1D(chunkIdx * 9 + h) * 20;
      const x = roadCenterX(z) + side * dist;
      const y = propGroundHeightAt(x, z) - 2.0;

      const rad = isLarge ? 18 + hr * 14 : 9 + hr * 7;
      const height = isLarge ? 13 + hr * 12 : 5 + hr * 5.5;
      const hillGeo = new THREE.ConeGeometry(rad, height, 9, 3);
      // Organic rocky ridges displacement
      const pos = hillGeo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vy = pos.getY(i);
        const vz = pos.getZ(i);
        if (vy > -height * 0.45) {
          const jitter = 0.8 + hash1D(i * 3.1 + chunkIdx * 17 + h) * 0.36;
          pos.setXYZ(i, vx * jitter, vy * (0.9 + hash1D(i * 2.3) * 0.2), vz * jitter);
        }
      }
      hillGeo.computeVertexNormals();
      disposables.push(hillGeo);

      const hillMesh = new THREE.Mesh(hillGeo, this.redHillMat);
      hillMesh.position.set(x, y + height * 0.42, z);
      hillMesh.scale.set(1.3, 1.0, 1.15);
      hillMesh.castShadow = false;
      hillMesh.receiveShadow = true;
      group.add(hillMesh);
    }

    // 4. VARIED POTHOLE DECALS (shallow, deep, wide) & DETERMINISTIC MUD PATCHES (গর্ত ও কাদা)
    for (let p = 0; p < 4; p++) {
      const pr = hash1D(chunkIdx * 23.3 + p * 5.9);
      if (pr > 0.4 && chunkIdx >= 0) {
        const pz = zStart + pr * CHUNK_LEN;
        const px = roadCenterX(pz) + (hash1D(chunkIdx + p * 19.1) - 0.5) * 6.5;
        const py = groundHeightAt(px, pz) + 0.035;
        const isWide = p === 1;
        const isDeep = p === 2;
        const geo = new THREE.CircleGeometry(isWide ? 1.55 + pr * 0.65 : isDeep ? 0.92 + pr * 0.35 : 0.72 + pr * 0.32, 12);
        disposables.push(geo);
        const hole = new THREE.Mesh(geo, isDeep ? this.puddleMat : this.potholeDarkMat);
        hole.rotation.x = -Math.PI / 2;
        hole.position.set(px, py, pz);
        hole.receiveShadow = true;
        if (isWide) hole.scale.set(1.3, 0.85, 1);
        group.add(hole);
      }
    }

    const mudPatches = getMudPatchesForChunk(chunkIdx);
    for (const mp of mudPatches) {
      const mudGeo = new THREE.CircleGeometry(1.0, 14);
      disposables.push(mudGeo);
      const mudMesh = new THREE.Mesh(mudGeo, this.mudPatchMat);
      mudMesh.rotation.x = -Math.PI / 2;
      mudMesh.rotation.z = mp.rotY;
      mudMesh.scale.set(mp.rx, mp.rz, 1);
      mudMesh.position.set(mp.x, groundHeightAt(mp.x, mp.z) + 0.042, mp.z);
      mudMesh.receiveShadow = true;
      group.add(mudMesh);

      // Darker matte inner wet-mud rut core for clear brown readability from any angle/distance
      const coreGeo = new THREE.CircleGeometry(0.68, 10);
      disposables.push(coreGeo);
      const core = new THREE.Mesh(coreGeo, this.puddleMat);
      core.rotation.x = -Math.PI / 2;
      core.rotation.z = mp.rotY;
      core.scale.set(mp.rx * 0.82, mp.rz * 0.76, 1);
      core.position.set(mp.x, groundHeightAt(mp.x, mp.z) + 0.052, mp.z);
      core.receiveShadow = true;
      group.add(core);
    }

    // 5. DETAILED MULTI-PART TREES ALONG BOTH SIDES (banyan/mango/jackfruit clusters)
    const treeCount = 16;
    for (let t = 0; t < treeCount; t++) {
      const tr = hash1D(chunkIdx * 31.7 + t * 11.3);
      const side = t % 2 === 0 ? 1 : -1;
      const z = zStart + ((t + tr * 0.75) / treeCount) * CHUNK_LEN;
      const dist = 10.5 + tr * 24;
      const x = roadCenterX(z) + side * dist;
      // Avoid blocking bus stops on left side (+X)
      if (side === 1 && this.isNearAnyStop(z, 22) && dist < 17) continue;

      const tree = this.createDetailedTree(chunkIdx * 100 + t);
      tree.position.set(x, propGroundHeightAt(x, z) - 0.15, z);
      group.add(tree);
    }

    // 6. BUS STANDS (when chunk contains a scheduled route stop)
    for (const stop of ROUTE_STOPS) {
      if (stop.z >= zStart && stop.z < zEnd) {
        const standGroup = this.buildBusStand(stop.nameBn, stop.landmarkNote, stop.z, lanterns, signMats, disposables);
        group.add(standGroup);
        colliders.push({
          x: roadCenterX(stop.z) + ROAD_HALF_WIDTH + 3.2,
          z: stop.z,
          halfW: 1.9,
          halfL: 5.4,
          label: 'stand',
        });
      }
    }

    // 6b. ROADSIDE MECHANIC GARAGE & FUEL PUMP ZONES (shared deterministic coordinates)
    const serviceZone = getServiceZoneForChunk(chunkIdx);
    if (serviceZone) {
      if (serviceZone.kind === 'garage') {
        group.add(this.buildMechanicGarage(serviceZone, lanterns, signMats, disposables));
        colliders.push({
          x: serviceZone.buildingX + 1.2,
          z: serviceZone.z,
          halfW: 2.3,
          halfL: 4.5,
          label: 'garage_shed',
        });
      } else {
        group.add(this.buildFuelPump(serviceZone, lanterns, signMats, disposables));
        colliders.push({
          x: serviceZone.buildingX + 1.5,
          z: serviceZone.z,
          halfW: 2.2,
          halfL: 4.8,
          label: 'fuel_station',
        });
      }
    }

    // 7. RANDOMIZED RURAL LANDMARKS (School / Madrasa / Haat-Bazaar)
    const lmRand = hash1D(chunkIdx * 17.9 + 5.1);
    const lmZ = zStart + 42 + lmRand * 32;
    const isNearStop = this.isNearAnyStop(lmZ, 30);
    if (!isNearStop && chunkIdx >= 0) {
      if (chunkIdx % 5 === 1) {
        const school = this.buildSchool(lmZ, -1, flags, actors, disposables);
        group.add(school);
      } else if (chunkIdx % 5 === 3) {
        const madrasa = this.buildMadrasa(lmZ, lmRand > 0.5 ? -1 : 1, disposables);
        group.add(madrasa);
      } else if (chunkIdx % 4 === 2) {
        const bazaar = this.buildHaatBazaar(lmZ, -1, actors, disposables);
        group.add(bazaar);
        colliders.push({
          x: roadCenterX(lmZ) - (ROAD_HALF_WIDTH + 8.5),
          z: lmZ,
          halfW: 2.2,
          halfL: 9.0,
          label: 'bazaar',
        });
      }
    }

    // 8. 20 BANGLADESHI TEA STALL VARIANTS (spawned randomly along the route, not all at once)
    const spawnTea = hash1D(chunkIdx * 41.3 + 2.7);
    if (chunkIdx >= 0 && spawnTea > 0.28) {
      const variantIdx = Math.floor(hash1D(chunkIdx * 73.1 + 9.4) * TEA_STALL_VARIANTS.length);
      const variant = TEA_STALL_VARIANTS[variantIdx];
      const side: -1 | 1 = spawnTea > 0.64 ? -1 : 1;
      const stallZ = zStart + 24 + hash1D(chunkIdx * 19.7) * 72;
      const overlapsService = serviceZone && side === 1 && Math.abs(stallZ - serviceZone.z) < 22;
      if (!this.isNearAnyStop(stallZ, 20) && !overlapsService) {
        const stall = this.buildTeaStall(variant, stallZ, side, chunkIdx, actors, lanterns, signMats, disposables);
        group.add(stall);
        colliders.push({
          x: roadCenterX(stallZ) + side * (ROAD_HALF_WIDTH + 4.4),
          z: stallZ,
          halfW: 1.9,
          halfL: 2.35,
          label: 'tea_stall',
        });
      }
    }

    // 9. WALKING PEDESTRIANS ON ROAD SHOULDERS
    const pedCount = 2 + Math.floor(hash1D(chunkIdx * 29.1) * 2);
    for (let i = 0; i < pedCount; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const pz = zStart + 18 + hash1D(chunkIdx * 11.7 + i * 31) * 80;
      const px = roadCenterX(pz) + side * (ROAD_HALF_WIDTH + 1.5 + hash1D(chunkIdx + i * 5) * 1.1);
      const walker = createCharacter({
        seed: chunkIdx * 500 + i * 17,
        lungiMaps: this.textures.lungiMaps,
      });
      walker.group.position.set(px, propGroundHeightAt(px, pz), pz);
      group.add(walker.group);
      actors.push({
        char: walker,
        type: 'walker',
        basePos: new THREE.Vector3(px, 0, pz),
        walkDir: i % 2 === 0 ? 1 : -1,
        walkRange: 7 + hash1D(i * 3 + chunkIdx) * 8,
        phaseOffset: hash1D(chunkIdx * 7 + i) * 10,
      });
    }

    // 10. CHILDREN PLAYING NEAR VILLAGE FIELDS / SCHOOLS
    if (chunkIdx >= 0 && hash1D(chunkIdx * 53.9) > 0.45) {
      const side = hash1D(chunkIdx * 13.5) > 0.5 ? -1 : 1;
      const cz = zStart + 64 + hash1D(chunkIdx * 21.1) * 24;
      const cx = roadCenterX(cz) + side * (ROAD_HALF_WIDTH + 5.8);
      if (!this.isNearAnyStop(cz, 20)) {
        const ball = new THREE.Mesh(
          new THREE.SphereGeometry(0.16, 10, 8),
          new THREE.MeshStandardMaterial({ color: '#d94832', roughness: 0.65 })
        );
        ball.position.set(cx, propGroundHeightAt(cx, cz) + 0.16, cz);
        group.add(ball);
        for (let k = 0; k < 2; k++) {
          const child = createCharacter({
            seed: chunkIdx * 900 + k * 23,
            lungiMaps: this.textures.lungiMaps,
            isChild: true,
          });
          child.group.position.set(cx + (k === 0 ? -1.8 : 1.8), propGroundHeightAt(cx, cz), cz);
          group.add(child.group);
          actors.push({
            char: child,
            type: 'child',
            basePos: new THREE.Vector3(cx, 0, cz),
            walkDir: 1,
            walkRange: 2.2,
            phaseOffset: k * Math.PI,
            ball: k === 0 ? ball : undefined,
          });
        }
      }
    }

    // 11. SMALL BAMBOO MILESTONE / KM POST
    if (chunkIdx >= 0 && chunkIdx % 2 === 0) {
      const mz = zStart + 10;
      const mx = roadCenterX(mz) + ROAD_HALF_WIDTH + 1.05;
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.72, 0.14),
        new THREE.MeshStandardMaterial({ color: '#d8d0ba', roughness: 0.9 })
      );
      post.position.set(mx, propGroundHeightAt(mx, mz) + 0.36, mz);
      group.add(post);
      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(0.3, 0.18, 0.15),
        new THREE.MeshStandardMaterial({ color: '#c88424', roughness: 0.85 })
      );
      cap.position.set(mx, propGroundHeightAt(mx, mz) + 0.68, mz);
      group.add(cap);
    }

    return { index: chunkIdx, group, actors, flags, colliders, lanterns, signMats, disposables };
  }

  private isNearAnyStop(z: number, radius: number): boolean {
    return ROUTE_STOPS.some((s) => Math.abs(s.z - z) < radius);
  }

  /** Composite multi-part detailed tree (curved trunk, branches, layered foliage puffs). */
  private createDetailedTree(seed: number): THREE.Group {
    const g = new THREE.Group();
    const r = (k: number) => hash1D(seed * 1.37 + k * 7.13);
    const scale = 0.82 + r(1) * 0.56;

    const trunk = new THREE.Mesh(this.trunkGeo, this.barkMat);
    trunk.position.y = 1.9;
    trunk.rotation.z = (r(2) - 0.5) * 0.14;
    trunk.castShadow = true;
    g.add(trunk);

    // 2 branching limbs
    for (let b = 0; b < 2; b++) {
      const br = new THREE.Mesh(this.branchGeo, this.barkMat);
      br.position.set(b === 0 ? 0.55 : -0.5, 3.2, (r(3 + b) - 0.5) * 0.4);
      br.rotation.z = b === 0 ? -0.62 : 0.58;
      g.add(br);
    }

    // 4-5 layered canopy foliage clusters with varied green shade
    const leafCount = 4 + Math.floor(r(5) * 2);
    for (let i = 0; i < leafCount; i++) {
      const mat = this.leafMats[(seed + i) % this.leafMats.length];
      const puff = new THREE.Mesh(this.foliageGeo, mat);
      const ang = (i / leafCount) * Math.PI * 2 + r(6);
      const rad = i === 0 ? 0 : 1.05 + r(7 + i) * 0.55;
      puff.position.set(
        Math.cos(ang) * rad,
        i === 0 ? 4.85 : 3.9 + r(12 + i) * 0.85,
        Math.sin(ang) * rad
      );
      const ps = i === 0 ? 1.15 : 0.72 + r(20 + i) * 0.38;
      puff.scale.set(ps * 1.18, ps * 0.82, ps);
      puff.castShadow = true;
      g.add(puff);
    }

    g.scale.setScalar(scale);
    return g;
  }

  /** Authentic rural Bangladeshi bus stand shed on the left (+X) kerbside. */
  private buildBusStand(
    nameBn: string,
    noteBn: string,
    z: number,
    lanterns: Array<{ pos: THREE.Vector3; glow: THREE.Sprite }>,
    signMats: THREE.MeshStandardMaterial[],
    disposables: Array<{ dispose: () => void }>
  ): THREE.Group {
    const g = new THREE.Group();
    const x = roadCenterX(z) + ROAD_HALF_WIDTH + 3.2;
    const y = propGroundHeightAt(x, z);
    g.position.set(x, y, z);
    g.rotation.y = roadHeadingAt(z) - Math.PI / 2;

    // Concrete platform slab
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(10.5, 0.28, 3.6),
      new THREE.MeshStandardMaterial({ color: '#9c9586', roughness: 0.94 })
    );
    slab.position.y = 0.14;
    slab.receiveShadow = true;
    g.add(slab);

    // Steel poles & corrugated tin passenger shelter roof
    for (const px of [-4.2, -1.4, 1.4, 4.2]) {
      for (const pz of [-1.2, 1.2]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.9, 6), this.darkWoodMat);
        pole.position.set(px, 1.55, pz);
        g.add(pole);
      }
    }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(11.0, 0.14, 4.0), this.tinMat);
    roof.position.set(0, 3.05, 0);
    roof.rotation.x = 0.12;
    roof.castShadow = true;
    g.add(roof);

    // Back wall of shelter
    const backWall = new THREE.Mesh(
      new THREE.BoxGeometry(9.8, 2.2, 0.18),
      this.brickCreamMat
    );
    backWall.position.set(0, 1.38, -1.4);
    g.add(backWall);

    // Waiting bench
    const bench = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.12, 0.55), this.darkWoodMat);
    bench.position.set(0, 0.6, -0.8);
    g.add(bench);

    // Hanging warm shelter bulb lantern for night stops
    const bulbCord = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.45, 5), this.lanternCordMat);
    bulbCord.position.set(0, 2.75, 0.45);
    g.add(bulbCord);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), this.lanternBulbMat);
    bulb.position.set(0, 2.48, 0.45);
    g.add(bulb);
    const bulbGlow = new THREE.Sprite(this.lanternGlowMat);
    bulbGlow.position.set(0, 2.48, 0.45);
    bulbGlow.scale.set(3.2, 3.2, 1);
    bulbGlow.visible = false;
    g.add(bulbGlow);
    lanterns.push({ pos: new THREE.Vector3(x - 0.6, y + 2.55, z), glow: bulbGlow });

    // Prominent Bengali Bus Stand Signboard
    const signTex = createSignTexture(
      `${nameBn} বাস স্ট্যান্ড`,
      noteBn,
      '#1e4d38',
      '#f8eccb',
      '#e5b44c',
      this.maxAnisotropy
    );
    disposables.push(signTex);
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.6,
      emissive: '#f5d790',
      emissiveMap: signTex,
      emissiveIntensity: 0,
    });
    disposables.push(signMat);
    signMats.push(signMat);

    const signBoard = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 1.45), signMat);
    signBoard.position.set(0, 3.78, 1.45);
    g.add(signBoard);

    // Side stand pole facing road
    const sidePole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 4.0, 6), this.darkWoodMat);
    sidePole.position.set(-5.8, 2.0, 1.2);
    g.add(sidePole);

    const roadSign = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.85, 0.08), signMat);
    roadSign.position.set(-5.8, 3.4, 1.2);
    roadSign.rotation.y = Math.PI / 2;
    g.add(roadSign);

    return g;
  }

  /** One of 20 unique Bangladeshi rural tea stall variants with animated elders & tea maker. */
  private buildTeaStall(
    v: TeaStallVariant,
    z: number,
    side: -1 | 1,
    chunkIdx: number,
    actors: AnimatedActor[],
    lanterns: Array<{ pos: THREE.Vector3; glow: THREE.Sprite }>,
    signMats: THREE.MeshStandardMaterial[],
    disposables: Array<{ dispose: () => void }>
  ): THREE.Group {
    const g = new THREE.Group();
    const x = roadCenterX(z) + side * (ROAD_HALF_WIDTH + 4.4);
    const y = propGroundHeightAt(x, z);
    g.position.set(x, y, z);
    g.rotation.y = roadHeadingAt(z) + (side === 1 ? -Math.PI / 2 : Math.PI / 2);

    const wallMat = new THREE.MeshStandardMaterial({ color: v.wallColor, roughness: 0.9 });
    const awningMat = new THREE.MeshStandardMaterial({ color: v.awningColor, roughness: 0.78 });
    const roofMat =
      v.roofStyle === 'thatch'
        ? this.thatchMat
        : v.roofStyle === 'tin'
          ? this.tinMat
          : awningMat;

    // Stall plinth
    const floor = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.16, 3.2), this.darkWoodMat);
    floor.position.y = 0.08;
    g.add(floor);

    // Back & side half walls
    const back = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.2, 0.14), wallMat);
    back.position.set(0, 1.2, -1.35);
    g.add(back);

    for (const sx of [-2.05, 2.05]) {
      const sideW = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.5, 2.8), wallMat);
      sideW.position.set(sx, 0.85, 0);
      g.add(sideW);
    }

    // Bamboo support posts
    for (const px of [-2.0, 2.0]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.45, 6), this.bambooMat);
      post.position.set(px, 1.25, 1.4);
      g.add(post);
    }

    // Sloped roof + extended cloth awning
    const roof = new THREE.Mesh(new THREE.BoxGeometry(4.9, 0.14, 3.6), roofMat);
    roof.position.set(0, 2.42, 0.1);
    roof.rotation.x = 0.16;
    roof.castShadow = true;
    g.add(roof);

    const awning = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.05, 1.4), awningMat);
    awning.position.set(0, 2.1, 2.25);
    awning.rotation.x = 0.38;
    g.add(awning);

    // Counter table with stove, kettle, and biscuit jars
    const counter = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.82, 0.68), this.darkWoodMat);
    counter.position.set(0, 0.49, 0.85);
    g.add(counter);

    const stove = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.25, 0.26, 10),
      new THREE.MeshStandardMaterial({ color: '#3b3733', roughness: 0.78 })
    );
    stove.position.set(-0.95, 1.03, 0.82);
    g.add(stove);

    const kettle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.19, 0.26, 10),
      new THREE.MeshStandardMaterial({ color: '#a8aaac', metalness: 0.78, roughness: 0.36 })
    );
    kettle.position.set(-0.95, 1.28, 0.82);
    g.add(kettle);

    if (v.hasBiscuitRack) {
      for (let j = 0; j < 3; j++) {
        const jar = new THREE.Mesh(
          new THREE.CylinderGeometry(0.09, 0.09, 0.24, 8),
          new THREE.MeshStandardMaterial({ color: '#c4a97d', roughness: 0.3, transparent: true, opacity: 0.8 })
        );
        jar.position.set(0.4 + j * 0.34, 1.02, 0.82);
        g.add(jar);
      }
    }

    if (v.hasBananaBunch) {
      const banana = new THREE.Mesh(
        new THREE.ConeGeometry(0.2, 0.56, 7),
        new THREE.MeshStandardMaterial({ color: '#d8b636', roughness: 0.72 })
      );
      banana.rotation.x = Math.PI;
      banana.position.set(1.82, 1.78, 1.32);
      g.add(banana);
    }

    // Warm hanging tea-stall lantern (হারিকেন / বাল্ব) under awning for Night Mode
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.36, 5), this.lanternCordMat);
    cord.position.set(0.25, 2.05, 1.65);
    g.add(cord);
    const lanternGlass = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), this.lanternBulbMat);
    lanternGlass.position.set(0.25, 1.82, 1.65);
    g.add(lanternGlass);
    const lanternGlow = new THREE.Sprite(this.lanternGlowMat);
    lanternGlow.position.set(0.25, 1.82, 1.65);
    lanternGlow.scale.set(2.9, 2.9, 1);
    lanternGlow.visible = false;
    g.add(lanternGlow);
    lanterns.push({ pos: new THREE.Vector3(x - side * 1.1, y + 2.1, z), glow: lanternGlow });

    // Bengali tea stall signboard
    const signTex = createSignTexture(
      v.nameBn,
      'গরম চা • বিস্কুট • পান',
      '#1e261f',
      '#f8eccb',
      v.accentColor,
      this.maxAnisotropy
    );
    disposables.push(signTex);
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.65,
      emissive: '#f7cf86',
      emissiveMap: signTex,
      emissiveIntensity: 0,
    });
    disposables.push(signMat);
    signMats.push(signMat);

    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 0.88), signMat);
    sign.position.set(0, 2.75, 1.55);
    g.add(sign);

    // Bamboo benches outside front
    for (let b = 0; b < v.benchCount; b++) {
      const bx = -1.2 + b * 2.1;
      const bench = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.09, 0.42), this.bambooMat);
      bench.position.set(bx, 0.48, 2.35);
      g.add(bench);
      for (const lx of [-0.7, 0.7]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.48, 6), this.bambooMat);
        leg.position.set(bx + lx, 0.24, 2.35);
        g.add(leg);
      }
    }

    // Animated Tea Maker standing behind counter preparing tea
    const maker = createCharacter({
      seed: chunkIdx * 70 + v.id * 11,
      lungiMaps: this.textures.lungiMaps,
      isTeaMaker: true,
    });
    maker.group.position.set(-0.65, 0.16, 0.18);
    g.add(maker.group);
    actors.push({
      char: maker,
      type: 'teaMaker',
      basePos: new THREE.Vector3(0, 0, 0),
      walkDir: 0,
      walkRange: 0,
      phaseOffset: v.id * 0.7,
    });

    // Animated Elderly Locals sitting on benches drinking tea
    for (let e = 0; e < Math.min(3, v.elderCount); e++) {
      const elder = createCharacter({
        seed: chunkIdx * 90 + v.id * 19 + e * 7,
        lungiMaps: this.textures.lungiMaps,
        isElder: true,
        hasCup: true,
      });
      elder.poseSit();
      elder.group.position.set(-1.55 + e * 1.15, 0.12, 2.32);
      elder.group.rotation.y = Math.PI + (e - 1) * 0.25; // facing stall/tea maker
      g.add(elder.group);
      actors.push({
        char: elder,
        type: 'elder',
        basePos: new THREE.Vector3(0, 0, 0),
        walkDir: 0,
        walkRange: 0,
        phaseOffset: e * 1.9 + v.id * 0.5,
      });
    }

    return g;
  }

  /** Rural Bangladeshi Primary School (বিদ্যালয়) with flag pole. */
  private buildSchool(
    z: number,
    side: -1 | 1,
    flags: THREE.Mesh[],
    _actors: AnimatedActor[],
    disposables: Array<{ dispose: () => void }>
  ): THREE.Group {
    const g = new THREE.Group();
    const x = roadCenterX(z) + side * (ROAD_HALF_WIDTH + 13.5);
    g.position.set(x, propGroundHeightAt(x, z), z);
    g.rotation.y = roadHeadingAt(z) + (side === 1 ? -Math.PI / 2 : Math.PI / 2);

    const bldg = new THREE.Mesh(
      new THREE.BoxGeometry(14.5, 3.6, 5.2),
      new THREE.MeshStandardMaterial({ color: '#e2cf9f', roughness: 0.9 })
    );
    bldg.position.y = 1.8;
    bldg.castShadow = true;
    g.add(bldg);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(15.2, 0.45, 6.2), this.tinMat);
    roof.position.set(0, 3.85, 0.35);
    roof.rotation.x = 0.08;
    g.add(roof);

    // Veranda pillars
    for (let px = -6; px <= 6; px += 3) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.2, 0.32), this.brickCreamMat);
      pil.position.set(px, 1.6, 2.95);
      g.add(pil);
    }

    // Windows
    const winMat = new THREE.MeshStandardMaterial({ color: '#2b4a3e', roughness: 0.7 });
    for (let wx = -5; wx <= 5; wx += 2.5) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 0.1), winMat);
      w.position.set(wx, 1.9, 2.62);
      g.add(w);
    }

    // Signboard
    const signTex = createSignTexture(
      'সরকারি প্রাথমিক বিদ্যালয়',
      'শিক্ষাই জাতির মেরুদণ্ড',
      '#245940',
      '#f7ecd1',
      '#e5b144',
      this.maxAnisotropy
    );
    disposables.push(signTex);
    const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.65 });
    disposables.push(signMat);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 1.25), signMat);
    sign.position.set(0, 4.45, 2.95);
    g.add(sign);

    // Bangladesh Flag on pole
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.07, 5.8, 6),
      new THREE.MeshStandardMaterial({ color: '#d0d0d0', metalness: 0.5, roughness: 0.45 })
    );
    pole.position.set(8.2, 2.9, 4.8);
    g.add(pole);

    const flagMat = new THREE.MeshStandardMaterial({ color: '#1b6d46', side: THREE.DoubleSide, roughness: 0.8 });
    disposables.push(flagMat);
    const flag = new THREE.Mesh(this.flagGeo, flagMat);
    flag.position.set(8.85, 5.2, 4.8);
    const circle = new THREE.Mesh(
      new THREE.CircleGeometry(0.22, 12),
      new THREE.MeshBasicMaterial({ color: '#d93232', side: THREE.DoubleSide })
    );
    circle.position.set(-0.08, 0, 0.01);
    flag.add(circle);
    g.add(flag);
    flags.push(flag);

    return g;
  }

  /** Rural Bangladeshi Madrasa (মাদ্রাসা) with small emerald dome & arches. */
  private buildMadrasa(
    z: number,
    side: -1 | 1,
    disposables: Array<{ dispose: () => void }>
  ): THREE.Group {
    const g = new THREE.Group();
    const x = roadCenterX(z) + side * (ROAD_HALF_WIDTH + 13.0);
    g.position.set(x, propGroundHeightAt(x, z), z);
    g.rotation.y = roadHeadingAt(z) + (side === 1 ? -Math.PI / 2 : Math.PI / 2);

    const body = new THREE.Mesh(new THREE.BoxGeometry(11.5, 4.2, 5.5), this.brickCreamMat);
    body.position.y = 2.1;
    body.castShadow = true;
    g.add(body);

    const band = new THREE.Mesh(new THREE.BoxGeometry(11.7, 0.65, 5.7), this.madrasaGreenMat);
    band.position.y = 4.15;
    g.add(band);

    // Central dome & flanking small minarets
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1.5, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
      this.madrasaGreenMat
    );
    dome.position.set(0, 4.4, 0);
    g.add(dome);

    for (const mx of [-5.2, 5.2]) {
      const min = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.42, 6.2, 8), this.brickCreamMat);
      min.position.set(mx, 3.1, 2.5);
      g.add(min);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.1, 8), this.madrasaGreenMat);
      cap.position.set(mx, 6.75, 2.5);
      g.add(cap);
    }

    const signTex = createSignTexture(
      'নূরানী ও দাখিল মাদ্রাসা',
      'আলোর পথে গ্রাম বাংলা',
      '#1e5740',
      '#f7ecd1',
      '#e4bd54',
      this.maxAnisotropy
    );
    disposables.push(signTex);
    const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.65 });
    disposables.push(signMat);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 1.2), signMat);
    sign.position.set(0, 3.2, 2.86);
    g.add(sign);

    return g;
  }

  /** Rural Haat / Bazaar (হাট-বাজার) cluster of tin shops, colorful tarpaulins, sacks. */
  private buildHaatBazaar(
    z: number,
    side: -1 | 1,
    _actors: AnimatedActor[],
    disposables: Array<{ dispose: () => void }>
  ): THREE.Group {
    const g = new THREE.Group();
    const x = roadCenterX(z) + side * (ROAD_HALF_WIDTH + 8.5);
    g.position.set(x, propGroundHeightAt(x, z), z);
    g.rotation.y = roadHeadingAt(z) + (side === 1 ? -Math.PI / 2 : Math.PI / 2);

    const tarpColors = ['#2e6a9c', '#c85b35', '#367d50', '#c8922f'];
    for (let s = 0; s < 4; s++) {
      const sx = -7.5 + s * 5.0;
      const stall = new THREE.Mesh(
        new THREE.BoxGeometry(3.8, 2.6, 3.2),
        new THREE.MeshStandardMaterial({ color: s % 2 === 0 ? '#9c8669' : '#736252', roughness: 0.92 })
      );
      stall.position.set(sx, 1.3, 0);
      g.add(stall);

      const tarp = new THREE.Mesh(
        new THREE.BoxGeometry(4.4, 0.1, 2.6),
        new THREE.MeshStandardMaterial({ color: tarpColors[s % tarpColors.length], roughness: 0.8 })
      );
      tarp.position.set(sx, 2.45, 2.1);
      tarp.rotation.x = 0.25;
      g.add(tarp);

      // Sacks of rice / vegetables
      const sack = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32, 0.36, 0.65, 8),
        new THREE.MeshStandardMaterial({ color: '#c4ab7e', roughness: 0.96 })
      );
      sack.position.set(sx - 0.8, 0.32, 2.15);
      g.add(sack);
    }

    const signTex = createSignTexture(
      'সাপ্তাহিক হাট-বাজার',
      'তাজা শাকসবজি • মুদি দোকান',
      '#7a2f26',
      '#f8eccc',
      '#f0ba4b',
      this.maxAnisotropy
    );
    disposables.push(signTex);
    const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.65 });
    disposables.push(signMat);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.0, 1.25), signMat);
    sign.position.set(0, 3.5, 1.8);
    g.add(sign);

    return g;
  }

  private buildMechanicGarage(
    zone: ServiceZone,
    lanterns: Array<{ pos: THREE.Vector3; glow: THREE.Sprite }>,
    signMats: THREE.MeshStandardMaterial[],
    disposables: Array<{ dispose: () => void }>
  ): THREE.Group {
    const g = new THREE.Group();
    const y = propGroundHeightAt(zone.buildingX, zone.z);
    g.position.set(zone.buildingX, y, zone.z);

    // Concrete work apron extending slightly toward the pull-over bay
    const apronMat = new THREE.MeshStandardMaterial({ color: '#6b6760', roughness: 0.94 });
    const bayMat = new THREE.MeshStandardMaterial({ color: '#d9a43b', roughness: 0.8 });
    const wallMat = new THREE.MeshStandardMaterial({ color: '#395a6e', roughness: 0.82 });
    const accentMat = new THREE.MeshStandardMaterial({ color: '#b94836', roughness: 0.72 });
    const tireMat = new THREE.MeshStandardMaterial({ color: '#1f2022', roughness: 0.9 });
    disposables.push(apronMat, bayMat, wallMat, accentMat, tireMat);

    const apron = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.14, 9.4), apronMat);
    apron.position.set(0.5, 0.05, 0);
    g.add(apron);

    // Painted roadside repair bay rectangle (offset from buildingX back to zone.x)
    const bayLocalX = zone.x - zone.buildingX;
    const bayStripGeo = new THREE.BoxGeometry(0.18, 0.05, 11.2);
    const bayEndGeo = new THREE.BoxGeometry(4.2, 0.05, 0.18);
    disposables.push(bayStripGeo, bayEndGeo);
    const b1 = new THREE.Mesh(bayStripGeo, bayMat);
    b1.position.set(bayLocalX + 1.85, 0.02, 0);
    const b2 = new THREE.Mesh(bayStripGeo, bayMat);
    b2.position.set(bayLocalX - 1.85, 0.02, 0);
    const b3 = new THREE.Mesh(bayEndGeo, bayMat);
    b3.position.set(bayLocalX, 0.02, 5.5);
    const b4 = new THREE.Mesh(bayEndGeo, bayMat);
    b4.position.set(bayLocalX, 0.02, -5.5);
    g.add(b1, b2, b3, b4);

    // Garage back & side walls + corrugated tin roof
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.2, 8.8), wallMat);
    backWall.position.set(2.8, 1.6, 0);
    backWall.castShadow = true;
    g.add(backWall);

    for (const sz of [-4.25, 4.25]) {
      const sideWall = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.1, 0.25), wallMat);
      sideWall.position.set(0.8, 1.55, sz);
      g.add(sideWall);
    }

    const roof = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.22, 9.6), this.tinMat);
    roof.position.set(0.6, 3.35, 0);
    roof.rotation.z = -0.09;
    roof.castShadow = true;
    g.add(roof);

    // Spare tire stacks inside garage
    const tireGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.26, 12);
    disposables.push(tireGeo);
    for (let i = 0; i < 3; i++) {
      const t = new THREE.Mesh(tireGeo, tireMat);
      t.position.set(1.6, 0.25 + i * 0.27, -2.6);
      g.add(t);
    }
    const spareLean = new THREE.Mesh(tireGeo, tireMat);
    spareLean.rotation.z = Math.PI / 2 - 0.16;
    spareLean.position.set(1.4, 0.56, 2.1);
    g.add(spareLean);

    // Oil drum & toolbox
    const drumGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.86, 10);
    disposables.push(drumGeo);
    const drum = new THREE.Mesh(drumGeo, accentMat);
    drum.position.set(1.7, 0.52, -0.5);
    g.add(drum);

    // Prominent Bangla signboard
    const signTex = createSignTexture(
      zone.labelBn,
      'চাকা পাংচার • ইঞ্জিন মেরামত',
      '#1e3f52',
      '#fff1c9',
      '#e59e38',
      this.maxAnisotropy
    );
    disposables.push(signTex);
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.58,
      emissive: '#f5d280',
      emissiveMap: signTex,
      emissiveIntensity: 0,
    });
    disposables.push(signMat);
    signMats.push(signMat);

    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.35, 5.8), signMat);
    sign.position.set(-2.15, 3.85, 0);
    g.add(sign);

    // Overhead warm garage bulb for Night Mode
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), this.lanternBulbMat);
    bulb.position.set(-1.35, 2.9, 0);
    g.add(bulb);
    const glow = new THREE.Sprite(this.lanternGlowMat);
    glow.position.set(-1.35, 2.9, 0);
    glow.scale.set(4.2, 4.2, 1);
    glow.visible = false;
    g.add(glow);
    lanterns.push({ pos: new THREE.Vector3(zone.buildingX - 1.35, y + 2.9, zone.z), glow });

    // Roadside pull-over beacon pole so drivers spot mechanic easily from far away
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 4.4, 6), this.darkWoodMat);
    pole.position.set(-2.8, 2.2, -5.2);
    g.add(pole);
    const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.85, 1.9), signMat);
    beacon.position.set(-2.8, 4.1, -5.2);
    g.add(beacon);

    return g;
  }

  private buildFuelPump(
    zone: ServiceZone,
    lanterns: Array<{ pos: THREE.Vector3; glow: THREE.Sprite }>,
    signMats: THREE.MeshStandardMaterial[],
    disposables: Array<{ dispose: () => void }>
  ): THREE.Group {
    const g = new THREE.Group();
    const y = propGroundHeightAt(zone.buildingX, zone.z);
    g.position.set(zone.buildingX, y, zone.z);

    const padMat = new THREE.MeshStandardMaterial({ color: '#5c5e5a', roughness: 0.92 });
    const canopyMat = new THREE.MeshStandardMaterial({ color: '#1f6a46', roughness: 0.62 });
    const trimMat = new THREE.MeshStandardMaterial({ color: '#f2c14e', roughness: 0.55 });
    const pumpRedMat = new THREE.MeshStandardMaterial({ color: '#c43e32', roughness: 0.48 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: '#ece7da', roughness: 0.55 });
    disposables.push(padMat, canopyMat, trimMat, pumpRedMat, whiteMat);

    // Concrete pad
    const pad = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.16, 10.6), padMat);
    pad.position.set(0.5, 0.06, 0);
    g.add(pad);

    // Painted green/yellow roadside fuel bay
    const bayLocalX = zone.x - zone.buildingX;
    const bayStripGeo = new THREE.BoxGeometry(0.18, 0.05, 11.4);
    const bayEndGeo = new THREE.BoxGeometry(4.2, 0.05, 0.18);
    disposables.push(bayStripGeo, bayEndGeo);
    const b1 = new THREE.Mesh(bayStripGeo, trimMat);
    b1.position.set(bayLocalX + 1.85, 0.02, 0);
    const b2 = new THREE.Mesh(bayStripGeo, trimMat);
    b2.position.set(bayLocalX - 1.85, 0.02, 0);
    const b3 = new THREE.Mesh(bayEndGeo, trimMat);
    b3.position.set(bayLocalX, 0.02, 5.6);
    const b4 = new THREE.Mesh(bayEndGeo, trimMat);
    b4.position.set(bayLocalX, 0.02, -5.6);
    g.add(b1, b2, b3, b4);

    // 4 canopy pillars + roof
    const pillarGeo = new THREE.CylinderGeometry(0.14, 0.16, 4.1, 8);
    disposables.push(pillarGeo);
    for (const [px, pz] of [
      [-1.5, -3.6],
      [-1.5, 3.6],
      [2.2, -3.6],
      [2.2, 3.6],
    ]) {
      const p = new THREE.Mesh(pillarGeo, whiteMat);
      p.position.set(px, 2.05, pz);
      g.add(p);
    }

    const canopy = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.42, 10.2), canopyMat);
    canopy.position.set(0.35, 4.15, 0);
    canopy.castShadow = true;
    g.add(canopy);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(5.74, 0.14, 10.34), trimMat);
    trim.position.set(0.35, 3.92, 0);
    g.add(trim);

    // Two vintage diesel fuel dispenser cabinets
    for (const dz of [-1.7, 1.7]) {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.2, 1.05), whiteMat);
      base.position.set(0.25, 0.22, dz);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.55, 0.72), pumpRedMat);
      body.position.set(0.25, 1.08, dz);
      const meter = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.46, 0.56), whiteMat);
      meter.position.set(0.25, 1.48, dz);
      g.add(base, body, meter);
    }

    // Bangla fuel station signboard
    const signTex = createSignTexture(
      zone.labelBn,
      'ডিজেল ও অকটেন • এখানে থামুন',
      '#1a5738',
      '#fff4ce',
      '#f2c14e',
      this.maxAnisotropy
    );
    disposables.push(signTex);
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.52,
      emissive: '#f5df9c',
      emissiveMap: signTex,
      emissiveIntensity: 0,
    });
    disposables.push(signMat);
    signMats.push(signMat);

    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.25, 6.2), signMat);
    sign.position.set(-2.55, 4.35, 0);
    g.add(sign);

    // Warm canopy night bulbs
    for (const bz of [-2.0, 2.0]) {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), this.lanternBulbMat);
      bulb.position.set(-0.6, 3.72, bz);
      g.add(bulb);
      const glow = new THREE.Sprite(this.lanternGlowMat);
      glow.position.set(-0.6, 3.72, bz);
      glow.scale.set(4.5, 4.5, 1);
      glow.visible = false;
      g.add(glow);
      lanterns.push({ pos: new THREE.Vector3(zone.buildingX - 0.6, y + 3.72, zone.z + bz), glow });
    }

    return g;
  }

  private disposeChunk(chunk: WorldChunk) {
    this.scene.remove(chunk.group);
    for (const d of chunk.disposables) {
      d.dispose();
    }
  }

  public dispose() {
    for (const chunk of this.chunks.values()) {
      this.disposeChunk(chunk);
    }
    this.chunks.clear();
    this.roadMat.dispose();
    this.plainMat.dispose();
    this.redHillMat.dispose();
    this.tinMat.dispose();
    this.thatchMat.dispose();
    this.barkMat.dispose();
    this.bambooMat.dispose();
    this.brickCreamMat.dispose();
    this.madrasaGreenMat.dispose();
    this.darkWoodMat.dispose();
    this.puddleMat.dispose();
    this.mudPatchMat.dispose();
    this.potholeDarkMat.dispose();
    this.lanternBulbMat.dispose();
    this.lanternGlowMat.dispose();
    this.lanternCordMat.dispose();
    for (const pl of this.warmLights) this.scene.remove(pl);
    this.warmLights = [];
    for (const m of this.leafMats) m.dispose();
    this.trunkGeo.dispose();
    this.branchGeo.dispose();
    this.foliageGeo.dispose();
    this.flagGeo.dispose();
  }
}
