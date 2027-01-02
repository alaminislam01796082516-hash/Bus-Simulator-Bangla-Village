import { ROUTE_STOPS } from './types';
import { ROAD_HALF_WIDTH, roadCenterX } from './worldMath';

export type FaultType = 'none' | 'puncture' | 'engine';

export type RepairStage =
  | 'idle'
  | 'removing_wheel'
  | 'fetching_wheel'
  | 'mounting_wheel'
  | 'fixing_engine'
  | 'done';

export interface ServiceZone {
  id: string;
  kind: 'garage' | 'fuel_pump';
  chunkIdx: number;
  x: number; // bay center on roadside shoulder (+X left side)
  z: number;
  buildingX: number; // shed/pump center set back clear of bus lane
  halfW: number;
  halfL: number;
  labelBn: string;
}

export interface CargoPassengerMeta {
  isFamilyGroup: boolean;
  familyRole?: 'head' | 'spouse' | 'child';
  sackCount: number;
  sackWeightKg: number;
  extraFare: number;
}

export interface VillageSimSnapshot {
  fuel: number; // 0..100
  cargoWeightKg: number;
  sackCount: number;
  faultType: FaultType;
  repairStage: RepairStage;
  repairProgress: number; // 0..1
  inGarageZone: boolean;
  inFuelZone: boolean;
  refueling: boolean;
  muddiness: number; // 0..100
  washing: boolean;
  nextGarageDistMeters: number | null;
  nextFuelDistMeters: number | null;
}

export const FAULT_TRIGGER_SECONDS = 300; // 5 minutes of active gameplay
export const CHUNK_LEN_SHARED = 120;
export const PUNCTURE_WHEEL_INDEX = 2; // Rear-Left wheel (+1.12, 0.52, -2.75) — clearly visible in Chase & Free cams
export const MAX_FUEL = 100;
export const LOW_FUEL_THRESHOLD = 18;
export const FARE_PER_SACK = 15;

export const CYCLE_TAUNTS_BN: string[] = [
  'ওই ভাই, দেখে চালাইতে পারেন না?!',
  'হুঁশ আছে নি, সাইকেলটা উড়ায়া দিলেন!',
  'ব্রেক নাই নাকি ওস্তাদ?! আমার সাইকেল গেল!',
  'রাস্তায় কি একা চলেন নাকি ভাই?!',
];

export const VAN_TAUNTS_BN: string[] = [
  'ওই ভাই, দেখে চালাইতে পারেন না?!',
  'ওরে বাবা রে! ভ্যানটা উড়ায়া দিলেন!',
  'হুঁশ আছে নি ওস্তাদ, সব মাল পড়ে গেল!',
  'এইভাবে বাস চালায়?! সাইড দেখে চালান!',
];

export const FAMILY_BOARDING_LINES_BN: string[] = [
  'ভাই, বউ-বাচ্চা আর দুইটা কাপড়ের বস্তা আছে, একটু জায়গা দেন।',
  'ওস্তাদ, বস্তাটা কোলে/পাশে রাখি, বাড়ি যাইতেছি।',
  'ধীরে উঠেন বাচ্চারা, বস্তা ধরে উঠো!',
];

export const REPAIR_STAGE_LABELS_BN: Record<RepairStage, string> = {
  idle: '',
  removing_wheel: 'মিস্ত্রি পাংচার চাকা খুলছেন…',
  fetching_wheel: 'গ্যারেজ থেকে নতুন চাকা আনা হচ্ছে…',
  mounting_wheel: 'নতুন চাকা লাগানো হচ্ছে…',
  fixing_engine: 'ইঞ্জিন মেরামত চলছে…',
  done: 'মেরামত সম্পন্ন!',
};

function isNearStop(z: number, pad = 34): boolean {
  for (const s of ROUTE_STOPS) {
    if (Math.abs(s.z - z) < pad) return true;
  }
  return false;
}

/**
 * Deterministic roadside Mechanic Shop & Fuel Pump placement shared identically
 * between RuralWorldManager (3D building visuals) and GramBanglaBusEngine (zones & AI).
 */
