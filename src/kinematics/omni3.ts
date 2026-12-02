import { Omni3WDConfig } from '../config/robotConfig';

export interface Omni3WheelValues {
  w1: number;
  w2: number;
  w3: number;
}

export interface Omni3KinematicsResult {
  wheelRadPerSec: Omni3WheelValues;
  wheelRpm: Omni3WheelValues;
  pwmPercent: Omni3WheelValues; // -100 .. +100
  saturated: boolean;
}

const RAD_PER_SEC_TO_RPM = 60 / (2 * Math.PI);

/**
 * Inverse Kinematics Omni 3WD (Kiwi Drive)
 * Frame Robot:
 *   +vx    : Maju (Forward) - arah +X world
 *   +vy    : Geser Kiri (Strafe Left) - arah +Y world
 *   +omega : Putar Kiri / CCW (Yaw Left)
 *
 * Roda 1: sudut 0° (menghadap +X)
 * Roda 2: sudut 120° (2π/3)
 * Roda 3: sudut 240° (4π/3)
 *
 * v_wheel_i = vx * cos(θ_i) + vy * sin(θ_i) + omega * R
 * di mana R = chassisToWheelDist (jarak pusat ke titik kontak roda)
 */
export function computeOmni3IK(
  vx: number,
  vy: number,
  omega: number,
  config: Omni3WDConfig
): Omni3KinematicsResult {
  const { wheelRadius: r, chassisToWheelDist: R, maxWheelRpm, wheelAngleOffset } = config;

  // Sudut roda relatif frame robot: θ_i = wheelAngleOffset + (i-1) * 120°
  const theta1 = wheelAngleOffset;
  const theta2 = wheelAngleOffset + 2 * Math.PI / 3;
  const theta3 = wheelAngleOffset + 4 * Math.PI / 3;

  let w1 = (vx * Math.cos(theta1) + vy * Math.sin(theta1) + omega * R) / r;
  let w2 = (vx * Math.cos(theta2) + vy * Math.sin(theta2) + omega * R) / r;
  let w3 = (vx * Math.cos(theta3) + vy * Math.sin(theta3) + omega * R) / r;

  const maxWheelRadPerSec = maxWheelRpm / RAD_PER_SEC_TO_RPM;
  const peak = Math.max(Math.abs(w1), Math.abs(w2), Math.abs(w3));

  let saturated = false;
  if (peak > maxWheelRadPerSec && peak > 1e-6) {
    const scale = maxWheelRadPerSec / peak;
    w1 *= scale;
    w2 *= scale;
    w3 *= scale;
    saturated = true;
  }

  const toRpm = (rad: number) => rad * RAD_PER_SEC_TO_RPM;
  const toPwm = (rad: number) =>
    Math.max(-100, Math.min(100, (rad / maxWheelRadPerSec) * 100));

  return {
    wheelRadPerSec: { w1, w2, w3 },
    wheelRpm: {
      w1: toRpm(w1),
      w2: toRpm(w2),
      w3: toRpm(w3),
    },
    pwmPercent: {
      w1: toPwm(w1),
      w2: toPwm(w2),
      w3: toPwm(w3),
    },
    saturated,
  };
}

/**
 * Forward Kinematics Omni 3WD (untuk odometry dari encoder)
 *
 * vx = (2/3r) * (w1*cosθ1 + w2*cosθ2 + w3*cosθ3)
 * vy = (2/3r) * (w1*sinθ1 + w2*sinθ2 + w3*sinθ3)
 * omega = (1/3R) * (w1 + w2 + w3) * r
 *
 * Dengan θ1=0, θ2=120°, θ3=240°:
 * cosθ1=1, cosθ2=-1/2, cosθ3=-1/2
 * sinθ1=0, sinθ2=√3/2, sinθ3=-√3/2
 *
 * vx = (2/3r) * (w1 - 0.5*w2 - 0.5*w3) = (2/3r) * (w1 - 0.5*(w2+w3))
 * vy = (2/3r) * (0 + √3/2*w2 - √3/2*w3) = (1/√3r) * (w2 - w3)
 * omega = (r/3R) * (w1 + w2 + w3)
 */
export function computeOmni3FK(
  wheelsRadPerSec: Omni3WheelValues,
  config: Omni3WDConfig
): { vx: number; vy: number; omega: number } {
  const { wheelRadius: r, chassisToWheelDist: R, wheelAngleOffset } = config;
  const { w1, w2, w3 } = wheelsRadPerSec;

  const theta1 = wheelAngleOffset;
  const theta2 = wheelAngleOffset + 2 * Math.PI / 3;
  const theta3 = wheelAngleOffset + 4 * Math.PI / 3;

  // General form (works for any offset)
  const vx = (2 / (3 * r)) * (
    w1 * Math.cos(theta1) +
    w2 * Math.cos(theta2) +
    w3 * Math.cos(theta3)
  );
  const vy = (2 / (3 * r)) * (
    w1 * Math.sin(theta1) +
    w2 * Math.sin(theta2) +
    w3 * Math.sin(theta3)
  );
  const omega = (r / (3 * R)) * (w1 + w2 + w3);

  return { vx, vy, omega };
}

/**
 * Helper untuk konversi ke format array (untuk serialisasi/telemetry)
 */
export function omni3ToArray(values: Omni3WheelValues): [number, number, number] {
  return [values.w1, values.w2, values.w3];
}

export function arrayToOmni3(arr: [number, number, number]): Omni3WheelValues {
  return { w1: arr[0], w2: arr[1], w3: arr[2] };
}