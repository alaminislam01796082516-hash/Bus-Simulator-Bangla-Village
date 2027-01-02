import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ALIGHTING_LINES,
  ActiveCaption,
  BOARDING_LINES_BY_DEST,
  COLLISION_LINES,
  CameraMode,
  CaptionTone,
  ControlInput,
  GamePhase,
  HAIL_LINES,
  HAIL_MISSED_LINES,
  HELPER_CALL_LINES,
  HudSnapshot,
  MAX_PASSENGERS,
  ROUGH_ROAD_LINES,
  ROUTE_STOPS,
  TOTAL_ROUTE_LENGTH,
  URGING_LINES,
} from './types';
import { createProceduralTextures, ProceduralTextureSet } from './textures';
import { BusAudioEngine } from './audio';
import { BusRig, createItihashBus } from './busModel';
import { ArticulatedCharacter, FaceExpression, createCharacter } from './characters';
import { RuralWorldManager } from './worldBuilder';
import { ROUTE_DIR, TrafficManager } from './traffic';
import {
  ROAD_HALF_WIDTH,
  groundHeightAt,
  potholeAt,
  propGroundHeightAt,
  roadCenterX,
  roadHeadingAt,
} from './worldMath';
import {
  CHUNK_LEN_SHARED,
  FAMILY_BOARDING_LINES_BN,
  FARE_PER_SACK,
  PUNCTURE_WHEEL_INDEX,
  REPAIR_STAGE_LABELS_BN,
  ServiceZone,
  VillageSimulationController,
  getServiceZoneForChunk,
  pickRandomTaunt,
} from './villageSimulation';
import { classifyPothole, sampleMudAt } from './roadHazards';
import { GearLabel, GearShiftController, HelperLoopController } from './driverAndHelper';

interface PassengerEntity {
  id: number;
  char: ArticulatedCharacter;
  destStopId: number;
  originStopId: number;
  fare: number;
  seatIndex: number;
  state:
    | 'waiting'
    | 'walkingToDoor'
    | 'enteringThreshold'
    | 'walkingToSeat'
    | 'seated'
    | 'walkingOut'
    | 'exitingThreshold'
    | 'departed';
  walkPhase: number;
  targetLocal: THREE.Vector3;
  worldPos: THREE.Vector3;
  timer: number;
  thresholdProgress?: number;
  fareCollected?: boolean;
  isHail?: boolean;
  hailState?: 'idle' | 'waving' | 'missed';
  hailWavePhase?: number;
  hailCalled?: boolean;
  isFamilyGroup?: boolean;
  sackCount?: number;
  sackWeightKg?: number;
  extraFare?: number;
  sackMesh?: THREE.Object3D;
}

interface DustParticle {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
  active: boolean;
}

interface SmokeParticle {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
  growFactor: number;
  maxOpacity: number;
  rotSpeed: number;
  intensity: number;
  isRim: boolean;
  active: boolean;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  active: boolean;
}

interface MudSprayParticle {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
  active: boolean;
}