export function getServiceZoneForChunk(chunkIdx: number): ServiceZone | null {
  if (chunkIdx < 1) return null;
  const zStart = chunkIdx * CHUNK_LEN_SHARED;
  const z = zStart + 58;
  if (isNearStop(z, 34)) return null;

  if (chunkIdx % 4 === 1) {
    const cx = roadCenterX(z);
    return {
      id: `garage_${chunkIdx}`,
      kind: 'garage',
      chunkIdx,
      x: cx + ROAD_HALF_WIDTH + 1.15,
      z,
      buildingX: cx + ROAD_HALF_WIDTH + 8.1,
      halfW: 3.8,
      halfL: 9.5,
      labelBn: 'রহিম মিস্ত্রি গ্যারেজ',
    };
  }
  if (chunkIdx % 4 === 3) {
    const cx = roadCenterX(z);
    return {
      id: `fuel_${chunkIdx}`,
      kind: 'fuel_pump',
      chunkIdx,
      x: cx + ROAD_HALF_WIDTH + 1.15,
      z,
      buildingX: cx + ROAD_HALF_WIDTH + 7.4,
      halfW: 3.8,
      halfL: 9.5,
      labelBn: 'পদ্মা ফিলিং স্টেশন',
    };
  }
  return null;
}

/** Find the nearest upcoming (or slightly behind) service zone of the requested type. */
export function findNearestServiceZone(
  playerZ: number,
  kind: 'garage' | 'fuel_pump'
): ServiceZone | null {
  const curChunk = Math.floor(playerZ / CHUNK_LEN_SHARED);
  let best: ServiceZone | null = null;
  let bestDist = Infinity;
  for (let c = Math.max(1, curChunk - 1); c <= curChunk + 12; c++) {
    const z = getServiceZoneForChunk(c);
    if (!z || z.kind !== kind) continue;
    const dist = Math.abs(z.z - playerZ);
    // Prefer upcoming zones if reasonably close
    const score = z.z >= playerZ - 16 ? dist : dist + 140;
    if (score < bestDist) {
      bestDist = score;
      best = z;
    }
  }
  return best;
}

export function pickRandomTaunt(kind: 'bicycle' | 'rickshaw_van' | 'pa_van'): string {
  const pool = kind === 'bicycle' ? CYCLE_TAUNTS_BN : VAN_TAUNTS_BN;
  return pool[Math.floor(Math.random() * pool.length)];
}

export interface FuelStepResult {
  fuel: number;
  emptyJustNow: boolean;
  lowJustNow: boolean;
  refueledFullJustNow: boolean;
}

export interface RepairStepResult {
  stage: RepairStage;
  stageChanged: boolean;
  completedNow: boolean;
  clearedFault: FaultType;
  progress: number;
}

const STAGE_DURATIONS: Record<Exclude<RepairStage, 'idle' | 'done'>, number> = {
  removing_wheel: 2.6,
  fetching_wheel: 3.2,
  mounting_wheel: 2.8,
  fixing_engine: 5.0,
};

/**
 * Pure simulation controller managing:
 * - Cargo weight from family cloth sacks (bosta)
 * - Fuel consumption (affected slightly by cargo weight) & fuel pump refill
 * - 5-minute (300s) fault trigger (puncture or engine breakdown, once per cycle)
 * - Multi-stage mechanic repair state machine
 */
export class VillageSimulationController {
  public fuel = MAX_FUEL;
  public cargoWeightKg = 0;
  public sackCount = 0;
  public faultType: FaultType = 'none';
  public faultTimerSeconds = 0;
  public faultTriggeredThisCycle = false;
  public repairStage: RepairStage = 'idle';
  public repairStageTimer = 0;
  public activeRepairZone: ServiceZone | null = null;
  public inGarageZone = false;
  public inFuelZone = false;
  public refueling = false;
  public muddiness = 0; // 0..100 persistent splatter accumulated from mud/potholes
  public washing = false;
  public faultWobblePhase = 0;

  private lowFuelWarned = false;
  private emptyFuelWarned = false;
  private doneHoldTimer = 0;

  public reset() {
    this.fuel = MAX_FUEL;
    this.cargoWeightKg = 0;
    this.sackCount = 0;
    this.faultType = 'none';
    this.faultTimerSeconds = 0;
    this.faultTriggeredThisCycle = false;
    this.repairStage = 'idle';
    this.repairStageTimer = 0;
    this.activeRepairZone = null;
    this.inGarageZone = false;
    this.inFuelZone = false;
    this.refueling = false;
    this.muddiness = 0;
    this.washing = false;
    this.faultWobblePhase = 0;
    this.lowFuelWarned = false;
    this.emptyFuelWarned = false;
    this.doneHoldTimer = 0;
  }

