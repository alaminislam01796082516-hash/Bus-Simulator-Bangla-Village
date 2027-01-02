export type GearLabel = 'N' | 'R' | '1' | '2' | '3' | '4' | '5';

export type HelperLoopState = 'inside' | 'stepping_down' | 'calling' | 'stepping_up';

export interface GearShiftUpdate {
  gearNumber: number; // -1=R, 0=N, 1..5
  gearLabel: GearLabel;
  shiftedJustNow: boolean;
  upshift: boolean;
  shifting: boolean;
  shiftBlend: number; // 0 = hand on wheel, 1 = hand fully gripping gear lever
  leverTiltX: number; // physical lever push/pull rotation angle (radians)
}

const UPSHIFT_KMH = [0, 14, 28, 44, 60]; // thresholds for entering 1, 2, 3, 4, 5
const SHIFT_DURATION = 0.58; // seconds for smooth reach -> shift -> return

/**
 * Tracks 5-speed manual bus gear thresholds with hysteresis and produces smooth
 * left-hand reach/push/pull/return animation weights for the RHD driver.
 */
export class GearShiftController {
  public currentGear = 0; // -1 = R, 0 = N, 1..5
  private shiftTimer = 0;
  private isShifting = false;
  private lastUpshift = true;
  private targetLeverTilt = 0;
  private currentLeverTilt = 0;

  public reset() {
    this.currentGear = 0;
    this.shiftTimer = 0;
    this.isShifting = false;
    this.lastUpshift = true;
    this.targetLeverTilt = 0;
    this.currentLeverTilt = 0;
  }

  private computeTargetGear(speedKmh: number, reverseGear: boolean): number {
    if (reverseGear && speedKmh > 0.6) return -1;
    if (speedKmh < 0.8) return 0;

    // Hysteresis prevents rapid chatter near shift thresholds
    let g = this.currentGear >= 1 ? this.currentGear : 1;
    while (g < 5 && speedKmh >= UPSHIFT_KMH[g] + 1.5) g++;
    while (g > 1 && speedKmh < UPSHIFT_KMH[g - 1] - 2.0) g--;
    return g;
  }

  public update(dt: number, speedKmh: number, reverseGear: boolean): GearShiftUpdate {
    const targetGear = this.computeTargetGear(speedKmh, reverseGear);
    let shiftedJustNow = false;

    if (targetGear !== this.currentGear) {
      this.lastUpshift = targetGear > this.currentGear;
      this.currentGear = targetGear;
      this.isShifting = true;
      this.shiftTimer = 0;
      shiftedJustNow = true;
      // Alternating authentic H-pattern forward/back lever throws
      this.targetLeverTilt =
        targetGear === -1 ? -0.26 : targetGear === 0 ? 0 : targetGear % 2 === 1 ? 0.24 : -0.22;
    }

    let shiftBlend = 0;
    if (this.isShifting) {
      this.shiftTimer += dt;
      const t = Math.min(1, this.shiftTimer / SHIFT_DURATION);
      if (t < 0.28) {
        // Reach left hand from wheel/rest toward gear stick
        const u = t / 0.28;
        shiftBlend = u * u * (3 - 2 * u);
      } else if (t < 0.66) {
        // Hold lever & push/pull into new gear gate
        shiftBlend = 1.0;
        const u = (t - 0.28) / 0.38;
        this.currentLeverTilt += (this.targetLeverTilt - this.currentLeverTilt) * Math.min(1, u * 2.2);
      } else {
        // Smoothly return left hand to steering posture
        const u = (t - 0.66) / 0.34;
        shiftBlend = 1 - u * u * (3 - 2 * u);
      }

      if (t >= 1) {
        this.isShifting = false;
        shiftBlend = 0;
        this.currentLeverTilt = this.targetLeverTilt;
      }
    } else {
      this.currentLeverTilt += (this.targetLeverTilt - this.currentLeverTilt) * Math.min(1, dt * 8);
    }

    const gearLabel: GearLabel =
      this.currentGear === -1 ? 'R' : this.currentGear === 0 ? 'N' : (String(this.currentGear) as GearLabel);

    return {
      gearNumber: this.currentGear,
      gearLabel,
      shiftedJustNow,
      upshift: this.lastUpshift,
      shifting: this.isShifting,
      shiftBlend,
      leverTiltX: this.currentLeverTilt,
    };
  }
}

export interface HelperLoopUpdate {
  state: HelperLoopState;
  localProgress: number; // 0..1 within stepping_down or stepping_up
  shouldCloseDoor: boolean;
  shouldCallOut: boolean;
  blocksDeparture: boolean;
}

/**
 * State machine controlling the helper NPC stepping down onto the roadside whenever
 * passengers are waiting to be picked up (at stops or roadside), waiting until boarding
 * completes, then stepping back inside and closing the door before departure.
 */
export class HelperLoopController {
  public state: HelperLoopState = 'inside';
  public progress = 0;
  private callHoldTimer = 0;
  private callCooldown = 0;

  public reset() {
    this.state = 'inside';
    this.progress = 0;
    this.callHoldTimer = 0;
    this.callCooldown = 0;
  }

  public update(
    dt: number,
    hasPickupWaiting: boolean,
    doorOpen: boolean,
    doorRatio: number,
    stopped: boolean,
    hasActiveBoarding: boolean,
    playerWantsGo: boolean
  ): HelperLoopUpdate {
    let shouldCloseDoor = false;
    let shouldCallOut = false;

    const needsHelperOutside = hasPickupWaiting || hasActiveBoarding;
    const hurryMult = playerWantsGo && !needsHelperOutside ? 1.85 : 1.0;

    if (this.state === 'inside') {
      this.progress = 0;
      if (needsHelperOutside && doorOpen && doorRatio >= 0.55 && stopped) {
        this.state = 'stepping_down';
        this.progress = 0;
        this.callHoldTimer = 0;
        this.callCooldown = 0.2;
      }
    } else if (this.state === 'stepping_down') {
      if (!doorOpen || !stopped) {
        this.state = 'stepping_up';
        this.progress = Math.max(0, 1 - this.progress);
      } else {
        this.progress = Math.min(1, this.progress + dt * 0.95 * hurryMult);
        if (this.progress >= 1) {
          this.state = 'calling';
          this.progress = 1;
          this.callHoldTimer = 0;
          shouldCallOut = needsHelperOutside;
        }
      }
    } else if (this.state === 'calling') {
      this.callCooldown -= dt;
      if (needsHelperOutside && doorOpen && stopped) {
        this.callHoldTimer = 0;
        if (this.callCooldown <= 0) {
          this.callCooldown = 7.5;
          shouldCallOut = true;
        }
      } else {
        this.callHoldTimer += dt * hurryMult;
        // Wait briefly after last passenger boards, or step back immediately if stop/pickup cancelled
        if (this.callHoldTimer >= 1.25 || !stopped || !doorOpen) {
          this.state = 'stepping_up';
          this.progress = 0;
        }
      }
    } else if (this.state === 'stepping_up') {
      this.progress = Math.min(1, this.progress + dt * 0.98 * hurryMult);
      if (this.progress >= 1) {
        this.state = 'inside';
        this.progress = 0;
        shouldCloseDoor = true;
      }
    }

    return {
      state: this.state,
      localProgress: this.progress,
      shouldCloseDoor,
      shouldCallOut,
      blocksDeparture: this.state !== 'inside',
    };
  }
}
