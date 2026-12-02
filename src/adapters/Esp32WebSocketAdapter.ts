import { RobotType, getRobotConfig } from '../config/robotConfig';
import { computeMecanumFK, computeMecanumIK } from '../kinematics/mecanum';
import { computeOmni3FK, computeOmni3IK } from '../kinematics/omni3';
import {
  ConnectionStatus,
  ControlCommand,
  RobotAdapter,
  TelemetryState,
  createEmptyWheelValues,
} from './RobotAdapter';

export interface Esp32CommandPacket {
  type: 'cmd';
  seq: number;
  vx: number;
  vy: number;
  omega: number;
  fork_vel: number;
  fork_target_m?: number;
  estop: boolean;
  robot_type?: 'mecanum4wd' | 'omni3wd';
}

interface Esp32TelemetryPacket {
  type: 'telemetry';
  robot_type?: 'mecanum4wd' | 'omni3wd';
  wheels_rpm?: number[];
  fork_height_m?: number;
  limit_top?: boolean;
  limit_bottom?: boolean;
  battery_v?: number;
  ultrasonic_m?: [number, number, number];
}

export class Esp32WebSocketAdapter implements RobotAdapter {
  readonly mode = 'esp32' as const;

  private ws: WebSocket | null = null;
  private status: ConnectionStatus = 'disconnected';
  private errorMessage = '';
  private seq = 0;
  private lastSendMs = 0;
  private readonly sendIntervalMs = 50; // 20 Hz sesuai PRD
  private currentRobotType: RobotType = 'mecanum4wd';

  private telemetry: TelemetryState = {
    robotType: 'mecanum4wd',
    pose: { x: 0, y: 0, yaw: 0 },
    velocity: { vx: 0, vy: 0, omega: 0 },
    wheelsRpm: createEmptyWheelValues('mecanum4wd'),
    wheelsPwm: createEmptyWheelValues('mecanum4wd'),
    forkHeightM: getRobotConfig('mecanum4wd').forkMinHeight,
    limitTop: false,
    limitBottom: true,
    ultrasonicM: [0, 0, 0],
    batteryV: 0,
    forkLoaded: false,
    pallets: [],
    deliveredCount: 0,
    totalPallets: 0,
    lastTxJson: '',
    lastRxJson: '',
  };

  private lastIntegrateMs = performance.now();

  setRobotType(type: RobotType): void {
    this.currentRobotType = type;
    const config = getRobotConfig(type);
    this.telemetry.robotType = type;
    this.telemetry.wheelsRpm = createEmptyWheelValues(type);
    this.telemetry.wheelsPwm = createEmptyWheelValues(type);
    this.telemetry.forkHeightM = config.forkMinHeight;
  }

  connect(url: string): void {
    this.disconnect();
    this.errorMessage = '';
    this.status = 'connecting';

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.status = 'connected';
        this.errorMessage = '';
        this.lastIntegrateMs = performance.now();
      };

      ws.onmessage = (event) => {
        const raw = typeof event.data === 'string' ? event.data : '';
        this.telemetry.lastRxJson = raw;
        try {
          const parsed = JSON.parse(raw) as Esp32TelemetryPacket;
          if (parsed.type === 'telemetry') {
            this.handleIncomingTelemetry(parsed);
          }
        } catch {
          // Abaikan paket non-JSON
        }
      };

      ws.onerror = () => {
        this.status = 'error';
        this.errorMessage = 'Gagal terhubung ke WebSocket ESP32';
      };