  public addMuddiness(delta: number) {
    if (delta <= 0) return;
    this.muddiness = Math.min(100, this.muddiness + delta);
  }

  /** Wash mud splatter off the bus body while stopped inside a garage bay. */
  public stepWash(dt: number, inGarageStopped: boolean): { muddiness: number; cleanedJustNow: boolean } {
    if (!inGarageStopped || this.muddiness <= 0.1) {
      this.washing = false;
      if (this.muddiness <= 0.1) this.muddiness = 0;
      return { muddiness: this.muddiness, cleanedJustNow: false };
    }
    this.washing = true;
    const prev = this.muddiness;
    this.muddiness = Math.max(0, this.muddiness - 24 * dt);
    const cleanedJustNow = prev > 0.1 && this.muddiness <= 0.1;
    if (cleanedJustNow) {
      this.muddiness = 0;
      this.washing = false;
    }
    return { muddiness: this.muddiness, cleanedJustNow };
  }

  public addCargo(sacks: number, weightKg: number) {
    this.sackCount += Math.max(0, sacks);
    this.cargoWeightKg += Math.max(0, weightKg);
  }

  public removeCargo(sacks: number, weightKg: number) {
    this.sackCount = Math.max(0, this.sackCount - Math.max(0, sacks));
    this.cargoWeightKg = Math.max(0, this.cargoWeightKg - Math.max(0, weightKg));
  }

  /** Advance the 5-minute (300s) fault countdown while driving. Triggers once per cycle. */
  public stepFaultTimer(dt: number): FaultType | null {
    if (this.faultType !== 'none' || this.faultTriggeredThisCycle) return null;
    this.faultTimerSeconds += dt;
    if (this.faultTimerSeconds >= FAULT_TRIGGER_SECONDS) {
      this.faultTriggeredThisCycle = true;
      this.faultType = Math.random() < 0.55 ? 'puncture' : 'engine';
      this.repairStage = 'idle';
      this.repairStageTimer = 0;
      return this.faultType;
    }
    return null;
  }

  /** Update fuel drain based on throttle, speed, cargo weight (bosta), and engine fault. */
  public stepFuel(
    dt: number,
    throttle: number,
    speedKmh: number,
    isStoppedAtPump: boolean,
    mudLoadFactor = 1.0
  ): FuelStepResult {
    let emptyJustNow = false;
    let lowJustNow = false;
    let refueledFullJustNow = false;

    if (isStoppedAtPump) {
      this.refueling = this.fuel < MAX_FUEL - 0.05;
      if (this.refueling) {
        const prev = this.fuel;
        this.fuel = Math.min(MAX_FUEL, this.fuel + 18.5 * dt);
        if (this.fuel > LOW_FUEL_THRESHOLD) {
          this.lowFuelWarned = false;
          this.emptyFuelWarned = false;
        }
        if (prev < MAX_FUEL && this.fuel >= MAX_FUEL) {
          refueledFullJustNow = true;
          this.refueling = false;
        }
      }
      return { fuel: this.fuel, emptyJustNow, lowJustNow, refueledFullJustNow };
    }

    this.refueling = false;
    if (this.fuel > 0) {
      const weightFactor = 1 + Math.min(0.45, this.cargoWeightKg / 900);
      const faultFactor = this.faultType === 'engine' ? 1.38 : this.faultType === 'puncture' ? 1.15 : 1.0;
      const baseIdleDrain = 0.045;
      const driveDrain = throttle * 0.42 + Math.min(0.16, speedKmh * 0.0022);
      const prev = this.fuel;
      this.fuel = Math.max(
        0,
        this.fuel - (baseIdleDrain + driveDrain) * weightFactor * faultFactor * mudLoadFactor * dt
      );
      if (prev > 0 && this.fuel <= 0) {
        emptyJustNow = true;
        this.emptyFuelWarned = true;
      } else if (!this.lowFuelWarned && this.fuel <= LOW_FUEL_THRESHOLD && this.fuel > 0) {
        lowJustNow = true;
        this.lowFuelWarned = true;
      }
    }
    return { fuel: this.fuel, emptyJustNow, lowJustNow, refueledFullJustNow };
  }

