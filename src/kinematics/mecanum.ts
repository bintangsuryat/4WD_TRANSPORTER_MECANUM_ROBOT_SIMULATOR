import { ROBOT_CONFIG } from '../config/robotConfig';

export interface MecanumWheelValues {
  fl: number;
  fr: number;
  rl: number;
  rr: number;
}

export interface MecanumKinematicsResult {
  wheelRadPerSec: MecanumWheelValues;
  wheelRpm: MecanumWheelValues;
  pwmPercent: MecanumWheelValues; // -100 .. +100
  saturated: boolean;
}

const RAD_PER_SEC_TO_RPM = 60 / (2 * Math.PI);

/**
 * Inverse Kinematics Mecanum 4WD (X-Configuration)
 * Frame Robot:
 *   +vx    : Maju (Forward)
 *   +vy    : Geser Kiri (Strafe Left)
 *   +omega : Putar Kiri / CCW (Yaw Left)
 */
export function computeMecanumIK(
  vx: number,
  vy: number,
  omega: number,
  config = ROBOT_CONFIG
): MecanumKinematicsResult {
  const { wheelRadius: r, lx, ly, maxWheelRpm } = config;
  const k = lx + ly;

  let wFl = (vx - vy - k * omega) / r;
  let wFr = (vx + vy + k * omega) / r;
  let wRl = (vx + vy - k * omega) / r;
  let wRr = (vx - vy + k * omega) / r;

  const maxWheelRadPerSec = maxWheelRpm / RAD_PER_SEC_TO_RPM;
  const peak = Math.max(Math.abs(wFl), Math.abs(wFr), Math.abs(wRl), Math.abs(wRr));

  let saturated = false;
  if (peak > maxWheelRadPerSec && peak > 1e-6) {
    const scale = maxWheelRadPerSec / peak;
    wFl *= scale;
    wFr *= scale;
    wRl *= scale;
    wRr *= scale;
    saturated = true;
  }

  const toRpm = (rad: number) => rad * RAD_PER_SEC_TO_RPM;
  const toPwm = (rad: number) =>
    Math.max(-100, Math.min(100, (rad / maxWheelRadPerSec) * 100));

  return {
    wheelRadPerSec: { fl: wFl, fr: wFr, rl: wRl, rr: wRr },
    wheelRpm: {
      fl: toRpm(wFl),
      fr: toRpm(wFr),
      rl: toRpm(wRl),
      rr: toRpm(wRr),
    },
    pwmPercent: {
      fl: toPwm(wFl),
      fr: toPwm(wFr),
      rl: toPwm(wRl),
      rr: toPwm(wRr),
    },
    saturated,
  };
}

/**
 * Forward Kinematics Mecanum 4WD (untuk odometry dari encoder ESP32)
 */
export function computeMecanumFK(
  wheelsRadPerSec: MecanumWheelValues,
  config = ROBOT_CONFIG
): { vx: number; vy: number; omega: number } {
  const { wheelRadius: r, lx, ly } = config;
  const { fl, fr, rl, rr } = wheelsRadPerSec;
  const k = lx + ly;

  const vx = (r / 4) * (fl + fr + rl + rr);
  const vy = (r / 4) * (-fl + fr + rl - rr);
  const omega = (r / (4 * k)) * (-fl + fr - rl + rr);

  return { vx, vy, omega };
}