      ws.onclose = () => {
        if (this.status !== 'error') {
          this.status = 'disconnected';
        }
        this.ws = null;
      };
    } catch (err) {
      this.status = 'error';
      this.errorMessage =
        err instanceof Error ? err.message : 'URL WebSocket tidak valid';
    }
  }

  disconnect(): void {
    if (this.ws) {
      try {
        this.sendImmediate({
          vx: 0,
          vy: 0,
          omega: 0,
          forkVel: 0,
          estop: true,
        });
      } catch {
        // ignore
      }
      this.ws.close();
      this.ws = null;
    }
    this.status = 'disconnected';
  }

  getErrorMessage(): string {
    return this.errorMessage;
  }

  getStatus(): ConnectionStatus {
    return this.status;
  }

  sendCommand(cmd: ControlCommand): void {
    const now = performance.now();
    // E-stop selalu dikirim segera tanpa menunggu interval 50ms
    if (!cmd.estop && now - this.lastSendMs < this.sendIntervalMs) {
      return;
    }
    this.lastSendMs = now;
    this.sendImmediate(cmd);
  }

  private sendImmediate(cmd: ControlCommand): void {
    this.seq += 1;
    const config = getRobotConfig(this.currentRobotType);

    let ik;
    if (this.currentRobotType === 'mecanum4wd') {
      ik = computeMecanumIK(
        cmd.estop ? 0 : cmd.vx,
        cmd.estop ? 0 : cmd.vy,
        cmd.estop ? 0 : cmd.omega,
        config as any
      );
    } else {
      ik = computeOmni3IK(
        cmd.estop ? 0 : cmd.vx,
        cmd.estop ? 0 : cmd.vy,
        cmd.estop ? 0 : cmd.omega,
        config as any
      );
    }

    const packet: Esp32CommandPacket = {
      type: 'cmd',
      seq: this.seq,
      vx: Number((cmd.estop ? 0 : cmd.vx).toFixed(3)),
      vy: Number((cmd.estop ? 0 : cmd.vy).toFixed(3)),
      omega: Number((cmd.estop ? 0 : cmd.omega).toFixed(3)),
      fork_vel: Number((cmd.estop ? 0 : cmd.forkVel).toFixed(2)),
      ...(cmd.forkTargetHeight != null && !cmd.estop
        ? { fork_target_m: Number(cmd.forkTargetHeight.toFixed(3)) }
        : {}),
      estop: cmd.estop,
      robot_type: this.currentRobotType,
    };

    const json = JSON.stringify(packet);
    this.telemetry.lastTxJson = json;

    // Preview IK lokal agar UI roda tetap responsif saat mode ESP32
    this.telemetry.wheelsPwm = ik.pwmPercent;

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(json);
    }
  }

  private handleIncomingTelemetry(pkt: Esp32TelemetryPacket): void {
    const now = performance.now();
    const dt = Math.min(0.2, Math.max(0, (now - this.lastIntegrateMs) / 1000));
    this.lastIntegrateMs = now;

    // Update robot type if sent by ESP32
    if (pkt.robot_type && (pkt.robot_type === 'mecanum4wd' || pkt.robot_type === 'omni3wd')) {
      if (this.currentRobotType !== pkt.robot_type) {
        this.setRobotType(pkt.robot_type);
      }
    }

    const config = getRobotConfig(this.currentRobotType);

    if (pkt.wheels_rpm && pkt.wheels_rpm.length >= 3) {
      const wheelCount = this.currentRobotType === 'mecanum4wd' ? 4 : 3;
      const rpmValues = pkt.wheels_rpm.slice(0, wheelCount);

      if (this.currentRobotType === 'mecanum4wd') {
        const [fl, fr, rl, rr] = rpmValues as [number, number, number, number];
        this.telemetry.wheelsRpm = { fl, fr, rl, rr };

        const toRad = (rpm: number) => (rpm * 2 * Math.PI) / 60;
        const bodyVel = computeMecanumFK({
          fl: toRad(fl),
          fr: toRad(fr),
          rl: toRad(rl),
          rr: toRad(rr),
        });
        this.telemetry.velocity = bodyVel;

        // Dead-reckoning sederhana untuk Digital Twin pose
        const cos = Math.cos(this.telemetry.pose.yaw);
        const sin = Math.sin(this.telemetry.pose.yaw);
        this.telemetry.pose.x += (bodyVel.vx * cos - bodyVel.vy * sin) * dt;
        this.telemetry.pose.y += (bodyVel.vx * sin + bodyVel.vy * cos) * dt;
        this.telemetry.pose.yaw += bodyVel.omega * dt;
      } else {
        const [w1, w2, w3] = rpmValues as [number, number, number];
        this.telemetry.wheelsRpm = { w1, w2, w3 };

        const toRad = (rpm: number) => (rpm * 2 * Math.PI) / 60;
        const bodyVel = computeOmni3FK({
          w1: toRad(w1),
          w2: toRad(w2),
          w3: toRad(w3),
        }, config as any);
        this.telemetry.velocity = bodyVel;

        const cos = Math.cos(this.telemetry.pose.yaw);
        const sin = Math.sin(this.telemetry.pose.yaw);
        this.telemetry.pose.x += (bodyVel.vx * cos - bodyVel.vy * sin) * dt;
        this.telemetry.pose.y += (bodyVel.vx * sin + bodyVel.vy * cos) * dt;
        this.telemetry.pose.yaw += bodyVel.omega * dt;
      }
    }

    if (typeof pkt.fork_height_m === 'number') {
      this.telemetry.forkHeightM = pkt.fork_height_m;
    }
    if (typeof pkt.limit_top === 'boolean') {
      this.telemetry.limitTop = pkt.limit_top;
    }
    if (typeof pkt.limit_bottom === 'boolean') {
      this.telemetry.limitBottom = pkt.limit_bottom;
    }
    if (typeof pkt.battery_v === 'number') {
      this.telemetry.batteryV = pkt.battery_v;
    }
    if (pkt.ultrasonic_m && pkt.ultrasonic_m.length === 3) {
      this.telemetry.ultrasonicM = pkt.ultrasonic_m;
    }
  }

  getTelemetry(): TelemetryState {
    return this.telemetry;
  }
}