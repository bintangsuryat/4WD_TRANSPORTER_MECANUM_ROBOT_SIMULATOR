import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ControlCommand, PalletTelemetry, TelemetryState } from '../adapters/RobotAdapter';
import { MecanumConfig, Omni3WDConfig, RobotConfig, RobotType, getRobotConfig } from '../config/robotConfig';
import { getKinematics } from '../kinematics';
import { Omni3WheelValues } from '../kinematics/omni3';
import { MecanumWheelValues } from '../kinematics/mecanum';

export type CameraMode = 'chase' | 'orbit' | 'fork';

const GROUP_ENV = 0x0001;
const GROUP_CHASSIS = 0x0002;
const GROUP_FORKS = 0x0004;
const GROUP_PALLET = 0x0008;

const makeCollisionGroups = (membership: number, filter: number) =>
  ((membership & 0xffff) << 16) | (filter & 0xffff);

let rapierInitPromise: Promise<void> | null = null;
function ensureRapierInit(): Promise<void> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init();
  }
  return rapierInitPromise;
}

interface PalletEntity {
  id: string;
  color: string;
  body: RAPIER.RigidBody;
  colliders: RAPIER.Collider[];
  mesh: THREE.Group;
  spawnPos: { x: number; y: number; z: number };
  attachedToFork: boolean;
  localPosition: THREE.Vector3;
  relativeRotation: THREE.Quaternion;
}

export class SimulationEngine {
  private container: HTMLElement;
  private readonly robotType: RobotType;
  private readonly config: RobotConfig;
  private readonly kinematics: ReturnType<typeof getKinematics>;
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private povCamera!: THREE.PerspectiveCamera;
  private controls!: OrbitControls;
  private povRenderer!: THREE.WebGLRenderer;
  private povContainer: HTMLElement | null = null;

  private world!: RAPIER.World;
  private chassisBody!: RAPIER.RigidBody;
  private forkBody!: RAPIER.RigidBody;

  private robotGroup!: THREE.Group;
  private forkCarriageGroup!: THREE.Group;
  private wheelMeshes: THREE.Group[] = [];
  private ultrasonicLines: THREE.Line[] = [];

  private pallets: PalletEntity[] = [];
  private palletCount = 3;

  private rafId = 0;
  private disposed = false;
  private ready = false;
  private resizeObserver: ResizeObserver | null = null;
  private povResizeObserver: ResizeObserver | null = null;

  private cameraMode: CameraMode = 'chase';
  private povEnabled = true;
  private lastTimeMs = performance.now();

  // Target command & internal smoothed state
  private currentCmd: ControlCommand = {
    vx: 0,
    vy: 0,
    omega: 0,
    forkVel: 0,
    forkTargetHeight: null,
    estop: false,
  };

  private actualVx = 0;
  private actualVy = 0;
  private actualOmega = 0;
  private forkHeight = 0; // initialized in init
  private wheelAngles: number[] = [];

