import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Cinema3DQuality, Cinema3DTheme } from '../types/cinema3d.ts';
import {
  HALL_BOUNDS,
  SCREEN_CENTER_X,
  SCREEN_CENTER_Y,
  SCREEN_CENTER_Z,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
  getAllSeatTransforms,
  getRowPlatforms,
} from './layout.ts';

export interface BuiltCinemaRoom {
  root: THREE.Group;
  screenMesh: THREE.Mesh;
  screenBackingMat: THREE.MeshStandardMaterial;
  screenBounceLight: THREE.PointLight;
  seatHitBoxes: THREE.Mesh[];
  seatHighlightRing: THREE.Mesh;
  setSeatHighlight: (seatIndex: number | null) => void;
  setVideoTexture: (tex: THREE.Texture | null, videoAspect?: number) => void;
  updateAmbient: (elapsed: number, dt: number, quality: Cinema3DQuality) => void;
  dispose: () => void;
}

function createStandbyScreenTexture(theme: Cinema3DTheme): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 576;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 1024, 576);
  if (theme === 'newyear') {
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.5, '#1b2640');
    grad.addColorStop(1, '#2d1629');
  } else {
    grad.addColorStop(0, '#050814');
    grad.addColorStop(0.5, '#0f173a');
    grad.addColorStop(1, '#1e1038');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 576);

  // Subtle decorative border
  ctx.strokeStyle = theme === 'newyear' ? 'rgba(251, 191, 36, 0.35)' : 'rgba(56, 189, 248, 0.35)';
  ctx.lineWidth = 4;
  ctx.strokeRect(28, 28, 968, 520);

  // Soft stars / bokeh dots
  for (let i = 0; i < 42; i++) {
    const px = ((i * 239) % 940) + 42;
    const py = ((i * 173) % 490) + 42;
    const r = 1.5 + (i % 3) * 1.4;
    ctx.fillStyle =
      theme === 'newyear'
        ? i % 3 === 0
          ? 'rgba(251, 191, 36, 0.25)'
          : 'rgba(255, 255, 255, 0.2)'
        : i % 2 === 0
        ? 'rgba(56, 189, 248, 0.28)'
        : 'rgba(196, 181, 253, 0.22)';
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 58px system-ui, -apple-system, sans-serif';
  ctx.fillText('SyncWatch 3D Кинозал', 512, 248);

  ctx.fillStyle = theme === 'newyear' ? '#fde68a' : '#7dd3fc';
  ctx.font = '500 28px system-ui, -apple-system, sans-serif';
  ctx.fillText('Выберите локальный видеофайл в плейлисте', 512, 318);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
  ctx.font = '400 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    theme === 'newyear'
      ? 'Новогодняя сцена • 50 мест • Взаимодействия через чат'
      : 'Космическая обсерватория • 50 мест • Взаимодействия через чат',
    512,
    370
  );

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWoodCarpetTexture(theme: Cinema3DTheme): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  if (theme === 'newyear') {
    ctx.fillStyle = '#2c171b';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    for (let y = 0; y < 256; y += 8) {
      ctx.fillRect(0, y, 256, 2);
    }
    ctx.strokeStyle = 'rgba(217, 119, 6, 0.14)';
    ctx.lineWidth = 2;
    for (let i = -256; i < 512; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 256, 256);
      ctx.stroke();
    }
  } else {
    ctx.fillStyle = '#0e1326';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 256; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 256);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(256, i);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  return tex;
}

function createStarSpriteTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.7)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPlanetTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#312e81');
  grad.addColorStop(0.25, '#6366f1');
  grad.addColorStop(0.45, '#38bdf8');
  grad.addColorStop(0.65, '#4f46e5');
  grad.addColorStop(0.85, '#c084fc');
  grad.addColorStop(1, '#1e1b4b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  for (let i = 0; i < 14; i++) {
    const y = (i * 19 + 8) % 256;
    ctx.fillRect(0, y, 512, 4 + (i % 4) * 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildCinemaRoom(
  theme: Cinema3DTheme,
  maxAnisotropy: number,
  castShadows: boolean
): BuiltCinemaRoom {
  const root = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    t.anisotropy = Math.min(4, maxAnisotropy);
    texs.push(t);
    return t;
  };

  const isNewYear = theme === 'newyear';

  // --- Color-temperature lighting rig (warm key + cool hemi + screen bounce) ---
  const hemiLight = new THREE.HemisphereLight(
    isNewYear ? '#9ec5fe' : '#67e8f9',
    isNewYear ? '#4c1d24' : '#1e1b4b',
    isNewYear ? 0.62 : 0.56
  );
  hemiLight.position.set(0, 12, 0);
  root.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(
    isNewYear ? '#ffdfb3' : '#bae6fd',
    isNewYear ? 1.05 : 0.9
  );
  keyLight.position.set(4, 11, 8);
  keyLight.castShadow = castShadows;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 36;
  keyLight.shadow.camera.left = -12;
  keyLight.shadow.camera.right = 12;
  keyLight.shadow.camera.top = 12;
  keyLight.shadow.camera.bottom = -12;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.02;
  root.add(keyLight);

  const rimLight = new THREE.DirectionalLight(
    isNewYear ? '#f59e0b' : '#a855f7',
    0.45
  );
  rimLight.position.set(-7, 6, -8);
  root.add(rimLight);

  // Subtle screen bounce light shining onto the audience
  const screenBounceLight = new THREE.PointLight(
    isNewYear ? '#fde68a' : '#38bdf8',
    2.2,
    24,
    1.5
  );
  screenBounceLight.position.set(0, SCREEN_CENTER_Y, SCREEN_CENTER_Z + 2.6);
  root.add(screenBounceLight);

  // --- Shared Floor / Walls Materials ---
  const floorTex = trackTex(createWoodCarpetTexture(theme));
  const floorMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: isNewYear ? 0.9 : 0.55,
      metalness: isNewYear ? 0.02 : 0.25,
    })
  );
  const wallMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isNewYear ? '#2f1f1b' : '#11162a',
      roughness: isNewYear ? 0.85 : 0.42,
      metalness: isNewYear ? 0.06 : 0.55,
    })
  );
  const trimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isNewYear ? '#78350f' : '#1e293b',
      roughness: isNewYear ? 0.52 : 0.28,
      metalness: isNewYear ? 0.22 : 0.72,
    })
  );
  const accentStripMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isNewYear ? '#fbbf24' : '#38bdf8',
      emissive: isNewYear ? '#f59e0b' : '#0284c7',
      emissiveIntensity: 1.25,
      roughness: 0.3,
    })
  );

  // --- Base Floor & Amphitheater Steps ---
  const baseFloor = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(HALL_BOUNDS.width, 0.3, HALL_BOUNDS.depth)),
    floorMat
  );
  baseFloor.position.set(0, -0.15, (HALL_BOUNDS.backZ + HALL_BOUNDS.frontZ) / 2);
  baseFloor.receiveShadow = true;
  root.add(baseFloor);

  for (const plat of getRowPlatforms()) {
    const stepH = plat.floorY + 0.02;
    const stepMesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(plat.width, stepH, plat.depth)),
      floorMat
    );
    stepMesh.position.set(0, plat.floorY - stepH / 2, plat.zStart + plat.depth / 2);
    stepMesh.receiveShadow = true;
    root.add(stepMesh);

    // Glowing front step edge LED strips flanking the center aisle
    const stripGeo = trackGeo(new THREE.BoxGeometry(6.6, 0.04, 0.04));
    const stripL = new THREE.Mesh(stripGeo, accentStripMat);
    stripL.position.set(-4.35, plat.floorY + 0.025, plat.zStart + 0.02);
    const stripR = new THREE.Mesh(stripGeo, accentStripMat);
    stripR.position.set(4.35, plat.floorY + 0.025, plat.zStart + 0.02);
    root.add(stripL, stripR);
  }

  // Central aisle runner carpet / glowing runway
  const runnerMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isNewYear ? '#7f1d1d' : '#1e1b4b',
      roughness: isNewYear ? 0.92 : 0.45,
      metalness: isNewYear ? 0.02 : 0.3,
    })
  );
  const runner = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.1, 0.02, 7.6)),
    runnerMat
  );
  runner.position.set(0, 0.015, -6.2);
  runner.receiveShadow = true;
  root.add(runner);

  // --- Walls & Ceiling ---
  // Back wall
  const backWall = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(HALL_BOUNDS.width, HALL_BOUNDS.height, 0.4)),
    wallMat
  );
  backWall.position.set(0, HALL_BOUNDS.height / 2, HALL_BOUNDS.backZ);
  root.add(backWall);

  // Side walls with acoustic / futuristic ribs
  const sideWallGeo = trackGeo(new THREE.BoxGeometry(0.4, HALL_BOUNDS.height, HALL_BOUNDS.depth));
  const leftWall = new THREE.Mesh(sideWallGeo, wallMat);
  leftWall.position.set(-HALL_BOUNDS.width / 2, HALL_BOUNDS.height / 2, (HALL_BOUNDS.backZ + HALL_BOUNDS.frontZ) / 2);
  const rightWall = new THREE.Mesh(sideWallGeo, wallMat);
  rightWall.position.set(HALL_BOUNDS.width / 2, HALL_BOUNDS.height / 2, (HALL_BOUNDS.backZ + HALL_BOUNDS.frontZ) / 2);
  root.add(leftWall, rightWall);

  const ribGeo = trackGeo(new THREE.BoxGeometry(0.28, HALL_BOUNDS.height, 0.36));
  for (let i = 0; i < 6; i++) {
    const rz = -8.4 + i * 3.4;
    const ribL = new THREE.Mesh(ribGeo, trimMat);
    ribL.position.set(-HALL_BOUNDS.width / 2 + 0.3, HALL_BOUNDS.height / 2, rz);
    const ribR = new THREE.Mesh(ribGeo, trimMat);
    ribR.position.set(HALL_BOUNDS.width / 2 - 0.3, HALL_BOUNDS.height / 2, rz);
    root.add(ribL, ribR);
  }

  // Ceiling (New Year closed cozy wooden roof; Space partially open observation ribs so stars shine!)
  if (isNewYear) {
    const ceiling = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(HALL_BOUNDS.width, 0.35, HALL_BOUNDS.depth)),
      wallMat
    );
    ceiling.position.set(0, HALL_BOUNDS.height, (HALL_BOUNDS.backZ + HALL_BOUNDS.frontZ) / 2);
    root.add(ceiling);
  } else {
    // Sleek overhead arch beams framing the cosmic starfield sky
    const beamGeo = trackGeo(new THREE.BoxGeometry(HALL_BOUNDS.width, 0.32, 0.48));
    for (let i = 0; i < 5; i++) {
      const beam = new THREE.Mesh(beamGeo, trimMat);
      beam.position.set(0, HALL_BOUNDS.height - 0.1, -8 + i * 4.2);
      root.add(beam);
    }
  }

  // Front wall (New Year full cozy wood wall; Space side frames leaving cosmic vista behind screen!)
  if (isNewYear) {
    const frontWall = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(HALL_BOUNDS.width, HALL_BOUNDS.height, 0.4)),
      wallMat
    );
    frontWall.position.set(0, HALL_BOUNDS.height / 2, HALL_BOUNDS.frontZ);
    root.add(frontWall);
  } else {
    // Space window ledge below screen
    const ledge = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(HALL_BOUNDS.width, 1.0, 0.8)),
      trimMat
    );
    ledge.position.set(0, 0.4, HALL_BOUNDS.frontZ + 0.5);
    root.add(ledge);
  }

  // Cinema stage platform directly under screen
  const stage = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(15.6, 0.55, 2.2)),
    trimMat
  );
  stage.position.set(0, 0.25, SCREEN_CENTER_Z + 0.3);
  stage.receiveShadow = true;
  root.add(stage);

  // --- Fixed Large Cinema Screen ---
  const frameOuterMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isNewYear ? '#1a1110' : '#0f172a',
      roughness: 0.34,
      metalness: 0.65,
    })
  );
  const screenBackingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#030508',
      roughness: 0.85,
      metalness: 0.1,
    })
  );

  // Thick cinema frame housing
  const frameBack = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(SCREEN_WIDTH + 0.72, SCREEN_HEIGHT + 0.72, 0.32)),
    frameOuterMat
  );
  frameBack.position.set(SCREEN_CENTER_X, SCREEN_CENTER_Y, SCREEN_CENTER_Z - 0.18);
  root.add(frameBack);

  // Subtle glowing accent perimeter border
  const borderMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isNewYear ? '#f59e0b' : '#38bdf8',
      emissive: isNewYear ? '#d97706' : '#0284c7',
      emissiveIntensity: 0.85,
      roughness: 0.3,
    })
  );
  const barH = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(SCREEN_WIDTH + 0.78, 0.08, 0.08)),
    borderMat
  );
  barH.position.set(0, SCREEN_CENTER_Y + SCREEN_HEIGHT / 2 + 0.34, SCREEN_CENTER_Z + 0.02);
  const barB = barH.clone();
  barB.position.y = SCREEN_CENTER_Y - SCREEN_HEIGHT / 2 - 0.34;
  root.add(barH, barB);

  // Black matte inner backing plate (handles vertical 9:16 letterboxing cleanly!)
  const backingPlane = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(SCREEN_WIDTH, SCREEN_HEIGHT)),
    screenBackingMat
  );
  backingPlane.position.set(SCREEN_CENTER_X, SCREEN_CENTER_Y, SCREEN_CENTER_Z);
  root.add(backingPlane);

  // Active screen display surface
  const standbyTex = trackTex(createStandbyScreenTexture(theme));
  const screenMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: standbyTex,
      toneMapped: false,
    })
  );
  const screenMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(SCREEN_WIDTH, SCREEN_HEIGHT)),
    screenMat
  );
  screenMesh.position.set(SCREEN_CENTER_X, SCREEN_CENTER_Y, SCREEN_CENTER_Z + 0.02);
  root.add(screenMesh);

  // --- 50 Composite Cinema Seats (Instanced geometry for ultra-low draw calls!) ---
  const seats = getAllSeatTransforms();
  const seatCount = seats.length;

  const velvetMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isNewYear ? '#991b1b' : '#1e3a8a',
      roughness: isNewYear ? 0.88 : 0.62,
      metalness: isNewYear ? 0.04 : 0.16,
    })
  );
  const seatFrameMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isNewYear ? '#27201e' : '#0f172a',
      roughness: 0.38,
      metalness: 0.68,
    })
  );

  const cushionGeo = trackGeo(new RoundedBoxGeometry(0.84, 0.16, 0.72, 2, 0.05));
  const backGeo = trackGeo(new RoundedBoxGeometry(0.84, 0.84, 0.17, 2, 0.05));
  const pedGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.2, 0.42, 8));
  const armGeo = trackGeo(new RoundedBoxGeometry(0.1, 0.1, 0.62, 2, 0.03));

  const cushionInst = new THREE.InstancedMesh(cushionGeo, velvetMat, seatCount);
  const backInst = new THREE.InstancedMesh(backGeo, velvetMat, seatCount);
  const pedInst = new THREE.InstancedMesh(pedGeo, seatFrameMat, seatCount);
  const armInst = new THREE.InstancedMesh(armGeo, seatFrameMat, seatCount * 2);

  cushionInst.receiveShadow = castShadows;
  backInst.castShadow = castShadows;
  backInst.receiveShadow = castShadows;

  const seatHitBoxes: THREE.Mesh[] = [];
  const hitGeo = trackGeo(new THREE.BoxGeometry(0.95, 1.15, 0.92));
  const hitMat = trackMat(new THREE.MeshBasicMaterial({ visible: false }));

  const dummy = new THREE.Object3D();
  const seatRoot = new THREE.Object3D();
  const childOffset = new THREE.Vector3();
  const mat4 = new THREE.Matrix4();

  const applyLocalPart = (inst: THREE.InstancedMesh, index: number, lx: number, ly: number, lz: number, rx = 0) => {
    childOffset.set(lx, ly, lz);
    dummy.position.copy(childOffset);
    dummy.rotation.set(rx, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    mat4.multiplyMatrices(seatRoot.matrixWorld, dummy.matrix);
    inst.setMatrixAt(index, mat4);
  };

  seats.forEach((s, i) => {
    seatRoot.position.set(s.x, s.floorY, s.z);
    seatRoot.rotation.set(0, s.rotationY, 0);
    seatRoot.updateMatrixWorld(true);

    applyLocalPart(pedInst, i, 0, 0.2, 0.05);
    applyLocalPart(cushionInst, i, 0, 0.4, 0.0);
    applyLocalPart(backInst, i, 0, 0.84, 0.34, 0.12);
    applyLocalPart(armInst, i * 2, -0.45, 0.62, 0.04);
    applyLocalPart(armInst, i * 2 + 1, 0.45, 0.62, 0.04);

    // Subtle per-seat tint variation for visual warmth
    const tint = new THREE.Color(isNewYear ? '#991b1b' : '#1e3a8a').offsetHSL(
      0,
      0,
      ((i % 5) - 2) * 0.015
    );
    cushionInst.setColorAt(i, tint);
    backInst.setColorAt(i, tint);

    const hit = new THREE.Mesh(hitGeo, hitMat);
    hit.position.set(s.x, s.floorY + 0.56, s.z);
    hit.rotation.y = s.rotationY;
    hit.userData.seatIndex = s.seatIndex;
    hit.layers.set(1);
    root.add(hit);
    seatHitBoxes.push(hit);
  });

  cushionInst.instanceMatrix.needsUpdate = true;
  backInst.instanceMatrix.needsUpdate = true;
  pedInst.instanceMatrix.needsUpdate = true;
  armInst.instanceMatrix.needsUpdate = true;
  if (cushionInst.instanceColor) cushionInst.instanceColor.needsUpdate = true;
  if (backInst.instanceColor) backInst.instanceColor.needsUpdate = true;
  cushionInst.computeBoundingSphere();
  backInst.computeBoundingSphere();
  pedInst.computeBoundingSphere();
  armInst.computeBoundingSphere();

  root.add(cushionInst, backInst, pedInst, armInst);

  // Subtle floor ring marking user's own seat
  const seatHighlightRing = new THREE.Mesh(
    trackGeo(new THREE.RingGeometry(0.46, 0.56, 28)),
    trackMat(
      new THREE.MeshBasicMaterial({
        color: '#fb7185',
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    )
  );
  seatHighlightRing.rotation.x = -Math.PI / 2;
  seatHighlightRing.visible = false;
  root.add(seatHighlightRing);

  const setSeatHighlight = (seatIndex: number | null) => {
    if (seatIndex === null) {
      seatHighlightRing.visible = false;
      return;
    }
    const s = seats[seatIndex];
    if (!s) return;
    seatHighlightRing.visible = true;
    seatHighlightRing.position.set(s.x, s.floorY + 0.03, s.z);
  };

  // --- Theme-specific Hero Props & Animated Atmosphere ---
  const garlandBulbs: THREE.MeshStandardMaterial[] = [];
  let snowPoints: THREE.Points | null = null;
  let snowBasePositions: Float32Array | null = null;
  let planetMesh: THREE.Mesh | null = null;
  let planetRing: THREE.Mesh | null = null;
  let moonMesh: THREE.Mesh | null = null;
  let starField: THREE.Points | null = null;

  if (isNewYear) {
    // Twin decorated Christmas trees flanking the screen
    const pineMat = trackMat(new THREE.MeshStandardMaterial({ color: '#14532d', roughness: 0.86 }));
    const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: '#5c3a21', roughness: 0.9 }));
    const starMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fde047',
        emissive: '#f59e0b',
        emissiveIntensity: 1.5,
        roughness: 0.25,
      })
    );
    const bulbColors = ['#f43f5e', '#fbbf24', '#38bdf8', '#4ade80'];

    const buildTree = (tx: number, tz: number) => {
      const g = new THREE.Group();
      g.position.set(tx, 0.52, tz);
      const trunk = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.18, 0.24, 0.8, 8)), trunkMat);
      trunk.position.y = 0.4;
      g.add(trunk);

      const tiers = [
        { r: 1.15, h: 1.55, y: 1.45 },
        { r: 0.9, h: 1.35, y: 2.35 },
        { r: 0.64, h: 1.15, y: 3.15 },
        { r: 0.36, h: 0.85, y: 3.85 },
      ];
      tiers.forEach((t, ti) => {
        const cone = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(t.r, t.h, 12)), pineMat);
        cone.position.y = t.y;
        cone.castShadow = castShadows;
        g.add(cone);

        // Ornaments around each tier
        for (let b = 0; b < 5; b++) {
          const angle = (b / 5) * Math.PI * 2 + ti * 0.6;
          const bMat = trackMat(
            new THREE.MeshStandardMaterial({
              color: bulbColors[(b + ti) % bulbColors.length],
              emissive: bulbColors[(b + ti) % bulbColors.length],
              emissiveIntensity: 0.9,
              roughness: 0.22,
              metalness: 0.4,
            })
          );
          garlandBulbs.push(bMat);
          const orb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.085, 10, 8)), bMat);
          orb.position.set(
            Math.cos(angle) * (t.r * 0.78),
            t.y - t.h * 0.34,
            Math.sin(angle) * (t.r * 0.78)
          );
          g.add(orb);
        }
      });

      const topper = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.24, 0)), starMat);
      topper.position.y = 4.45;
      g.add(topper);

      // Wrapped gifts under tree
      const giftSpecs = [
        { x: -0.55, z: 0.55, w: 0.46, h: 0.36, c: '#e11d48' },
        { x: 0.45, z: 0.62, w: 0.4, h: 0.42, c: '#2563eb' },
        { x: 0.1, z: 0.85, w: 0.34, h: 0.26, c: '#f59e0b' },
      ];
      const ribbonMat = trackMat(new THREE.MeshStandardMaterial({ color: '#fef08a', roughness: 0.4, metalness: 0.4 }));
      giftSpecs.forEach((gf) => {
        const box = new THREE.Mesh(
          trackGeo(new RoundedBoxGeometry(gf.w, gf.h, gf.w, 2, 0.03)),
          trackMat(new THREE.MeshStandardMaterial({ color: gf.c, roughness: 0.6 }))
        );
        box.position.set(gf.x, gf.h / 2, gf.z);
        g.add(box);
        const rib = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(gf.w + 0.03, gf.h + 0.03, 0.06)), ribbonMat);
        rib.position.copy(box.position);
        g.add(rib);
      });

      root.add(g);
    };

    buildTree(-6.8, -8.8);
    buildTree(6.8, -8.8);

    // Overhead warm glowing garland strings draped across ceiling sides
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? -1 : 1;
      for (let i = 0; i < 10; i++) {
        const t = i / 9;
        const bMat = trackMat(
          new THREE.MeshStandardMaterial({
            color: bulbColors[i % bulbColors.length],
            emissive: bulbColors[i % bulbColors.length],
            emissiveIntensity: 1.0,
            roughness: 0.2,
          })
        );
        garlandBulbs.push(bMat);
        const bulb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.11, 8, 8)), bMat);
        bulb.position.set(
          side * 7.6,
          8.6 - Math.sin(t * Math.PI) * 0.7,
          -9.2 + t * 18.2
        );
        root.add(bulb);
      }
    }

    // Soft indoor/ambient snowfall particles
    const snowCount = 220;
    const snowGeo = trackGeo(new THREE.BufferGeometry());
    snowBasePositions = new Float32Array(snowCount * 3);
    for (let i = 0; i < snowCount; i++) {
      snowBasePositions[i * 3] = (Math.random() - 0.5) * 15.2;
      snowBasePositions[i * 3 + 1] = Math.random() * 9.5;
      snowBasePositions[i * 3 + 2] = -9.5 + Math.random() * 18.5;
    }
    snowGeo.setAttribute('position', new THREE.BufferAttribute(snowBasePositions, 3));
    const snowTex = trackTex(createStarSpriteTexture());
    const snowMat = trackMat(
      new THREE.PointsMaterial({
        map: snowTex,
        size: 0.16,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        color: '#f0f9ff',
      })
    );
    snowPoints = new THREE.Points(snowGeo, snowMat);
    root.add(snowPoints);
  } else {
    // Space theme: deep starfield + ringed hero planet + moon floating behind the open screen frame!
    const starCount = 650;
    const starGeo = trackGeo(new THREE.BufferGeometry());
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 28 + Math.random() * 24;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.65;
      starPos[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
      starPos[i * 3 + 1] = Math.cos(phi) * r * 0.75 + 2;
      starPos[i * 3 + 2] = -Math.abs(Math.sin(phi) * Math.sin(theta) * r) - 6;
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starTex = trackTex(createStarSpriteTexture());
    starField = new THREE.Points(
      starGeo,
      trackMat(
        new THREE.PointsMaterial({
          map: starTex,
          size: 0.42,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          color: '#e0f2fe',
        })
      )
    );
    root.add(starField);

    const planetTex = trackTex(createPlanetTexture());
    planetMesh = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(5.6, 28, 22)),
      trackMat(
        new THREE.MeshStandardMaterial({
          map: planetTex,
          roughness: 0.68,
          metalness: 0.12,
        })
      )
    );
    planetMesh.position.set(11.5, 9.5, -24);
    root.add(planetMesh);

    planetRing = new THREE.Mesh(
      trackGeo(new THREE.RingGeometry(7.2, 10.6, 48)),
      trackMat(
        new THREE.MeshBasicMaterial({
          color: '#818cf8',
          transparent: true,
          opacity: 0.45,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      )
    );
    planetRing.position.copy(planetMesh.position);
    planetRing.rotation.set(Math.PI * 0.42, 0.25, -0.35);
    root.add(planetRing);

    moonMesh = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(2.1, 20, 16)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: '#cbd5e1',
          emissive: '#38bdf8',
          emissiveIntensity: 0.14,
          roughness: 0.85,
        })
      )
    );
    moonMesh.position.set(-12, 11, -22);
    root.add(moonMesh);
  }

  let currentExternalTex: THREE.Texture | null = null;
  const setVideoTexture = (tex: THREE.Texture | null, videoAspect?: number) => {
    currentExternalTex = tex;
    if (tex) {
      screenMat.map = tex;
      const frameAspect = SCREEN_WIDTH / SCREEN_HEIGHT;
      const vAspect = videoAspect && Number.isFinite(videoAspect) && videoAspect > 0.1 ? videoAspect : frameAspect;
      if (vAspect >= frameAspect) {
        screenMesh.scale.set(1, frameAspect / vAspect, 1);
      } else {
        screenMesh.scale.set(vAspect / frameAspect, 1, 1);
      }
    } else {
      screenMat.map = standbyTex;
      screenMesh.scale.set(1, 1, 1);
    }
    screenMat.needsUpdate = true;
  };

  const updateAmbient = (elapsed: number, dt: number, quality: Cinema3DQuality) => {
    if (isNewYear) {
      if (snowPoints && snowBasePositions) {
        snowPoints.visible = quality !== 'low';
        if (quality !== 'low') {
          const pos = snowPoints.geometry.attributes.position as THREE.BufferAttribute;
          const speed = quality === 'high' ? 0.65 : 0.48;
          for (let i = 0; i < snowBasePositions.length; i += 3) {
            snowBasePositions[i + 1] -= dt * speed;
            if (snowBasePositions[i + 1] < 0.05) snowBasePositions[i + 1] = 9.5;
            snowBasePositions[i] += Math.sin(elapsed * 0.8 + i) * dt * 0.12;
          }
          pos.needsUpdate = true;
        }
      }
      // Subtle garland twinkle via emissiveIntensity (GPU cheap)
      for (let i = 0; i < garlandBulbs.length; i++) {
        garlandBulbs[i].emissiveIntensity = 0.55 + Math.sin(elapsed * 2.2 + i * 1.1) * 0.42;
      }
    } else {
      if (planetMesh) planetMesh.rotation.y += dt * 0.06;
      if (moonMesh) moonMesh.position.y = 11 + Math.sin(elapsed * 0.25) * 0.4;
      if (starField) {
        starField.visible = quality !== 'low';
        if (quality !== 'low') starField.rotation.y = elapsed * 0.006;
      }
    }

    if (quality === 'low') {
      screenBounceLight.intensity = currentExternalTex ? 1.5 : 1.0;
    }
  };

  return {
    root,
    screenMesh,
    screenBackingMat,
    screenBounceLight,
    seatHitBoxes,
    seatHighlightRing,
    setSeatHighlight,
    setVideoTexture,
    updateAmbient,
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      for (const t of texs) t.dispose();
    },
  };
}
