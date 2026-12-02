import { MecanumWheelValues } from '../kinematics/mecanum';
import { Omni3WheelValues } from '../kinematics/omni3';
import { RobotType } from '../config/robotConfig';

export type ControlMode = 'simulation' | 'esp32';

export type ConnectionStatus =
  | 'ready'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'error';

export interface ControlCommand {
  vx: number;           // m/s (+ maju, - mundur)
  vy: number;           // m/s (+ geser kiri, - geser kanan)
  omega: number;        // rad/s (+ putar kiri CCW, - putar kanan CW)
  forkVel: number;      // -1.0 .. +1.0 (kecepatan naik/turun garpu)
  forkTargetHeight?: number | null; // opsional preset ketinggian (meter)
  estop: boolean;
}

export interface PalletTelemetry {
  id: string;
  x: number;        // meter (world X)
  y: number;        // meter (robotics Y = -worldZ)
  yaw: number;      // rad
  height: number;   // meter (ketinggian Y di 3D)
  color: string;
  delivered: boolean;
}

export type WheelValues = MecanumWheelValues | Omni3WheelValues;

export interface TelemetryState {
  robotType: RobotType;
  pose: {
    x: number;
    y: number;
    yaw: number;
  };
  velocity: {
    vx: number;
    vy: number;
    omega: number;
  };
  wheelsRpm: WheelValues;
  wheelsPwm: WheelValues;
  forkHeightM: number;
  limitTop: boolean;
  limitBottom: boolean;
  ultrasonicM: [number, number, number]; // [Kiri -35°, Tengah 0°, Kanan +35°]
  batteryV: number;
  forkLoaded: boolean;
  pallets: PalletTelemetry[];
  deliveredCount: number;
  totalPallets: number;
  lastTxJson: string;
  lastRxJson: string;
}

export interface RobotAdapter {
  readonly mode: ControlMode;
  sendCommand(cmd: ControlCommand): void;
  getTelemetry(): TelemetryState;
  getStatus(): ConnectionStatus;
}

// Helper functions for wheel values
export function createEmptyWheelValues(type: RobotType): WheelValues {
  if (type === 'mecanum4wd') {
    return { fl: 0, fr: 0, rl: 0, rr: 0 };
  } else {
    return { w1: 0, w2: 0, w3: 0 };
  }
}

export function getWheelKeys(type: RobotType): string[] {
  return type === 'mecanum4wd' ? ['fl', 'fr', 'rl', 'rr'] : ['w1', 'w2', 'w3'];
}

export function getWheelLabels(type: RobotType): string[] {
  return type === 'mecanum4wd' ? ['FL', 'FR', 'RL', 'RR'] : ['W1', 'W2', 'W3'];
}

export function wheelValuesToArray(values: WheelValues, type: RobotType): number[] {
  if (type === 'mecanum4wd') {
    const v = values as MecanumWheelValues;
    return [v.fl, v.fr, v.rl, v.rr];
  } else {
    const v = values as Omni3WheelValues;
    return [v.w1, v.w2, v.w3];
  }
}