  /** Advance staged mechanic repair state machine when stopped inside a garage bay with a fault. */
  public stepRepair(dt: number, zone: ServiceZone | null, stopped: boolean): RepairStepResult {
    const prevStage = this.repairStage;
    let completedNow = false;
    let clearedFault: FaultType = 'none';

    if (this.repairStage === 'done') {
      this.doneHoldTimer -= dt;
      if (this.doneHoldTimer <= 0) {
        this.repairStage = 'idle';
        this.activeRepairZone = null;
      }
      return {
        stage: this.repairStage,
        stageChanged: prevStage !== this.repairStage,
        completedNow: false,
        clearedFault: 'none',
        progress: 1,
      };
    }

    if (!zone || !stopped || this.faultType === 'none') {
      if (this.repairStage !== 'idle' && (!zone || !stopped)) {
        // Pause/reset cleanly if player drives out before completion
        this.repairStage = 'idle';
        this.repairStageTimer = 0;
        this.activeRepairZone = null;
      }
      return {
        stage: this.repairStage,
        stageChanged: prevStage !== this.repairStage,
        completedNow: false,
        clearedFault: 'none',
        progress: 0,
      };
    }

    this.activeRepairZone = zone;

    if (this.repairStage === 'idle') {
      this.repairStage = this.faultType === 'puncture' ? 'removing_wheel' : 'fixing_engine';
      this.repairStageTimer = 0;
      return {
        stage: this.repairStage,
        stageChanged: true,
        completedNow: false,
        clearedFault: 'none',
        progress: 0,
      };
    }

    this.repairStageTimer += dt;
    const dur = STAGE_DURATIONS[this.repairStage];

    if (this.repairStageTimer >= dur) {
      this.repairStageTimer = 0;
      if (this.repairStage === 'removing_wheel') {
        this.repairStage = 'fetching_wheel';
      } else if (this.repairStage === 'fetching_wheel') {
        this.repairStage = 'mounting_wheel';
      } else if (this.repairStage === 'mounting_wheel' || this.repairStage === 'fixing_engine') {
        clearedFault = this.faultType;
        this.faultType = 'none';
        this.faultTimerSeconds = 0;
        this.faultTriggeredThisCycle = false;
        this.repairStage = 'done';
        this.doneHoldTimer = 2.6;
        completedNow = true;
      }
    }

    return {
      stage: this.repairStage,
      stageChanged: prevStage !== this.repairStage,
      completedNow,
      clearedFault,
      progress: this.getRepairProgress(),
    };
  }

  public getRepairProgress(): number {
    if (this.repairStage === 'idle') return 0;
    if (this.repairStage === 'done') return 1;
    const d = STAGE_DURATIONS[this.repairStage];
    const local = Math.min(1, this.repairStageTimer / d);
    if (this.repairStage === 'fixing_engine') return local;
    if (this.repairStage === 'removing_wheel') return local * 0.33;
    if (this.repairStage === 'fetching_wheel') return 0.33 + local * 0.34;
    if (this.repairStage === 'mounting_wheel') return 0.67 + local * 0.33;
    return 0;
  }

  public getStageLocalT(): number {
    if (this.repairStage === 'idle' || this.repairStage === 'done') return 0;
    return Math.min(1, this.repairStageTimer / STAGE_DURATIONS[this.repairStage]);
  }

  public isLowFuel(): boolean {
    return this.fuel <= LOW_FUEL_THRESHOLD;
  }

  public buildSnapshot(playerZ: number): VillageSimSnapshot {
    const nextGarage = findNearestServiceZone(playerZ, 'garage');
    const nextFuel = findNearestServiceZone(playerZ, 'fuel_pump');
    return {
      fuel: Math.round(this.fuel),
      cargoWeightKg: Math.round(this.cargoWeightKg),
      sackCount: this.sackCount,
      faultType: this.faultType,
      repairStage: this.repairStage,
      repairProgress: this.getRepairProgress(),
      inGarageZone: this.inGarageZone,
      inFuelZone: this.inFuelZone,
      refueling: this.refueling,
      muddiness: Math.round(this.muddiness),
      washing: this.washing,
      nextGarageDistMeters: nextGarage ? Math.max(0, Math.round(Math.abs(nextGarage.z - playerZ))) : null,
      nextFuelDistMeters: nextFuel ? Math.max(0, Math.round(Math.abs(nextFuel.z - playerZ))) : null,
    };
  }
}
