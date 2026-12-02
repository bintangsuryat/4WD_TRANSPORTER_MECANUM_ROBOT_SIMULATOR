import { RobotType, getRobotConfig } from '../config/robotConfig';
import { SimulationEngine } from '../sim/SimulationEngine';
import {
  ConnectionStatus,
  ControlCommand,
  RobotAdapter,
  TelemetryState,
  createEmptyWheelValues,
} from './RobotAdapter';

export class SimulationAdapter implements RobotAdapter {
  readonly mode = 'simulation' as const;
  private engine: SimulationEngine | null = null;
  private currentRobotType: RobotType = 'mecanum4wd';

  private fallbackTelemetry: TelemetryState = {
    robotType: 'mecanum4wd',
    pose: { x: -2.4, y: 0, yaw: 0 },
    velocity: { vx: 0, vy: 0, omega: 0 },
    wheelsRpm: createEmptyWheelValues('mecanum4wd'),
    wheelsPwm: createEmptyWheelValues('mecanum4wd'),
    forkHeightM: getRobotConfig('mecanum4wd').forkMinHeight,
    limitTop: false,
    limitBottom: true,
    ultrasonicM: [2.0, 2.0, 2.0],
    batteryV: 12.4,
    forkLoaded: false,
    pallets: [],
    deliveredCount: 0,
    totalPallets: 3,
    lastTxJson: '',
    lastRxJson: '',
  };

  attachEngine(engine: SimulationEngine | null): void {
    this.engine = engine;
  }

  setRobotType(type: RobotType): void {
    this.currentRobotType = type;
    if (this.engine) {
      // Engine will be recreated with new type in App.tsx
    }
  }

  sendCommand(cmd: ControlCommand): void {
    this.engine?.setCommand(cmd);
  }

  getTelemetry(): TelemetryState {
    if (this.engine && this.engine.isReady()) {
      const t = this.engine.getTelemetry();
      return { ...t, robotType: this.currentRobotType };
    }
    const config = getRobotConfig(this.currentRobotType);
    return {
      ...this.fallbackTelemetry,
      robotType: this.currentRobotType,
      wheelsRpm: createEmptyWheelValues(this.currentRobotType),
      wheelsPwm: createEmptyWheelValues(this.currentRobotType),
      forkHeightM: config.forkMinHeight,
    };
  }

  getStatus(): ConnectionStatus {
    return this.engine?.isReady() ? 'ready' : 'connecting';
  }
}