  private latestTelemetry: TelemetryState = {
    robotType: 'mecanum4wd',
    pose: { x: -2.4, y: 0, yaw: 0 },
    velocity: { vx: 0, vy: 0, omega: 0 },
    wheelsRpm: { fl: 0, fr: 0, rl: 0, rr: 0 },
    wheelsPwm: { fl: 0, fr: 0, rl: 0, rr: 0 },
    forkHeightM: 0,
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

  constructor(container: HTMLElement, robotType: RobotType = 'mecanum4wd') {
    this.container = container;
    this.robotType = robotType;
    this.config = getRobotConfig(robotType);
    this.kinematics = getKinematics(robotType);
  }

  async init(): Promise<void> {
    await ensureRapierInit();
    if (this.disposed) return;

    this.forkHeight = this.config.forkMinHeight;
    this.wheelAngles = new Array(this.kinematics.getWheelCount()).fill(0);

    this.latestTelemetry = {
      robotType: this.robotType,
      pose: { x: -2.4, y: 0, yaw: 0 },
      velocity: { vx: 0, vy: 0, omega: 0 },
      wheelsRpm: this.createEmptyWheelValues(),
      wheelsPwm: this.createEmptyWheelValues(),
      forkHeightM: this.config.forkMinHeight,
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

    this.setupThree();
    this.setupPhysicsWorld();
    this.buildArena();
    this.buildRobot();
    this.spawnPallets();

    this.ready = true;
    this.lastTimeMs = performance.now();
    this.loop();
  }

  private createEmptyWheelValues(): MecanumWheelValues | Omni3WheelValues {
    if (this.robotType === 'mecanum4wd') {
      return { fl: 0, fr: 0, rl: 0, rr: 0 };
    } else {
      return { w1: 0, w2: 0, w3: 0 };
    }
  }

  private setupThree(): void {
    const width = Math.max(300, this.container.clientWidth);
    const height = Math.max(300, this.container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    // Front camera POV uses a separate canvas but renders the same physical scene.
    this.povRenderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'low-power',
    });
    this.povRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.povRenderer.setSize(480, 270);
    this.povRenderer.shadowMap.enabled = false;
    this.povRenderer.toneMapping = THREE.ACESFilmicToneMapping;

    this.povCamera = new THREE.PerspectiveCamera(76, 16 / 9, 0.04, 14);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0c121e');
    this.scene.fog = new THREE.Fog('#0c121e', 9, 20);

    this.camera = new THREE.PerspectiveCamera(48, width / height, 0.05, 50);
    this.camera.position.set(-4.3, 1.85, 1.55);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.04;
    this.controls.minDistance = 0.7;
    this.controls.maxDistance = 12;
    this.controls.target.set(-1.6, 0.15, 0);

    // Pencahayaan gudang
    const hemi = new THREE.HemisphereLight('#bfd8ff', '#1e293b', 0.85);
    this.scene.add(hemi);

    const dirLight = new THREE.DirectionalLight('#fff8eb', 1.7);
    dirLight.position.set(4.5, 7.5, 4.0);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(2048, 2048);
    dirLight.shadow.camera.near = 1;
    dirLight.shadow.camera.far = 22;
    dirLight.shadow.camera.left = -5.5;
    dirLight.shadow.camera.right = 5.5;
    dirLight.shadow.camera.top = 5.5;
    dirLight.shadow.camera.bottom = -5.5;
    dirLight.shadow.bias = -0.0005;
    this.scene.add(dirLight);

    const fillLight = new THREE.DirectionalLight('#60a5fa', 0.45);
    fillLight.position.set(-5, 4, -4);
    this.scene.add(fillLight);
    this.scene.traverse((object) => {
      if (object instanceof THREE.Light) object.userData.baseIntensity = object.intensity;
    });

    this.resizeObserver = new ResizeObserver(() => {
      if (this.disposed) return;
      const w = Math.max(200, this.container.clientWidth);
      const h = Math.max(200, this.container.clientHeight);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      this.resizePovRenderer();
    });
    this.resizeObserver.observe(this.container);
  }

  private setupPhysicsWorld(): void {
    this.world = new RAPIER.World({ x: 0.0, y: -9.81, z: 0.0 });
    this.world.timestep = 1 / 60;
  }

  private buildArena(): void {
    const size = this.config.arenaSize;
    const half = size / 2;

    // Lantai fisik
    const floorBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const floorCol = RAPIER.ColliderDesc.cuboid(half, 0.1, half)
      .setTranslation(0, -0.1, 0)
      .setFriction(0.85)
      .setCollisionGroups(makeCollisionGroups(GROUP_ENV, GROUP_CHASSIS | GROUP_FORKS | GROUP_PALLET));
    this.world.createCollider(floorCol, floorBody);

    // Lantai visual + grid metrik
    const floorMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshStandardMaterial({
        color: '#161e2e',
        roughness: 0.85,
        metalness: 0.08,
      })
    );
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.userData.arenaFloor = true;
    floorMesh.receiveShadow = true;
    this.scene.add(floorMesh);

    const grid = new THREE.GridHelper(size, 16, '#334155', '#222d42');
    grid.position.y = 0.002;
    this.scene.add(grid);

    // Lab logo as a floor decal at the center of the arena.
    const arenaLogoTexture = new THREE.TextureLoader().load('/bean.png');
    arenaLogoTexture.colorSpace = THREE.SRGBColorSpace;
    arenaLogoTexture.center.set(0.5, 0.5);
    arenaLogoTexture.rotation = -Math.PI / 2;
    const arenaLogo = new THREE.Mesh(
      // Source logo is 3:1; after rotating it 90°, use a matching 1:3 footprint.
      new THREE.PlaneGeometry(0.54, 1.62),
      new THREE.MeshBasicMaterial({
        map: arenaLogoTexture,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        side: THREE.DoubleSide,
      })
    );
    arenaLogo.rotation.x = -Math.PI / 2;
    arenaLogo.position.set(0, 0.008, 0);
    arenaLogo.renderOrder = 1;
    this.scene.add(arenaLogo);

    // Zona Pick-Up (Cyan) di X = -0.6
    this.addFloorZone(-0.6, 0, 1.3, 3.8, '#0ea5e9', 'PICK-UP');

    // Zona Drop-Off (Emerald) di X = +2.55, Z = -1.1
    this.addFloorZone(2.55, -1.1, 1.4, 1.7, '#10b981', 'DROP-OFF');

    // Zona Elevated Rack Floor Marker di X = +2.55, Z = +1.2
    this.addFloorZone(2.55, 1.2, 1.2, 1.4, '#f59e0b', 'RACK');

    // Dinding batas arena
    const wallHeight = 0.45;
    const wallThick = 0.16;
    const wallMat = new THREE.MeshStandardMaterial({
      color: '#253147',
      roughness: 0.65,
      metalness: 0.25,
    });

    const addBoxObstacle = (
      cx: number,
      cy: number,
      cz: number,
      sx: number,
      sy: number,
      sz: number,
      mat: THREE.Material
    ) => {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy, cz)
      );
      const col = RAPIER.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2)
        .setFriction(0.6)
        .setCollisionGroups(makeCollisionGroups(GROUP_ENV, GROUP_CHASSIS | GROUP_FORKS | GROUP_PALLET));
      this.world.createCollider(col, body);

      const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
      mesh.position.set(cx, cy, cz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      return mesh;
    };

    // 4 dinding perimeter
    addBoxObstacle(0, wallHeight / 2, -half - wallThick / 2, size + wallThick * 2, wallHeight, wallThick, wallMat);
    addBoxObstacle(0, wallHeight / 2, half + wallThick / 2, size + wallThick * 2, wallHeight, wallThick, wallMat);
    addBoxObstacle(-half - wallThick / 2, wallHeight / 2, 0, wallThick, wallHeight, size, wallMat);
    addBoxObstacle(half + wallThick / 2, wallHeight / 2, 0, wallThick, wallHeight, size, wallMat);

    // 2 Pilar penghalang lorong gudang
    const pillarMat = new THREE.MeshStandardMaterial({
      color: '#eab308',
      roughness: 0.45,
      metalness: 0.3,
    });
    addBoxObstacle(1.05, 0.28, -1.45, 0.28, 0.56, 0.28, pillarMat);
    addBoxObstacle(1.05, 0.28, 1.45, 0.28, 0.56, 0.28, pillarMat);

    // Elevated Rack di X = 2.60, Z = +1.20 (meja rak terbuka di depan)
    const rackTopY = 0.21;
    const rackThick = 0.025;
    const rackW = 0.62; // X
    const rackD = 0.96; // Z
    const rackX = 2.60;
    const rackZ = 1.20;
    const rackMat = new THREE.MeshStandardMaterial({
      color: '#475569',
      roughness: 0.45,
      metalness: 0.6,
    });
    const legMat = new THREE.MeshStandardMaterial({
      color: '#f59e0b',
      roughness: 0.5,
      metalness: 0.4,
    });

    // Papan atas rak
    addBoxObstacle(rackX, rackTopY - rackThick / 2, rackZ, rackW, rackThick, rackD, rackMat);
    // 4 kaki di sudut terluar agar garpu & robot leluasa masuk di tengah
    const legH = rackTopY - rackThick;
    const legOffsets = [
      [-rackW / 2 + 0.03, -rackD / 2 + 0.03],
      [rackW / 2 - 0.03, -rackD / 2 + 0.03],
      [-rackW / 2 + 0.03, rackD / 2 - 0.03],
      [rackW / 2 - 0.03, rackD / 2 - 0.03],
    ];
    for (const [ox, oz] of legOffsets) {
      addBoxObstacle(rackX + ox, legH / 2, rackZ + oz, 0.045, legH, 0.045, legMat);
    }
  }

  private addFloorZone(
    cx: number,
    cz: number,
    sx: number,
    sz: number,
    colorHex: string,
    _label: string
  ): void {
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(sx, sz),
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.09,
        side: THREE.DoubleSide,
      })
    );
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(cx, 0.004, cz);
    this.scene.add(plane);

    const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(sx, 0.005, sz));
    const line = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.75 })
    );
    line.position.set(cx, 0.006, cz);
    this.scene.add(line);
  }

  private buildRobot(): void {
    if (this.robotType === 'mecanum4wd') {
      this.buildMecanumRobot();
    } else {
      this.buildOmni3Robot();
    }
  }

  private buildMecanumRobot(): void {
    const cfg = this.config as MecanumConfig;
    const startX = -2.4;
    const startZ = 0.0;

    // 1. Dynamic Chassis Body (lock X/Z rotation agar tidak terguling saat angkat palet)
    const chassisDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(startX, 0, startZ)
      .enabledRotations(false, true, false)
      .setLinearDamping(0.3)
      .setAngularDamping(1.5)
      .setCcdEnabled(true);
    this.chassisBody = this.world.createRigidBody(chassisDesc);

    // Collider utama chassis (friction 0 agar glide halus di lantai saat dikontrol linvel)
    const chassisCol = RAPIER.ColliderDesc.cuboid(
      cfg.chassisLength / 2,
      cfg.chassisHeight / 2,
      cfg.chassisWidth / 2
    )
      .setTranslation(0, cfg.groundClearance + cfg.chassisHeight / 2, 0)
      .setMass(cfg.chassisMassKg)
      .setFriction(0.0)
      .setRestitution(0.05)
      .setCollisionGroups(makeCollisionGroups(GROUP_CHASSIS, GROUP_ENV | GROUP_PALLET));
    this.world.createCollider(chassisCol, this.chassisBody);

    // Collider tiang mast di depan chassis (+X)
    const mastCol = RAPIER.ColliderDesc.cuboid(0.025, 0.21, 0.14)
      .setTranslation(cfg.chassisLength / 2 + 0.015, 0.26, 0)
      .setMass(0.4)
      .setFriction(0.2)
      .setCollisionGroups(makeCollisionGroups(GROUP_CHASSIS, GROUP_ENV | GROUP_PALLET));
    this.world.createCollider(mastCol, this.chassisBody);

    // 2. Kinematic Fork Blades Body (mengikuti chassis + forkHeight)
    const forkDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(startX, 0, startZ);
    this.forkBody = this.world.createRigidBody(forkDesc);

    const bladeCenterX = cfg.chassisLength / 2 + 0.025 + cfg.forkBladeLength / 2;
    for (const zSign of [-1, 1]) {
      const bladeCol = RAPIER.ColliderDesc.cuboid(
        cfg.forkBladeLength / 2,
        cfg.forkBladeThickness / 2,
        cfg.forkBladeWidth / 2
      )
        .setTranslation(bladeCenterX, 0, zSign * cfg.forkBladeOffsetZ)
        .setFriction(1.5)
        .setRestitution(0.0)
        .setCollisionGroups(makeCollisionGroups(GROUP_FORKS, GROUP_ENV | GROUP_PALLET));
      this.world.createCollider(bladeCol, this.forkBody);
    }

    // 3. Visual 3D Model Robot
    this.robotGroup = new THREE.Group();
    this.scene.add(this.robotGroup);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.42,
      metalness: 0.55,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: '#f97316',
      roughness: 0.38,
      metalness: 0.35,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: '#94a3b8',
      roughness: 0.32,
      metalness: 0.82,
    });

    // Base plate & upper deck
    const chassisMesh = new THREE.Mesh(
      new THREE.BoxGeometry(cfg.chassisLength, cfg.chassisHeight, cfg.chassisWidth),
      bodyMat
    );
    chassisMesh.position.y = cfg.groundClearance + cfg.chassisHeight / 2;
    chassisMesh.castShadow = true;
    chassisMesh.receiveShadow = true;
    this.robotGroup.add(chassisMesh);

    // Strip aksen atas + kotak baterai/ESP32
    const topDeck = new THREE.Mesh(
      new THREE.BoxGeometry(cfg.chassisLength * 0.72, 0.024, cfg.chassisWidth * 0.76),
      accentMat
    );
    topDeck.position.set(-0.04, cfg.groundClearance + cfg.chassisHeight + 0.012, 0);
    topDeck.castShadow = true;
    this.robotGroup.add(topDeck);

    // Indikator depan (LED bar cyan)
    const ledBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.022, cfg.chassisWidth * 0.65),
      new THREE.MeshBasicMaterial({ color: '#38bdf8' })
    );
    ledBar.position.set(cfg.chassisLength / 2 + 0.004, cfg.groundClearance + cfg.chassisHeight - 0.02, 0);
    this.robotGroup.add(ledBar);

    // Kamera POV depan (terpasang pada bagian depan body robot)
    const camBracket = new THREE.Mesh(
      new THREE.BoxGeometry(0.036, 0.026, 0.044),
      new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.4, metalness: 0.6 })
    );
    camBracket.position.set(
      cfg.chassisLength / 2 + 0.014,
      cfg.groundClearance + cfg.chassisHeight + 0.013,
      0
    );
    camBracket.castShadow = true;
    this.robotGroup.add(camBracket);

    const camLens = new THREE.Mesh(
      new THREE.CylinderGeometry(0.011, 0.011, 0.014, 14),
      new THREE.MeshStandardMaterial({ color: '#38bdf8', emissive: '#0ea5e9', emissiveIntensity: 0.45 })
    );
    camLens.rotation.z = Math.PI / 2;
    camLens.position.set(
      cfg.chassisLength / 2 + 0.035,
      cfg.groundClearance + cfg.chassisHeight + 0.013,
      0
    );
    this.robotGroup.add(camLens);

    // Tiang Mast Forklift (2 rel vertikal)
    const mastX = cfg.chassisLength / 2 + 0.015;
    for (const zSign of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.43, 0.028), steelMat);
      rail.position.set(mastX, 0.255, zSign * 0.12);
      rail.castShadow = true;
      this.robotGroup.add(rail);
    }
    const mastTopBar = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.025, 0.27), steelMat);
    mastTopBar.position.set(mastX, 0.46, 0);
    this.robotGroup.add(mastTopBar);

    // 4 Roda Mecanum (FL, FR, RL, RR)
    const wheelCoords: Array<{ x: number; z: number; tilt: number }> = [
      { x: cfg.lx, z: -cfg.ly, tilt: 1 },  // FL
      { x: cfg.lx, z: cfg.ly, tilt: -1 },  // FR
      { x: -cfg.lx, z: -cfg.ly, tilt: -1 }, // RL
      { x: -cfg.lx, z: cfg.ly, tilt: 1 },  // RR
    ];

    this.wheelMeshes = [];
    for (const w of wheelCoords) {
      const wheelPivot = this.createMecanumWheelMesh(cfg.wheelRadius, cfg.wheelWidth, w.tilt);
      wheelPivot.position.set(w.x, cfg.wheelRadius, w.z);
      this.robotGroup.add(wheelPivot);
      this.wheelMeshes.push(wheelPivot);
    }

    // 4. Visual Fork Carriage & Blades (di scene root agar match persis dengan forkBody)
    this.forkCarriageGroup = new THREE.Group();
    this.scene.add(this.forkCarriageGroup);

    const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.14, 0.24), bodyMat);
    backrest.position.set(cfg.chassisLength / 2 + 0.028, 0.07, 0);
    backrest.castShadow = true;
    this.forkCarriageGroup.add(backrest);

    const forkMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      roughness: 0.35,
      metalness: 0.85,
    });
    for (const zSign of [-1, 1]) {
      const blade = new THREE.Mesh(
        new THREE.BoxGeometry(cfg.forkBladeLength, cfg.forkBladeThickness, cfg.forkBladeWidth),
        forkMat
      );
      blade.position.set(bladeCenterX, 0, zSign * cfg.forkBladeOffsetZ);
      blade.castShadow = true;
      blade.receiveShadow = true;
      this.forkCarriageGroup.add(blade);

      // Tip kuning safety pada ujung garpu
      const tip = new THREE.Mesh(
        new THREE.BoxGeometry(0.03, cfg.forkBladeThickness + 0.001, cfg.forkBladeWidth + 0.001),
        accentMat
      );
      tip.position.set(
        cfg.chassisLength / 2 + 0.025 + cfg.forkBladeLength - 0.015,
        0,
        zSign * cfg.forkBladeOffsetZ
      );
      this.forkCarriageGroup.add(tip);
    }

    // 5. Visual garis sensor ultrasonik (3 beam)
    this.ultrasonicLines = [];
    for (let i = 0; i < 3; i++) {
      const geom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(1, 0, 0),
      ]);
      const line = new THREE.Line(
        geom,
        new THREE.LineBasicMaterial({ color: '#22d3ee', transparent: true, opacity: 0.45 })
      );
      this.scene.add(line);
      this.ultrasonicLines.push(line);
    }
  }

  private buildOmni3Robot(): void {
    const cfg = this.config as Omni3WDConfig;
    const startX = -2.4;
    const startZ = 0.0;
    const wheelCount = this.kinematics.getWheelCount(); // 3

    // 1. Dynamic Chassis Body (triangle/round shape)
    const chassisDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(startX, 0, startZ)
      .enabledRotations(false, true, false)
      .setLinearDamping(0.3)
      .setAngularDamping(1.5)
      .setCcdEnabled(true);
    this.chassisBody = this.world.createRigidBody(chassisDesc);

    // Collider utama chassis (cylinder approximation)
    const chassisCol = RAPIER.ColliderDesc.cylinder(
      cfg.chassisHeight / 2,
      cfg.chassisRadius
    )
      .setTranslation(0, cfg.groundClearance + cfg.chassisHeight / 2, 0)
      .setMass(cfg.chassisMassKg)
      .setFriction(0.0)
      .setRestitution(0.05)
      .setCollisionGroups(makeCollisionGroups(GROUP_CHASSIS, GROUP_ENV | GROUP_PALLET));
    this.world.createCollider(chassisCol, this.chassisBody);

    // Collider tiang mast di depan (di +X local frame)
    const mastCol = RAPIER.ColliderDesc.cuboid(0.025, 0.21, 0.14)
      .setTranslation(cfg.chassisRadius + 0.015, 0.26, 0)
      .setMass(0.4)
      .setFriction(0.2)
      .setCollisionGroups(makeCollisionGroups(GROUP_CHASSIS, GROUP_ENV | GROUP_PALLET));
    this.world.createCollider(mastCol, this.chassisBody);

    // 2. Kinematic Fork Blades Body
    const forkDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(startX, 0, startZ);
    this.forkBody = this.world.createRigidBody(forkDesc);

    const bladeCenterX = cfg.chassisRadius + 0.025 + cfg.forkBladeLength / 2;
    for (const zSign of [-1, 1]) {
      const bladeCol = RAPIER.ColliderDesc.cuboid(
        cfg.forkBladeLength / 2,
        cfg.forkBladeThickness / 2,
        cfg.forkBladeWidth / 2
      )
        .setTranslation(bladeCenterX, 0, zSign * cfg.forkBladeOffsetZ)
        .setFriction(1.5)
        .setRestitution(0.0)
        .setCollisionGroups(makeCollisionGroups(GROUP_FORKS, GROUP_ENV | GROUP_PALLET));
      this.world.createCollider(bladeCol, this.forkBody);
    }

    // 3. Visual 3D Model Robot
    this.robotGroup = new THREE.Group();
    this.scene.add(this.robotGroup);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.42,
      metalness: 0.55,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: '#f97316',
      roughness: 0.38,
      metalness: 0.35,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: '#94a3b8',
      roughness: 0.32,
      metalness: 0.82,
    });

    // Chassis visual - triangular prism
    const chassisGeometry = new THREE.CylinderGeometry(
      cfg.chassisRadius, cfg.chassisRadius, cfg.chassisHeight, 3
    );
    const chassisMesh = new THREE.Mesh(chassisGeometry, bodyMat);
    chassisMesh.position.y = cfg.groundClearance + cfg.chassisHeight / 2;
    chassisMesh.rotation.y = Math.PI / 6; // Align one flat face forward
    chassisMesh.castShadow = true;
    chassisMesh.receiveShadow = true;
    this.robotGroup.add(chassisMesh);

    // Top deck accent
    const topDeckGeometry = new THREE.CylinderGeometry(
      cfg.chassisRadius * 0.6, cfg.chassisRadius * 0.6, 0.024, 3
    );
    const topDeck = new THREE.Mesh(topDeckGeometry, accentMat);
    topDeck.position.y = cfg.groundClearance + cfg.chassisHeight + 0.012;
    topDeck.rotation.y = Math.PI / 6;
    topDeck.castShadow = true;
    this.robotGroup.add(topDeck);

    // Front LED indicator
    const ledBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.022, cfg.chassisRadius * 0.8),
      new THREE.MeshBasicMaterial({ color: '#38bdf8' })
    );
    ledBar.position.set(cfg.chassisRadius + 0.004, cfg.groundClearance + cfg.chassisHeight - 0.02, 0);
    this.robotGroup.add(ledBar);

    // POV Camera mount
    const camBracket = new THREE.Mesh(
      new THREE.BoxGeometry(0.036, 0.026, 0.044),
      new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.4, metalness: 0.6 })
    );
    camBracket.position.set(
      cfg.chassisRadius + 0.014,
      cfg.groundClearance + cfg.chassisHeight + 0.013,
      0
    );
    camBracket.castShadow = true;
    this.robotGroup.add(camBracket);

    const camLens = new THREE.Mesh(
      new THREE.CylinderGeometry(0.011, 0.011, 0.014, 14),
      new THREE.MeshStandardMaterial({ color: '#38bdf8', emissive: '#0ea5e9', emissiveIntensity: 0.45 })
    );
    camLens.rotation.z = Math.PI / 2;
    camLens.position.set(
      cfg.chassisRadius + 0.035,
      cfg.groundClearance + cfg.chassisHeight + 0.013,
      0
    );
    this.robotGroup.add(camLens);

    // Forklift mast
    const mastX = cfg.chassisRadius + 0.015;
    for (const zSign of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.43, 0.028), steelMat);
      rail.position.set(mastX, 0.255, zSign * 0.12);
      rail.castShadow = true;
      this.robotGroup.add(rail);
    }
    const mastTopBar = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.025, 0.27), steelMat);
    mastTopBar.position.set(mastX, 0.46, 0);
    this.robotGroup.add(mastTopBar);

    // 3 Omni wheels at 120°
    const R = cfg.chassisToWheelDist;
    const wheelCoords: Array<{ x: number; z: number; angle: number }> = [];
    for (let i = 0; i < 3; i++) {
      const angle = cfg.wheelAngleOffset + (i * 2 * Math.PI / 3);
      wheelCoords.push({
        x: R * Math.cos(angle),
        z: R * Math.sin(angle),
        angle: angle
      });
    }

    this.wheelMeshes = [];
    for (let i = 0; i < wheelCount; i++) {
      const w = wheelCoords[i];
      const wheelPivot = this.createOmniWheelMesh(cfg.wheelRadius, cfg.wheelWidth);
      wheelPivot.position.set(w.x, cfg.wheelRadius, w.z);
      // Rotate wheel so it faces outward (tangent to circle)
      wheelPivot.rotation.y = w.angle + Math.PI / 2;
      this.robotGroup.add(wheelPivot);
      this.wheelMeshes.push(wheelPivot);
    }

    // 4. Visual Fork Carriage & Blades
    this.forkCarriageGroup = new THREE.Group();
    this.scene.add(this.forkCarriageGroup);

    const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.14, 0.24), bodyMat);
    backrest.position.set(cfg.chassisRadius + 0.028, 0.07, 0);
    backrest.castShadow = true;
    this.forkCarriageGroup.add(backrest);

    const forkMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      roughness: 0.35,
      metalness: 0.85,
    });
    for (const zSign of [-1, 1]) {
      const blade = new THREE.Mesh(
        new THREE.BoxGeometry(cfg.forkBladeLength, cfg.forkBladeThickness, cfg.forkBladeWidth),
        forkMat
      );
      blade.position.set(bladeCenterX, 0, zSign * cfg.forkBladeOffsetZ);
      blade.castShadow = true;
      blade.receiveShadow = true;
      this.forkCarriageGroup.add(blade);

      const tip = new THREE.Mesh(
        new THREE.BoxGeometry(0.03, cfg.forkBladeThickness + 0.001, cfg.forkBladeWidth + 0.001),
        accentMat
      );
      tip.position.set(
        cfg.chassisRadius + 0.025 + cfg.forkBladeLength - 0.015,
        0,
        zSign * cfg.forkBladeOffsetZ
      );
      this.forkCarriageGroup.add(tip);
    }

    // 5. Ultrasonic sensor lines
    this.ultrasonicLines = [];
    for (let i = 0; i < 3; i++) {
      const geom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(1, 0, 0),
      ]);
      const line = new THREE.Line(
        geom,
        new THREE.LineBasicMaterial({ color: '#22d3ee', transparent: true, opacity: 0.45 })
      );
      this.scene.add(line);
      this.ultrasonicLines.push(line);
    }
  }

  private createOmniWheelMesh(radius: number, width: number): THREE.Group {
    const group = new THREE.Group();

    // Hub
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.72, radius * 0.72, width, 16),
      new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.4, metalness: 0.5 })
    );
    hub.rotation.x = Math.PI / 2;
    hub.castShadow = true;
    group.add(hub);

    // Omni rollers (perpendicular to wheel axis)
    const rollerCount = 12;
    const rollerMat = new THREE.MeshStandardMaterial({
      color: '#111827',
      roughness: 0.9,
      metalness: 0.1,
    });
    for (let i = 0; i < rollerCount; i++) {
      const angle = (i / rollerCount) * Math.PI * 2;
      const roller = new THREE.Mesh(
        new THREE.CylinderGeometry(radius * 0.23, radius * 0.23, width * 0.85, 8),
        rollerMat
      );
      roller.position.set(Math.cos(angle) * (radius * 0.78), Math.sin(angle) * (radius * 0.78), 0);
      roller.rotation.x = Math.PI / 2;
      roller.rotation.z = 0; // Rollers perpendicular to wheel plane
      group.add(roller);
    }

    return group;
  }

  private createMecanumWheelMesh(radius: number, width: number, rollerSign: number): THREE.Group {
    const group = new THREE.Group();

    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.72, radius * 0.72, width, 16),
      new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.4, metalness: 0.5 })
    );
    hub.rotation.x = Math.PI / 2;
    hub.castShadow = true;
    group.add(hub);

    // Roller kecil di sekeliling roda (membentuk pola X 45°)
    const rollerCount = 8;
    const rollerMat = new THREE.MeshStandardMaterial({
      color: '#111827',
      roughness: 0.9,
      metalness: 0.1,
    });
    for (let i = 0; i < rollerCount; i++) {
      const angle = (i / rollerCount) * Math.PI * 2;
      const roller = new THREE.Mesh(
        new THREE.CylinderGeometry(radius * 0.23, radius * 0.23, width * 0.85, 8),
        rollerMat
      );
      roller.position.set(Math.cos(angle) * (radius * 0.78), Math.sin(angle) * (radius * 0.78), 0);
      roller.rotation.x = Math.PI / 2;
      roller.rotation.z = rollerSign * (Math.PI / 4);
      group.add(roller);
    }

    return group;
  }

  private getPalletLayout(count: number): Array<{ id: string; x: number; z: number; color: string }> {
    const colors = [
      '#38bdf8', '#fb923c', '#a78bfa', '#34d399', '#f472b6',
      '#facc15', '#22d3ee', '#f87171', '#a3e635',
    ];
    const cols = count <= 3 ? 1 : 2;
    const rows = Math.ceil(count / cols);
    const colSpacing = 0.7;
    const rowSpacing = rows <= 3 ? 1.15 : Math.min(0.72, 3.3 / rows);
    const startX = cols === 1 ? -0.55 : -0.6 - colSpacing / 2;
    const startZ = -((rows - 1) * rowSpacing) / 2;

    const layout: Array<{ id: string; x: number; z: number; color: string }> = [];
    for (let i = 0; i < count; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      layout.push({
        id: `P${i + 1}`,
        x: startX + col * colSpacing,
        z: startZ + row * rowSpacing,
        color: colors[i % colors.length],
      });
    }
    return layout;
  }

  private spawnPallets(): void {
    const configs = this.getPalletLayout(this.palletCount);

    const woodMat = new THREE.MeshStandardMaterial({
      color: '#b47b44',
      roughness: 0.85,
      metalness: 0.05,
    });

    for (const cfg of configs) {
      const spawnY = 0.002;
      const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(cfg.x, spawnY, cfg.z)
        .setLinearDamping(0.75)
        .setAngularDamping(1.2)
        .setCcdEnabled(true);
      const body = this.world.createRigidBody(bodyDesc);
      const colliders: RAPIER.Collider[] = [];

      // Dimensi palet: panjang X = 0.30, lebar Z = 0.36
      const palletLen = 0.30;
      const palletWid = 0.36;
      const runnerH = 0.046; // Tinggi celah garpu (4.6 cm)
      const runnerW = 0.04;
      const deckH = 0.018;
      const crateSize = { x: 0.22, y: 0.12, z: 0.24 };

      // 3 Runner bawah (membentuk 2 terowongan di Z = ±0.08 untuk garpu)
      for (const rz of [-0.16, 0, 0.16]) {
        const runnerCol = RAPIER.ColliderDesc.cuboid(palletLen / 2, runnerH / 2, runnerW / 2)
          .setTranslation(0, runnerH / 2, rz)
          .setDensity(1.5)
          .setFriction(1.1)
          .setCollisionGroups(
            makeCollisionGroups(GROUP_PALLET, GROUP_ENV | GROUP_CHASSIS | GROUP_FORKS | GROUP_PALLET)
          );
        colliders.push(this.world.createCollider(runnerCol, body));
      }

      // Papan atas palet
      const deckCol = RAPIER.ColliderDesc.cuboid(palletLen / 2, deckH / 2, palletWid / 2)
        .setTranslation(0, runnerH + deckH / 2, 0)
        .setDensity(1.5)
        .setFriction(1.2)
        .setCollisionGroups(
          makeCollisionGroups(GROUP_PALLET, GROUP_ENV | GROUP_CHASSIS | GROUP_FORKS | GROUP_PALLET)
        );
      colliders.push(this.world.createCollider(deckCol, body));

      // Muatan kotak di atas palet
      const crateCol = RAPIER.ColliderDesc.cuboid(crateSize.x / 2, crateSize.y / 2, crateSize.z / 2)
        .setTranslation(0, runnerH + deckH + crateSize.y / 2, 0)
        .setDensity(1.2)
        .setFriction(0.9)
        .setCollisionGroups(
          makeCollisionGroups(GROUP_PALLET, GROUP_ENV | GROUP_CHASSIS | GROUP_FORKS | GROUP_PALLET)
        );
      colliders.push(this.world.createCollider(crateCol, body));

      // Visual 3D Pallet + Cargo
      const group = new THREE.Group();
      for (const rz of [-0.16, 0, 0.16]) {
        const rMesh = new THREE.Mesh(new THREE.BoxGeometry(palletLen, runnerH, runnerW), woodMat);
        rMesh.position.set(0, runnerH / 2, rz);
        rMesh.castShadow = true;
        rMesh.receiveShadow = true;
        group.add(rMesh);
      }

      const dMesh = new THREE.Mesh(new THREE.BoxGeometry(palletLen, deckH, palletWid), woodMat);
      dMesh.position.set(0, runnerH + deckH / 2, 0);
      dMesh.castShadow = true;
      dMesh.receiveShadow = true;
      group.add(dMesh);

      const crateMat = new THREE.MeshStandardMaterial({
        color: cfg.color,
        roughness: 0.45,
        metalness: 0.15,
      });
      const crateMesh = new THREE.Mesh(
        new THREE.BoxGeometry(crateSize.x, crateSize.y, crateSize.z),
        crateMat
      );
      crateMesh.position.set(0, runnerH + deckH + crateSize.y / 2, 0);
      crateMesh.castShadow = true;
      crateMesh.receiveShadow = true;
      group.add(crateMesh);

      this.scene.add(group);
      this.pallets.push({
        id: cfg.id,
        color: cfg.color,
        body,
        colliders,
        mesh: group,
        spawnPos: { x: cfg.x, y: spawnY, z: cfg.z },
        attachedToFork: false,
        localPosition: new THREE.Vector3(),
        relativeRotation: new THREE.Quaternion(),
      });
    }
  }

  private clearPallets(): void {
    for (const pallet of this.pallets) {
      this.scene.remove(pallet.mesh);
      pallet.mesh.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of materials) material.dispose();
        }
      });
      this.world.removeRigidBody(pallet.body);
    }
    this.pallets = [];
  }

  /** Rebuild the pick-up area with the requested number of boxes/pallets (1-9). */
  public setPalletCount(count: number): number {
    const next = Math.max(1, Math.min(9, Math.round(count)));
    if (!this.ready) {
      this.palletCount = next;
      return next;
    }
    this.clearPallets();
    this.palletCount = next;
    this.spawnPallets();
    return next;
  }

  public getPalletCount(): number {
    return this.palletCount;
  }

  public setCommand(cmd: ControlCommand): void {
    this.currentCmd = cmd;
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
  }

  public attachPovContainer(container: HTMLElement | null): void {
    this.povResizeObserver?.disconnect();
    this.povContainer = container;
    if (!container || !this.povRenderer) return;
    const canvas = this.povRenderer.domElement;
    if (canvas.parentElement !== container) {
      container.innerHTML = '';
      container.appendChild(canvas);
    }
    this.povResizeObserver = new ResizeObserver(() => this.resizePovRenderer());
    this.povResizeObserver.observe(container);
    this.resizePovRenderer();
  }

  public setPovEnabled(enabled: boolean): void {
    this.povEnabled = enabled;
  }

  public setArenaLighting(isNight: boolean): void {
    if (!this.scene) return;

    this.scene.background = new THREE.Color(isNight ? '#0c121e' : '#b9d8e8');
    this.scene.fog = new THREE.Fog(isNight ? '#0c121e' : '#b9d8e8', 9, 20);
    this.scene.traverse((object) => {
      if (object instanceof THREE.Light && typeof object.userData.baseIntensity === 'number') {
        object.intensity = object.userData.baseIntensity * (isNight ? 1 : 1.35);
      }
      if (object instanceof THREE.Mesh && object.userData.arenaFloor) {
        const material = object.material as THREE.MeshStandardMaterial;
        material.color.set(isNight ? '#161e2e' : '#cbd5dc');
      }
    });
  }

  

  private resizePovRenderer(): void {
    if (!this.povContainer || !this.povRenderer || !this.povCamera) return;
    const rect = this.povContainer.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    this.povCamera.aspect = width / height;
    this.povCamera.updateProjectionMatrix();
    this.povRenderer.setSize(width, height, false);
    this.povRenderer.domElement.style.width = '100%';
    this.povRenderer.domElement.style.height = '100%';
  }

  public resetArena(): void {
    if (!this.ready) return;

    this.chassisBody.setTranslation({ x: -2.4, y: 0, z: 0 }, true);
    this.chassisBody.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    this.chassisBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.chassisBody.setAngvel({ x: 0, y: 0, z: 0 }, true);

    this.actualVx = 0;
    this.actualVy = 0;
    this.actualOmega = 0;
    this.forkHeight = this.config.forkMinHeight;

    this.forkBody.setNextKinematicTranslation({ x: -2.4, y: this.forkHeight, z: 0 });
    this.forkBody.setNextKinematicRotation({ x: 0, y: 0, z: 0, w: 1 });

    for (const p of this.pallets) {
      p.body.setTranslation(p.spawnPos, true);
      p.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      p.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      p.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
  }

  public getTelemetry(): TelemetryState {
    return this.latestTelemetry;
  }

  public isReady(): boolean {
    return this.ready;
  }

  private approach(current: number, target: number, maxDelta: number): number {
    const diff = target - current;
    if (Math.abs(diff) <= maxDelta) return target;
    return current + Math.sign(diff) * maxDelta;
  }

  private getForkCenterX(): number {
    const cfg = this.config;
    if (this.robotType === 'mecanum4wd') {
      const mCfg = cfg as MecanumConfig;
      return mCfg.chassisLength / 2 + 0.025 + mCfg.forkBladeLength / 2;
    } else {
      const oCfg = cfg as Omni3WDConfig;
      return oCfg.chassisRadius + 0.025 + oCfg.forkBladeLength / 2;
    }
  }

  private getUltrasonicSensorOrigin(): { x: number; y: number; z: number } {
    const cfg = this.config;
    if (this.robotType === 'mecanum4wd') {
      const mCfg = cfg as MecanumConfig;
      return { x: mCfg.chassisLength / 2 + 0.03, y: 0.11, z: 0 };
    } else {
      const oCfg = cfg as Omni3WDConfig;
      return { x: oCfg.chassisRadius + 0.03, y: 0.11, z: 0 };
    }
  }

  private loop = (): void => {
    if (this.disposed) return;

    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTimeMs) / 1000));
    this.lastTimeMs = now;

    if (this.ready) {
      this.stepSimulation(dt);
      this.syncVisuals(dt);
      this.updateCamera(dt);
      this.renderer.render(this.scene, this.camera);
      this.updatePovCamera();
      if (this.povEnabled && this.povContainer && this.povRenderer) {
        this.povRenderer.render(this.scene, this.povCamera);
      }
    }

    this.rafId = requestAnimationFrame(this.loop);
  };

  private stepSimulation(dt: number): void {
    const cfg = this.config;
    const cmd = this.currentCmd;

    const targetVx = cmd.estop ? 0 : Math.max(-cfg.maxVx, Math.min(cfg.maxVx, cmd.vx));
    const targetVy = cmd.estop ? 0 : Math.max(-cfg.maxVy, Math.min(cfg.maxVy, cmd.vy));
    const targetOmega = cmd.estop ? 0 : Math.max(-cfg.maxOmega, Math.min(cfg.maxOmega, cmd.omega));

    // Acceleration / Slew-rate limiter
    this.actualVx = this.approach(this.actualVx, targetVx, cfg.linearAccel * dt);
    this.actualVy = this.approach(this.actualVy, targetVy, cfg.linearAccel * dt);
    this.actualOmega = this.approach(this.actualOmega, targetOmega, cfg.angularAccel * dt);

    // Update kecepatan chassis dalam world frame
    const rot = this.chassisBody.rotation();
    const chassisQuat = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w);

    // Local frame: +X maju, -Z kiri
    const worldVelVec = new THREE.Vector3(this.actualVx, 0, -this.actualVy).applyQuaternion(
      chassisQuat
    );

    const curLin = this.chassisBody.linvel();
    this.chassisBody.setLinvel({ x: worldVelVec.x, y: curLin.y, z: worldVelVec.z }, true);
    this.chassisBody.setAngvel({ x: 0, y: this.actualOmega, z: 0 }, true);

    // Update aktuator Forklift (kecepatan manual atau preset target)
    let forkDelta = 0;
    if (!cmd.estop) {
      if (Math.abs(cmd.forkVel) > 0.01) {
        forkDelta = Math.max(-1, Math.min(1, cmd.forkVel)) * cfg.forkSpeed * dt;
      } else if (typeof cmd.forkTargetHeight === 'number') {
        const diff = cmd.forkTargetHeight - this.forkHeight;
        if (Math.abs(diff) > 0.002) {
          forkDelta = Math.sign(diff) * Math.min(Math.abs(diff), cfg.forkSpeed * dt);
        }
      }
      this.forkHeight = Math.max(
        cfg.forkMinHeight,
        Math.min(cfg.forkMaxHeight, this.forkHeight + forkDelta)
      );
    }

    // Sinkronisasi body garpu kinematik ke chassis + forkHeight
    const pos = this.chassisBody.translation();
    this.forkBody.setNextKinematicTranslation({
      x: pos.x,
      y: pos.y + this.forkHeight,
      z: pos.z,
    });
    this.forkBody.setNextKinematicRotation(rot);

    // Attach pallets resting on the raised forks and carry them with the chassis.
    const chassisPosition = this.chassisBody.translation();
    const chassisRotation = this.chassisBody.rotation();
    const chassisQuatForPallets = new THREE.Quaternion(
      chassisRotation.x, chassisRotation.y, chassisRotation.z, chassisRotation.w
    );
    const chassisPosVec = new THREE.Vector3(chassisPosition.x, chassisPosition.y, chassisPosition.z);
    const forkCenterX = this.getForkCenterX();

    for (const pallet of this.pallets) {
      if (!pallet.attachedToFork && this.forkHeight > cfg.forkMinHeight + 0.025) {
        const palletPos = pallet.body.translation();
        const relative = new THREE.Vector3(palletPos.x, palletPos.y, palletPos.z)
          .sub(chassisPosVec).applyQuaternion(chassisQuatForPallets.clone().invert());
        const forkTop = this.forkHeight + cfg.forkBladeThickness / 2;
        const centeredBetweenTines = Math.abs(relative.z) < 0.1;
        if (
          relative.x >= forkCenterX - cfg.forkBladeLength / 2 - 0.06 &&
          relative.x <= forkCenterX + cfg.forkBladeLength / 2 + 0.06 &&
          centeredBetweenTines && Math.abs(palletPos.y - forkTop) < 0.055
        ) {
          pallet.localPosition.copy(relative);
          // Store the vertical clearance relative to the fork, not the chassis,
          // so the pallet rises and lowers with the carriage.
          pallet.localPosition.y = palletPos.y - chassisPosition.y - this.forkHeight;
          const palletRotation = pallet.body.rotation();
          pallet.relativeRotation.copy(chassisQuatForPallets).invert().multiply(
            new THREE.Quaternion(palletRotation.x, palletRotation.y, palletRotation.z, palletRotation.w)
          );
          pallet.attachedToFork = true;
          pallet.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
          for (const collider of pallet.colliders) {
            collider.setCollisionGroups(makeCollisionGroups(GROUP_PALLET, GROUP_ENV));
          }
          pallet.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
          pallet.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        }
      }

      if (pallet.attachedToFork) {
        const local = pallet.localPosition.clone().applyQuaternion(chassisQuatForPallets);
        const worldPosition = chassisPosVec.clone().add(local);
        worldPosition.y += this.forkHeight;
        const worldRotation = chassisQuatForPallets.clone().multiply(pallet.relativeRotation);
        pallet.body.setNextKinematicTranslation({ x: worldPosition.x, y: worldPosition.y, z: worldPosition.z });
        pallet.body.setNextKinematicRotation({ x: worldRotation.x, y: worldRotation.y, z: worldRotation.z, w: worldRotation.w });

        // Check for a landing surface below the pallet (floor/rack) with a downward ray.
        const palletPos = pallet.body.translation();
        const downRay = new RAPIER.Ray(
          { x: palletPos.x, y: palletPos.y, z: palletPos.z },
          { x: 0, y: -1, z: 0 }
        );
        const surfaceFilter = makeCollisionGroups(0xffff, GROUP_ENV);
        const surfaceHit = this.world.castRay(
          downRay,
          0.6,
          true,
          undefined,
          surfaceFilter,
          undefined,
          pallet.body
        );

        const loweringOntoSurface =
          forkDelta < -0.0001 && surfaceHit !== null && surfaceHit.timeOfImpact < 0.03;
        const atFloorLevel =
          this.forkHeight <= cfg.forkMinHeight + 0.008 && palletPos.y <= 0.012;

        if (loweringOntoSurface || atFloorLevel) {
          pallet.attachedToFork = false;
          for (const collider of pallet.colliders) {
            collider.setCollisionGroups(
              makeCollisionGroups(GROUP_PALLET, GROUP_ENV | GROUP_CHASSIS | GROUP_FORKS | GROUP_PALLET)
            );
          }
          pallet.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
          pallet.body.setLinvel({ x: worldVelVec.x, y: 0, z: worldVelVec.z }, true);
          pallet.body.setAngvel({ x: 0, y: this.actualOmega, z: 0 }, true);
        }
      }
    }

    // Step Rapier3D physics
    this.world.timestep = dt;
    this.world.step();

    // Hitung telemetry & ultrasonic raycast
    this.computeTelemetry();
  }

  private computeTelemetry(): void {
    const pos = this.chassisBody.translation();
    const rot = this.chassisBody.rotation();
    const quat = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w);
    const euler = new THREE.Euler().setFromQuaternion(quat, 'YXZ');
    const yaw = euler.y;

    const ik = this.kinematics.computeIK(this.actualVx, this.actualVy, this.actualOmega, this.config);

    // 3 Ultrasonic raycasts di bagian depan chassis (-35°, 0°, +35°)
    const beamAngles = [0.610865, 0, -0.610865]; // kiri(+yaw), tengah, kanan(-yaw)
    const sensorLocalOrigin = this.getUltrasonicSensorOrigin();
    const sensorWorldOrigin = new THREE.Vector3(sensorLocalOrigin.x, sensorLocalOrigin.y, sensorLocalOrigin.z)
      .applyQuaternion(quat)
      .add(new THREE.Vector3(pos.x, pos.y, pos.z));

    const rayFilterGroups = makeCollisionGroups(0xffff, GROUP_ENV | GROUP_PALLET);
    const ultrasonicM: [number, number, number] = [3.5, 3.5, 3.5];

    for (let i = 0; i < 3; i++) {
      const localDir = new THREE.Vector3(
        Math.cos(beamAngles[i]),
        0,
        -Math.sin(beamAngles[i])
      ).applyQuaternion(quat);

      const ray = new RAPIER.Ray(
        { x: sensorWorldOrigin.x, y: sensorWorldOrigin.y, z: sensorWorldOrigin.z },
        { x: localDir.x, y: localDir.y, z: localDir.z }
      );
      const hit = this.world.castRay(
        ray,
        3.5,
        true,
        undefined,
        rayFilterGroups,
        undefined,
        this.chassisBody
      );
      const dist = hit ? Math.max(0.02, hit.timeOfImpact) : 3.5;
      ultrasonicM[i] = Number(dist.toFixed(2));

      // Update visual ray line
      const endPt = sensorWorldOrigin.clone().addScaledVector(localDir, dist);
      const line = this.ultrasonicLines[i];
      if (line) {
        const attr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
        attr.setXYZ(0, sensorWorldOrigin.x, sensorWorldOrigin.y, sensorWorldOrigin.z);
        attr.setXYZ(1, endPt.x, endPt.y, endPt.z);
        attr.needsUpdate = true;
        const mat = line.material as THREE.LineBasicMaterial;
        mat.color.set(dist < 0.35 ? '#ef4444' : dist < 0.8 ? '#f59e0b' : '#22d3ee');
      }
    }

    // Evaluasi status palet & skor pengantaran
    const forkCenterWorld = new THREE.Vector3(
      this.getForkCenterX(),
      0,
      0
    )
      .applyQuaternion(quat)
      .add(new THREE.Vector3(pos.x, pos.y, pos.z));

    let forkLoaded = false;
    let deliveredCount = 0;
    const palletStates: PalletTelemetry[] = [];

    for (const p of this.pallets) {
      const pt = p.body.translation();
      const pr = p.body.rotation();
      const pEuler = new THREE.Euler().setFromQuaternion(
        new THREE.Quaternion(pr.x, pr.y, pr.z, pr.w),
        'YXZ'
      );

      // Cek apakah terangkat di atas garpu
      const dxFork = pt.x - forkCenterWorld.x;
      const dzFork = pt.z - forkCenterWorld.z;
      if (Math.hypot(dxFork, dzFork) < 0.25 && pt.y > 0.04 && this.forkHeight > 0.045) {
        forkLoaded = true;
      }

      // Drop-Off Zone (X: 1.85..3.25, Z: -1.95..-0.25) atau Elevated Rack (X: 2.25..2.95, Z: 0.70..1.70, Y >= 0.19)
      const inDropZone = pt.x >= 1.85 && pt.x <= 3.25 && pt.z >= -1.95 && pt.z <= -0.25 && pt.y < 0.08;
      const onRack = pt.x >= 2.25 && pt.x <= 2.95 && pt.z >= 0.7 && pt.z <= 1.7 && pt.y >= 0.19;
      const delivered = inDropZone || onRack;
      if (delivered) deliveredCount += 1;

      palletStates.push({
        id: p.id,
        x: pt.x,
        y: -pt.z, // Robotics Y (+kiri)
        yaw: pEuler.y,
        height: pt.y,
        color: p.color,
        delivered,
      });
    }

    const txPreview = JSON.stringify({
      type: 'cmd',
      vx: Number((this.currentCmd.estop ? 0 : this.currentCmd.vx).toFixed(2)),
      vy: Number((this.currentCmd.estop ? 0 : this.currentCmd.vy).toFixed(2)),
      omega: Number((this.currentCmd.estop ? 0 : this.currentCmd.omega).toFixed(2)),
      fork_vel: Number((this.currentCmd.estop ? 0 : this.currentCmd.forkVel).toFixed(2)),
      estop: this.currentCmd.estop,
      robot_type: this.robotType,
    });

    this.latestTelemetry = {
      robotType: this.robotType,
      pose: {
        x: pos.x,
        y: -pos.z,
        yaw,
      },
      velocity: {
        vx: this.actualVx,
        vy: this.actualVy,
        omega: this.actualOmega,
      },
      wheelsRpm: ik.wheelRpm,
      wheelsPwm: ik.pwmPercent,
      forkHeightM: this.forkHeight,
      limitTop: this.forkHeight >= this.config.forkMaxHeight - 0.002,
      limitBottom: this.forkHeight <= this.config.forkMinHeight + 0.002,
      ultrasonicM,
      batteryV: 12.4,
      forkLoaded,
      pallets: palletStates,
      deliveredCount,
      totalPallets: this.pallets.length,
      lastTxJson: txPreview,
      lastRxJson: '',
    };
  }

  private syncVisuals(dt: number): void {
    const pos = this.chassisBody.translation();
    const rot = this.chassisBody.rotation();

    this.robotGroup.position.set(pos.x, pos.y, pos.z);
    this.robotGroup.quaternion.set(rot.x, rot.y, rot.z, rot.w);

    const fPos = this.forkBody.translation();
    const fRot = this.forkBody.rotation();
    this.forkCarriageGroup.position.set(fPos.x, fPos.y, fPos.z);
    this.forkCarriageGroup.quaternion.set(fRot.x, fRot.y, fRot.z, fRot.w);

    // Putar masing-masing roda sesuai kecepatan IK
    const ik = this.kinematics.computeIK(this.actualVx, this.actualVy, this.actualOmega, this.config);
    const omegas = this.kinematics.getWheelRadPerSecArray(ik.wheelRadPerSec);
    for (let i = 0; i < this.wheelMeshes.length; i++) {
      this.wheelAngles[i] -= omegas[i] * dt;
      if (this.wheelMeshes[i]) {
        this.wheelMeshes[i].rotation.z = this.wheelAngles[i];
      }
    }

    // Sinkronkan palet
    for (const p of this.pallets) {
      const pt = p.body.translation();
      const pr = p.body.rotation();
      p.mesh.position.set(pt.x, pt.y, pt.z);
      p.mesh.quaternion.set(pr.x, pr.y, pr.z, pr.w);
    }
  }

  private updateCamera(dt: number): void {
    const pos = this.chassisBody.translation();
    const rot = this.chassisBody.rotation();
    const quat = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w);
    const robotPos = new THREE.Vector3(pos.x, pos.y, pos.z);

    if (this.cameraMode === 'chase') {
      const desiredOffset = new THREE.Vector3(-1.85, 1.35, 0.75).applyQuaternion(quat);
      const desiredPos = robotPos.clone().add(desiredOffset);
      const lookTarget = robotPos.clone().add(new THREE.Vector3(0.45, 0.2, 0).applyQuaternion(quat));

      const lerpAlpha = 1 - Math.exp(-5.5 * dt);
      this.camera.position.lerp(desiredPos, lerpAlpha);
      this.controls.target.lerp(lookTarget, lerpAlpha);
    } else if (this.cameraMode === 'fork') {
      const desiredOffset = new THREE.Vector3(-0.35, 0.68, 0.55).applyQuaternion(quat);
      const desiredPos = robotPos.clone().add(desiredOffset);
      const lookTarget = robotPos
        .clone()
        .add(new THREE.Vector3(0.55, this.forkHeight + 0.05, 0).applyQuaternion(quat));

      const lerpAlpha = 1 - Math.exp(-8 * dt);
      this.camera.position.lerp(desiredPos, lerpAlpha);
      this.controls.target.lerp(lookTarget, lerpAlpha);
    }

    this.controls.update();
  }

  private updatePovCamera(): void {
    if (!this.povCamera || !this.chassisBody) return;
    const pos = this.chassisBody.translation();
    const rot = this.chassisBody.rotation();
    const quat = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w);

    // Heading from the actual physics rotation, flattened so the lens stays level.
    const forwardFlat = new THREE.Vector3(1, 0, 0).applyQuaternion(quat);
    forwardFlat.y = 0;
    forwardFlat.normalize();

    // Forklift operator POV: mount the virtual camera at the front of the chassis,
    // just above the fork carriage, so the rear body is behind the camera and out of view.
    const cfg = this.config;
    let cameraOffsetFront: number;
    let cameraHeight: number;
    if (this.robotType === 'mecanum4wd') {
      const mCfg = cfg as MecanumConfig;
      cameraOffsetFront = mCfg.chassisLength / 2 + 0.08;
      cameraHeight = mCfg.groundClearance + mCfg.chassisHeight * 0.72;
    } else {
      const oCfg = cfg as Omni3WDConfig;
      cameraOffsetFront = oCfg.chassisRadius + 0.08;
      cameraHeight = oCfg.groundClearance + oCfg.chassisHeight * 0.72;
    }
    const worldPosition = new THREE.Vector3(pos.x, pos.y, pos.z)
      .addScaledVector(forwardFlat, cameraOffsetFront)
      .add(new THREE.Vector3(0, cameraHeight, 0));

    // Look forward with a mild downward angle: keep the forks visible at the bottom
    // of the image while showing the path immediately ahead of the robot.
    const lookTarget = new THREE.Vector3(pos.x, pos.y, pos.z)
      .addScaledVector(forwardFlat, cameraOffsetFront + 1.8)
      .add(new THREE.Vector3(0, cameraHeight - 0.28, 0));

    this.povCamera.position.copy(worldPosition);
    this.povCamera.up.set(0, 1, 0);
    this.povCamera.lookAt(lookTarget);
    this.povCamera.updateMatrixWorld();
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    this.povResizeObserver?.disconnect();
    this.controls?.dispose();
    this.renderer?.dispose();
    this.povRenderer?.dispose();
    if (this.renderer?.domElement && this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