// Reusable scratch math objects — strictly separated per camera mode (zero cross-mode blending/overlap)
const _v1 = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _titlePos = new THREE.Vector3();
const _titleLook = new THREE.Vector3();
const _cockpitPos = new THREE.Vector3();
const _cockpitDir = new THREE.Vector3();
const _cockpitLook = new THREE.Vector3();
const _chasePos = new THREE.Vector3();
const _chaseLook = new THREE.Vector3();
const _orbitDelta = new THREE.Vector3();

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export class GramBanglaBusEngine {
  private container: HTMLElement;
  private onSnapshot: (snap: HudSnapshot) => void;
  private onError?: (message: string) => void;

  private isSoftwareGl: boolean;
  private isMobileDevice: boolean;
  private contextLost = false;
  private resizeObserver: ResizeObserver | null = null;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private orbitControls: OrbitControls;
  private textures: ProceduralTextureSet;
  private bus: BusRig;
  private world: RuralWorldManager;
  private traffic: TrafficManager;
  private audio: BusAudioEngine;
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private skyMesh: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private starsPoints: THREE.Points;
  private moonMesh: THREE.Mesh;
  private moonHalo: THREE.Sprite;
  private horizonColor = new THREE.Color('#dfd0b3');
  private dayTop = new THREE.Color('#5a90be');
  private dayMid = new THREE.Color('#b8cfd6');
  private dayBot = new THREE.Color('#e6d1ad');
  private nightTop = new THREE.Color('#04091a');
  private nightMid = new THREE.Color('#0e1b38');
  private nightBot = new THREE.Color('#1f3252');
  private dayFog = new THREE.Color('#dfd0b3');
  private nightFog = new THREE.Color('#121e36');
  private dayHemiSky = new THREE.Color('#a9d0ea');
  private nightHemiSky = new THREE.Color('#4a6da8');
  private dayHemiGnd = new THREE.Color('#9c7852');
  private nightHemiGnd = new THREE.Color('#2c251f');
  private daySunCol = new THREE.Color('#fff0cc');
  private nightMoonCol = new THREE.Color('#a6c8ff');
  private dayRimCol = new THREE.Color('#c4dce8');
  private nightRimCol = new THREE.Color('#4f6ca3');
  private nightMode = false;
  private nightBlend = 0;
  private headlightsOn = false;

  // Game & Simulation state
  private phase: GamePhase = 'title';
  private cameraMode: CameraMode = 'chase';
  private busPos = new THREE.Vector3(0, 0, 0);
  private busHeading = 0; // radians, 0 faces +Z
  private busSpeed = 0; // m/s (forward positive)
  private wheelSpinAngle = 0;
  private steerAngle = 0; // smoothed -1..1
  private reverseGear = false;
  private doorOpen = false;
  private doorRatio = 0;

  // Second-order suspension spring state
  private suspY = 0;
  private suspVelY = 0;
  private suspPitch = 0;
  private suspVelPitch = 0;
  private suspRoll = 0;
  private suspVelRoll = 0;
  private camShake = 0;
  private snapChaseNext = true;

  // Cockpit free glance (strictly single active pointerId to prevent two-finger shake)
  private cockpitYaw = 0;
  private cockpitPitch = 0;
  private isDraggingCockpit = false;
  private activeCamPointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Passenger, route & patience economy
  private passengers: PassengerEntity[] = [];
  private seatOccupied: boolean[] = new Array(MAX_PASSENGERS).fill(false);
  private nextPassengerId = 1;
  private spawnedStops = new Set<number>();
  private totalFareEarned = 0;
  private totalPassengersCarried = 0;
  private satisfaction = 96;
  private patience = 100;
  private stopIdleTimer = 0;
  private urgeStage: 0 | 1 | 2 | 3 = 0;
  private boardingTimer = 0;
  private bumpCaptionCooldown = 0;
  private collisionCaptionCooldown = 0;
  private hailCaptionCooldown = 0;
  private nextHailZ = 180;
  private helperCallCooldown = 6;
  private elapsedSeconds = 0;
  private hudEmitTimer = 0;
  private caption: ActiveCaption | null = null;
  private captionTimer = 0;
  private captionIdSeq = 1;
  private hasTriggeredStopDoorHint = -1;
  private hitstopTimer = 0;
  private shockExprTimer = 0;
  private helperUrgentTimer = 0;

  // Inputs (continuous held state)
  private keysHeld = new Set<string>();
  private externalInput: ControlInput = {
    throttle: 0,
    brake: 0,
    steer: 0,
    reverse: false,
    horn: false,
  };

  // Pooled dust, exhaust & collision spark particles
  private dustPool: DustParticle[] = [];
  private smokePool: SmokeParticle[] = [];
  private sparkPool: SparkParticle[] = [];
  private dustSpawnAccum = 0;
  private exhaustAccum = 0;
  private throttleSmooth = 0;
  private smokeRimCounter = 0;

  // Timing & lifecycle
  private frameId = 0;
  private lastTimeMs = 0;

  // Village simulation (cargo sacks, fuel pump, 5-min fault, mechanic garage repair)
  private village = new VillageSimulationController();
  private mechanicNpc!: ArticulatedCharacter;
  private spareWheelProp!: THREE.Group;
  private detachedWheelProp!: THREE.Group;
  private sackGeo = new THREE.SphereGeometry(0.24, 9, 7);
  private sackMat = new THREE.MeshStandardMaterial({ color: '#c4a46b', roughness: 0.94 });
  private clothBundleMat = new THREE.MeshStandardMaterial({ color: '#b84f5c', roughness: 0.88 });
  private wrenchTickTimer = 0;
  private fuelGlugTimer = 0;
  private engineSmokeTimer = 0;

  // Road hazards (mud slip/spray/splatter), 5-speed gear shifter & helper boarding/alighting loop
  private gearCtrl = new GearShiftController();
  private helperLoop = new HelperLoopController();
  private mudPool: MudSprayParticle[] = [];
  private mudSpawnAccum = 0;
  private inMud = false;
  private mudYawDrift = 0;
  private mudCaptionCooldown = 0;
  private mudDepth = 0;
  private mudSlipIntensity = 0;
  private mudFuelFactor = 1.0;
  private gearLabel: GearLabel = 'N';
  private gearShifting = false;
  private helperBlocksDeparture = false;
  private helperClosedWarningCooldown = 0;
  private helperInsideLocal = new THREE.Vector3(0.84, 1.02, 3.4);
  private helperWorldPos = new THREE.Vector3();
  private helperIsWorldParented = false;
  private cargoSwayRoll = 0;
  private cargoSwayPitch = 0;
  private animTime = 0;
  private disposed = false;

  constructor(
    container: HTMLElement,
    onSnapshot: (snap: HudSnapshot) => void,
    onError?: (message: string) => void
  ) {
    this.container = container;
    this.onSnapshot = onSnapshot;
    this.onError = onError;
    this.isMobileDevice = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');

    // Create a single WebGLRenderer with safe fallback (avoids exhausting Android WebView context limits)
    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !this.isMobileDevice,
        alpha: false,
        stencil: false,
        powerPreference: 'high-performance',
      });
    } catch {
      try {
        renderer = new THREE.WebGLRenderer({
          antialias: false,
          alpha: false,
          stencil: false,
          powerPreference: 'default',
        });
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new Error(
          `WebGL context could not be created in this WebView (${detail}). Please ensure hardware acceleration is enabled.`
        );
      }
    }
    this.renderer = renderer;

    // Inspect created context to detect software renderers without allocating a second probe canvas
    this.isSoftwareGl = (() => {
      try {
        const gl = this.renderer.getContext();
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param) || '');
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const maxDpr = this.isSoftwareGl ? 1 : this.isMobileDevice ? 1.5 : 2;
    const initW = Math.max(1, Math.floor(container.clientWidth || window.innerWidth || 1));
    const initH = Math.max(1, Math.floor(container.clientHeight || window.innerHeight || 1));

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(initW, initH, false);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    this.renderer.domElement.style.userSelect = 'none';
    this.renderer.domElement.style.webkitUserSelect = 'none';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const horizonColor = new THREE.Color('#dfd0b3');
    this.scene.background = horizonColor;
    this.scene.fog = new THREE.FogExp2(horizonColor, 0.0046);

    // Studio/outdoor PMREM environment for metal rust & windshield reflections (guarded for older Android GPUs)
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      pmrem.dispose();
    } catch {
      this.scene.environment = null;
    }

    // Camera & detachable Free Inspection OrbitControls (Mode 2: Anywhere around bus & terrain)
    const aspect = initW / Math.max(1, initH);
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.25, 520);
    this.orbitControls = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbitControls.enableDamping = !this.isSoftwareGl;
    this.orbitControls.dampingFactor = 0.08;
    this.orbitControls.enablePan = true;
    this.orbitControls.screenSpacePanning = true;
    this.orbitControls.maxPolarAngle = Math.PI * 0.56;
    this.orbitControls.minDistance = 1.65;
    this.orbitControls.maxDistance = 42;
    this.orbitControls.enabled = false;

    // Warm golden morning <-> deep rural indigo night sky dome
    const skyGeo = new THREE.SphereGeometry(420, 24, 16);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        topColor: { value: this.dayTop.clone() },
        midColor: { value: this.dayMid.clone() },
        bottomColor: { value: this.dayBot.clone() },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 bottomColor;
        varying vec3 vWorldPos;
        void main() {
          float h = clamp(normalize(vWorldPos - cameraPosition).y, 0.0, 1.0);
          vec3 col = mix(bottomColor, midColor, smoothstep(0.0, 0.28, h));
          col = mix(col, topColor, smoothstep(0.24, 0.85, h));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    this.scene.add(this.skyMesh);

    // Subtle rural night starfield & glowing crescent-like full moon disc
    const starCount = 320;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(0.18 + Math.random() * 0.82);
      const r = 380;
      starPos[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
      starPos[i * 3 + 1] = Math.cos(phi) * r;
      starPos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: '#dce8ff',
      size: 1.6,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    this.starsPoints = new THREE.Points(starGeo, starMat);
    this.starsPoints.visible = false;
    this.scene.add(this.starsPoints);

    this.moonMesh = new THREE.Mesh(
      new THREE.SphereGeometry(14, 16, 12),
      new THREE.MeshBasicMaterial({ color: '#eef4ff', fog: false, transparent: true, opacity: 0 })
    );
    this.moonMesh.visible = false;
    this.scene.add(this.moonMesh);

    // Warm/cool 3-point outdoor lighting rig
    this.hemiLight = new THREE.HemisphereLight('#a9d0ea', '#9c7852', 0.85);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff0cc', 2.05);
    this.sunLight.position.set(40, 62, 24);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    const sd = 34;
    this.sunLight.shadow.camera.left = -sd;
    this.sunLight.shadow.camera.right = sd;
    this.sunLight.shadow.camera.top = sd;
    this.sunLight.shadow.camera.bottom = -sd;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 160;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.02;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.rimLight = new THREE.DirectionalLight('#c4dce8', 0.48);
    this.rimLight.position.set(-30, 22, -40);
    this.scene.add(this.rimLight);

    // Build textures, audio, vintage bus, and streaming world
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTextures(maxAniso);
    this.audio = new BusAudioEngine();
    this.bus = createItihashBus(this.textures);
    this.scene.add(this.bus.root);
    this.world = new RuralWorldManager(this.scene, this.textures, maxAniso);
    this.traffic = new TrafficManager(this.scene, this.textures);

    // Soft moon halo sprite using procedural glowSpriteMap
    this.moonHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.textures.glowSpriteMap,
        color: '#b8d4ff',
        transparent: true,
        opacity: 0,
        depthWrite: false,
        fog: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.moonHalo.scale.set(92, 92, 1);
    this.moonHalo.visible = false;
    this.scene.add(this.moonHalo);

    // Pool dust / exhaust puff sprites
    for (let i = 0; i < 48; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.textures.dustPuffMap,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.scene.add(sprite);
      this.dustPool.push({
        sprite,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 1,
        baseScale: 1,
        active: false,
      });
    }

    // Pool diesel black exhaust smoke sprites (40 dense soot core + 16 soft rim-lit wisps for night readability)
    const MAX_SMOKE_CORE = 40;
    const MAX_SMOKE_RIM = 16;
    for (let i = 0; i < MAX_SMOKE_CORE + MAX_SMOKE_RIM; i++) {
      const isRim = i >= MAX_SMOKE_CORE;
      const mat = new THREE.SpriteMaterial({
        map: isRim ? this.textures.dieselSmokeRimMap : this.textures.dieselSmokeMap,
        color: isRim ? '#2b2e34' : '#0c0d0f',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.renderOrder = isRim ? 3 : 4;
      this.scene.add(sprite);
      this.smokePool.push({
        sprite,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 1.5,
        baseScale: 0.45,
        growFactor: 3.6,
        maxOpacity: 0.72,
        rotSpeed: 0,
        intensity: 1,
        isRim,
        active: false,
      });
    }

    // Pool bright collision spark particles
    const sparkGeo = new THREE.BoxGeometry(0.11, 0.11, 0.24);
    for (let i = 0; i < 28; i++) {
      const sparkMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? '#ffd859' : '#ff7b24',
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(sparkGeo, sparkMat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.sparkPool.push({
        mesh,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.4,
        active: false,
      });
    }

    // Mechanic NPC & matching bus wheel props for visible multi-stage garage repairs
    this.mechanicNpc = createCharacter({
      seed: 7771,
      lungiMaps: this.textures.lungiMaps,
      shirtColor: '#2d5873',
      lungiIndex: 0,
    });
    this.mechanicNpc.group.visible = false;
    this.scene.add(this.mechanicNpc.group);

    this.spareWheelProp = this.createWheelProp();
    this.spareWheelProp.visible = false;
    this.scene.add(this.spareWheelProp);

    this.detachedWheelProp = this.createWheelProp();
    this.detachedWheelProp.visible = false;
    this.scene.add(this.detachedWheelProp);

    // Pool dark wet mud-spray droplets flung outward from spinning wheels inside mud patches
    for (let i = 0; i < 36; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.textures.dustPuffMap,
        color: '#2d1e12',
        fog: false,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.NormalBlending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.scene.add(sprite);
      this.mudPool.push({
        sprite,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.65,
        baseScale: 0.34,
        active: false,
      });
    }

    // Store helper's authentic cabin standing position beside the doorway landing
    this.helperInsideLocal.copy(this.bus.helper.group.position);

    // Initialize bus at Dhaka stand with initial passengers waiting & a few already seated
    this.resetJourney(0, 'title');

    // Warm up shaders on real GPUs
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Bind events (ResizeObserver + window resize + orientationchange + context recovery for Android WebView)
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('orientationchange', this.handleOrientationChange);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
    document.addEventListener('touchmove', this.handleTouchMove, { passive: false });
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);

    this.lastTimeMs = performance.now();
    this.handleResize();
    this.emitSnapshot();
    this.startLoop();
  }

  public startGame(startStopIndex = 0) {
    this.audio.unlock();
    this.resetJourney(startStopIndex, 'playing');
    this.showCaption('হেলপার', 'ওস্তাদ, গাড়ি রেডি! দরজা খুলে যাত্রী তুলে রওনা দেন।', 'helper', 4.5);
    this.emitSnapshot();
  }

  public resumeGame() {
    if (this.phase === 'paused') {
      this.phase = 'playing';
      this.audio.unlock();
      this.emitSnapshot();
    }
  }

  public togglePause() {
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.audio.duckForPause();
      this.emitSnapshot();
    } else if (this.phase === 'paused') {
      this.phase = 'playing';
      this.emitSnapshot();
    }
  }

  public setCameraMode(mode: CameraMode) {
    this.cameraMode = mode;
    this.cockpitYaw = 0;
    this.cockpitPitch = 0;
    this.isDraggingCockpit = false;
    this.activeCamPointerId = null;
    this.orbitControls.enabled = mode === 'orbit';

    if (mode === 'orbit') {
      this.bus.driver.head.visible = true;
      this.orbitControls.target.set(this.busPos.x, this.busPos.y + 1.85, this.busPos.z);
      const sideX = Math.cos(this.busHeading);
      const sideZ = -Math.sin(this.busHeading);
      const fwdX = Math.sin(this.busHeading);
      const fwdZ = Math.cos(this.busHeading);
      this.camera.position.set(
        this.busPos.x + sideX * 7.8 + fwdX * 5.2,
        this.busPos.y + 2.8,
        this.busPos.z + sideZ * 7.8 + fwdZ * 5.2
      );
      this.pushOutsideBusBox(this.camera.position, 1.65, 5.45, 3.8);
      const minY = groundHeightAt(this.camera.position.x, this.camera.position.z) + 0.45;
      if (this.camera.position.y < minY) this.camera.position.y = minY;
      this.camera.fov = 58;
      this.camera.updateProjectionMatrix();
      this.orbitControls.update();
    } else if (mode === 'cockpit') {
      this.bus.driver.head.visible = false;
      this.camera.fov = 70;
      this.camera.updateProjectionMatrix();
      this.applyCockpitCamera(0, 0);
    } else {
      this.bus.driver.head.visible = true;
      this.snapChaseNext = true;
      this.camera.fov = 60;
      this.camera.updateProjectionMatrix();
      this.applyChaseCamera(0, 0, 0.016, true);
    }
    this.emitSnapshot();
  }

  public cycleCamera() {
    const order: CameraMode[] = ['cockpit', 'chase', 'orbit'];
    const next = order[(order.indexOf(this.cameraMode) + 1) % order.length];
    this.setCameraMode(next);
  }

  public toggleDoor() {
    if (this.phase !== 'playing') return;
    if (this.doorOpen && this.helperBlocksDeparture) {
      this.showCaption('হেলপার', 'ওস্তাদ, আমি বাইরে আছি! যাত্রী তুলে উঠে দরজা লাগাই!', 'helper', 3.0);
      return;
    }
    this.audio.unlock();
    this.doorOpen = !this.doorOpen;
    this.audio.playDoorToggle(this.doorOpen);
    if (this.doorOpen && Math.abs(this.busSpeed) < 1.2) {
      this.audio.playBellChime();
    }
    this.emitSnapshot();
  }

  public toggleReverse() {
    this.reverseGear = !this.reverseGear;
    this.emitSnapshot();
  }

  public toggleMute() {
    this.audio.unlock();
    this.audio.setMuted(!this.audio.isMuted());
    this.emitSnapshot();
  }

  public toggleNightMode() {
    this.nightMode = !this.nightMode;
    // Auto-on headlights when switching to Night Mode; off when returning to Day Mode
    this.headlightsOn = this.nightMode;
    this.emitSnapshot();
  }

  public toggleHeadlights() {
    this.headlightsOn = !this.headlightsOn;
    this.emitSnapshot();
  }

  public setExternalInput(partial: Partial<ControlInput>) {
    Object.assign(this.externalInput, partial);
    if (partial.horn !== undefined) {
      this.audio.setHorn(partial.horn || this.keysHeld.has('KeyF') || this.keysHeld.has('KeyG'));
    }
  }

  public resetJourney(startStopIndex = 0, targetPhase: GamePhase = 'playing') {
    // Clear existing passenger meshes
    for (const p of this.passengers) {
      p.char.group.parent?.remove(p.char.group);
    }
    this.passengers = [];
    this.seatOccupied.fill(false);
    this.spawnedStops.clear();

    const stop = ROUTE_STOPS[Math.max(0, Math.min(ROUTE_STOPS.length - 2, startStopIndex))];
    const startZ = stop.z;
    const startX = roadCenterX(startZ) + 1.85; // left-hand lane (Bangladesh LHT!)
    this.busPos.set(startX, groundHeightAt(startX, startZ), startZ);
    this.busHeading = roadHeadingAt(startZ);
    this.busSpeed = 0;
    this.steerAngle = 0;
    this.reverseGear = false;
    this.doorOpen = targetPhase === 'playing';
    this.doorRatio = this.doorOpen ? 1 : 0;
    this.suspY = 0;
    this.suspVelY = 0;
    this.suspPitch = 0;
    this.suspVelPitch = 0;
    this.suspRoll = 0;
    this.suspVelRoll = 0;
    this.camShake = 0;
    this.totalFareEarned = 0;
    this.totalPassengersCarried = 0;
    this.satisfaction = 96;
    this.patience = 100;
    this.stopIdleTimer = 0;
    this.urgeStage = 0;
    this.elapsedSeconds = 0;
    this.caption = null;
    this.captionTimer = 0;
    this.hasTriggeredStopDoorHint = -1;
    this.hailCaptionCooldown = 0;
    this.shockExprTimer = 0;
    this.helperUrgentTimer = 0;
    this.throttleSmooth = 0;
    this.exhaustAccum = 0;
    this.village.reset();
    this.wrenchTickTimer = 0;
    this.fuelGlugTimer = 0;
    this.engineSmokeTimer = 0;
    this.gearCtrl.reset();
    this.helperLoop.reset();
    this.inMud = false;
    this.mudYawDrift = 0;
    this.mudCaptionCooldown = 0;
    this.mudDepth = 0;
    this.mudSlipIntensity = 0;
    this.mudFuelFactor = 1.0;
    this.gearLabel = 'N';
    this.gearShifting = false;
    this.helperBlocksDeparture = false;
    this.helperClosedWarningCooldown = 0;
    this.cargoSwayRoll = 0;
    this.cargoSwayPitch = 0;
    this.returnHelperInsideBus();
    for (const m of this.mudPool) {
      m.active = false;
      m.sprite.visible = false;
    }
    this.bus.setMudSplatter(0);
    const targetWheel = this.bus.wheelMeshes[PUNCTURE_WHEEL_INDEX];
    if (targetWheel) {
      targetWheel.visible = true;
      targetWheel.position.x = 0;
      targetWheel.rotation.z = 0;
    }
    if (this.mechanicNpc) this.mechanicNpc.group.visible = false;
    if (this.spareWheelProp) this.spareWheelProp.visible = false;
    if (this.detachedWheelProp) this.detachedWheelProp.visible = false;
    for (const s of this.smokePool) {
      s.active = false;
      s.sprite.visible = false;
    }
    this.nextHailZ = startZ + 165;
    this.phase = targetPhase;

    // Pre-seat 6 initial passengers with varied downstream destinations (NOT all Rangpur)
    const initialCount = 6;
    for (let i = 0; i < initialCount; i++) {
      const seatIdx = i * 3;
      const destId = this.pickDynamicDestination(stop.id);
      const fare = this.computeFare(stop.id, destId);
      const char = createCharacter({
        seed: 1000 + this.nextPassengerId * 29,
        lungiMaps: this.textures.lungiMaps,
      });
      char.poseSit();
      char.group.position.copy(this.bus.seatAnchors[seatIdx].position);
      char.group.position.y += 0.0;
      this.bus.chassisGroup.add(char.group);
      this.seatOccupied[seatIdx] = true;
      this.passengers.push({
        id: this.nextPassengerId++,
        char,
        destStopId: destId,
        originStopId: stop.id,
        fare,
        seatIndex: seatIdx,
        state: 'seated',
        walkPhase: Math.random() * 6,
        targetLocal: new THREE.Vector3(),
        worldPos: new THREE.Vector3(),
        timer: 0,
      });
    }

    // Spawn waiting passengers at the starting stop & upcoming stops
    this.spawnWaitingAtStop(stop.id, 9);
    this.world.update(startZ, 0);
    this.traffic.resetAround(startZ);
    this.collisionCaptionCooldown = 0;
    this.snapChaseNext = true;
    this.syncBusTransform();
    this.emitSnapshot();
  }

  private pickDynamicDestination(originStopId: number): number {
    const valid = ROUTE_STOPS.filter((s) => s.id > originStopId);
    if (valid.length === 0) return ROUTE_STOPS[ROUTE_STOPS.length - 1].id;
    // Distribute realistically across ALL 10 stops (weighted slightly toward major hubs)
    const weights = valid.map((s) => {
      if (s.id === 8) return 1.15; // Rangpur
      if (s.id === 9) return 1.0;  // Dinajpur
      if (s.id === 6) return 1.3;  // Sirajganj
      return 1.2; // Intermediate stops
    });
    const total = weights.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    for (let i = 0; i < valid.length; i++) {
      r -= weights[i];
      if (r <= 0) return valid[i].id;
    }
    return valid[valid.length - 1].id;
  }

  private computeFare(originId: number, destId: number): number {
    const o = ROUTE_STOPS[originId]?.fareFromStart ?? 0;
    const d = ROUTE_STOPS[destId]?.fareFromStart ?? 400;
    return Math.max(20, d - o);
  }

  private createWheelProp(): THREE.Group {
    const g = new THREE.Group();
    const tireMat = new THREE.MeshStandardMaterial({ color: '#1b1d1f', roughness: 0.92 });
    const rimMat = new THREE.MeshStandardMaterial({ color: '#8f6b47', roughness: 0.65, metalness: 0.4 });
    const tireGeo = new THREE.CylinderGeometry(0.52, 0.52, 0.28, 18);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.31, 12);
    rimGeo.rotateZ(Math.PI / 2);
    const tire = new THREE.Mesh(tireGeo, tireMat);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    tire.castShadow = true;
    g.add(tire, rim);
    return g;
  }

  private createClothSackMesh(sackCount: number, isSpouse: boolean): THREE.Group {
    const g = new THREE.Group();
    const mat = isSpouse ? this.clothBundleMat : this.sackMat;
    for (let s = 0; s < Math.min(2, sackCount); s++) {
      const sack = new THREE.Mesh(this.sackGeo, mat);
      sack.scale.set(0.95, 1.32, 0.85);
      sack.position.set(s === 0 ? 0.26 : -0.24, 0.95, -0.06);
      sack.castShadow = true;
      g.add(sack);
    }
    return g;
  }

  private spawnWaitingAtStop(stopId: number, count: number) {
    if (this.spawnedStops.has(stopId)) return;
    this.spawnedStops.add(stopId);
    const stop = ROUTE_STOPS[stopId];
    if (!stop || stopId >= ROUTE_STOPS.length - 1) return;

    const baseX = roadCenterX(stop.z) + ROAD_HALF_WIDTH + 1.45;
    let i = 0;
    let spawnedFamily = false;
    while (i < count) {
      const destId = this.pickDynamicDestination(stopId);
      const baseFare = this.computeFare(stopId, destId);

      // Guarantee at least one family group carrying cloth sacks (বউ-বাচ্চা ও কাপড়ের বস্তা) per stop
      if (!spawnedFamily && i + 2 < count) {
        spawnedFamily = true;
        const headSacks = 1 + (stopId % 2 === 0 ? 1 : 0); // 1–2 cloth sacks (bosta)
        const groupMembers: Array<{ role: 'head' | 'spouse' | 'child'; sacks: number; weight: number }> = [
          { role: 'head', sacks: headSacks, weight: headSacks * 22 },
          { role: 'spouse', sacks: 1, weight: 14 },
          { role: 'child', sacks: 0, weight: 0 },
        ];
        for (const m of groupMembers) {
          const wz = stop.z - 4.2 + i * 1.1 + (Math.random() - 0.5) * 0.25;
          const wx = baseX + (m.role === 'child' ? -0.35 : 0) + (Math.random() - 0.5) * 0.35;
          const wy = propGroundHeightAt(wx, wz);
          const char = createCharacter({
            seed: stopId * 300 + this.nextPassengerId * 41,
            lungiMaps: this.textures.lungiMaps,
            isChild: m.role === 'child',
            shirtColor: m.role === 'spouse' ? '#a83c59' : m.role === 'child' ? '#e3a634' : '#35664c',
          });
          char.poseStand();
          char.group.position.set(wx, wy, wz);
          char.group.rotation.y = -Math.PI / 2;

          let sackMesh: THREE.Object3D | undefined;
          if (m.sacks > 0) {
            sackMesh = this.createClothSackMesh(m.sacks, m.role === 'spouse');
            char.group.add(sackMesh);
          }
          this.scene.add(char.group);

          const extraFare = m.sacks * FARE_PER_SACK;
          this.passengers.push({
            id: this.nextPassengerId++,
            char,
            destStopId: destId,
            originStopId: stopId,
            fare: baseFare,
            seatIndex: -1,
            state: 'waiting',
            walkPhase: Math.random() * 6.28,
            targetLocal: new THREE.Vector3(),
            worldPos: new THREE.Vector3(wx, wy, wz),
            timer: i * 0.4,
            isFamilyGroup: true,
            sackCount: m.sacks,
            sackWeightKg: m.weight,
            extraFare,
            sackMesh,
          });
          i++;
        }
        continue;
      }

      const wz = stop.z - 4.0 + i * 1.15 + (Math.random() - 0.5) * 0.4;
      const wx = baseX + (Math.random() - 0.5) * 0.7;
      const wy = propGroundHeightAt(wx, wz);

      const char = createCharacter({
        seed: stopId * 300 + this.nextPassengerId * 41,
        lungiMaps: this.textures.lungiMaps,
      });
      char.poseStand();
      char.group.position.set(wx, wy, wz);
      char.group.rotation.y = -Math.PI / 2; // facing road
      this.scene.add(char.group);

      this.passengers.push({
        id: this.nextPassengerId++,
        char,
        destStopId: destId,
        originStopId: stopId,
        fare: baseFare,
        seatIndex: -1,
        state: 'waiting',
        walkPhase: Math.random() * 6.28,
        targetLocal: new THREE.Vector3(),
        worldPos: new THREE.Vector3(wx, wy, wz),
        timer: i * 0.4,
      });
      i++;
    }
  }

  private showCaption(speakerBn: string, textBn: string, tone: CaptionTone, duration = 4.2) {
    this.caption = {
      id: this.captionIdSeq++,
      speakerBn,
      textBn,
      tone,
    };
    this.captionTimer = duration;
  }

  private getNearestStopIndex(): { index: number; dist: number } {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (const s of ROUTE_STOPS) {
      const d = Math.abs(this.busPos.z - s.z);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = s.id;
      }
    }
    return { index: bestIdx, dist: bestDist };
  }

  private startLoop() {
    const tick = () => {
      if (this.disposed || this.contextLost) return;
      const now = performance.now();
      const rawDt = (now - this.lastTimeMs) / 1000;
      this.lastTimeMs = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

      try {
        this.stepSimulation(dt);
        this.renderer.render(this.scene, this.camera);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unexpected WebGL rendering failure.';
        console.error('Render loop error:', err);
        this.onError?.(msg);
        return;
      }

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.afterDraw(tick);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private stepSimulation(dt: number) {
    this.animTime += dt;

    // Brief hitstop on massive pothole jolt for tactile weight
    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= dt;
      this.updateCamera(dt);
      return;
    }

    // Update caption timer
    if (this.captionTimer > 0) {
      this.captionTimer -= dt;
      if (this.captionTimer <= 0) {
        this.caption = null;
      }
    }

    // Smooth door animation
    const targetDoor = this.doorOpen ? 1 : 0;
    this.doorRatio = THREE.MathUtils.damp(this.doorRatio, targetDoor, 7.5, dt);
    this.bus.setDoorOpenRatio(this.doorRatio);

    // Subtle idle wipers
    this.bus.wiperLeft.rotation.z = -0.35 + Math.sin(this.animTime * 0.4) * 0.04;
    this.bus.wiperRight.rotation.z = -0.35 + Math.sin(this.animTime * 0.4) * 0.04;

    // Smoothly blend Day <-> Night lighting, sky dome, fog, stars & moon
    const targetNight = this.nightMode ? 1 : 0;
    this.nightBlend = THREE.MathUtils.damp(this.nightBlend, targetNight, 3.2, dt);
    const n = this.nightBlend;
    this.skyMat.uniforms.topColor.value.lerpColors(this.dayTop, this.nightTop, n);
    this.skyMat.uniforms.midColor.value.lerpColors(this.dayMid, this.nightMid, n);
    this.skyMat.uniforms.bottomColor.value.lerpColors(this.dayBot, this.nightBot, n);
    this.horizonColor.lerpColors(this.dayFog, this.nightFog, n);
    this.scene.background = this.horizonColor;
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this.horizonColor);
      this.scene.fog.density = THREE.MathUtils.lerp(0.0046, 0.0056, n);
    }
    this.hemiLight.color.lerpColors(this.dayHemiSky, this.nightHemiSky, n);
    this.hemiLight.groundColor.lerpColors(this.dayHemiGnd, this.nightHemiGnd, n);
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.85, 0.44, n);
    this.sunLight.color.lerpColors(this.daySunCol, this.nightMoonCol, n);
    this.sunLight.intensity = THREE.MathUtils.lerp(2.05, 0.78, n);
    this.rimLight.color.lerpColors(this.dayRimCol, this.nightRimCol, n);
    this.rimLight.intensity = THREE.MathUtils.lerp(0.48, 0.34, n);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(1.0, 0.24, n);
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(1.08, 1.16, n);

    // Keep sky dome, stars & moon centered around player bus
    this.skyMesh.position.set(this.busPos.x, 0, this.busPos.z);
    this.starsPoints.position.set(this.busPos.x, 0, this.busPos.z);
    const showNightSky = n > 0.05;
    this.starsPoints.visible = showNightSky;
    (this.starsPoints.material as THREE.PointsMaterial).opacity = Math.max(0, (n - 0.15) * 1.05);
    this.moonMesh.visible = showNightSky;
    this.moonMesh.position.set(this.busPos.x - 110, 148, this.busPos.z + 290);
    (this.moonMesh.material as THREE.MeshBasicMaterial).opacity = n * 0.92;
    this.moonHalo.visible = showNightSky;
    this.moonHalo.position.copy(this.moonMesh.position);
    (this.moonHalo.material as THREE.SpriteMaterial).opacity = n * 0.48;

    // Player bus headlights & reactive brake lights (speed < 0.7 or brake active)
    const brakeActive =
      this.keysHeld.has('KeyS') ||
      this.keysHeld.has('ArrowDown') ||
      this.keysHeld.has('Space') ||
      this.externalInput.brake > 0.05;
    const isBrakingOrStopped = brakeActive || Math.abs(this.busSpeed) < 0.7;
    this.bus.setLights(this.headlightsOn, isBrakingOrStopped, n);

    if (this.phase === 'playing') {
      this.elapsedSeconds += dt;
      this.collisionCaptionCooldown = Math.max(0, this.collisionCaptionCooldown - dt);
      this.hailCaptionCooldown = Math.max(0, this.hailCaptionCooldown - dt);
      this.traffic.update(dt, this.busPos, this.busHeading, this.busSpeed, n);
      this.updateDrivingPhysics(dt);
      this.updateServiceZonesAndRepair(dt);
      this.updateHailPassengers(dt);
      this.updatePassengerFlow(dt);
      this.updatePatienceUrging(dt);
      this.updateParticles(dt);

      // Check Dinajpur terminal completion
      if (this.busPos.z >= TOTAL_ROUTE_LENGTH - 14 && Math.abs(this.busSpeed) < 3.5) {
        this.phase = 'completed';
        this.doorOpen = true;
        this.audio.playBellChime();
        this.showCaption('হেলপার', 'দিনাজপুর কলেজ মোড়ে চলে এসেছি! সবাই নামেন!', 'helper', 6);
        this.emitSnapshot();
      }
    } else if (this.phase === 'title') {
      // Gentle living idle engine on title screen (no heavy black exhaust at idle)
      this.audio.updateEngine(0, 0, false, dt, 0, 0);
      this.updateParticles(dt * 0.6);
    } else if (this.phase === 'paused') {
      this.audio.duckForPause();
    }

    // Spawn upcoming stop passengers as bus approaches within 320m
    for (const s of ROUTE_STOPS) {
      if (s.id < ROUTE_STOPS.length - 1 && Math.abs(this.busPos.z - s.z) < 320 && !this.spawnedStops.has(s.id)) {
        this.spawnWaitingAtStop(s.id, 6 + Math.floor(Math.random() * 6));
      }
    }

    // Animated helper boarding & alighting loop (steps down at stops -> calls queue -> steps back inside -> closes door)
    const absKmh = Math.abs(this.busSpeed * 3.6);
    this.updateHelperLoop(dt, absKmh);
    this.updateFaceExpressions(dt, absKmh);

    // Update streaming rural world & actors (+ tea-stall/bus-stand warm lanterns at night)
    this.world.update(this.busPos.z, this.animTime, n);

    // Move sun/moon shadow frustum with bus so shadows remain sharp along entire 28.8 km route
    this.sunLight.position.set(
      this.busPos.x + THREE.MathUtils.lerp(42, -32, n),
      this.busPos.y + THREE.MathUtils.lerp(62, 54, n),
      this.busPos.z + THREE.MathUtils.lerp(24, 52, n)
    );
    this.sunLight.target.position.set(this.busPos.x, this.busPos.y, this.busPos.z + 8);

    this.syncBusTransform();
    this.updateCamera(dt);

    // Emit React HUD snapshot at ~10 Hz (zero per-frame React re-renders)
    this.hudEmitTimer += dt;
    if (this.hudEmitTimer >= 0.1) {
      this.hudEmitTimer = 0;
      this.emitSnapshot();
    }
  }

  private updateDrivingPhysics(dt: number) {
    // Combine keyboard held inputs + on-screen touch controls
    const keyGas = this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp') ? 1 : 0;
    const keyBrake = this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown') || this.keysHeld.has('Space') ? 1 : 0;
    const keySteerL = this.keysHeld.has('KeyA') || this.keysHeld.has('ArrowLeft') ? -1 : 0;
    const keySteerR = this.keysHeld.has('KeyD') || this.keysHeld.has('ArrowRight') ? 1 : 0;

    const rawThrottle = Math.max(keyGas, this.externalInput.throttle);
    const hasFuel = this.village.fuel > 0;
    // Gently hold departure while helper is still outside guiding passengers
    const helperBlocking = this.helperBlocksDeparture && this.phase === 'playing';
    if (helperBlocking && rawThrottle > 0.1 && this.helperClosedWarningCooldown <= 0) {
      this.helperClosedWarningCooldown = 3.2;
      this.showCaption('হেলপার', 'ওস্তাদ, একটু দাঁড়ান! আমি বাইরে আছি, উঠে নেই!', 'helper', 2.8);
    }
    this.helperClosedWarningCooldown = Math.max(0, this.helperClosedWarningCooldown - dt);
    const throttle = hasFuel && !helperBlocking ? rawThrottle : 0;
    const brake = Math.max(keyBrake, this.externalInput.brake);
    const rawSteer = keySteerL + keySteerR !== 0 ? keySteerL + keySteerR : this.externalInput.steer;

    // 5-minute (300s) fault trigger (puncture or engine breakdown, once per cycle)
    const triggeredFault = this.village.stepFaultTimer(dt);
    if (triggeredFault && triggeredFault !== 'none') {
      this.audio.playFaultAlert(triggeredFault);
      this.shockExprTimer = Math.max(this.shockExprTimer, 2.2);
      if (triggeredFault === 'puncture') {
        this.showCaption('সতর্কতা', 'পেছনের চাকা পাংচার হয়েছে! আস্তে চালিয়ে মিস্ত্রি গ্যারেজে থামুন!', 'fault', 6.5);
      } else {
        this.showCaption('সতর্কতা', 'ইঞ্জিনে সমস্যা হয়েছে! মিস্ত্রি গ্যারেজে নিয়ে মেরামত করুন!', 'fault', 6.5);
      }
    }

    // Smooth steering with auto-centering (+ gentle left pull if RL tire is punctured)
    const puncturePull = this.village.faultType === 'puncture' ? -0.14 * Math.min(1, Math.abs(this.busSpeed) / 6) : 0;
    const steerTarget = THREE.MathUtils.clamp(rawSteer + puncturePull, -1, 1);
    this.steerAngle = THREE.MathUtils.damp(this.steerAngle, steerTarget, rawSteer !== 0 ? 6.5 : 4.2, dt);

    // Fuel consumption & pump refill (cargo sacks + bogged mud wheel-spin increase consumption!)
    const curKmh = Math.abs(this.busSpeed * 3.6);
    const atPumpStopped = this.village.inFuelZone && curKmh < 3.5;
    const fuelRes = this.village.stepFuel(dt, throttle, curKmh, atPumpStopped, this.mudFuelFactor);
    if (fuelRes.emptyJustNow) {
      this.showCaption('সতর্কতা', 'জ্বালানি শেষ! পাম্পে যান।', 'fuel', 6.0);
    } else if (fuelRes.lowJustNow) {
      this.showCaption('হেলপার', 'ওস্তাদ, তেল কমে গেছে! সামনে ফিলিং স্টেশনে থামুন।', 'fuel', 5.0);
    } else if (fuelRes.refueledFullJustNow) {
      this.audio.playBellChime();
      this.showCaption('পাম্প কর্মী', 'ফুল ট্যাংক ডিজেল ভরা হয়ে গেছে! যান ওস্তাদ!', 'fuel', 4.0);
    } else if (this.village.refueling) {
      this.fuelGlugTimer -= dt;
      if (this.fuelGlugTimer <= 0) {
        this.fuelGlugTimer = 0.28;
        this.audio.playFuelGlug();
      }
    }
    if (!hasFuel && rawThrottle > 0.1 && this.bumpCaptionCooldown <= 0) {
      this.bumpCaptionCooldown = 3.5;
      this.showCaption('সতর্কতা', 'জ্বালানি শেষ! তেল ছাড়া গাড়ি চলবে না — পাম্পে যান!', 'fuel', 4.0);
    }

    // Auto-close warning / limp speed limits on puncture or engine fault
    const dir = this.reverseGear ? -1 : 1;
    let maxSpeed = this.reverseGear ? 7.5 : 22.5; // ~81 km/h top speed on rural kacha road
    if (this.village.faultType === 'puncture') {
      maxSpeed = Math.min(maxSpeed, 9.0); // ~32 km/h limp speed
    } else if (this.village.faultType === 'engine') {
      maxSpeed = Math.min(maxSpeed, 7.8); // ~28 km/h limp speed
    }

    // Compute road center offset for shoulder drag & hill barrier
    const cx = roadCenterX(this.busPos.z);
    const distFromCenter = Math.abs(this.busPos.x - cx);
    const onShoulder = distFromCenter > ROAD_HALF_WIDTH + 0.35;

    // Acceleration / brake-reverse / rolling drag (cargo bosta weight adds subtle heaviness)
    const massFactor = 1 / (1 + this.village.cargoWeightKg / 2600);
    const engineSputter =
      this.village.faultType === 'engine'
        ? 0.52 + 0.48 * Math.max(0, Math.sin(this.animTime * 9.5))
        : 1.0;

    let accel = 0;
    if (throttle > 0) {
      accel += dir * throttle * 5.8 * massFactor * engineSputter * (this.reverseGear ? 0.65 : 1.0);
    }
    if (brake > 0) {
      if (this.busSpeed > 0.35) {
        // Braking while moving forward
        accel -= brake * 11.5;
      } else if (this.keysHeld.has('Space') && !this.keysHeld.has('KeyS') && !this.keysHeld.has('ArrowDown')) {
        // Spacebar acts as handbrake
        if (Math.abs(this.busSpeed) > 0.2) accel -= Math.sign(this.busSpeed) * 12.0;
        else this.busSpeed = 0;
      } else {
        // S / ArrowDown / Brake-Reverse pedal smoothly reverses when stopped
        accel -= brake * 3.8;
      }
    } else if (throttle === 0) {
      // Engine braking + rural dirt rolling resistance
      const drag = onShoulder ? 4.2 : 1.85;
      if (Math.abs(this.busSpeed) <= drag * dt) this.busSpeed = 0;
      else accel -= Math.sign(this.busSpeed) * drag;
    }

    if (onShoulder) {
      accel -= Math.sign(this.busSpeed) * Math.abs(this.busSpeed) * 0.14;
    }

    this.busSpeed = THREE.MathUtils.clamp(this.busSpeed + accel * dt, -7.5, maxSpeed);

    // Puncture wheel wobble visual + subtle chassis shake while limping
    const punctureWheel = this.bus.wheelMeshes[PUNCTURE_WHEEL_INDEX];
    if (this.village.faultType === 'puncture' && this.village.repairStage === 'idle') {
      this.village.faultWobblePhase += dt * (4 + Math.abs(this.busSpeed) * 1.4);
      if (punctureWheel && punctureWheel.visible) {
        punctureWheel.rotation.z = Math.sin(this.village.faultWobblePhase) * 0.16;
      }
      if (Math.abs(this.busSpeed) > 1.2) {
        this.suspVelRoll += Math.sin(this.village.faultWobblePhase) * 0.4 * dt;
      }
    } else if (punctureWheel && punctureWheel.visible && this.village.repairStage === 'idle') {
      punctureWheel.rotation.z = THREE.MathUtils.damp(punctureWheel.rotation.z, 0, 8, dt);
    }

    // Engine fault smoke puffs while driving or being repaired
    if (this.village.faultType === 'engine') {
      this.engineSmokeTimer -= dt;
      if (this.engineSmokeTimer <= 0) {
        this.engineSmokeTimer = 0.25;
        this.spawnExhaustPuff(0.08, 0.9, true);
      }
    }

    // Ackermann-inspired bus turn rate
    const speedFactor = Math.min(1, Math.abs(this.busSpeed) / 4.5);
    const turnDir = this.busSpeed >= 0 ? -1 : 1; // +steer turns right (-heading in Y-up +Z)
    this.busHeading += this.steerAngle * 0.56 * speedFactor * turnDir * dt;

    // Keep bus heading loosely from flipping backward off the corridor
    const roadDir = roadHeadingAt(this.busPos.z);
    const nextX = this.busPos.x + Math.sin(this.busHeading) * this.busSpeed * dt;
    const nextZ = this.busPos.z + Math.cos(this.busHeading) * this.busSpeed * dt;

    // Clamp route start/end & soft hill flank boundary
    const nextCx = roadCenterX(nextZ);
    const clampedX = THREE.MathUtils.clamp(nextX, nextCx - ROAD_HALF_WIDTH - 4.2, nextCx + ROAD_HALF_WIDTH + 4.2);
    const clampedZ = THREE.MathUtils.clamp(nextZ, -20, TOTAL_ROUTE_LENGTH + 25);
    if (Math.abs(clampedX - nextX) > 0.01) {
      this.busHeading = THREE.MathUtils.damp(this.busHeading, roadDir, 4, dt);
      this.busSpeed *= 0.92;
    }
    this.busPos.x = clampedX;
    this.busPos.z = clampedZ;

    // Solid collision resolution against all 25 AI traffic vehicles & roadside structures
    this.resolveCollisions();

    // Sample 4 wheel corners on actual kacha road + potholes!
    const fwdX = Math.sin(this.busHeading);
    const fwdZ = Math.cos(this.busHeading);
    const leftX = Math.cos(this.busHeading);
    const leftZ = -Math.sin(this.busHeading);

    const sampleWheel = (wxLocal: number, wzLocal: number) => {
      const wx = this.busPos.x + leftX * wxLocal + fwdX * wzLocal;
      const wz = this.busPos.z + leftZ * wxLocal + fwdZ * wzLocal;
      const ph = potholeAt(wx, wz);
      const mud = sampleMudAt(wx, wz);
      return {
        y: groundHeightAt(wx, wz),
        rough: ph.roughness,
        depth: ph.depth,
        variant: ph.variant ?? classifyPothole(ph.depth, ph.roughness),
        mud,
        wx,
        wz,
      };
    };

    const fl = sampleWheel(1.12, 3.05);
    const fr = sampleWheel(-1.12, 3.05);
    const rl = sampleWheel(1.12, -2.75);
    const rr = sampleWheel(-1.12, -2.75);

    // Mud patch traction loss, bogging/stuck state, gear-rocking momentum & outward mud spray!
    const mudWheels = [fl, fr, rl, rr];
    const maxMudIntensity = Math.max(
      fl.mud.intensity,
      fr.mud.intensity,
      rl.mud.intensity,
      rr.mud.intensity
    );
    const maxMudSlip = Math.max(
      fl.mud.slipperiness,
      fr.mud.slipperiness,
      rl.mud.slipperiness,
      rr.mud.slipperiness
    );
    this.inMud = maxMudIntensity > 0.06;
    this.mudCaptionCooldown = Math.max(0, this.mudCaptionCooldown - dt);

    const avgY = (fl.y + fr.y + rl.y + rr.y) * 0.25;
    const targetPitch = Math.atan2(((rl.y + rr.y) - (fl.y + fr.y)) * 0.5, 5.8);
    const targetRoll = Math.atan2(((fr.y + rr.y) - (fl.y + rl.y)) * 0.5, 2.24);

    // Braking dive, acceleration squat & cornering body sway (smooth mud slip, NO stuck lock!)
    const speedKmh = Math.abs(this.busSpeed * 3.6);
    const targetMudDepth = this.inMud ? THREE.MathUtils.clamp(maxMudIntensity, 0, 1) : 0;
    this.mudDepth += (targetMudDepth - this.mudDepth) * Math.min(1, dt * 6.5);
    this.mudSlipIntensity = this.inMud
      ? Math.min(1, (speedKmh / 28) * this.mudDepth * (0.7 + maxMudSlip * 0.6))
      : 0;
    this.mudFuelFactor = this.inMud ? 1 + this.mudDepth * 0.16 : 1.0;

    if (this.inMud && speedKmh > 3.5) {
      // Slight yaw drift & gentle traction drag inside wet mud patches without ever trapping the bus
      const targetYaw = Math.sin(this.animTime * 4.8 + this.busPos.z * 0.2) * maxMudSlip * 0.24;
      this.mudYawDrift = THREE.MathUtils.damp(this.mudYawDrift, targetYaw, 4.5, dt);
      this.busHeading += this.mudYawDrift * Math.min(1, speedKmh / 24) * dt;
      this.busSpeed *= Math.max(0.88, 1 - maxMudIntensity * 0.24 * dt);

      // Spray wet mud droplets outward from each spinning wheel touching mud
      this.mudSpawnAccum += dt * (speedKmh / 4.2) * (0.8 + maxMudIntensity * 1.4);
      while (this.mudSpawnAccum >= 1) {
        this.mudSpawnAccum -= 1;
        for (const w of mudWheels) {
          if (w.mud.inMud) {
            this.spawnMudSprayAtWheel(w.wx, w.y + 0.14, w.wz, w.wx === fl.wx || w.wx === rl.wx ? 1 : -1, speedKmh);
          }
        }
      }
      this.village.addMuddiness(dt * (speedKmh / 14) * (0.9 + maxMudIntensity * 1.8));
      this.bus.setMudSplatter(this.village.muddiness, Math.min(1, speedKmh / 35) * maxMudIntensity);
      if (speedKmh > 8) {
        this.audio.playMudSplash(Math.min(1, this.mudDepth * 0.9), Math.min(1.2, speedKmh / 28));
      }
      if (this.mudCaptionCooldown <= 0 && speedKmh > 12) {
        this.mudCaptionCooldown = 9.0;
        this.showCaption('হেলপার', 'ওস্তাদ, কাদায় চাকা স্লিপ করতেছে! আস্তে টানেন!', 'bump', 3.2);
      }
    } else {
      this.mudYawDrift = THREE.MathUtils.damp(this.mudYawDrift, 0, 7.0, dt);
    }

    const dynPitch = accel * -0.0085;
    const dynRoll = this.steerAngle * Math.min(1, speedKmh / 35) * -0.075;

    // Second-order spring-damper chassis suspension
    const k = 42.0;
    const damp = 6.2;
    const maxRough = Math.max(fl.rough, fr.rough, rl.rough, rr.rough);
    const worstWheel = mudWheels.reduce((a, b) => (b.rough > a.rough ? b : a));
    const variantMult =
      worstWheel.variant === 'deep' ? 1.38 : worstWheel.variant === 'wide' ? 1.08 : 0.72;
    const bumpImpulse = maxRough * variantMult * Math.min(1, speedKmh / 24);

    this.busPos.y = THREE.MathUtils.damp(this.busPos.y, avgY, 18, dt);

    const heaveForce = (avgY - this.busPos.y) * k - this.suspVelY * damp;
    this.suspVelY += heaveForce * dt;
    this.suspY = THREE.MathUtils.clamp(this.suspY + this.suspVelY * dt, -0.26, 0.26);

    const pitchForce = (targetPitch + dynPitch - this.suspPitch) * 28 - this.suspVelPitch * 5.2;
    this.suspVelPitch += pitchForce * dt;
    this.suspPitch = THREE.MathUtils.clamp(this.suspPitch + this.suspVelPitch * dt, -0.16, 0.16);

    const rollForce = (targetRoll + dynRoll - this.suspRoll) * 24 - this.suspVelRoll * 4.8;
    this.suspVelRoll += rollForce * dt;
    this.suspRoll = THREE.MathUtils.clamp(this.suspRoll + this.suspVelRoll * dt, -0.16, 0.16);

    // Trigger pothole jolt scaled by shallow/deep/wide variant + sound, bounce, shake & passenger reaction
    this.bumpCaptionCooldown = Math.max(0, this.bumpCaptionCooldown - dt);
    if (bumpImpulse > 0.3 && this.bumpCaptionCooldown <= 0) {
      this.bumpCaptionCooldown = 6.5 + Math.random() * 5.0;
      this.suspVelY -= 1.05 * bumpImpulse;
      this.suspVelPitch += (Math.random() - 0.5) * 0.42 * bumpImpulse;
      this.suspVelRoll += (Math.random() - 0.5) * 0.75 * bumpImpulse;
      this.camShake = Math.min(1, this.camShake + bumpImpulse * 0.9);
      this.audio.playSuspensionThud(Math.min(1, bumpImpulse));
      this.shockExprTimer = Math.max(this.shockExprTimer, worstWheel.variant === 'deep' ? 2.8 : 2.1);
      if (worstWheel.variant === 'deep' || this.inMud) {
        this.spawnMudSprayAtWheel(worstWheel.wx, worstWheel.y + 0.14, worstWheel.wz, worstWheel.wx === fl.wx || worstWheel.wx === rl.wx ? 1 : -1, Math.max(20, speedKmh));
        this.village.addMuddiness(worstWheel.variant === 'deep' ? 4.2 : 2.2);
        this.bus.setMudSplatter(this.village.muddiness, 0.8);
      }
      if (bumpImpulse > 0.78) {
        this.hitstopTimer = 0.032; // brief tactile jolt on deep potholes
      }
      const seatedCount = this.passengers.filter((p) => p.state === 'seated').length;
      if (seatedCount > 0 && speedKmh > 18) {
        this.satisfaction = Math.max(15, this.satisfaction - Math.round(bumpImpulse * 3));
        this.showCaption('যাত্রী', pickRandom(ROUGH_ROAD_LINES), 'bump', 3.4);
      }
    }
    this.camShake = THREE.MathUtils.damp(this.camShake, 0, 5.5, dt);

    // Wheel spin, 5-speed manual gear-shift animation (driver left hand!), & dashboard needles
    const gearRes = this.gearCtrl.update(dt, speedKmh, this.reverseGear);
    this.gearLabel = gearRes.gearLabel;
    this.gearShifting = gearRes.shifting;
    if (gearRes.shiftedJustNow && this.phase === 'playing' && gearRes.gearNumber >= 1) {
      this.audio.playGearShiftClick(gearRes.upshift);
    }

    this.wheelSpinAngle += (this.busSpeed / 0.52) * dt;
    for (const wm of this.bus.wheelMeshes) {
      wm.rotation.x = this.wheelSpinAngle;
    }
    this.bus.setSteeringVisual(this.steerAngle, gearRes.shiftBlend, gearRes.leverTiltX);
    this.bus.speedNeedle.rotation.z = 1.8 - Math.min(1, speedKmh / 95) * 3.6;
    this.bus.rpmNeedle.rotation.z = 1.6 - Math.min(1, throttle * 0.7 + (speedKmh % 22) / 30) * 3.2;

    // Audio engine update (includes wet tire mud-squelch bed scaled by speed/depth/slip)
    const hornKey = this.keysHeld.has('KeyF') || this.keysHeld.has('KeyG');
    this.audio.setHorn(hornKey || this.externalInput.horn);
    this.audio.updateEngine(speedKmh, throttle, true, dt, this.mudDepth, this.mudSlipIntensity);

    // Kick up dust puffs behind rear wheels (boosted on ruts, potholes & dusty shoulders)
    if (speedKmh > 6) {
      const rutBoost = (maxRough > 0.14 ? 1.55 : 1.0) * (onShoulder ? 1.45 : 1.0);
      this.dustSpawnAccum += dt * (speedKmh / 7.5) * rutBoost;
      while (this.dustSpawnAccum >= 1) {
        this.dustSpawnAccum -= 1;
        this.spawnDustBehindWheel(1.08);
        this.spawnDustBehindWheel(-1.08);
      }
    }
    // Heavy black diesel exhaust smoke on acceleration only (zero at idle/coast unless tapering after rev)
    this.throttleSmooth = THREE.MathUtils.damp(
      this.throttleSmooth,
      throttle,
      throttle > this.throttleSmooth ? 9.5 : 2.1,
      dt
    );
    const engineLoad = speedKmh < 34 ? 1.0 + (1 - speedKmh / 34) * 0.42 : 1.0;
    const smokeIntensity = THREE.MathUtils.clamp(this.throttleSmooth * engineLoad, 0, 1.35);
    if (throttle > 0.02 || this.throttleSmooth > 0.14) {
      this.spawnExhaustPuff(dt, smokeIntensity, throttle > 0.02);
    } else {
      this.exhaustAccum = 0;
    }
  }

  private updatePassengerFlow(dt: number) {
    const absKmh = Math.abs(this.busSpeed * 3.6);
    const { index: stopIdx, dist: stopDist } = this.getNearestStopIndex();
    const atStop = stopDist < 24 && absKmh < 3.5;
    const isDoorOpenEnough = this.doorOpen && this.doorRatio >= 0.78 && absKmh < 3.5;

    const fwdX = Math.sin(this.busHeading);
    const fwdZ = Math.cos(this.busHeading);
    const leftX = Math.cos(this.busHeading);
    const leftZ = -Math.sin(this.busHeading);

    const outerAnchor = this.bus.doorOuterAnchorLocal;   // (1.96, 0.0, 3.92) strictly outside
    const stepAnchor = this.bus.doorStepLocal;           // (1.28, 0.66, 3.92) doorway threshold
    const insideAnchor = this.bus.doorInsideAnchorLocal; // (0.76, 0.96, 3.92) cabin doorway landing
    const aisleEntry = this.bus.aisleEntryLocal;         // (0.0, 0.96, 3.10) central aisle start
    const minSafeOutsideX = outerAnchor.x;

    // World position of fixed outer Door Anchor on "ইতিহাস পরিবহন"
    const doorOuterWorld = _v1.copy(outerAnchor);
    this.bus.chassisGroup.localToWorld(doorOuterWorld);
    doorOuterWorld.y = propGroundHeightAt(doorOuterWorld.x, doorOuterWorld.z);

    // Helper: check if doorway threshold is currently occupied by another boarding/alighting passenger
    const isDoorwayBusy = () =>
      this.passengers.some((o) => o.state === 'enteringThreshold' || o.state === 'exitingThreshold');

    // Friendly reminder if stopped right at a stand with door closed
    if (atStop && !this.doorOpen && this.hasTriggeredStopDoorHint !== stopIdx && stopIdx < ROUTE_STOPS.length - 1) {
      this.hasTriggeredStopDoorHint = stopIdx;
      this.showCaption('হেলপার', 'ওস্তাদ, স্ট্যান্ডে এসে গেছি — দরজা খোলেন (E)!', 'helper', 4.5);
    }

    // Queue stop passengers cleanly outside the Door Anchor whenever stopped at a stand (even if door is closed!)
    if (atStop && stopIdx < ROUTE_STOPS.length - 1) {
      const queuedCount = this.passengers.filter(
        (p) => p.state === 'walkingToDoor' && p.originStopId === stopIdx
      ).length;
      if (queuedCount < 4) {
        const nextWaiter = this.passengers.find(
          (p) => p.state === 'waiting' && p.originStopId === stopIdx
        );
        if (nextWaiter) {
          nextWaiter.state = 'walkingToDoor';
        }
      }
    }

    // Trigger alighting from seat toward the Door Anchor when stopped at destination with open door
    if (atStop && isDoorOpenEnough) {
      this.boardingTimer += dt;
      if (this.boardingTimer >= 0.72) {
        this.boardingTimer = 0;

        // 1. Alight passengers whose destination is THIS stop (seat -> aisle -> door inside anchor)
        const activeOut = this.passengers.filter((p) => p.state === 'walkingOut').length;
        const alighting = this.passengers.find(
          (p) => p.state === 'seated' && p.destStopId === stopIdx
        );
        if (alighting && activeOut < 2) {
          alighting.state = 'walkingOut';
          alighting.targetLocal.copy(insideAnchor);
          if (alighting.seatIndex >= 0) {
            this.seatOccupied[alighting.seatIndex] = false;
            alighting.seatIndex = -1;
          }
          this.showCaption('যাত্রী', pickRandom(ALIGHTING_LINES), 'normal', 3.2);
          this.audio.playBellChime();
        }
      }
    }

    // Track exterior queue order so waiting passengers stand in a tidy line outside the closed/busy door
    let queueSlot = 0;

    for (const p of this.passengers) {
      if (p.state === 'walkingToDoor') {
        // Compute queue position strictly outside the doorway (never inside bus walls/windows/bumper)
        const slot = queueSlot++;
        const targetX = doorOuterWorld.x + leftX * (slot * 0.22) - fwdX * (slot * 0.68);
        const targetZ = doorOuterWorld.z + leftZ * (slot * 0.22) - fwdZ * (slot * 0.68);

        // If player drives away before passenger enters, stop chasing and return to waiting
        if (absKmh > 6.5) {
          p.state = 'waiting';
          if (p.isHail) p.hailState = 'missed';
          if (p.seatIndex >= 0 && !p.fareCollected) {
            this.seatOccupied[p.seatIndex] = false;
            p.seatIndex = -1;
          }
          p.char.poseStand();
          continue;
        }

        // Exterior body-avoidance: push target outward if passenger is beside/inside bus footprint
        const relDx = p.worldPos.x - this.busPos.x;
        const relDz = p.worldPos.z - this.busPos.z;
        const localX = relDx * leftX + relDz * leftZ;
        const localZ = relDx * fwdX + relDz * fwdZ;

        let goalX = targetX;
        let goalZ = targetZ;
        if (localX < minSafeOutsideX - 0.05 && Math.abs(localZ) < 5.65) {
          // Walk straight outward clear of the bus side/front/rear first!
          goalX = this.busPos.x + leftX * (minSafeOutsideX + 0.35) + fwdX * localZ;
          goalZ = this.busPos.z + leftZ * (minSafeOutsideX + 0.35) + fwdZ * localZ;
        }

        const dx = goalX - p.worldPos.x;
        const dz = goalZ - p.worldPos.z;
        const d = Math.hypot(dx, dz);

        if (d > 0.28) {
          p.walkPhase += dt * 7.0;
          p.char.poseWalk(p.walkPhase, 0.88);
          const step = Math.min(d, 2.25 * dt);
          p.worldPos.x += (dx / d) * step;
          p.worldPos.z += (dz / d) * step;
          p.worldPos.y = propGroundHeightAt(p.worldPos.x, p.worldPos.z);
          p.char.group.position.copy(p.worldPos);
          p.char.group.rotation.y = Math.atan2(dx, dz);
        } else {
          // Standing cleanly at the Door Queue facing the doorway
          p.char.poseStand();
          p.worldPos.y = propGroundHeightAt(p.worldPos.x, p.worldPos.z);
          p.char.group.position.copy(p.worldPos);
          p.char.group.rotation.y = Math.atan2(doorOuterWorld.x - p.worldPos.x, doorOuterWorld.z - p.worldPos.z) - 0.0;
          // For slot 0 directly at Door Anchor: face inward toward door
          if (slot === 0) {
            p.char.group.rotation.y = this.busHeading - Math.PI / 2;
          }

          // Strict Door-Only rule: CANNOT enter unless door is open, bus is stopped, doorway free & seat available (<35)
          if (slot === 0 && isDoorOpenEnough && !isDoorwayBusy()) {
            const seatIdx = p.seatIndex >= 0 ? p.seatIndex : this.seatOccupied.findIndex((occ) => !occ);
            if (seatIdx !== -1) {
              if (p.seatIndex < 0) {
                this.seatOccupied[seatIdx] = true;
                p.seatIndex = seatIdx;
              }
              p.char.group.parent?.remove(p.char.group);
              this.bus.chassisGroup.add(p.char.group);
              p.char.group.position.copy(outerAnchor);
              p.targetLocal.copy(this.bus.seatAnchors[p.seatIndex].position);
              p.thresholdProgress = 0;
              p.state = 'enteringThreshold';
              p.char.body.rotation.x = 0;
            }
          }
        }
      } else if (p.state === 'enteringThreshold') {
        // Strictly step through the open doorway threshold along z = 3.92:
        //   t: 0.0 -> 0.5  (doorOuterAnchorLocal -> doorStepLocal)
        //   t: 0.5 -> 1.0  (doorStepLocal -> doorInsideAnchorLocal)
        let t = p.thresholdProgress ?? 0;
        if (!this.doorOpen && t < 0.42) {
          // Door closed before passenger crossed threshold -> step back out and queue!
          t -= dt * 1.4;
          p.walkPhase += dt * 6.0;
          p.char.poseWalk(p.walkPhase, 0.72);
          p.char.group.rotation.y = Math.PI / 2;
          if (t <= 0) {
            p.char.group.parent?.remove(p.char.group);
            this.scene.add(p.char.group);
            p.worldPos.copy(doorOuterWorld);
            p.char.group.position.copy(p.worldPos);
            p.thresholdProgress = 0;
            p.state = 'walkingToDoor';
            continue;
          }
        } else {
          t = Math.min(1, t + dt * 1.15);
          p.walkPhase += dt * 6.4;
          p.char.poseWalk(p.walkPhase, 0.74);
          p.char.group.rotation.y = -Math.PI / 2; // facing inward (-X) through open doorway
        }
        p.thresholdProgress = t;
        if (t <= 0.5) {
          const u = t / 0.5;
          p.char.group.position.lerpVectors(outerAnchor, stepAnchor, u);
        } else {
          const u = (t - 0.5) / 0.5;
          p.char.group.position.lerpVectors(stepAnchor, insideAnchor, u);
        }

        if (t >= 1) {
          // Fully inside doorway landing — credit fare (+ cloth sack extra fare & cargo weight!) & walk to seat
          if (!p.fareCollected) {
            p.fareCollected = true;
            const bonus = p.extraFare ?? 0;
            this.totalFareEarned += p.fare + bonus;
            this.totalPassengersCarried += 1;
            if ((p.sackCount ?? 0) > 0 || (p.sackWeightKg ?? 0) > 0) {
              this.village.addCargo(p.sackCount ?? 0, p.sackWeightKg ?? 0);
            }
            if (p.isFamilyGroup && (p.sackCount ?? 0) > 0) {
              this.showCaption('যাত্রী (পরিবার)', pickRandom(FAMILY_BOARDING_LINES_BN), 'normal', 3.8);
            } else {
              const lines = BOARDING_LINES_BY_DEST[p.destStopId] ?? BOARDING_LINES_BY_DEST[8];
              this.showCaption('যাত্রী', pickRandom(lines), 'normal', 3.4);
            }
          }
          p.state = 'walkingToSeat';
        }
      } else if (p.state === 'walkingToSeat') {
        // Strict clip-proof interior path: doorInsideAnchor -> aisleEntry (0, 0.96, 3.10) -> aisle (0, 0.96, seat.z) -> seat
        p.walkPhase += dt * 6.5;
        p.char.poseWalk(p.walkPhase, 0.72);
        const cur = p.char.group.position;
        const speed = 2.05 * dt;

        if (cur.x > 0.06 && Math.abs(cur.z - aisleEntry.z) > 0.14 && cur.z > aisleEntry.z) {
          // Step cleanly diagonally from doorway landing into open walkway in front of Row 0
          const dx = aisleEntry.x - cur.x;
          const dz = aisleEntry.z - cur.z;
          const dist = Math.hypot(dx, dz);
          const step = Math.min(dist, speed);
          cur.x += (dx / dist) * step;
          cur.z += (dz / dist) * step;
          cur.y = aisleEntry.y;
          p.char.group.rotation.y = Math.atan2(dx, dz);
        } else if (Math.abs(cur.z - p.targetLocal.z) > 0.12 && Math.abs(cur.x) <= 0.12) {
          // Walk straight down central seat aisle (x = 0)
          cur.x = 0;
          const dz = p.targetLocal.z - cur.z;
          cur.z += Math.sign(dz) * Math.min(Math.abs(dz), speed);
          cur.y = aisleEntry.y;
          p.char.group.rotation.y = dz < 0 ? Math.PI : 0;
        } else if (Math.abs(cur.x - p.targetLocal.x) > 0.08 && Math.abs(cur.z - p.targetLocal.z) <= 0.14) {
          // Step sideways from central aisle into assigned seat
          const dx = p.targetLocal.x - cur.x;
          cur.x += Math.sign(dx) * Math.min(Math.abs(dx), speed);
          cur.y = p.targetLocal.y;
          p.char.group.rotation.y = dx >= 0 ? Math.PI / 2 : -Math.PI / 2;
        } else if (Math.abs(cur.z - p.targetLocal.z) > 0.12) {
          // Align onto central aisle first if still off-center
          cur.x += Math.sign(-cur.x) * Math.min(Math.abs(cur.x), speed);
          p.char.group.rotation.y = cur.x > 0 ? -Math.PI / 2 : Math.PI / 2;
        } else {
          cur.copy(p.targetLocal);
          p.char.group.rotation.y = 0;
          p.char.poseSit();
          // Tuck cloth sacks neatly beside/on lap while seated
          if (p.sackMesh) {
            p.sackMesh.position.set(0, -0.34, 0.24);
            p.sackMesh.scale.setScalar(0.75);
          }
          p.state = 'seated';
        }
      } else if (p.state === 'walkingOut') {
        // Strict clip-proof alighting interior path: seat -> aisle (x=0) -> aisleEntry (0,0.96,3.10) -> doorInsideAnchor
        const cur = p.char.group.position;
        const speed = 2.05 * dt;

        if (cur.z < aisleEntry.z - 0.12 && Math.abs(cur.x) > 0.08) {
          // Step sideways from seat into central aisle
          p.walkPhase += dt * 6.4;
          p.char.poseWalk(p.walkPhase, 0.72);
          cur.x += Math.sign(-cur.x) * Math.min(Math.abs(cur.x), speed);
          p.char.group.rotation.y = cur.x > 0 ? -Math.PI / 2 : Math.PI / 2;
        } else if (cur.z < aisleEntry.z - 0.12) {
          // Walk forward straight down central aisle (x = 0)
          p.walkPhase += dt * 6.6;
          p.char.poseWalk(p.walkPhase, 0.78);
          cur.x = 0;
          cur.z += Math.min(aisleEntry.z - cur.z, speed);
          cur.y = aisleEntry.y;
          p.char.group.rotation.y = 0;
        } else if (Math.hypot(insideAnchor.x - cur.x, insideAnchor.z - cur.z) > 0.1) {
          // Walk across open front entry walkway directly to doorInsideAnchor
          p.walkPhase += dt * 6.4;
          p.char.poseWalk(p.walkPhase, 0.74);
          const dx = insideAnchor.x - cur.x;
          const dz = insideAnchor.z - cur.z;
          const dist = Math.hypot(dx, dz);
          const step = Math.min(dist, speed);
          cur.x += (dx / dist) * step;
          cur.z += (dz / dist) * step;
          cur.y = insideAnchor.y;
          p.char.group.rotation.y = Math.atan2(dx, dz);
        } else {
          // Reached inside Door Anchor! Wait here if door is closed or busy.
          cur.copy(insideAnchor);
          p.char.group.rotation.y = Math.PI / 2;
          if (isDoorOpenEnough && !isDoorwayBusy()) {
            p.thresholdProgress = 0;
            p.state = 'exitingThreshold';
          } else {
            p.char.poseStand();
          }
        }
      } else if (p.state === 'exitingThreshold') {
        // Strictly step outward through open doorway threshold along z = 3.92:
        //   t: 0.0 -> 0.5  (doorInsideAnchorLocal -> doorStepLocal)
        //   t: 0.5 -> 1.0  (doorStepLocal -> doorOuterAnchorLocal)
        let t = p.thresholdProgress ?? 0;
        if (!this.doorOpen && t < 0.38) {
          // Door closed before passenger stepped outside -> hold inside doorway!
          t = Math.max(0, t - dt * 1.4);
          p.thresholdProgress = t;
          if (t === 0) {
            p.state = 'walkingOut';
            p.char.poseStand();
          }
          continue;
        }
        t = Math.min(1, t + dt * 1.15);
        p.thresholdProgress = t;
        p.walkPhase += dt * 6.4;
        p.char.poseWalk(p.walkPhase, 0.74);
        p.char.group.rotation.y = Math.PI / 2; // facing outward (+X) through open doorway

        if (t <= 0.5) {
          const u = t / 0.5;
          p.char.group.position.lerpVectors(insideAnchor, stepAnchor, u);
        } else {
          const u = (t - 0.5) / 0.5;
          p.char.group.position.lerpVectors(stepAnchor, outerAnchor, u);
        }

        if (t >= 1) {
          // Stepped cleanly outside onto road shoulder -> unload cargo sacks & transfer to world space
          if ((p.sackCount ?? 0) > 0 || (p.sackWeightKg ?? 0) > 0) {
            this.village.removeCargo(p.sackCount ?? 0, p.sackWeightKg ?? 0);
          }
          if (p.sackMesh) {
            p.sackMesh.position.set(0, 0, 0);
            p.sackMesh.scale.setScalar(1);
          }
          p.char.group.parent?.remove(p.char.group);
          this.scene.add(p.char.group);
          p.worldPos.copy(doorOuterWorld);
          p.char.group.position.copy(p.worldPos);
          p.timer = 0;
          p.state = 'departed';
        }
      } else if (p.state === 'departed') {
        p.timer += dt;
        p.walkPhase += dt * 5.8;
        p.char.poseWalk(p.walkPhase, 0.85);
        // Walk cleanly away from the road (+leftX, +leftZ)
        p.worldPos.x += leftX * 1.35 * dt;
        p.worldPos.z += leftZ * 1.35 * dt;
        p.worldPos.y = propGroundHeightAt(p.worldPos.x, p.worldPos.z);
        p.char.group.position.copy(p.worldPos);
        p.char.group.rotation.y = this.busHeading + Math.PI / 2;
        if (p.timer > 6) {
          p.char.group.parent?.remove(p.char.group);
          p.timer = 99;
        }
      }
    }

    // Prune fully exited passengers and far-behind roadside hailers
    this.passengers = this.passengers.filter((p) => {
      if (p.state === 'departed' && p.timer > 10) return false;
      if (p.isHail && p.state === 'waiting' && this.busPos.z - p.worldPos.z > 90) {
        p.char.group.parent?.remove(p.char.group);
        return false;
      }
      return true;
    });
  }

  private updateHailPassengers(dt: number) {
    // 1. Spawn random roadside flag-down passengers ahead of the bus (avoiding fixed bus stops)
    while (this.nextHailZ < this.busPos.z + 240 && this.nextHailZ < TOTAL_ROUTE_LENGTH - 120) {
      const z = this.nextHailZ;
      this.nextHailZ += 155 + Math.random() * 95;
      const nearStop = ROUTE_STOPS.some((s) => Math.abs(s.z - z) < 50);
      if (nearStop) continue;

      // Determine originStopId as the last passed stop so destinations are always ahead
      let lastStopId = 0;
      for (const s of ROUTE_STOPS) {
        if (s.z <= z) lastStopId = s.id;
      }
      if (lastStopId >= ROUTE_STOPS.length - 1) continue;

      const wx = roadCenterX(z) + ROAD_HALF_WIDTH + 1.15;
      const wy = propGroundHeightAt(wx, z);
      const destId = this.pickDynamicDestination(lastStopId);
      const fare = this.computeFare(lastStopId, destId);

      const char = createCharacter({
        seed: 5000 + this.nextPassengerId * 67,
        lungiMaps: this.textures.lungiMaps,
      });
      char.poseStand();
      char.group.position.set(wx, wy, z);
      char.group.rotation.y = -Math.PI / 2; // facing road to flag down passing buses
      this.scene.add(char.group);

      this.passengers.push({
        id: this.nextPassengerId++,
        char,
        destStopId: destId,
        originStopId: -1, // hail stop passenger (not tied to fixed stand)
        fare,
        seatIndex: -1,
        state: 'waiting',
        walkPhase: 0,
        targetLocal: new THREE.Vector3(),
        worldPos: new THREE.Vector3(wx, wy, z),
        timer: 0,
        isHail: true,
        hailState: 'idle',
        hailWavePhase: Math.random() * Math.PI * 2,
        hailCalled: false,
      });
    }

    // 2. Animate waving, roadside boarding, or missed-bus reactions
    const absKmh = Math.abs(this.busSpeed * 3.6);
    for (const p of this.passengers) {
      if (!p.isHail || p.state !== 'waiting') continue;

      const aheadZ = p.worldPos.z - this.busPos.z;
      const dist = Math.hypot(p.worldPos.x - this.busPos.x, aheadZ);

      if (aheadZ > -14 && aheadZ < 75) {
        // Wave hand enthusiastically toward approaching "ইতিহাস পরিবহন"
        p.hailState = 'waving';
        p.hailWavePhase = (p.hailWavePhase ?? 0) + dt * 9.5;
        p.char.rightArmPivot.rotation.set(-2.55, 0, -0.35 + Math.sin(p.hailWavePhase) * 0.42);
        p.char.body.rotation.x = 0.08;
        p.char.group.rotation.y = Math.atan2(this.busPos.x - p.worldPos.x, this.busPos.z - p.worldPos.z);

        // Shout Bengali hail caption once as bus gets within 55m
        if (!p.hailCalled && aheadZ < 55 && this.hailCaptionCooldown <= 0) {
          p.hailCalled = true;
          this.hailCaptionCooldown = 7.0;
          const destLines = BOARDING_LINES_BY_DEST[p.destStopId];
          const text = Math.random() < 0.55 || !destLines ? pickRandom(HAIL_LINES) : pickRandom(destLines);
          this.showCaption('রাস্তার যাত্রী', text, 'normal', 3.6);
        }

        // If player stops near flag-down passenger: queue outside Door Anchor (strictly enter only once door is open!)
        if (absKmh < 4.5 && dist < 19) {
          const freeSeat = this.seatOccupied.findIndex((occ) => !occ);
          if (freeSeat !== -1) {
            p.state = 'walkingToDoor';
            p.char.body.rotation.x = 0;
            if (!this.doorOpen && this.hailCaptionCooldown <= 0) {
              this.hailCaptionCooldown = 5.0;
              this.showCaption('হেলপার', 'ওস্তাদ, রাস্তার যাত্রী উঠবে — দরজা খোলেন (E)!', 'helper', 3.4);
            }
          }
        }
      } else if (aheadZ <= -14 && p.hailState === 'waving') {
        // Bus sped past! Lower hand & react
        p.hailState = 'missed';
        p.char.poseStand();
        if (this.hailCaptionCooldown <= 0 && absKmh > 12) {
          this.hailCaptionCooldown = 5.5;
          this.showCaption('রাস্তার যাত্রী', pickRandom(HAIL_MISSED_LINES), 'urge1', 3.2);
        }
      } else if (p.hailState === 'missed') {
        p.char.rightArmPivot.rotation.x = THREE.MathUtils.damp(p.char.rightArmPivot.rotation.x, 0, 5, dt);
        p.char.body.rotation.x = THREE.MathUtils.damp(p.char.body.rotation.x, 0, 5, dt);
      }
    }
  }

  /**
   * Timer-based Stop Patience / Urging (তাড়া দেওয়া):
   *   Stage 1 (mild ~10s):   "ভাই, গাড়ি ছাড়বেন কবে?"
   *   Stage 2 (medium ~22s): "ওস্তাদ, আর কতক্ষণ দাঁড়ায়া থাকবেন?"
   *   Stage 3 (strong ~36s): "ভাই, গাড়ি ছাড়েন নইলে অন্য বাসে উঠুম!"
   */
  private updatePatienceUrging(dt: number) {
    const absKmh = Math.abs(this.busSpeed * 3.6);
    const seatedCount = this.passengers.filter((p) => p.state === 'seated').length;
    const activelyBoarding = this.passengers.some(
      (p) =>
        p.state === 'walkingToDoor' ||
        p.state === 'enteringThreshold' ||
        p.state === 'walkingToSeat' ||
        p.state === 'walkingOut' ||
        p.state === 'exitingThreshold'
    );

    if (absKmh < 1.5 && seatedCount > 0 && !activelyBoarding) {
      this.stopIdleTimer += dt;
      this.patience = Math.max(0, 100 - this.stopIdleTimer * 2.25);

      if (this.stopIdleTimer >= 36 && this.urgeStage < 3) {
        this.urgeStage = 3;
        this.satisfaction = Math.max(10, this.satisfaction - 8);
        this.totalFareEarned = Math.max(0, this.totalFareEarned - 15);
        this.showCaption('যাত্রী (বিরক্ত)', pickRandom(URGING_LINES[3]), 'urge3', 5.2);
      } else if (this.stopIdleTimer >= 22 && this.urgeStage < 2) {
        this.urgeStage = 2;
        this.satisfaction = Math.max(15, this.satisfaction - 4);
        this.showCaption('যাত্রী', pickRandom(URGING_LINES[2]), 'urge2', 4.6);
      } else if (this.stopIdleTimer >= 10 && this.urgeStage < 1) {
        this.urgeStage = 1;
        this.showCaption('যাত্রী', pickRandom(URGING_LINES[1]), 'urge1', 4.2);
      }

      // If held past 52s at Stage 3, an impatient passenger actually gets off!
      if (this.stopIdleTimer > 52) {
        const quitter = this.passengers.find((p) => p.state === 'seated');
        if (quitter) {
          quitter.state = 'walkingOut';
          if (quitter.seatIndex >= 0) {
            this.seatOccupied[quitter.seatIndex] = false;
            quitter.seatIndex = -1;
          }
          this.stopIdleTimer = 34;
          this.totalFareEarned = Math.max(0, this.totalFareEarned - quitter.fare);
          this.showCaption('যাত্রী', 'আমি অন্য বাসে গেলাম, ধুর!', 'urge3', 4.2);
        }
      }
    } else if (absKmh >= 4) {
      this.stopIdleTimer = Math.max(0, this.stopIdleTimer - dt * 5);
      this.patience = THREE.MathUtils.damp(this.patience, 100, 1.5, dt);
      if (this.stopIdleTimer < 2) this.urgeStage = 0;

      // Occasional helper calling out route
      this.helperCallCooldown -= dt;
      if (this.helperCallCooldown <= 0 && !this.caption) {
        this.helperCallCooldown = 28 + Math.random() * 20;
        this.helperUrgentTimer = 3.6;
        this.showCaption('হেলপার', pickRandom(HELPER_CALL_LINES), 'helper', 3.8);
      }
    }
  }

  private updateFaceExpressions(dt: number, absKmh: number) {
    if (this.shockExprTimer > 0) this.shockExprTimer = Math.max(0, this.shockExprTimer - dt);
    if (this.helperUrgentTimer > 0) this.helperUrgentTimer = Math.max(0, this.helperUrgentTimer - dt);

    const isShocked = this.shockExprTimer > 0;
    const passengerExpr: FaceExpression = isShocked
      ? 'shocked'
      : this.urgeStage >= 1
        ? 'urgent'
        : 'neutral';
    const driverExpr: FaceExpression = isShocked ? 'shocked' : 'neutral';
    const helperExpr: FaceExpression = isShocked
      ? 'shocked'
      : this.helperUrgentTimer > 0 || this.urgeStage >= 2 || (absKmh < 3 && this.doorOpen)
        ? 'urgent'
        : 'neutral';

    this.bus.driver.setExpression(driverExpr);
    this.bus.helper.setExpression(helperExpr);

    for (const p of this.passengers) {
      if (
        p.state === 'seated' ||
        p.state === 'walkingToSeat' ||
        p.state === 'enteringThreshold' ||
        p.state === 'walkingOut' ||
        p.state === 'exitingThreshold'
      ) {
        p.char.setExpression(passengerExpr);
      } else if (p.isHail && p.hailState === 'waving') {
        p.char.setExpression('urgent');
      } else {
        p.char.setExpression('neutral');
      }
    }
  }

  private spawnDustBehindWheel(sideOffset: number) {
    const p = this.dustPool.find((d) => !d.active);
    if (!p) return;
    const fwdX = Math.sin(this.busHeading);
    const fwdZ = Math.cos(this.busHeading);
    const leftX = Math.cos(this.busHeading);
    const leftZ = -Math.sin(this.busHeading);

    p.active = true;
    p.age = 0;
    p.maxAge = 0.85 + Math.random() * 0.55;
    p.baseScale = 0.9 + Math.random() * 0.8;
    p.sprite.visible = true;
    p.sprite.position.set(
      this.busPos.x + leftX * sideOffset - fwdX * 3.1 + (Math.random() - 0.5) * 0.35,
      this.busPos.y + 0.35,
      this.busPos.z + leftZ * sideOffset - fwdZ * 3.1 + (Math.random() - 0.5) * 0.35
    );
    p.vel.set(
      (Math.random() - 0.5) * 1.4 - fwdX * 0.8,
      0.85 + Math.random() * 0.7,
      (Math.random() - 0.5) * 1.4 - fwdZ * 0.8
    );
  }

  private spawnExhaustPuff(dt: number, intensity: number, isPressingGas: boolean) {
    // Scale emission density strongly with throttle (tapers smoothly after gas release)
    const clamped = THREE.MathUtils.clamp(intensity, 0.08, 1.35);
    const ratePerSec = isPressingGas
      ? 9.0 + clamped * 20.0
      : clamped * 14.0;
    this.exhaustAccum = Math.min(3, this.exhaustAccum + dt * ratePerSec);
    if (this.exhaustAccum < 1) return;

    const fwdX = Math.sin(this.busHeading);
    const fwdZ = Math.cos(this.busHeading);
    const leftX = Math.cos(this.busHeading);
    const leftZ = -Math.sin(this.busHeading);
    this.bus.exhaustWorldOrigin.getWorldPosition(_v1);

    // Precompute day/night soot & subtle rim-lit slate colors
    const n = this.nightBlend;
    while (this.exhaustAccum >= 1) {
      this.exhaustAccum -= 1;
      const wantRim = this.smokeRimCounter++ % 3 === 0;
      const p =
        this.smokePool.find((d) => !d.active && d.isRim === wantRim) ||
        this.smokePool.find((d) => !d.active);
      if (!p) break;

      const power = THREE.MathUtils.clamp(clamped, 0.15, 1.0);
      const hardBoost = clamped > 1.0 ? clamped - 1.0 : 0;
      const ejectSpeed = 2.0 + power * 3.8 + hardBoost * 1.6 + Math.random() * 1.1;
      const sideJitter = (Math.random() - 0.5) * (0.45 + power * 0.95);
      const busCarry = this.busSpeed * 0.16;

      p.active = true;
      p.age = 0;
      p.intensity = power;
      p.maxAge = 1.15 + power * 0.85 + Math.random() * 0.45;
      p.baseScale = (p.isRim ? 0.50 : 0.38) + power * 0.28 + Math.random() * 0.16;
      p.growFactor = (p.isRim ? 3.5 : 2.9) + power * 2.4 + Math.random() * 0.7;
      p.maxOpacity = p.isRim
        ? THREE.MathUtils.lerp(0.24, 0.42, power) * (0.85 + n * 0.55)
        : THREE.MathUtils.lerp(0.46, 0.88, power);
      p.rotSpeed = (Math.random() - 0.5) * 1.45;

      const mat = p.sprite.material as THREE.SpriteMaterial;
      mat.rotation = Math.random() * Math.PI * 2;
      if (p.isRim) {
        // Cool charcoal rim in day -> subtle moonlit slate rim at night for clear silhouette
        mat.color.setRGB(
          THREE.MathUtils.lerp(0.17, 0.32, n),
          THREE.MathUtils.lerp(0.18, 0.37, n),
          THREE.MathUtils.lerp(0.20, 0.45, n)
        );
      } else {
        // Rich vintage diesel soot black
        const shade = Math.random() * 0.04;
        mat.color.setRGB(
          THREE.MathUtils.lerp(0.04 + shade, 0.07 + shade, n),
          THREE.MathUtils.lerp(0.04 + shade, 0.08 + shade, n),
          THREE.MathUtils.lerp(0.05 + shade, 0.11 + shade, n)
        );
      }
      mat.opacity = 0;

      p.sprite.visible = true;
      p.sprite.position.set(
        _v1.x + (Math.random() - 0.5) * 0.08,
        _v1.y + (Math.random() - 0.5) * 0.08,
        _v1.z + (Math.random() - 0.5) * 0.08
      );
      p.sprite.scale.set(p.baseScale, p.baseScale, 1);
      p.vel.set(
        -fwdX * ejectSpeed + leftX * sideJitter + fwdX * busCarry,
        0.35 + power * 0.72 + Math.random() * 0.42,
        -fwdZ * ejectSpeed + leftZ * sideJitter + fwdZ * busCarry
      );
    }
  }

  private spawnImpactEffects(x: number, y: number, z: number, severity: number) {
    // Burst dust puffs at contact point
    const dustCount = severity > 0.45 ? 5 : 3;
    for (let i = 0; i < dustCount; i++) {
      const p = this.dustPool.find((d) => !d.active);
      if (!p) break;
      p.active = true;
      p.age = 0;
      p.maxAge = 0.6 + Math.random() * 0.4;
      p.baseScale = 0.75 + Math.random() * 0.55;
      p.sprite.visible = true;
      p.sprite.position.set(
        x + (Math.random() - 0.5) * 0.6,
        y + 0.2 + Math.random() * 0.6,
        z + (Math.random() - 0.5) * 0.6
      );
      p.vel.set(
        (Math.random() - 0.5) * 4.5,
        1.2 + Math.random() * 1.8,
        (Math.random() - 0.5) * 4.5
      );
    }

    // Burst bright metallic impact sparks
    const sparkCount = Math.min(12, Math.max(5, Math.round(severity * 12)));
    for (let i = 0; i < sparkCount; i++) {
      const s = this.sparkPool.find((sp) => !sp.active);
      if (!s) break;
      s.active = true;
      s.age = 0;
      s.maxAge = 0.24 + Math.random() * 0.22;
      s.mesh.visible = true;
      s.mesh.position.set(x, y + 0.35 + Math.random() * 0.55, z);
      s.vel.set(
        (Math.random() - 0.5) * 8.5,
        2.2 + Math.random() * 4.2,
        (Math.random() - 0.5) * 8.5
      );
    }
  }

  private updateServiceZonesAndRepair(dt: number) {
    const absKmh = Math.abs(this.busSpeed * 3.6);
    const curChunk = Math.floor(this.busPos.z / CHUNK_LEN_SHARED);
    let garageZone: ServiceZone | null = null;
    let fuelZone: ServiceZone | null = null;

    for (let c = Math.max(1, curChunk - 1); c <= curChunk + 1; c++) {
      const z = getServiceZoneForChunk(c);
      if (!z) continue;
      if (
        Math.abs(this.busPos.x - z.x) <= z.halfW &&
        Math.abs(this.busPos.z - z.z) <= z.halfL
      ) {
        if (z.kind === 'garage') garageZone = z;
        else fuelZone = z;
      }
    }

    this.village.inGarageZone = garageZone !== null;
    this.village.inFuelZone = fuelZone !== null;

    const stopped = absKmh < 3.5;
    const prevStage = this.village.repairStage;
    const res = this.village.stepRepair(dt, garageZone, stopped);

    // Wash persistent mud splatter off bus body while stopped inside mechanic garage bay
    const washRes = this.village.stepWash(dt, garageZone !== null && stopped);
    if (this.village.washing || washRes.cleanedJustNow) {
      this.bus.setMudSplatter(washRes.muddiness, 0);
      if (washRes.cleanedJustNow) {
        this.audio.playBellChime();
        this.showCaption('রহিম মিস্ত্রি', 'রহিম মিস্ত্রি বাস ধুয়ে পরিষ্কার করে দিয়েছেন!', 'repair', 4.2);
      }
    }

    if (res.stageChanged) {
      if (res.completedNow) {
        this.audio.playBellChime();
        const doneMsg =
          res.clearedFault === 'puncture'
            ? 'চাকা বদলানো শেষ! নিরাপদে যান ওস্তাদ!'
            : 'ইঞ্জিন ঠিক করা হয়ে গেছে! নিরাপদে যান ওস্তাদ!';
        this.showCaption('রহিম মিস্ত্রি', doneMsg, 'repair', 4.8);
      } else if (res.stage !== 'idle') {
        const label = REPAIR_STAGE_LABELS_BN[res.stage];
        if (label) this.showCaption('রহিম মিস্ত্রি', label, 'repair', 3.4);
      }
    }

    // Drive visible multi-stage mechanic NPC + Three.js wheel removal/fetching/mounting animation
    const wheelGroup = this.bus.wheelMeshes[PUNCTURE_WHEEL_INDEX];
    const activeZone = this.village.activeRepairZone;
    const stage = this.village.repairStage;

    if (!activeZone || stage === 'idle' || stage === 'done') {
      if (wheelGroup) {
        wheelGroup.visible = true;
        wheelGroup.position.x = THREE.MathUtils.damp(wheelGroup.position.x, 0, 10, dt);
      }
      this.mechanicNpc.group.visible = false;
      this.spareWheelProp.visible = false;
      this.detachedWheelProp.visible = false;
      return;
    }

    const fwdX = Math.sin(this.busHeading);
    const fwdZ = Math.cos(this.busHeading);
    const leftX = Math.cos(this.busHeading);
    const leftZ = -Math.sin(this.busHeading);
    const t = this.village.getStageLocalT();

    // Garage spare-pickup anchor inside shed doorway
    const garagePickupX = activeZone.buildingX - 0.6;
    const garagePickupZ = activeZone.z + 1.8;

    // Target RL wheel axle world pos (+1.12, 0.52, -2.75 in bus root space)
    const wheelWorldX = this.busPos.x + leftX * 1.12 - fwdX * 2.75;
    const wheelWorldZ = this.busPos.z + leftZ * 1.12 - fwdZ * 2.75;
    const wheelWorkX = this.busPos.x + leftX * 1.98 - fwdX * 2.75;
    const wheelWorkZ = this.busPos.z + leftZ * 1.98 - fwdZ * 2.75;
    const wheelWorkY = groundHeightAt(wheelWorkX, wheelWorkZ);

    this.mechanicNpc.group.visible = true;
    this.mechanicNpc.setExpression('urgent');

    this.wrenchTickTimer -= dt;
    if (
      (stage === 'removing_wheel' || stage === 'mounting_wheel' || stage === 'fixing_engine') &&
      this.wrenchTickTimer <= 0
    ) {
      this.wrenchTickTimer = 0.52;
      this.audio.playWrenchTick();
    }

    if (stage === 'removing_wheel') {
      // Mechanic works at RL axle -> wheel slides off & vanishes while detached wheel rests beside bus
      this.mechanicNpc.group.position.set(wheelWorkX, wheelWorkY, wheelWorkZ);
      this.mechanicNpc.group.rotation.y = this.busHeading - Math.PI / 2;
      this.mechanicNpc.poseStand();
      this.mechanicNpc.rightArmPivot.rotation.set(-1.1 + Math.sin(this.animTime * 11) * 0.45, 0, -0.2);
      this.mechanicNpc.leftArmPivot.rotation.set(-0.9, 0, 0.2);
      this.mechanicNpc.body.rotation.x = 0.34;
      this.spareWheelProp.visible = false;

      if (t < 0.72) {
        if (wheelGroup) {
          wheelGroup.visible = true;
          wheelGroup.position.x = (t / 0.72) * 0.52;
        }
        this.detachedWheelProp.visible = false;
      } else {
        if (wheelGroup) {
          wheelGroup.visible = false;
          wheelGroup.position.x = 0;
        }
        this.detachedWheelProp.visible = true;
        this.detachedWheelProp.position.set(wheelWorldX + leftX * 0.92, wheelWorkY + 0.2, wheelWorldZ + leftZ * 0.92);
        this.detachedWheelProp.rotation.set(0, this.busHeading, Math.PI / 2 - 0.12);
      }
    } else if (stage === 'fetching_wheel') {
      // Wheel remains off; mechanic walks into garage shed (0..0.48), brings spare wheel back (0.48..1)
      if (wheelGroup) wheelGroup.visible = false;
      this.detachedWheelProp.visible = true;
      this.detachedWheelProp.position.set(wheelWorldX + leftX * 1.15, wheelWorkY + 0.16, wheelWorldZ + leftZ * 1.15);
      this.detachedWheelProp.rotation.set(0, this.busHeading, Math.PI / 2);

      const goingToGarage = t < 0.48;
      const u = goingToGarage ? t / 0.48 : (t - 0.48) / 0.52;
      const mx = goingToGarage
        ? THREE.MathUtils.lerp(wheelWorkX, garagePickupX, u)
        : THREE.MathUtils.lerp(garagePickupX, wheelWorkX, u);
      const mz = goingToGarage
        ? THREE.MathUtils.lerp(wheelWorkZ, garagePickupZ, u)
        : THREE.MathUtils.lerp(garagePickupZ, wheelWorkZ, u);
      const my = groundHeightAt(mx, mz);
      this.mechanicNpc.group.position.set(mx, my, mz);
      this.mechanicNpc.group.rotation.y = Math.atan2(
        goingToGarage ? garagePickupX - wheelWorkX : wheelWorkX - garagePickupX,
        goingToGarage ? garagePickupZ - wheelWorkZ : wheelWorkZ - garagePickupZ
      );
      this.mechanicNpc.poseWalk(this.animTime * 8.2, 0.9);
      this.mechanicNpc.body.rotation.x = 0.08;

      if (!goingToGarage) {
        // Carry/roll spare wheel right in front of the mechanic
        this.spareWheelProp.visible = true;
        this.spareWheelProp.position.set(
          mx + Math.sin(this.mechanicNpc.group.rotation.y) * 0.52,
          my + 0.52,
          mz + Math.cos(this.mechanicNpc.group.rotation.y) * 0.52
        );
        this.spareWheelProp.rotation.set(this.animTime * 5.2, this.mechanicNpc.group.rotation.y, 0);
      } else {
        this.spareWheelProp.visible = false;
      }
    } else if (stage === 'mounting_wheel') {
      this.mechanicNpc.group.position.set(wheelWorkX, wheelWorkY, wheelWorkZ);
      this.mechanicNpc.group.rotation.y = this.busHeading - Math.PI / 2;
      this.mechanicNpc.poseStand();
      this.mechanicNpc.rightArmPivot.rotation.set(-1.1 + Math.sin(this.animTime * 12) * 0.45, 0, -0.2);
      this.mechanicNpc.leftArmPivot.rotation.set(-0.9, 0, 0.2);
      this.mechanicNpc.body.rotation.x = 0.34;
      this.detachedWheelProp.visible = false;

      if (t < 0.78) {
        if (wheelGroup) wheelGroup.visible = false;
        this.spareWheelProp.visible = true;
        const slideOut = (1 - t / 0.78) * 0.55;
        this.spareWheelProp.position.set(
          wheelWorldX + leftX * slideOut,
          groundHeightAt(wheelWorldX, wheelWorldZ) + 0.52,
          wheelWorldZ + leftZ * slideOut
        );
        this.spareWheelProp.rotation.set(0, this.busHeading, 0);
      } else {
        this.spareWheelProp.visible = false;
        if (wheelGroup) {
          wheelGroup.visible = true;
          wheelGroup.position.x = 0;
          wheelGroup.rotation.z = 0;
        }
      }
    } else if (stage === 'fixing_engine') {
      // Mechanic works at the front-left nose/engine hood
      const hoodX = this.busPos.x + leftX * 1.65 + fwdX * 4.5;
      const hoodZ = this.busPos.z + leftZ * 1.65 + fwdZ * 4.5;
      this.mechanicNpc.group.position.set(hoodX, groundHeightAt(hoodX, hoodZ), hoodZ);
      this.mechanicNpc.group.rotation.y = this.busHeading - Math.PI / 2;
      this.mechanicNpc.poseStand();
      this.mechanicNpc.rightArmPivot.rotation.set(-1.2 + Math.sin(this.animTime * 10) * 0.4, 0, -0.22);
      this.mechanicNpc.leftArmPivot.rotation.set(-0.95, 0, 0.22);
      this.mechanicNpc.body.rotation.x = 0.3;
      this.spareWheelProp.visible = false;
      this.detachedWheelProp.visible = false;
    }

    if (prevStage !== stage) {
      this.emitSnapshot();
    }
  }

  private resolveCollisions() {
    const busHalfW = 1.26;
    const busHalfL = 5.1;
    const fwdX = Math.sin(this.busHeading);
    const fwdZ = Math.cos(this.busHeading);
    const leftX = Math.cos(this.busHeading);
    const leftZ = -Math.sin(this.busHeading);

    // 1. Player bus vs all 25 AI traffic vehicles (no pass-through!)
    for (const v of this.traffic.vehicles) {
      const dx = v.pos.x - this.busPos.x;
      const dz = v.pos.z - this.busPos.z;
      // Quick broadphase reject
      if (Math.abs(dz) > busHalfL + v.halfL + 1.5 || Math.abs(dx) > busHalfL + v.halfL + 1.5) continue;

      // Project vehicle center into bus-local coordinates
      const lx = dx * leftX + dz * leftZ;
      const lz = dx * fwdX + dz * fwdZ;

      const relAng = v.heading - this.busHeading;
      const c = Math.abs(Math.cos(relAng));
      const s = Math.abs(Math.sin(relAng));
      const vHalfX = c * v.halfW + s * v.halfL;
      const vHalfZ = s * v.halfW + c * v.halfL;

      const ox = busHalfW + vHalfX - Math.abs(lx);
      const oz = busHalfL + vHalfZ - Math.abs(lz);

      // Skip already-launched airborne bicycles/vans
      if (v.launched) continue;

      if (ox > 0 && oz > 0) {
        const contactX = (this.busPos.x + v.pos.x) * 0.5;
        const contactZ = (this.busPos.z + v.pos.z) * 0.5;
        const contactY = Math.max(this.busPos.y, v.pos.y) + 0.8;

        // 1a. Light bicycle / van collision: launch vehicle flying off, DO NOT hard-brake bus!
        if (v.kind === 'bicycle' || v.kind === 'rickshaw_van' || v.kind === 'pa_van') {
          if (v.hitCooldown <= 0) {
            const sideSign = lx >= 0 ? 1 : -1;
            const fwdLaunch = Math.max(8.5, Math.abs(this.busSpeed) * 1.18);
            const sideLaunch = 5.5 + Math.random() * 4.0;
            const impulse = new THREE.Vector3(
              fwdX * fwdLaunch + leftX * sideSign * sideLaunch,
              6.8 + Math.random() * 4.2,
              fwdZ * fwdLaunch + leftZ * sideSign * sideLaunch
            );
            const spin = new THREE.Vector3(
              (Math.random() - 0.5) * 10,
              (Math.random() - 0.5) * 9,
              sideSign * (8 + Math.random() * 5)
            );
            this.traffic.launchVehicle(v, impulse, spin);

            // Only light speed decay (~0.92x) & light camera shake — never hard brake!
            this.busSpeed *= 0.92;
            this.camShake = Math.min(1, this.camShake + 0.16);
            this.audio.playCycleVanLaunch();
            this.spawnImpactEffects(contactX, contactY, contactZ, 0.35);
            const speaker = v.kind === 'bicycle' ? 'সাইকেল আরোহী' : 'ভ্যানচালক';
            this.showCaption(speaker, pickRandomTaunt(v.kind), 'taunt', 4.2);
          }
          continue;
        }

        // Separate along minimum penetration axis with strict finite guards & clamped push (heavy vehicles never vanish!)
        const isHeavyTarget = v.kind === 'bus' || v.kind === 'microbus';
        if (isHeavyTarget) {
          v.launched = false;
          v.group.visible = true;
        }
        const safeOx = Number.isFinite(ox) ? THREE.MathUtils.clamp(ox, 0, 2.2) : 0;
        const safeOz = Number.isFinite(oz) ? THREE.MathUtils.clamp(oz, 0, 2.2) : 0;
        const lighterShare = v.kind === 'bus' ? 0.5 : v.kind === 'microbus' ? 0.65 : 0.82;
        const busShare = 1 - lighterShare;
        if (safeOx < safeOz) {
          const sign = lx >= 0 ? 1 : -1;
          const pushX = leftX * sign * safeOx;
          const pushZ = leftZ * sign * safeOx;
          if (Number.isFinite(pushX) && Number.isFinite(pushZ)) {
            this.busPos.x -= pushX * busShare;
            this.busPos.z -= pushZ * busShare;
            v.pos.x += pushX * lighterShare;
            v.pos.z += pushZ * lighterShare;
          }
          this.suspVelRoll = THREE.MathUtils.clamp(this.suspVelRoll - sign * 0.35, -2.5, 2.5);
        } else {
          const sign = lz >= 0 ? 1 : -1;
          const pushX = fwdX * sign * safeOz;
          const pushZ = fwdZ * sign * safeOz;
          if (Number.isFinite(pushX) && Number.isFinite(pushZ)) {
            this.busPos.x -= pushX * busShare;
            this.busPos.z -= pushZ * busShare;
            v.pos.x += pushX * lighterShare;
            v.pos.z += pushZ * lighterShare;
          }
          this.suspVelPitch = THREE.MathUtils.clamp(this.suspVelPitch + sign * 0.28, -2.2, 2.2);
        }
        const maxLat = Math.max(0.5, ROAD_HALF_WIDTH - v.halfW - 0.14);
        const safeVz = Number.isFinite(v.pos.z) ? v.pos.z : this.busPos.z;
        const rcx = roadCenterX(safeVz);
        const syncedLane = THREE.MathUtils.clamp(
          Number.isFinite(v.pos.x) ? v.pos.x - rcx : v.baseLaneOffset,
          -maxLat,
          maxLat
        );
        v.pos.z = safeVz;
        v.pos.x = rcx + syncedLane;
        const vy = groundHeightAt(v.pos.x, v.pos.z);
        v.pos.y = Number.isFinite(vy) ? vy : 0;
        v.laneOffset = syncedLane;
        v.targetLane = syncedLane;
        v.collisionYieldTimer = 0.65;
        v.group.position.copy(v.pos);
        if (isHeavyTarget) v.group.visible = true;

        if (v.hitCooldown <= 0) {
          // Skip rear-collision bounce, sparks, audio & reactions if vehicle is queued behind stopped bus
          const isQueuedBehindRear =
            v.dir === ROUTE_DIR &&
            Math.abs(this.busSpeed) < 1.5 &&
            (v.aiState === 'waiting' || v.aiState === 'approach_stop') &&
            lz < -busHalfL + 1.2;

          if (isQueuedBehindRear) {
            v.speed = 0;
            v.hitCooldown = 0.25;
            continue;
          }

          const rawRelSpeed = Math.abs(this.busSpeed - v.speed * v.dir * Math.cos(relAng));
          const relSpeed = Number.isFinite(rawRelSpeed) ? rawRelSpeed : 6;
          const severity = THREE.MathUtils.clamp(relSpeed / 16, 0.2, 0.95);
          const isGlancing = safeOx < safeOz;
          const sideSign = lx >= 0 ? 1 : -1;
          const fwdSign = lz >= 0 ? 1 : -1;

          // Heavy vehicle (bus / coach / microbus): weighted rock/recoil, NO dead stop or disappearing!
          const lateralNudge = isGlancing ? sideSign * (0.28 + severity * 0.42) : sideSign * 0.14;
          this.traffic.applyHeavyRecoil(v, sideSign, fwdSign, severity, lateralNudge);

          // Controlled speed reduction on player bus (preserves forward momentum smoothly)
          const retention = isGlancing
            ? (v.kind === 'bus' ? 0.84 : 0.9) - severity * 0.1
            : (v.kind === 'bus' ? 0.68 : 0.78) - severity * 0.14;
          if (Math.abs(this.busSpeed) > 1.8) {
            this.busSpeed *= THREE.MathUtils.clamp(retention, 0.48, 0.92);
          } else {
            this.busSpeed *= 0.65;
          }
          if (!Number.isFinite(this.busSpeed)) this.busSpeed = 0;

          // Suspension recoil & camera shake scaled by impact severity
          this.suspVelRoll = THREE.MathUtils.clamp(this.suspVelRoll - sideSign * (0.28 + severity * 0.46), -2.5, 2.5);
          this.suspVelPitch = THREE.MathUtils.clamp(
            this.suspVelPitch + (isGlancing ? -0.14 : -0.36 * fwdSign) * (0.4 + severity * 0.7),
            -2.2,
            2.2
          );
          this.cargoSwayRoll = THREE.MathUtils.clamp(this.cargoSwayRoll - sideSign * 0.045 * severity, -0.25, 0.25);
          this.cargoSwayPitch = THREE.MathUtils.clamp(this.cargoSwayPitch + 0.032 * severity, -0.2, 0.2);
          this.camShake = Math.min(1, this.camShake + 0.22 + severity * 0.36);
          if (severity > 0.72) {
            this.hitstopTimer = 0.024;
          }
          this.audio.playCollisionImpact(severity * 0.82);
          this.spawnImpactEffects(contactX, contactY, contactZ, severity * 0.85);
          this.shockExprTimer = Math.max(this.shockExprTimer, 2.2);
          this.satisfaction = Math.max(10, this.satisfaction - Math.round(2 + severity * 4));

          if (this.collisionCaptionCooldown <= 0) {
            this.collisionCaptionCooldown = 2.4;
            this.showCaption('যাত্রী', pickRandom(COLLISION_LINES), 'bump', 3.4);
          }
        }
      }
    }

    // 2. Player bus vs roadside static colliders (bus stands, tea stalls, haat-bazaars)
    const colliders = this.world.getActiveColliders(this.busPos.z, 90);
    const bHalfWorldX = Math.abs(leftX) * busHalfW + Math.abs(fwdX) * busHalfL;
    const bHalfWorldZ = Math.abs(leftZ) * busHalfW + Math.abs(fwdZ) * busHalfL;

    for (const c of colliders) {
      const dx = this.busPos.x - c.x;
      const dz = this.busPos.z - c.z;
      const ox = bHalfWorldX + c.halfW - Math.abs(dx);
      const oz = bHalfWorldZ + c.halfL - Math.abs(dz);
      if (ox > 0 && oz > 0) {
        if (ox < oz) {
          this.busPos.x += (dx >= 0 ? 1 : -1) * ox;
        } else {
          this.busPos.z += (dz >= 0 ? 1 : -1) * oz;
        }

        const impactSpeed = Math.abs(this.busSpeed);
        if (impactSpeed > 1.2) {
          const severity = THREE.MathUtils.clamp(impactSpeed / 14, 0.25, 1.0);
          this.busSpeed = -Math.sign(this.busSpeed) * Math.min(2.2, impactSpeed * 0.35);
          this.camShake = Math.min(1, this.camShake + 0.4 + severity * 0.5);
          this.audio.playCollisionImpact(severity);
          this.shockExprTimer = Math.max(this.shockExprTimer, 2.6);
          this.spawnImpactEffects(
            (this.busPos.x + c.x) * 0.5,
            this.busPos.y + 1.0,
            (this.busPos.z + c.z) * 0.5,
            severity
          );
          if (this.collisionCaptionCooldown <= 0) {
            this.collisionCaptionCooldown = 2.2;
            this.showCaption('যাত্রী', pickRandom(COLLISION_LINES), 'bump', 3.4);
          }
        } else {
          this.busSpeed *= 0.25;
        }
      }
    }
  }

  private pushOutsideBusBox(pos: THREE.Vector3, marginX: number, marginZ: number, marginY: number) {
    const dx = pos.x - this.busPos.x;
    const dz = pos.z - this.busPos.z;
    const dy = pos.y - this.busPos.y;
    if (dy < -0.25 || dy > marginY) return;

    const fwdX = Math.sin(this.busHeading);
    const fwdZ = Math.cos(this.busHeading);
    const leftX = Math.cos(this.busHeading);
    const leftZ = -Math.sin(this.busHeading);

    const lx = dx * leftX + dz * leftZ;
    const lz = dx * fwdX + dz * fwdZ;

    if (Math.abs(lx) < marginX && Math.abs(lz) < marginZ) {
      const penX = marginX - Math.abs(lx);
      const penZ = marginZ - Math.abs(lz);
      const penY = marginY - dy;

      if (penY <= penX && penY <= penZ) {
        pos.y = this.busPos.y + marginY;
      } else if (penX < penZ) {
        const newLx = (lx >= 0 ? 1 : -1) * marginX;
        pos.x = this.busPos.x + leftX * newLx + fwdX * lz;
        pos.z = this.busPos.z + leftZ * newLx + fwdZ * lz;
      } else {
        const newLz = (lz >= 0 ? 1 : -1) * marginZ;
        pos.x = this.busPos.x + leftX * lx + fwdX * newLz;
        pos.z = this.busPos.z + leftZ * lx + fwdZ * newLz;
      }
    }
  }

  private applyCockpitCamera(shakeX: number, shakeY: number) {
    // Strictly inside cabin: behind cracked windshield (z=5.06) and in front of driver seat back (z=3.24)
    this.bus.driver.head.visible = false;
    _cockpitPos.set(-0.68, 0.88 + 1.44, 3.66);
    this.bus.chassisGroup.localToWorld(_cockpitPos);
    this.camera.position.set(_cockpitPos.x + shakeX * 0.4, _cockpitPos.y + shakeY * 0.5, _cockpitPos.z);

    this.bus.chassisGroup.getWorldQuaternion(_quat);
    _cockpitDir.set(
      Math.sin(this.cockpitYaw) * Math.cos(this.cockpitPitch),
      Math.sin(this.cockpitPitch) - 0.1,
      Math.cos(this.cockpitYaw) * Math.cos(this.cockpitPitch)
    );
    _cockpitDir.applyQuaternion(_quat);
    _cockpitLook.copy(this.camera.position).addScaledVector(_cockpitDir, 10);
    this.camera.lookAt(_cockpitLook);
  }

  private applyChaseCamera(shakeX: number, shakeY: number, dt: number, snap: boolean) {
    this.bus.driver.head.visible = true;
    const fwdX = Math.sin(this.busHeading);
    const fwdZ = Math.cos(this.busHeading);
    const sideX = Math.cos(this.busHeading);
    const sideZ = -Math.sin(this.busHeading);
    const speedRatio = Math.min(1, Math.abs(this.busSpeed) / 22);

    const chaseDist = 11.4 + speedRatio * 2.2;
    const chaseHeight = 4.35 + speedRatio * 0.35;
    _chasePos.set(
      this.busPos.x - fwdX * chaseDist + sideX * this.steerAngle * 1.15 + shakeX,
      this.busPos.y + chaseHeight + shakeY,
      this.busPos.z - fwdZ * chaseDist + sideZ * this.steerAngle * 1.15
    );
    const desiredMinY = groundHeightAt(_chasePos.x, _chasePos.z) + 1.8;
    if (_chasePos.y < desiredMinY) _chasePos.y = desiredMinY;
    this.pushOutsideBusBox(_chasePos, 1.95, 5.75, 3.95);

    if (snap) {
      this.camera.position.copy(_chasePos);
    } else {
      this.camera.position.lerp(_chasePos, 1 - Math.exp(-6.5 * dt));
    }

    // Re-clamp final lens position above terrain & outside bus box
    const finalMinY = groundHeightAt(this.camera.position.x, this.camera.position.z) + 1.8;
    if (this.camera.position.y < finalMinY) this.camera.position.y = finalMinY;
    this.pushOutsideBusBox(this.camera.position, 1.95, 5.75, 3.95);

    _chaseLook.set(
      this.busPos.x + fwdX * 3.8,
      this.busPos.y + 1.85,
      this.busPos.z + fwdZ * 3.8
    );
    this.camera.lookAt(_chaseLook);
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 60 + speedRatio * 9, 4, dt);
    this.camera.updateProjectionMatrix();
  }

  private updateParticles(dt: number) {
    for (const p of this.dustPool) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      const t = p.age / p.maxAge;
      p.sprite.position.addScaledVector(p.vel, dt);
      const scale = p.baseScale * (1 + t * 2.1);
      p.sprite.scale.set(scale, scale, 1);
      (p.sprite.material as THREE.SpriteMaterial).opacity = (1 - t) * 0.38;
    }

    const smokeDrag = Math.exp(-1.85 * dt);
    for (const s of this.smokePool) {
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        s.sprite.visible = false;
        continue;
      }
      const t = s.age / s.maxAge;
      // Billowing upward thermal buoyancy + horizontal air drag
      s.vel.y += (1.1 + s.intensity * 1.15) * dt;
      s.vel.x *= smokeDrag;
      s.vel.z *= smokeDrag;
      s.sprite.position.addScaledVector(s.vel, dt);

      const scale = s.baseScale * (1 + Math.pow(t, 0.82) * s.growFactor);
      s.sprite.scale.set(scale, scale, 1);

      const mat = s.sprite.material as THREE.SpriteMaterial;
      mat.rotation += s.rotSpeed * dt;
      // Soft fade-in at pipe tip, dense hold, then smooth billowing fade-out
      if (t < 0.12) {
        mat.opacity = (t / 0.12) * s.maxOpacity;
      } else if (t < 0.34) {
        mat.opacity = s.maxOpacity;
      } else {
        const u = (t - 0.34) / 0.66;
        mat.opacity = Math.pow(1 - u, 1.55) * s.maxOpacity;
      }
    }

    for (const s of this.sparkPool) {
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      const t = s.age / s.maxAge;
      s.vel.y -= 14.0 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      s.mesh.rotation.x += dt * 14;
      s.mesh.rotation.y += dt * 11;
      (s.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - t;
    }

    for (const m of this.mudPool) {
      if (!m.active) continue;
      m.age += dt;
      if (m.age >= m.maxAge) {
        m.active = false;
        m.sprite.visible = false;
        continue;
      }
      const t = m.age / m.maxAge;
      m.vel.y -= 11.5 * dt;
      m.sprite.position.addScaledVector(m.vel, dt);
      const scale = m.baseScale * (1 + t * 1.45);
      m.sprite.scale.set(scale, scale, 1);
      (m.sprite.material as THREE.SpriteMaterial).opacity = (1 - t) * 0.85;
    }
  }

  private spawnMudSprayAtWheel(wx: number, wy: number, wz: number, sideSign: number, speedKmh: number) {
    const m = this.mudPool.find((d) => !d.active);
    if (!m) return;
    const fwdX = Math.sin(this.busHeading);
    const fwdZ = Math.cos(this.busHeading);
    const leftX = Math.cos(this.busHeading);
    const leftZ = -Math.sin(this.busHeading);

    const speedRatio = THREE.MathUtils.clamp(speedKmh / 45, 0.35, 1.25);
    m.active = true;
    m.age = 0;
    m.maxAge = 0.42 + Math.random() * 0.28;
    m.baseScale = 0.22 + Math.random() * 0.18;
    m.sprite.visible = true;
    m.sprite.position.set(
      wx + (Math.random() - 0.5) * 0.2,
      wy,
      wz + (Math.random() - 0.5) * 0.2
    );
    const outward = (1.6 + Math.random() * 2.2) * sideSign;
    const back = (1.8 + Math.random() * 2.6) * speedRatio;
    m.vel.set(
      leftX * outward - fwdX * back,
      2.6 + Math.random() * 2.4 * speedRatio,
      leftZ * outward - fwdZ * back
    );
  }

  private returnHelperInsideBus() {
    const h = this.bus.helper;
    if (this.helperIsWorldParented) {
      h.group.parent?.remove(h.group);
      this.bus.chassisGroup.add(h.group);
      this.helperIsWorldParented = false;
    }
    h.group.position.copy(this.helperInsideLocal);
    h.group.rotation.set(0, Math.PI * 0.42, 0);
    h.poseStand();
  }

  private updateHelperLoop(dt: number, absKmh: number) {
    const h = this.bus.helper;
    const stopped = absKmh < 3.5;
    const { index: stopIdx, dist: stopDist } = this.getNearestStopIndex();
    const atStop = stopDist < 34 && stopIdx < ROUTE_STOPS.length - 1;
    // Helper steps down whenever ANY passenger is waiting to be picked up (formal stop OR roadside hail)
    const hasPickupWaiting = this.passengers.some((p) => {
      if (p.state !== 'waiting') return false;
      if (atStop && p.originStopId === stopIdx) return true;
      const dx = p.char.group.position.x - this.busPos.x;
      const dz = p.char.group.position.z - this.busPos.z;
      return dx * dx + dz * dz < 30 * 30;
    });
    const hasActiveBoarding = this.passengers.some(
      (p) => p.state === 'walkingToDoor' || p.state === 'enteringThreshold'
    );
    const playerWantsGo =
      this.keysHeld.has('KeyW') ||
      this.keysHeld.has('ArrowUp') ||
      this.externalInput.throttle > 0.1;

    const loop = this.helperLoop.update(
      dt,
      this.phase === 'playing' && hasPickupWaiting,
      this.doorOpen,
      this.doorRatio,
      stopped,
      this.phase === 'playing' && hasActiveBoarding,
      playerWantsGo
    );
    this.helperBlocksDeparture = loop.blocksDeparture;

    if (loop.shouldCloseDoor && this.doorOpen) {
      this.doorOpen = false;
      this.audio.playDoorToggle(false);
      this.showCaption('হেলপার', 'ওস্তাদ, সবাই উঠে গেছে! দরজা লাগাইলাম, টান দেন!', 'helper', 3.4);
    }
    if (loop.shouldCallOut) {
      this.helperUrgentTimer = 3.6;
      this.showCaption('হেলপার', pickRandom(HELPER_CALL_LINES), 'helper', 3.6);
    }

    const insideAnchor = this.bus.doorInsideAnchorLocal;
    const stepAnchor = this.bus.doorStepLocal;
    const outerAnchor = this.bus.doorOuterAnchorLocal;
    const fwdX = Math.sin(this.busHeading);
    const fwdZ = Math.cos(this.busHeading);
    const leftX = Math.cos(this.busHeading);
    const leftZ = -Math.sin(this.busHeading);

    // Roadside helper calling position strictly beside the open door queue
    const callWorldX = this.busPos.x + leftX * 2.55 + fwdX * 4.55;
    const callWorldZ = this.busPos.z + leftZ * 2.55 + fwdZ * 4.55;
    const callWorldY = propGroundHeightAt(callWorldX, callWorldZ);

    const doorOuterWorld = _v1.copy(outerAnchor);
    this.bus.chassisGroup.localToWorld(doorOuterWorld);
    doorOuterWorld.y = propGroundHeightAt(doorOuterWorld.x, doorOuterWorld.z);

    if (loop.state === 'inside') {
      if (this.helperIsWorldParented) this.returnHelperInsideBus();
      if (absKmh < 3 && this.doorOpen) {
        h.body.rotation.z = Math.sin(this.animTime * 2.2) * 0.08 - 0.14;
        h.rightArmPivot.rotation.set(-0.9 + Math.sin(this.animTime * 4) * 0.28, 0, -0.35);
        h.leftArmPivot.rotation.set(-0.8, 0, 0.2);
      } else {
        h.body.rotation.z = THREE.MathUtils.damp(h.body.rotation.z, 0, 5, dt);
        h.leftArmPivot.rotation.set(-0.85, 0, 0.15);
        h.rightArmPivot.rotation.set(-0.4, 0, -0.2);
      }
      return;
    }

    const t = loop.localProgress;
    if (loop.state === 'stepping_down') {
      if (t < 0.6) {
        if (this.helperIsWorldParented) this.returnHelperInsideBus();
        const u = t / 0.6;
        if (u < 0.5) {
          h.group.position.lerpVectors(insideAnchor, stepAnchor, u / 0.5);
        } else {
          h.group.position.lerpVectors(stepAnchor, outerAnchor, (u - 0.5) / 0.5);
        }
        h.group.rotation.y = Math.PI / 2;
        h.poseWalk(this.animTime * 7.2, 0.78);
      } else {
        if (!this.helperIsWorldParented) {
          h.group.parent?.remove(h.group);
          this.scene.add(h.group);
          this.helperIsWorldParented = true;
        }
        const u = (t - 0.6) / 0.4;
        this.helperWorldPos.set(
          THREE.MathUtils.lerp(doorOuterWorld.x, callWorldX, u),
          propGroundHeightAt(
            THREE.MathUtils.lerp(doorOuterWorld.x, callWorldX, u),
            THREE.MathUtils.lerp(doorOuterWorld.z, callWorldZ, u)
          ),
          THREE.MathUtils.lerp(doorOuterWorld.z, callWorldZ, u)
        );
        h.group.position.copy(this.helperWorldPos);
        h.group.rotation.y = Math.atan2(callWorldX - doorOuterWorld.x, callWorldZ - doorOuterWorld.z);
        h.poseWalk(this.animTime * 7.5, 0.85);
      }
    } else if (loop.state === 'calling') {
      if (!this.helperIsWorldParented) {
        h.group.parent?.remove(h.group);
        this.scene.add(h.group);
        this.helperIsWorldParented = true;
      }
      this.helperWorldPos.set(callWorldX, callWorldY, callWorldZ);
      h.group.position.copy(this.helperWorldPos);
      // Face waiting roadside passengers & wave eagerly!
      h.group.rotation.y = this.busHeading + Math.PI * 0.68;
      h.poseStand();
      h.body.rotation.z = Math.sin(this.animTime * 2.5) * 0.06;
      h.rightArmPivot.rotation.set(-2.35 + Math.sin(this.animTime * 6.5) * 0.45, 0, -0.32);
      h.leftArmPivot.rotation.set(-0.65, 0, 0.25);
    } else if (loop.state === 'stepping_up') {
      if (t < 0.4) {
        if (!this.helperIsWorldParented) {
          h.group.parent?.remove(h.group);
          this.scene.add(h.group);
          this.helperIsWorldParented = true;
        }
        const u = t / 0.4;
        this.helperWorldPos.set(
          THREE.MathUtils.lerp(callWorldX, doorOuterWorld.x, u),
          propGroundHeightAt(
            THREE.MathUtils.lerp(callWorldX, doorOuterWorld.x, u),
            THREE.MathUtils.lerp(callWorldZ, doorOuterWorld.z, u)
          ),
          THREE.MathUtils.lerp(callWorldZ, doorOuterWorld.z, u)
        );
        h.group.position.copy(this.helperWorldPos);
        h.group.rotation.y = Math.atan2(doorOuterWorld.x - callWorldX, doorOuterWorld.z - callWorldZ);
        h.poseWalk(this.animTime * 7.8, 0.85);
      } else {
        if (this.helperIsWorldParented) {
          h.group.parent?.remove(h.group);
          this.bus.chassisGroup.add(h.group);
          this.helperIsWorldParented = false;
        }
        const u = (t - 0.4) / 0.6;
        if (u < 0.5) {
          h.group.position.lerpVectors(outerAnchor, stepAnchor, u / 0.5);
        } else {
          h.group.position.lerpVectors(stepAnchor, insideAnchor, (u - 0.5) / 0.5);
        }
        h.group.rotation.y = -Math.PI / 2;
        h.poseWalk(this.animTime * 7.4, 0.78);
      }
    }
  }

  private syncBusTransform() {
    this.bus.root.position.copy(this.busPos);
    this.bus.root.rotation.set(0, this.busHeading, 0);
    this.bus.chassisGroup.position.y = this.suspY;
    this.bus.chassisGroup.rotation.set(this.suspPitch, 0, this.suspRoll);

    // Subtle inertia sway on tied roof cargo from turning, bumps, and braking
    const targetCargoRoll = this.suspRoll * 0.75 - this.steerAngle * Math.min(1, Math.abs(this.busSpeed) / 14) * 0.04;
    const targetCargoPitch = this.suspPitch * 0.65;
    this.cargoSwayRoll = THREE.MathUtils.lerp(this.cargoSwayRoll, targetCargoRoll, 0.14);
    this.cargoSwayPitch = THREE.MathUtils.lerp(this.cargoSwayPitch, targetCargoPitch, 0.14);
    this.bus.setRoofCargo(
      this.village.cargoWeightKg,
      this.village.sackCount,
      this.cargoSwayRoll,
      this.cargoSwayPitch
    );
  }

  private updateCamera(dt: number) {
    // Title screen slow cinematic golden-hour pan around the weathered "ইতিহাস পরিবহন" bus
    if (this.phase === 'title') {
      this.bus.driver.head.visible = true;
      const ang = this.animTime * 0.14 + 0.58;
      const dist = 10.6;
      const tx = this.busPos.x + Math.sin(ang) * dist;
      const tz = this.busPos.z + Math.cos(ang) * dist + 0.8;
      const ty = this.busPos.y + 2.55 + Math.sin(this.animTime * 0.3) * 0.25;
      _titlePos.set(tx, ty, tz);
      _titleLook.set(this.busPos.x + 0.2, this.busPos.y + 1.65, this.busPos.z + 0.4);
      this.camera.position.lerp(_titlePos, 0.08);
      this.camera.lookAt(_titleLook);
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 54, 4, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.cameraMode === 'orbit') {
      this.bus.driver.head.visible = true;
      // Gently carry orbit target along when driving while preserving full free inspection
      _orbitDelta.set(
        this.busPos.x - this.orbitControls.target.x,
        0,
        this.busPos.z - this.orbitControls.target.z
      );
      if (Math.abs(this.busSpeed) > 0.2) {
        const follow = Math.min(1, dt * 6);
        this.orbitControls.target.x += _orbitDelta.x * follow;
        this.orbitControls.target.z += _orbitDelta.z * follow;
        this.camera.position.x += _orbitDelta.x * follow;
        this.camera.position.z += _orbitDelta.z * follow;
      }
      this.orbitControls.update();
      // Terrain & bus bounding-box collision clamping so inspection never clips geometry
      this.pushOutsideBusBox(this.camera.position, 1.65, 5.45, 3.8);
      const minY = groundHeightAt(this.camera.position.x, this.camera.position.z) + 0.45;
      if (this.camera.position.y < minY) {
        this.camera.position.y = minY;
      }
      return;
    }

    const shakeX = (Math.random() - 0.5) * 0.14 * this.camShake;
    const shakeY = (Math.random() - 0.5) * 0.16 * this.camShake;

    if (this.cameraMode === 'cockpit') {
      this.applyCockpitCamera(shakeX, shakeY);
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 70, 6, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    this.applyChaseCamera(shakeX, shakeY, dt, this.snapChaseNext);
    this.snapChaseNext = false;
  }

  private emitSnapshot() {
    const absKmh = Math.abs(this.busSpeed * 3.6);
    const passengerCount = this.passengers.filter(
      (p) =>
        p.state === 'seated' ||
        p.state === 'walkingToSeat' ||
        p.state === 'walkingOut' ||
        p.state === 'exitingThreshold'
    ).length;

    const { index: nearIdx, dist: nearDist } = this.getNearestStopIndex();
    const nextStop =
      ROUTE_STOPS.find((s) => s.z > this.busPos.z + 20) ??
      ROUTE_STOPS[ROUTE_STOPS.length - 1];
    const currentStop =
      ROUTE_STOPS[nearIdx] ?? ROUTE_STOPS[0];
    const waitingAtStop = this.passengers.filter(
      (p) => p.state === 'waiting' && p.originStopId === nearIdx
    ).length;

    this.onSnapshot({
      phase: this.phase,
      cameraMode: this.cameraMode,
      speedKmh: Math.round(absKmh),
      gear: absKmh < 0.8 ? 'N' : this.reverseGear ? 'R' : 'D',
      reverse: this.reverseGear,
      doorOpen: this.doorOpen,
      hornActive: this.keysHeld.has('KeyF') || this.keysHeld.has('KeyG') || this.externalInput.horn,
      steerAngle: this.steerAngle,
      passengerCount,
      waitingAtStop: nearDist < 40 ? waitingAtStop : 0,
      totalFareEarned: this.totalFareEarned,
      totalPassengersCarried: this.totalPassengersCarried,
      distanceMeters: Math.max(0, Math.round(this.busPos.z)),
      currentStopNameBn: currentStop.nameBn,
      nextStopNameBn: nextStop.nameBn,
      distanceToNextStopMeters: Math.max(0, Math.round(nextStop.z - this.busPos.z)),
      atStopIndex: nearDist < 24 ? nearIdx : null,
      progressRatio: Math.max(0, Math.min(1, this.busPos.z / TOTAL_ROUTE_LENGTH)),
      patience: Math.round(this.patience),
      urgeStage: this.urgeStage,
      satisfaction: Math.round(this.satisfaction),
      muted: this.audio.isMuted(),
      nightMode: this.nightMode,
      headlightsOn: this.headlightsOn,
      caption: this.caption,
      elapsedSeconds: Math.floor(this.elapsedSeconds),
      ...this.village.buildSnapshot(this.busPos.z),
      gearLabel: this.gearLabel,
      gearShifting: this.gearShifting,
      inMud: this.inMud,
      mudDepth: this.mudDepth,
      helperState: this.helperLoop.state,
    });
  }

  // Event handlers
  private handleResize = () => {
    if (this.disposed || this.contextLost) return;
    const rawW = this.container.clientWidth || window.innerWidth;
    const rawH = this.container.clientHeight || window.innerHeight;
    if (rawW < 2 || rawH < 2) return;
    const w = Math.floor(rawW);
    const h = Math.floor(rawH);
    const maxDpr = this.isSoftwareGl ? 1 : this.isMobileDevice ? 1.5 : 2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  };

  private handleOrientationChange = () => {
    // Allow Android WebView one tick to settle rotated viewport dimensions
    window.setTimeout(() => this.handleResize(), 120);
  };

  private handleVisibilityChange = () => {
    if (document.hidden) {
      this.handleWindowBlur();
    } else if (!this.disposed && !this.contextLost) {
      this.lastTimeMs = performance.now();
      this.handleResize();
    }
  };

  private handleKeyDown = (e: KeyboardEvent) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    if (this.phase === 'title' && (e.code === 'Enter' || e.code === 'Space')) {
      this.startGame(0);
      return;
    }
    if (e.repeat) return;

    this.keysHeld.add(e.code);
    if (e.code === 'Digit0' || e.code === 'Numpad0') this.setCameraMode('cockpit');
    if (e.code === 'Digit1' || e.code === 'Numpad1') this.setCameraMode('chase');
    if (e.code === 'Digit2' || e.code === 'Numpad2') this.setCameraMode('orbit');
    if (e.code === 'KeyE') this.toggleDoor();
    if (e.code === 'KeyC') this.cycleCamera();
    if (e.code === 'KeyR' && this.phase === 'playing') {
      this.toggleReverse();
    }
    if (e.code === 'KeyM') this.toggleMute();
    if (e.code === 'KeyN') this.toggleNightMode();
    if (e.code === 'KeyL') this.toggleHeadlights();
    if (e.code === 'Escape' && (this.phase === 'playing' || this.phase === 'paused')) {
      this.togglePause();
    }
    if (e.code === 'KeyF' || e.code === 'KeyG') {
      this.audio.setHorn(true);
    }
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    this.keysHeld.delete(e.code);
    if (e.code === 'KeyF' || e.code === 'KeyG') {
      this.audio.setHorn(this.externalInput.horn || this.keysHeld.has('KeyF') || this.keysHeld.has('KeyG'));
    }
  };

  private handleWindowBlur = () => {
    this.keysHeld.clear();
    this.externalInput.throttle = 0;
    this.externalInput.brake = 0;
    this.externalInput.steer = 0;
    this.externalInput.horn = false;
    this.audio.setHorn(false);
  };

  private handleTouchMove = (e: TouchEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button')) return;
    e.preventDefault();
  };

  private handlePointerDown = (e: PointerEvent) => {
    if (this.cameraMode === 'cockpit' && this.activeCamPointerId === null) {
      this.activeCamPointerId = e.pointerId;
      this.isDraggingCockpit = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    }
  };

  private handlePointerMove = (e: PointerEvent) => {
    if (!this.isDraggingCockpit || this.cameraMode !== 'cockpit') return;
    if (e.pointerId !== this.activeCamPointerId) return; // ignore secondary finger to prevent shake
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    // Allow turning left/right and glancing back at helper & seated passengers
    this.cockpitYaw = THREE.MathUtils.clamp(this.cockpitYaw - dx * 0.0045, -2.4, 2.4);
    this.cockpitPitch = THREE.MathUtils.clamp(this.cockpitPitch - dy * 0.0035, -0.5, 0.4);
  };

  private handlePointerUp = (e: PointerEvent) => {
    if (e.pointerId === this.activeCamPointerId) {
      this.isDraggingCockpit = false;
      this.activeCamPointerId = null;
    }
  };

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.handleWindowBlur();
    this.onError?.('WebGL context lost on this device. Tap retry or return to restore 3D graphics.');
  };

  private handleContextRestored = () => {
    if (this.disposed) return;
    this.contextLost = false;
    this.onError?.('');
    this.handleResize();
    this.lastTimeMs = performance.now();
    this.startLoop();
  };

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('orientationchange', this.handleOrientationChange);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    document.removeEventListener('touchmove', this.handleTouchMove);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);

    this.orbitControls.dispose();
    this.traffic.dispose();
    if (this.dustPool.length > 0) {
      for (const p of this.dustPool) {
        (p.sprite.material as THREE.Material).dispose();
      }
      this.dustPool = [];
    }
    if (this.smokePool.length > 0) {
      for (const s of this.smokePool) {
        (s.sprite.material as THREE.Material).dispose();
      }
      this.smokePool = [];
    }
    if (this.sparkPool.length > 0) {
      this.sparkPool[0].mesh.geometry.dispose();
      for (const s of this.sparkPool) {
        (s.mesh.material as THREE.Material).dispose();
      }
      this.sparkPool = [];
    }
    this.skyMesh.geometry.dispose();
    this.skyMat.dispose();
    this.starsPoints.geometry.dispose();
    (this.starsPoints.material as THREE.Material).dispose();
    this.moonMesh.geometry.dispose();
    (this.moonMesh.material as THREE.Material).dispose();
    (this.moonHalo.material as THREE.Material).dispose();
    if (this.mudPool.length > 0) {
      for (const m of this.mudPool) {
        (m.sprite.material as THREE.Material).dispose();
      }
      this.mudPool = [];
    }
    this.sackGeo.dispose();
    this.sackMat.dispose();
    this.clothBundleMat.dispose();
    this.bus.disposeMudSplatter();
    this.world.dispose();
    this.audio.dispose();
    this.textures.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
