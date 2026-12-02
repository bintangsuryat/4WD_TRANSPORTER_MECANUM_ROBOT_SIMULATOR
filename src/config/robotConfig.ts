export type RobotType = 'mecanum4wd' | 'omni3wd';

export interface MecanumConfig {
  type: 'mecanum4wd';
  // Dimensi robot (satuan meter)
  chassisLength: number; // X axis
  chassisWidth: number;  // Z axis
  chassisHeight: number;
  groundClearance: number;
  chassisMassKg: number;

  // Geometri Mecanum (satuan meter)
  wheelRadius: number;
  wheelWidth: number;
  lx: number; // Setengah jarak sumbu roda depan-belakang
  ly: number; // Setengah jarak sumbu roda kiri-kanan

  // Batas kecepatan & akselerasi
  maxVx: number;      // m/s
  maxVy: number;      // m/s
  maxOmega: number;   // rad/s
  maxWheelRpm: number;
  linearAccel: number;  // m/s^2
  angularAccel: number; // rad/s^2

  // Forklift
  forkMinHeight: number; // m
  forkMaxHeight: number; // m
  forkSpeed: number;     // m/s
  forkBladeLength: number;
  forkBladeWidth: number;
  forkBladeThickness: number;
  forkBladeOffsetZ: number; // Jarak masing-masing garpu dari tengah

  // Arena
  arenaSize: number; // 8m x 8m
}

export interface Omni3WDConfig {
  type: 'omni3wd';
  // Dimensi robot (satuan meter)
  chassisRadius: number;  // Radius chassis berbentuk segitiga/bulat
  chassisHeight: number;
  groundClearance: number;
  chassisMassKg: number;

  // Geometri Omni 3-wheel (satuan meter)
  wheelRadius: number;
  wheelWidth: number;
  wheelAngleOffset: number; // Offset sudut roda pertama (rad), default 0 = roda 1 di +X
  chassisToWheelDist: number; // Jarak pusat chassis ke titik kontak roda (R)

  // Batas kecepatan & akselerasi
  maxVx: number;      // m/s
  maxVy: number;      // m/s
  maxOmega: number;   // rad/s
  maxWheelRpm: number;
  linearAccel: number;  // m/s^2
  angularAccel: number; // rad/s^2

  // Forklift (opsional untuk omni3wd)
  forkMinHeight: number; // m
  forkMaxHeight: number; // m
  forkSpeed: number;     // m/s
  forkBladeLength: number;
  forkBladeWidth: number;
  forkBladeThickness: number;
  forkBladeOffsetZ: number;

  // Arena
  arenaSize: number; // 8m x 8m
}

export type RobotConfig = MecanumConfig | Omni3WDConfig;

export const MECANUM_CONFIG: MecanumConfig = {
  type: 'mecanum4wd',
  chassisLength: 0.42,
  chassisWidth: 0.34,
  chassisHeight: 0.12,
  groundClearance: 0.04,
  chassisMassKg: 6.5,

  wheelRadius: 0.05,
  wheelWidth: 0.045,
  lx: 0.16,
  ly: 0.195,

  maxVx: 1.2,
  maxVy: 1.2,
  maxOmega: 2.6,
  maxWheelRpm: 230,
  linearAccel: 2.8,
  angularAccel: 6.5,

  forkMinHeight: 0.018,
  forkMaxHeight: 0.38,
  forkSpeed: 0.2,
  forkBladeLength: 0.31,
  forkBladeWidth: 0.05,
  forkBladeThickness: 0.016,
  forkBladeOffsetZ: 0.08,

  arenaSize: 8.0,
};

export const OMNI3WD_CONFIG: Omni3WDConfig = {
  type: 'omni3wd',
  chassisRadius: 0.24,
  chassisHeight: 0.10,
  groundClearance: 0.035,
  chassisMassKg: 4.2,

  wheelRadius: 0.048,
  wheelWidth: 0.038,
  wheelAngleOffset: 0, // Roda 1 menghadap +X (0 rad), roda 2 di 120°, roda 3 di 240°
  chassisToWheelDist: 0.22,

  maxVx: 1.0,
  maxVy: 1.0,
  maxOmega: 3.2,
  maxWheelRpm: 250,
  linearAccel: 3.0,
  angularAccel: 8.0,

  forkMinHeight: 0.015,
  forkMaxHeight: 0.30,
  forkSpeed: 0.18,
  forkBladeLength: 0.25,
  forkBladeWidth: 0.045,
  forkBladeThickness: 0.014,
  forkBladeOffsetZ: 0.07,

  arenaSize: 8.0,
};

export const ROBOT_CONFIGS: Record<RobotType, RobotConfig> = {
  mecanum4wd: MECANUM_CONFIG,
  omni3wd: OMNI3WD_CONFIG,
};

export function getRobotConfig(type: RobotType): RobotConfig {
  return ROBOT_CONFIGS[type];
}

export function hasFork(_type: RobotType): boolean {
  // Both types support fork for now
  return true;
}

export function getWheelLabels(type: RobotType): string[] {
  return type === 'mecanum4wd' ? ['FL', 'FR', 'RL', 'RR'] : ['W1', 'W2', 'W3'];
}

export function getWheelCount(type: RobotType): number {
  return type === 'mecanum4wd' ? 4 : 3;
}

export function getChassisDimensions(config: RobotConfig) {
  if (config.type === 'mecanum4wd') {
    return {
      length: config.chassisLength,
      width: config.chassisWidth,
      height: config.chassisHeight,
    };
  } else {
    return {
      length: config.chassisRadius * 2,
      width: config.chassisRadius * 2,
      height: config.chassisHeight,
    };
  }
}

export const FORK_PRESETS = {
  ground: 0.018,
  carry: 0.08,
  rack: 0.25,
} as const;

export const SPEED_MODES = {
  precision: { label: 'Fine 35%', scale: 0.35 },
  normal: { label: 'Normal 65%', scale: 0.65 },
  turbo: { label: 'Turbo 100%', scale: 1.0 },
} as const;

export type SpeedModeKey = keyof typeof SPEED_MODES;

// Backward compatibility
export const ROBOT_CONFIG = MECANUM_CONFIG;
export type RobotPhysicalConfig = MecanumConfig;