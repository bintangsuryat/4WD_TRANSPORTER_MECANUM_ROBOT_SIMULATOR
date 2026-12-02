import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Battery,
  Box,
  Camera,
  Check,
  ChevronDown,
  CircleHelp,
  ClipboardCopy,
  Crosshair,
  Gamepad2,
  Gauge,
  Grid2X2,
  Keyboard,
  Link2,
  Maximize2,
  Minimize2,
  Moon,
  PackageCheck,
  Radio,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sun,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { SimulationAdapter } from './adapters/SimulationAdapter';
import { Esp32WebSocketAdapter } from './adapters/Esp32WebSocketAdapter';
import {
  CameraMode,
  SimulationEngine,
} from './sim/SimulationEngine';
import { ControlCommand, TelemetryState } from './adapters/RobotAdapter';
import { FORK_PRESETS, SPEED_MODES, SpeedModeKey, RobotType, getRobotConfig } from './config/robotConfig';
import { VirtualJoystick } from './components/VirtualJoystick';
import { PovCamera } from './components/PovCamera';
import { WheelTelemetry } from './components/WheelTelemetry';
import { WarehouseCanvas } from './components/WarehouseCanvas';
import { useGamepad } from './input/useGamepad';

const zeroCommand: ControlCommand = {
  vx: 0,
  vy: 0,
  omega: 0,
  forkVel: 0,
  forkTargetHeight: null,
  estop: false,
};

const initialTelemetry: TelemetryState = {
  robotType: 'mecanum4wd',
  pose: { x: -2.4, y: 0, yaw: 0 },
  velocity: { vx: 0, vy: 0, omega: 0 },
  wheelsRpm: { fl: 0, fr: 0, rl: 0, rr: 0 },
  wheelsPwm: { fl: 0, fr: 0, rl: 0, rr: 0 },
  forkHeightM: getRobotConfig('mecanum4wd').forkMinHeight,
  limitTop: false,
  limitBottom: true,
  ultrasonicM: [2, 2, 2],
  batteryV: 12.4,
  forkLoaded: false,
  pallets: [],
  deliveredCount: 0,
  totalPallets: 3,
  lastTxJson: '',
  lastRxJson: '',
};

