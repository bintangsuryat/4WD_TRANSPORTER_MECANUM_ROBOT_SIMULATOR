export * from './mecanum';
export * from './omni3';
import { MecanumKinematicsResult, MecanumWheelValues, computeMecanumIK, computeMecanumFK } from './mecanum';
import { Omni3KinematicsResult, Omni3WheelValues, computeOmni3IK, computeOmni3FK } from './omni3';
import { RobotConfig, RobotType } from '../config/robotConfig';

export type WheelValues = MecanumWheelValues | Omni3WheelValues;
export type KinematicsResult = MecanumKinematicsResult | Omni3KinematicsResult;

export interface RobotKinematics {
  readonly type: RobotType;
  computeIK(vx: number, vy: number, omega: number, config: RobotConfig): KinematicsResult;
  computeFK(wheels: WheelValues, config: RobotConfig): { vx: number; vy: number; omega: number };
  getWheelCount(): number;
  getWheelRadPerSecArray(wheelRadPerSec: WheelValues): number[];
}

function createMecanumKinematics(): RobotKinematics {
  return {
    type: 'mecanum4wd',
    computeIK: (vx, vy, omega, cfg) => computeMecanumIK(vx, vy, omega, cfg as any),
    computeFK: (wheels, cfg) => computeMecanumFK(wheels as MecanumWheelValues, cfg as any),
    getWheelCount: () => 4,
    getWheelRadPerSecArray: (wheels) => {
      const w = wheels as MecanumWheelValues;
      return [w.fl, w.fr, w.rl, w.rr];
    },
  };
}

function createOmni3Kinematics(): RobotKinematics {
  return {
    type: 'omni3wd',
    computeIK: (vx, vy, omega, cfg) => computeOmni3IK(vx, vy, omega, cfg as any),
    computeFK: (wheels, cfg) => computeOmni3FK(wheels as Omni3WheelValues, cfg as any),
    getWheelCount: () => 3,
    getWheelRadPerSecArray: (wheels) => {
      const w = wheels as Omni3WheelValues;
      return [w.w1, w.w2, w.w3];
    },
  };
}

export function getKinematics(type: RobotType): RobotKinematics {
  switch (type) {
    case 'mecanum4wd':
      return createMecanumKinematics();
    case 'omni3wd':
      return createOmni3Kinematics();
  }
}

export function getWheelCount(type: RobotType): number {
  return type === 'mecanum4wd' ? 4 : 3;
}