const formatAngle = (rad: number) => `${((rad * 180) / Math.PI).toFixed(1)}°`;
const formatSpeed = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}`;

const getKeyState = (keys: Set<string>) => ({
  vx: Number(keys.has('KeyW')) - Number(keys.has('KeyS')),
  vy: Number(keys.has('KeyA')) - Number(keys.has('KeyD')),
  omega: Number(keys.has('KeyQ')) - Number(keys.has('KeyE')),
  fork: Number(keys.has('KeyR') || keys.has('ArrowUp')) - Number(keys.has('KeyF') || keys.has('ArrowDown')),
});

function App() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const povFeedRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SimulationEngine | null>(null);
  const simAdapter = useMemo(() => new SimulationAdapter(), []);
  const espAdapter = useMemo(() => new Esp32WebSocketAdapter(), []);

  const [telemetry, setTelemetry] = useState<TelemetryState>(initialTelemetry);
  const [mode, setMode] = useState<'simulation' | 'esp32'>('simulation');
  const [robotType, setRobotType] = useState<RobotType>('mecanum4wd');
  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [speedMode, setSpeedMode] = useState<SpeedModeKey>('normal');
  const [keyboardState, setKeyboardState] = useState({ vx: 0, vy: 0, omega: 0, fork: 0 });
  const [virtualState, setVirtualState] = useState({ vx: 0, vy: 0, omega: 0 });
  const [manualForkVel, setManualForkVel] = useState(0);
  const [forkTargetHeight, setForkTargetHeight] = useState<number | null>(null);
  const [estop, setEstop] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showPov, setShowPov] = useState(true);
  const [povExpanded, setPovExpanded] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [simReady, setSimReady] = useState(false);
  const [esp32StreamUrl, setEsp32StreamUrl] = useState('');
  const [espUrl, setEspUrl] = useState('ws://192.168.4.1:81/ws');
  const [espStatus, setEspStatus] = useState(espAdapter.getStatus());
  const [espError, setEspError] = useState('');
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(new Date());
  const [showTransportDetails, setShowTransportDetails] = useState(false);
  const [isNight, setIsNight] = useState(true);
  const [palletCount, setPalletCount] = useState(3);
  const [palletCountDraft, setPalletCountDraft] = useState(3);

  const gamepad = useGamepad();
  const keySetRef = useRef<Set<string>>(new Set());

  // Init Rapier / Three.js engine once
  useEffect(() => {
    if (!viewportRef.current) return;
    let cancelled = false;
    const engine = new SimulationEngine(viewportRef.current, robotType);
    engineRef.current = engine;
    simAdapter.attachEngine(engine);

    engine.init().then(() => {
      if (cancelled) return;
      setSimReady(true);
      engine.attachPovContainer(povFeedRef.current);
    }).catch((err) => {
      console.error('Simulation init failed:', err);
    });

    const ticker = window.setInterval(() => {
      if (cancelled || !engineRef.current?.isReady()) return;
      const next = engineRef.current.getTelemetry();
      setTelemetry({ ...next, pose: { ...next.pose }, velocity: { ...next.velocity }, pallets: [...next.pallets] });
    }, 50);

    const clock = window.setInterval(() => setNow(new Date()), 1000);

    return () => {
      cancelled = true;
      window.clearInterval(ticker);
      window.clearInterval(clock);
      engine.dispose();
      engineRef.current = null;
      simAdapter.attachEngine(null);
    };
  }, [simAdapter]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const active = showPov && mode === 'simulation';
    engine.setPovEnabled(active);
    if (active && povFeedRef.current) {
      engine.attachPovContainer(povFeedRef.current);
    } else {
      engine.attachPovContainer(null);
    }
  }, [showPov, mode, povExpanded, simReady]);

  useEffect(() => {
    engineRef.current?.setArenaLighting(isNight);
  }, [isNight, simReady]);

  // ESP32 WebSocket telemetry polling
  useEffect(() => {
    if (mode !== 'esp32') return;
    const poll = window.setInterval(() => {
      setEspStatus(espAdapter.getStatus());
      setEspError(espAdapter.getErrorMessage());
      const t = espAdapter.getTelemetry();
      setTelemetry({ ...t, pose: { ...t.pose }, velocity: { ...t.velocity }, pallets: [...t.pallets] });
    }, 100);
    return () => window.clearInterval(poll);
  }, [mode, espAdapter]);

  // Keyboard safety & event handling
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      const allowed = [
        'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyR', 'KeyF',
        'ArrowUp', 'ArrowDown', 'Space',
      ];
      if (allowed.includes(event.code)) event.preventDefault();

      if (event.code === 'Space' && !event.repeat) {
        setEstop(true);
        keySetRef.current.clear();
        setKeyboardState({ vx: 0, vy: 0, omega: 0, fork: 0 });
        setVirtualState({ vx: 0, vy: 0, omega: 0 });
        setManualForkVel(0);
        return;
      }

      keySetRef.current.add(event.code);
      setKeyboardState(getKeyState(keySetRef.current));
      if (event.code === 'KeyR' || event.code === 'KeyF' || event.code === 'ArrowUp' || event.code === 'ArrowDown') {
        setForkTargetHeight(null);
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      keySetRef.current.delete(event.code);
      setKeyboardState(getKeyState(keySetRef.current));
    };

    const onBlur = () => {
      keySetRef.current.clear();
      setKeyboardState({ vx: 0, vy: 0, omega: 0, fork: 0 });
      setVirtualState({ vx: 0, vy: 0, omega: 0 });
      setManualForkVel(0);
    };

    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Gamepad / keyboard command
  const speedScale = SPEED_MODES[speedMode].scale;
  const inputVx = Math.abs(gamepad.vxNorm) > 0.01 ? gamepad.vxNorm : keyboardState.vx;
  const inputVy = Math.abs(gamepad.vyNorm) > 0.01 ? gamepad.vyNorm : keyboardState.vy;
  const inputOmega = Math.abs(gamepad.omegaNorm) > 0.01 ? gamepad.omegaNorm : keyboardState.omega;
  const inputFork = Math.abs(gamepad.forkVel) > 0.01 ? gamepad.forkVel : keyboardState.fork;

  const command = useMemo<ControlCommand>(() => {
    const config = getRobotConfig(robotType);
    const vxNorm = Math.max(-1, Math.min(1, inputVx + virtualState.vx));
    const vyNorm = Math.max(-1, Math.min(1, inputVy + virtualState.vy));
    const omegaNorm = Math.max(-1, Math.min(1, inputOmega + virtualState.omega));
    const forkVel = Math.max(-1, Math.min(1, inputFork + manualForkVel));

    return {
      vx: vxNorm * config.maxVx * speedScale,
      vy: vyNorm * config.maxVy * speedScale,
      omega: omegaNorm * config.maxOmega * speedScale,
      forkVel,
      forkTargetHeight,
      estop: estop || gamepad.estopPressed,
    };
  }, [
    inputVx,
    inputVy,
    inputOmega,
    inputFork,
    virtualState,
    manualForkVel,
    forkTargetHeight,
    estop,
    gamepad.estopPressed,
    speedScale,
    robotType,
  ]);

  useEffect(() => {
    if (mode === 'simulation') {
      simAdapter.sendCommand(command);
    } else {
      espAdapter.sendCommand(command);
    }
  }, [command, mode, simAdapter, espAdapter]);

  const isMoving = Math.hypot(command.vx, command.vy) > 0.02 || Math.abs(command.omega) > 0.03;
  const isForkMoving = Math.abs(command.forkVel) > 0.01 || forkTargetHeight !== null;

  const handleEStop = useCallback(() => {
    setEstop(true);
    setVirtualState({ vx: 0, vy: 0, omega: 0 });
    setManualForkVel(0);
    setForkTargetHeight(null);
    keySetRef.current.clear();
    setKeyboardState({ vx: 0, vy: 0, omega: 0, fork: 0 });
    const stopCmd = { ...zeroCommand, estop: true };
    if (mode === 'simulation') simAdapter.sendCommand(stopCmd);
    else espAdapter.sendCommand(stopCmd);
  }, [mode, simAdapter, espAdapter]);

  const toggleFullscreen = useCallback(async () => {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen?.();
      setIsFullscreen(true);
    } else {
      await document.exitFullscreen?.();
      setIsFullscreen(false);
    }
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isFullscreen) setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

  const applyPalletCount = useCallback(() => {
    const requested = Math.max(1, Math.min(9, Math.round(Number(palletCountDraft) || 1)));
    setPalletCountDraft(requested);
    const applied = engineRef.current?.setPalletCount(requested);
    setPalletCount(typeof applied === 'number' ? applied : requested);
  }, [palletCountDraft]);

  const handleReset = useCallback(() => {
    setEstop(false);
    setVirtualState({ vx: 0, vy: 0, omega: 0 });
    setKeyboardState({ vx: 0, vy: 0, omega: 0, fork: 0 });
    setManualForkVel(0);
    setForkTargetHeight(null);
    engineRef.current?.resetArena();
  }, []);

  const connectEsp = () => {
    espAdapter.connect(espUrl.trim());
    setEspStatus(espAdapter.getStatus());
    setEspError('');
  };

  const disconnectEsp = () => {
    handleEStop();
    espAdapter.disconnect();
    setEspStatus('disconnected');
  };

  const toggleMode = () => {
    if (mode === 'simulation') {
      setMode('esp32');
      setEspStatus(espAdapter.getStatus());
      setTelemetry({ ...espAdapter.getTelemetry() });
    } else {
      handleEStop();
      setMode('simulation');
      setEstop(false);
    }
  };

  const handleRobotTypeChange = (newType: RobotType) => {
    if (newType === robotType) return;
    handleEStop();
    setRobotType(newType);
    // Recreate engine with new robot type
    if (engineRef.current) {
      engineRef.current.dispose();
    }
    const newEngine = new SimulationEngine(viewportRef.current!, newType);
    engineRef.current = newEngine;
    simAdapter.attachEngine(newEngine);
    newEngine.init().then(() => {
      setSimReady(true);
      newEngine.attachPovContainer(povFeedRef.current);
    });
  };

  const handleCopyPayload = async () => {
    try {
      await navigator.clipboard.writeText(telemetry.lastTxJson || JSON.stringify({ type: 'cmd', ...zeroCommand }));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const onLeftJoystick = (x: number, y: number) => {
    // Sumbu visual kiri-kanan: joystick UI x positif = kanan, robot vy positif = kiri
    setVirtualState((prev) => ({ ...prev, vx: y, vy: -x }));
  };
  const onRightJoystick = (x: number) => {
    // Joystick kanan ke kanan memutar robot CW (omega negatif)
    setVirtualState((prev) => ({ ...prev, omega: -x }));
  };

  const setForkPreset = (height: number) => {
    setManualForkVel(0);
    setForkTargetHeight(height);
  };

  const statusLabel = mode === 'simulation' ? 'SIMULATION' : espStatus === 'connected' ? 'ESP32 LIVE' : 'ESP32 OFFLINE';
  const isLive = mode === 'esp32' && espStatus === 'connected';

  return (
    <div className={`app-shell ${isFullscreen ? 'app-fullscreen' : ''}`}>
      {!isFullscreen && (<header className="topbar">
        <div className="brand-block">
          <div className="brand-mark">
            <Grid2X2 size={19} strokeWidth={1.7} />
            <span className="brand-mark-dot" />
          </div>
          <div>
            <div className="brand-name">BEAN ELECTRONICS</div>
            <div className="brand-sub">BEAN ROBOTICS</div>
          </div>
        </div>

        <div className="topbar-divider" />

        <div className="project-title">
          <div className="breadcrumb"><span>PROJECTS</span><i>/</i><b>TRANSPORTER-04</b></div>
          <div className="project-subtitle">{robotType === 'mecanum4wd' ? 'MECANUM 4WD' : 'OMNI 3WD (KIWI)'} <span>·</span> FORKLIFT SIMULATOR</div>
        </div>

        <div className="topbar-spacer" />

        <div className="system-clock">
          <span className="clock-dot" />
          <span>{now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}</span>
          <span className="clock-date">{now.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' }).toUpperCase()}</span>
        </div>

        <button className="icon-button help-button" title="Bantuan kontrol" onClick={() => setShowHelp((v) => !v)}>
          <CircleHelp size={17} />
        </button>
        <button className="avatar-button" title="Project Transporter">T</button>
      </header>)}

      <main className="main-layout">
        <section className="workspace-column">
          <div className="workspace-toolbar">
            <div className="toolbar-left">
              <div className={`status-pill ${mode === 'simulation' ? 'status-sim' : isLive ? 'status-live' : 'status-offline'}`}>
                <span className="status-dot" />
                {statusLabel}
              </div>
              <span className="toolbar-separator" />
              <span className="toolbar-label"><Activity size={13} /> 3D ENVIRONMENT</span>
              <span className="toolbar-muted">·</span>
              <span className="toolbar-muted">{getRobotConfig(robotType).arenaSize.toFixed(0)}m × {getRobotConfig(robotType).arenaSize.toFixed(0)}m</span>
            </div>
            <div className="toolbar-right">
              <div className="robot-type-selector">
                <Radio size={13} />
                <select value={robotType} onChange={(e) => {
                  const next = e.target.value as RobotType;
                  handleRobotTypeChange(next);
                }} aria-label="Pilih tipe robot">
                  <option value="mecanum4wd">Mecanum 4WD</option>
                  <option value="omni3wd">Omni 3WD (Kiwi)</option>
                </select>
                <ChevronDown size={12} />
              </div>
              <div className="camera-selector">
                <Camera size={13} />
                <select value={cameraMode} onChange={(e) => {
                  const next = e.target.value as CameraMode;
                  setCameraMode(next);
                  engineRef.current?.setCameraMode(next);
                }} aria-label="Pilih kamera">
                  <option value="chase">Chase Cam</option>
                  <option value="orbit">Orbit Cam</option>
                  <option value="fork">Fork View</option>
                </select>
                <ChevronDown size={12} />
              </div>
              <button
                type="button"
                className={`arena-theme-toggle ${isNight ? 'is-night' : 'is-day'}`}
                onClick={() => setIsNight((value) => !value)}
                title={isNight ? 'Ubah arena ke mode terang' : 'Ubah arena ke mode gelap'}
              >
                {isNight ? <Moon size={13} /> : <Sun size={13} />}
                <span>{isNight ? 'NIGHT' : 'DAY'}</span>
              </button>
              <button
                className={`pov-toggle ${showPov ? 'active' : ''}`}
                title="Toggle Front Camera POV"
                onClick={() => setShowPov((value) => !value)}
              >
                {showPov ? 'POV ON' : 'POV OFF'}
              </button>
              <button className="toolbar-icon-btn" title="Reset posisi robot & palet" onClick={handleReset}>
                <RotateCcw size={14} />
              </button>
              <button className={`toolbar-icon-btn ${showSettings ? 'selected' : ''}`} title="Pengaturan koneksi" onClick={() => setShowSettings((v) => !v)}>
                <Settings2 size={15} />
              </button>
            </div>
          </div>

          {showSettings && (
            <div className="settings-drawer">
              <div className="settings-heading"><Settings2 size={15} /> CONNECTION & PHYSICAL CONFIG</div>
              <div className="settings-grid">
                <label className="field-label">ESP32 WebSocket URL
                  <input value={espUrl} onChange={(e) => setEspUrl(e.target.value)} placeholder="ws://192.168.4.1:81/ws" />
                </label>
                <div className="field-actions">
                  {espStatus === 'connected' ? (
                    <button className="secondary-action danger-outline" onClick={disconnectEsp}><WifiOff size={14} /> Disconnect</button>
                  ) : (
                    <button className="secondary-action" onClick={connectEsp}><Wifi size={14} /> Connect ESP32</button>
                  )}
                  <button className="secondary-action" onClick={() => setShowTransportDetails((v) => !v)}>
                    <Link2 size={14} /> {showTransportDetails ? 'Hide protocol' : 'Protocol info'}
                  </button>
                </div>
                <div className="config-chips">
                  {(() => {
                    const cfg = getRobotConfig(robotType);
                    if (robotType === 'mecanum4wd') {
                      const m = cfg as any;
                      return (
                        <>
                          <span><b>R</b> {m.wheelRadius.toFixed(3)} m</span>
                          <span><b>Lx</b> {m.lx.toFixed(3)} m</span>
                          <span><b>Ly</b> {m.ly.toFixed(3)} m</span>
                          <span><b>Fork max</b> {(m.forkMaxHeight * 100).toFixed(0)} cm</span>
                        </>
                      );
                    } else {
                      const o = cfg as any;
                      return (
                        <>
                          <span><b>R</b> {o.wheelRadius.toFixed(3)} m</span>
                          <span><b>Chassis R</b> {o.chassisRadius.toFixed(3)} m</span>
                          <span><b>Wheel Dist</b> {o.chassisToWheelDist.toFixed(3)} m</span>
                          <span><b>Fork max</b> {(o.forkMaxHeight * 100).toFixed(0)} cm</span>
                        </>
                      );
                    }
                  })()}
                </div>
              </div>
              <div className="pallet-count-row">
                <div className="pallet-count-label"><Box size={14} /> PICK-UP BOXES <b>{palletCount}</b></div>
                <div className="pallet-count-actions">
                  <input
                    type="number"
                    min={1}
                    max={9}
                    value={palletCountDraft}
                    onChange={(e) => setPalletCountDraft(Number(e.target.value))}
                    onKeyDown={(e) => { if (e.key === 'Enter') applyPalletCount(); }}
                    aria-label="Jumlah box di area pick-up"
                  />
                  <button className="secondary-action" onClick={applyPalletCount}>Apply</button>
                </div>
                <span className="pallet-count-hint">1 – 9 box · area Pick-Up</span>
              </div>
              {espError && <div className="error-banner"><AlertTriangle size={13} /> {espError}</div>}
              {showTransportDetails && (
                <div className="transport-info">
                  <code>Web → ESP32 · 20 Hz · type: cmd · vx, vy, omega, fork_vel, estop</code>
                  <code>ESP32 → Web · 10 Hz · type: telemetry · wheels_rpm[4], fork_height_m, limits, battery_v, ultrasonic_m[3]</code>
                  <span>Watchdog hardware wajib: hentikan motor jika tidak menerima command selama &gt;500 ms.</span>
                </div>
              )}
            </div>
          )}

          {showHelp && (
            <div className="help-popover">
              <div className="help-popover-title"><Keyboard size={14} /> KEYBOARD SHORTCUTS <button onClick={() => setShowHelp(false)}>×</button></div>
              <div className="help-grid">
                <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Move / strafe</span>
                <span><kbd>Q</kbd><kbd>E</kbd> Rotate</span>
                <span><kbd>R</kbd><kbd>F</kbd> Fork up / down</span>
                <span><kbd>SPACE</kbd> Emergency stop</span>
              </div>
            </div>
          )}

          <div className="viewport-wrap">
            <div ref={viewportRef} className="three-viewport" />
            <div className="viewport-vignette" />
            <div className="viewport-hud viewport-hud-tl">
              <div className="hud-overline">ROBOT POSE</div>
              <div className="pose-readout">
                <span>X <b>{telemetry.pose.x.toFixed(2)}</b></span>
                <span>Y <b>{telemetry.pose.y.toFixed(2)}</b></span>
                <span>θ <b>{formatAngle(telemetry.pose.yaw)}</b></span>
              </div>
            </div>
            <div className="viewport-hud viewport-hud-tr">
              <span className="physics-indicator"><span /> RAPier 3D PHYSICS</span>
              <span className="sim-fps"><span className="fps-bars"><i /><i /><i /><i /></span>60 Hz</span>
            </div>
            <div className="viewport-hud viewport-hud-bl">
              <div className="axis-compass">
                <span className="axis-x">X <i>→</i></span>
                <span className="axis-y">Y <i>↑</i></span>
              </div>
              <span className="scale-label">1 GRID = 0.5m</span>
            </div>
            <div className="viewport-hud viewport-hud-br">
              <div className="arena-legend"><span className="legend-pick" /> PICK-UP <span className="legend-drop" /> DROP-OFF <span className="legend-rack" /> RACK</div>
            </div>
            {showPov && (
              <PovCamera
                source={mode === 'simulation' ? 'simulation' : 'esp32'}
                expanded={povExpanded}
                cameraAvailable={simReady}
                esp32StreamUrl={esp32StreamUrl}
                feedRef={povFeedRef}
                onToggleExpanded={() => setPovExpanded((value) => !value)}
                onClose={() => setShowPov(false)}
                onEsp32StreamUrlChange={setEsp32StreamUrl}
              />
            )}
            {!simReady && (
              <div className="loading-overlay"><div className="loading-spinner" /><span>INITIALIZING PHYSICS ENGINE</span></div>
            )}
          </div>

          <div className="telemetry-strip">
            <div className="strip-item">
              <span className="strip-icon"><Crosshair size={14} /></span>
              <div><small>LINEAR VX</small><strong>{formatSpeed(telemetry.velocity.vx)} <i>m/s</i></strong></div>
            </div>
            <div className="strip-divider" />
            <div className="strip-item">
              <span className="strip-icon"><Activity size={14} /></span>
              <div><small>STRAFE VY</small><strong>{formatSpeed(telemetry.velocity.vy)} <i>m/s</i></strong></div>
            </div>
            <div className="strip-divider" />
            <div className="strip-item">
              <span className="strip-icon"><RotateCcw size={14} /></span>
              <div><small>ANGULAR ω</small><strong>{formatSpeed(telemetry.velocity.omega)} <i>rad/s</i></strong></div>
            </div>
            <div className="strip-divider" />
            <div className="strip-item fork-strip">
              <span className="strip-icon amber"><ArrowUpFromLine size={14} /></span>
              <div><small>FORK HEIGHT</small><strong>{(telemetry.forkHeightM * 100).toFixed(1)} <i>cm</i></strong></div>
              <div className="fork-progress"><div style={{ height: `${Math.max(0, Math.min(100, (telemetry.forkHeightM / getRobotConfig(robotType).forkMaxHeight) * 100))}%` }} /></div>
            </div>
            <div className="strip-divider" />
            <div className="strip-item load-strip">
              <span className={`load-icon ${telemetry.forkLoaded ? 'loaded' : ''}`}><Box size={14} /></span>
              <div><small>LOAD STATUS</small><strong className={telemetry.forkLoaded ? 'text-green' : ''}>{telemetry.forkLoaded ? 'CARRYING' : 'EMPTY'}</strong></div>
            </div>
          </div>

          <div className="lower-workspace">
            <section className="control-card">
              <div className="card-heading">
                <div><span className="section-kicker">OPERATOR CONSOLE</span><h2>Manual Control</h2></div>
                <div className={`control-state ${isMoving || isForkMoving ? 'state-active' : ''}`}><span /> {isMoving || isForkMoving ? 'ACTIVE' : 'STANDBY'}</div>
              </div>

              <div className="joystick-row">
                <VirtualJoystick
                  label="TRANSLATION"
                  sublabel="VX · VY"
                  size={128}
                  externalX={gamepad.connected ? -gamepad.vyNorm : -keyboardState.vy}
                  externalY={gamepad.connected ? gamepad.vxNorm : keyboardState.vx}
                  onChange={onLeftJoystick}
                />
                <VirtualJoystick
                  label="ROTATION"
                  sublabel="YAW · ω"
                  axisMode="horizontal"
                  size={118}
                  externalX={gamepad.connected ? -gamepad.omegaNorm : keyboardState.omega}
                  onChange={(x) => onRightJoystick(x)}
                />
              </div>

              <div className="control-divider" />

              <div className="control-card-footer">
                <div className="speed-selector">
                  <span className="footer-label"><Gauge size={12} /> SPEED</span>
                  <div className="segmented-control">
                    {(Object.keys(SPEED_MODES) as SpeedModeKey[]).map((key) => (
                      <button key={key} className={speedMode === key ? 'active' : ''} onClick={() => setSpeedMode(key)}>
                        {key === 'precision' ? 'FINE' : key.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="key-hint"><Keyboard size={12} /> WASD <span>·</span> QE</div>
              </div>
            </section>

            <section className="control-card forklift-card">
              <div className="card-heading">
                <div><span className="section-kicker">ACTUATOR 01</span><h2>Forklift System</h2></div>
                <div className={`limit-indicator ${telemetry.limitTop || telemetry.limitBottom ? 'limit-active' : ''}`}><span /> {telemetry.limitTop ? 'TOP LIMIT' : telemetry.limitBottom ? 'BOTTOM LIMIT' : 'IN RANGE'}</div>
              </div>

              <div className="fork-control-main">
                <div className="fork-height-visual">
                  <div className="fork-rail">
                    <div className="fork-rail-fill" style={{ height: `${Math.max(0, Math.min(100, (telemetry.forkHeightM / getRobotConfig(robotType).forkMaxHeight) * 100))}%` }} />
                    <div className="fork-carriage-indicator" style={{ bottom: `${Math.max(0, Math.min(100, (telemetry.forkHeightM / getRobotConfig(robotType).forkMaxHeight) * 100))}%` }} />
                    <span className="rail-min">0</span><span className="rail-max">{(getRobotConfig(robotType).forkMaxHeight * 100).toFixed(0)}</span>
                  </div>
                  <div className="height-number"><strong>{(telemetry.forkHeightM * 100).toFixed(1)}</strong><span>cm</span><small>HEIGHT</small></div>
                </div>
                <div className="fork-buttons">
                  <button className={`lift-button lift-up ${manualForkVel > 0 || (forkTargetHeight !== null && telemetry.forkHeightM < forkTargetHeight) ? 'pressed' : ''}`} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setForkTargetHeight(null); setManualForkVel(1); }} onPointerUp={() => setManualForkVel(0)} onPointerCancel={() => setManualForkVel(0)} onPointerLeave={() => setManualForkVel(0)}>
                    <ArrowUpFromLine size={16} /><span>RAISE FORK</span><kbd>R</kbd>
                  </button>
                  <button className={`lift-button lift-down ${manualForkVel < 0 || (forkTargetHeight !== null && telemetry.forkHeightM > forkTargetHeight) ? 'pressed' : ''}`} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setForkTargetHeight(null); setManualForkVel(-1); }} onPointerUp={() => setManualForkVel(0)} onPointerCancel={() => setManualForkVel(0)} onPointerLeave={() => setManualForkVel(0)}>
                    <ArrowDownToLine size={16} /><span>LOWER FORK</span><kbd>F</kbd>
                  </button>
                </div>
              </div>

              <div className="preset-row">
                <span className="footer-label">PRESETS</span>
                <button className={forkTargetHeight === FORK_PRESETS.ground ? 'selected' : ''} onClick={() => setForkPreset(FORK_PRESETS.ground)}>GROUND</button>
                <button className={forkTargetHeight === FORK_PRESETS.carry ? 'selected' : ''} onClick={() => setForkPreset(FORK_PRESETS.carry)}>CARRY</button>
                <button className={forkTargetHeight === FORK_PRESETS.rack ? 'selected' : ''} onClick={() => setForkPreset(FORK_PRESETS.rack)}>RACK</button>
              </div>
            </section>

            <section className="control-card minimap-card">
              <div className="card-heading minimap-heading">
                <div><span className="section-kicker">NAVIGATION</span><h2>Warehouse Map</h2></div>
                <button className="mini-reset" title="Reset arena" onClick={handleReset}><RotateCcw size={13} /></button>
              </div>
              <div className="minimap-wrap">
                <WarehouseCanvas telemetry={telemetry} arenaSize={getRobotConfig(robotType).arenaSize} />
              </div>
              <div className="minimap-footer"><span><i className="map-robot-dot" /> ROBOT</span><span>{telemetry.deliveredCount}/{telemetry.totalPallets} PALLETS</span></div>
            </section>
          </div>
        </section>

        {!isFullscreen && <aside className="sidebar">
          <section className="side-panel status-panel">
            <div className="side-panel-title"><span>SYSTEM STATUS</span><span className="live-time"><span /> LIVE</span></div>
            <div className="status-grid">
              <div className="status-cell"><span className="status-cell-icon"><Zap size={14} /></span><div><small>CONTROL MODE</small><strong>{mode === 'simulation' ? 'SIMULATION' : isLive ? 'ESP32 LIVE' : 'ESP32 LINK'}</strong></div></div>
              <div className="status-cell"><span className="status-cell-icon green"><ShieldCheck size={14} /></span><div><small>SAFETY WATCHDOG</small><strong>500 ms <i>ARMED</i></strong></div></div>
              <div className="status-cell"><span className="status-cell-icon amber"><Battery size={14} /></span><div><small>BATTERY / VIRTUAL</small><strong>{telemetry.batteryV > 0 ? `${telemetry.batteryV.toFixed(1)} V` : '—'}</strong></div></div>
              <div className="status-cell"><span className="status-cell-icon cyan"><Radio size={14} /></span><div><small>INPUT DEVICE</small><strong>{gamepad.connected ? 'GAMEPAD' : 'WEB UI'}</strong></div></div>
            </div>
          </section>

          <section className="side-panel wheel-panel">
            <WheelTelemetry rpm={telemetry.wheelsRpm} pwm={telemetry.wheelsPwm} robotType={telemetry.robotType || robotType} />
          </section>

          <section className="side-panel sensor-panel">
            <div className="side-panel-title"><span>RANGE SENSORS</span><span className="badge-subtle">HC-SR04 · 3 BEAM</span></div>
            <div className="sensor-readings">
              {[
                { label: 'LEFT', value: telemetry.ultrasonicM[0], angle: '-35°' },
                { label: 'CENTER', value: telemetry.ultrasonicM[1], angle: '0°' },
                { label: 'RIGHT', value: telemetry.ultrasonicM[2], angle: '+35°' },
              ].map((sensor) => {
                const close = sensor.value > 0 && sensor.value < 0.35;
                const warn = sensor.value >= 0.35 && sensor.value < 0.8;
                return (
                  <div className="sensor-row" key={sensor.label}>
                    <span className="sensor-angle">{sensor.angle}</span>
                    <div className="sensor-label-wrap"><span className={`sensor-led ${close ? 'red' : warn ? 'yellow' : 'green'}`} /><span>{sensor.label}</span></div>
                    <strong className={close ? 'text-red' : warn ? 'text-amber' : ''}>{sensor.value > 0 ? `${sensor.value.toFixed(2)} m` : '—'}</strong>
                    <div className="sensor-track"><div className={close ? 'red' : warn ? 'yellow' : 'green'} style={{ width: `${Math.max(3, Math.min(100, (sensor.value / 3.5) * 100))}%` }} /></div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="side-panel mission-panel">
            <div className="side-panel-title"><span>MISSION PROGRESS</span><PackageCheck size={14} className="title-accent" /></div>
            <div className="mission-count"><strong>{telemetry.deliveredCount.toString().padStart(2, '0')}</strong><span>/ {telemetry.totalPallets.toString().padStart(2, '0')} <small>PALLETS DELIVERED</small></span></div>
            <div className="mission-progress-track"><div style={{ width: `${telemetry.totalPallets ? (telemetry.deliveredCount / telemetry.totalPallets) * 100 : 0}%` }} /></div>
            <div className="mission-stages">
              <span className={telemetry.pallets.some((p) => p.height > 0.06) ? 'stage-done' : 'stage-active'}><i>{telemetry.pallets.some((p) => p.height > 0.06) ? <Check size={9} /> : '1'}</i> PICK</span>
              <b />
              <span className={telemetry.deliveredCount > 0 ? 'stage-done' : ''}><i>{telemetry.deliveredCount > 0 ? <Check size={9} /> : '2'}</i> TRANSPORT</span>
              <b />
              <span className={telemetry.deliveredCount > 0 ? 'stage-done' : ''}><i>{telemetry.deliveredCount > 0 ? <Check size={9} /> : '3'}</i> DROP</span>
            </div>
          </section>

          <section className="side-panel gamepad-panel">
            <div className="side-panel-title"><span>GAMEPAD INPUT</span><Gamepad2 size={14} className="title-accent" /></div>
            <div className="gamepad-status">
              <div className={`gamepad-icon ${gamepad.connected ? 'connected' : ''}`}><Gamepad2 size={18} /></div>
              <div><strong>{gamepad.connected ? 'Controller Connected' : 'No Controller'}</strong><small>{gamepad.connected ? gamepad.name.slice(0, 27) : 'USB / Bluetooth · Gamepad API'}</small></div>
              <span className={`connection-dot ${gamepad.connected ? 'on' : ''}`} />
            </div>
            <div className="gamepad-map"><span>L STICK <b>MOVE</b></span><span>R STICK <b>ROTATE</b></span><span>RT / LT <b>FORK</b></span><span>B / ○ <b>E-STOP</b></span></div>
          </section>

          <section className="side-panel protocol-panel">
            <div className="side-panel-title"><span>ESP32 TRANSPORT</span><button className="copy-button" onClick={handleCopyPayload} title="Copy JSON payload">{copied ? <Check size={13} /> : <ClipboardCopy size={13} />}</button></div>
            <div className="protocol-endpoint"><span className={`connection-dot ${isLive ? 'on' : ''}`} /> <code>{espUrl.replace(/^ws:\/\//, '')}</code></div>
            <div className="packet-meta"><span>TX <b>20 Hz</b></span><span>RX <b>10 Hz</b></span><span className="json-tag">JSON</span></div>
            <pre className="json-preview">{telemetry.lastTxJson || '{ "type": "cmd",\n  "vx": 0, "vy": 0, "omega": 0,\n  "fork_vel": 0, "estop": false\n}'}</pre>
            {telemetry.lastRxJson && <div className="rx-preview"><span>LAST RX</span><code>{telemetry.lastRxJson.slice(0, 90)}{telemetry.lastRxJson.length > 90 ? '…' : ''}</code></div>}
            <button className="connect-mode-button" onClick={toggleMode}>
              {mode === 'simulation' ? <><Wifi size={14} /> SWITCH TO ESP32 LIVE</> : <><Grid2X2 size={14} /> RETURN TO SIMULATION</>}
            </button>
          </section>

          <div className="safety-footer"><ShieldCheck size={13} /><span>HARDWARE E-STOP & WATCHDOG REQUIRED BEFORE LIVE OPERATION</span></div>
        </aside>}
      </main>

      {!isFullscreen && <footer className="bottom-bar">
        <div className="bottom-left"><span className="build-label">TRANSITLAB SIMULATOR</span><span className="bottom-sep">/</span><span>BUILD 0.1.0</span><span className="bottom-sep">/</span><span>3D PHYSICS ENABLED</span></div>
        <div className="bottom-right"><span><i className="bottom-dot green-dot" /> RAPIER ENGINE</span><span><i className="bottom-dot cyan-dot" /> THREE.JS</span><span>UNITS: SI</span></div>
      </footer>}

      <button className={`fullscreen-toggle ${isFullscreen ? 'fullscreen-exit' : ''}`} onClick={toggleFullscreen} title={isFullscreen ? 'Keluar fullscreen (F11 / Escape)' : 'Fullscreen arena (F11)'}>
        {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        <span>{isFullscreen ? 'EXIT' : 'FULLSCREEN'}</span>
      </button>
      <button className={`emergency-stop ${estop || gamepad.estopPressed ? 'estop-active' : ''}`} onClick={() => estop ? setEstop(false) : handleEStop()} title="Emergency Stop · Space">
        <span className="estop-symbol"><span /></span>
        <span className="estop-text"><b>{estop || gamepad.estopPressed ? 'STOPPED' : 'E-STOP'}</b><small>{estop ? 'CLICK TO RELEASE' : 'EMERGENCY STOP'}</small></span>
        <kbd>SPACE</kbd>
      </button>
    </div>
  );
}

export default App;
