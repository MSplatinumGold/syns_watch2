import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Cinema3DQuality, Cinema3DRoomType, Cinema3DTheme } from '../types/cinema3d.ts';
import type { BuiltCinemaRoom } from './roomBuilder.ts';
import { buildCinemaRoom } from './roomBuilder.ts';
import { CABIN_BED_TOP_Y, getRoomLayout } from './roomLayouts.ts';

function createStandbyTexture(
  title: string,
  subtitle: string,
  theme: Cinema3DTheme
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 576;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 1024, 576);
  if (theme === 'newyear') {
    grad.addColorStop(0, '#1a1019');
    grad.addColorStop(0.5, '#2b1b26');
    grad.addColorStop(1, '#121c2e');
  } else {
    grad.addColorStop(0, '#070b1a');
    grad.addColorStop(0.5, '#121c38');
    grad.addColorStop(1, '#1b1130');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 576);

  ctx.strokeStyle = theme === 'newyear' ? 'rgba(251, 191, 36, 0.4)' : 'rgba(125, 211, 252, 0.35)';
  ctx.lineWidth = 4;
  ctx.strokeRect(28, 28, 968, 520);

  for (let i = 0; i < 36; i++) {
    const px = ((i * 251) % 940) + 42;
    const py = ((i * 179) % 490) + 42;
    ctx.fillStyle =
      theme === 'newyear' ? 'rgba(253, 230, 138, 0.2)' : 'rgba(186, 230, 253, 0.2)';
    ctx.beginPath();
    ctx.arc(px, py, 1.8 + (i % 3) * 1.2, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 56px system-ui, -apple-system, sans-serif';
  ctx.fillText(title, 512, 250);

  ctx.fillStyle = theme === 'newyear' ? '#fde68a' : '#7dd3fc';
  ctx.font = '500 28px system-ui, -apple-system, sans-serif';
  ctx.fillText('Выберите локальный видеофайл в плейлисте', 512, 322);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
  ctx.font = '400 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(subtitle, 512, 374);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWoodPlanksTexture(baseHex: string, lineHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  for (let y = 0; y < 256; y += 32) {
    ctx.fillStyle = y % 64 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.05)';
    ctx.fillRect(0, y, 256, 30);
    ctx.fillStyle = lineHex;
    ctx.fillRect(0, y + 30, 256, 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return tex;
}

function createWindowSkyTexture(isNewYear: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 320);
  if (isNewYear) {
    grad.addColorStop(0, '#0c1a38');
    grad.addColorStop(0.65, '#1e325c');
    grad.addColorStop(1, '#334e7c');
  } else {
    grad.addColorStop(0, '#030614');
    grad.addColorStop(0.6, '#0d1838');
    grad.addColorStop(1, '#1c244f');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 320);

  // Moon
  ctx.fillStyle = '#fef3c7';
  ctx.beginPath();
  ctx.arc(385, 80, 32, 0, Math.PI * 2);
  ctx.fill();

  // Stars
  for (let i = 0; i < 60; i++) {
    const x = (i * 113) % 512;
    const y = (i * 59) % 210;
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath();
    ctx.arc(x, y, 0.9 + (i % 3) * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Snowy hills / night forest silhouette
  ctx.fillStyle = isNewYear ? '#dbeafe' : '#0b1224';
  ctx.beginPath();
  ctx.moveTo(0, 265);
  ctx.quadraticCurveTo(140, 225, 290, 260);
  ctx.quadraticCurveTo(420, 240, 512, 262);
  ctx.lineTo(512, 320);
  ctx.lineTo(0, 320);
  ctx.closePath();
  ctx.fill();

  // Distant pine silhouettes
  ctx.fillStyle = isNewYear ? '#1b3145' : '#070b18';
  for (let i = 0; i < 11; i++) {
    const tx = i * 50 + 10;
    const th = 45 + (i % 3) * 18;
    ctx.beginPath();
    ctx.moveTo(tx, 270 - th);
    ctx.lineTo(tx - 20, 275);
    ctx.lineTo(tx + 20, 275);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createStarDotTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 48;
  canvas.height = 48;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(24, 24, 1, 24, 24, 22);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.4, 'rgba(255,255,255,0.65)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 48, 48);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCityBuildingTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0c1224';
  ctx.fillRect(0, 0, 128, 256);

  for (let y = 12; y < 248; y += 22) {
    for (let x = 10; x < 118; x += 22) {
      const hash = (x * 13 + y * 29) % 11;
      if (hash < 4) {
        ctx.fillStyle = hash === 0 ? '#fde68a' : hash === 1 ? '#fef3c7' : '#7dd3fc';
        ctx.fillRect(x, y, 12, 12);
      } else {
        ctx.fillStyle = '#151e36';
        ctx.fillRect(x, y, 12, 12);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function addPineTree(
  parent: THREE.Group,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  trackMat: <T extends THREE.Material>(m: T) => T,
  x: number,
  y: number,
  z: number,
  scale: number,
  isNewYear: boolean,
  castShadows: boolean,
  decorated = false,
  garlandMats: THREE.MeshStandardMaterial[] = []
) {
  const tree = new THREE.Group();
  tree.position.set(x, y, z);
  tree.scale.setScalar(scale);

  const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: '#4e2f1a', roughness: 0.92 }));
  const leafMat = trackMat(
    new THREE.MeshStandardMaterial({ color: isNewYear ? '#165236' : '#133a2b', roughness: 0.85 })
  );
  const snowCapMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.72 })
  );

  const trunk = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.16, 0.22, 0.9, 7)), trunkMat);
  trunk.position.y = 0.45;
  trunk.castShadow = castShadows;
  tree.add(trunk);

  const layers = [
    { r: 1.05, h: 1.25, py: 1.25 },
    { r: 0.82, h: 1.15, py: 2.0 },
    { r: 0.56, h: 1.0, py: 2.68 },
  ];
  layers.forEach((l, i) => {
    const cone = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(l.r, l.h, 8)), leafMat);
    cone.position.y = l.py;
    cone.castShadow = castShadows;
    cone.receiveShadow = castShadows;
    tree.add(cone);

    if (isNewYear) {
      const cap = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(l.r * 0.62, l.h * 0.34, 8)),
        snowCapMat
      );
      cap.position.y = l.py + l.h * 0.34;
      tree.add(cap);
    }

    if (decorated) {
      const orbColors = ['#ef4444', '#f59e0b', '#38bdf8', '#f472b6'];
      const count = 4 - i;
      for (let k = 0; k < count; k++) {
        const a = (k / count) * Math.PI * 2 + i;
        const orbMat = trackMat(
          new THREE.MeshStandardMaterial({
            color: orbColors[(k + i) % orbColors.length],
            emissive: orbColors[(k + i) % orbColors.length],
            emissiveIntensity: 0.75,
            roughness: 0.25,
          })
        );
        garlandMats.push(orbMat);
        const orb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.085, 8, 6)), orbMat);
        orb.position.set(Math.cos(a) * l.r * 0.74, l.py - l.h * 0.2, Math.sin(a) * l.r * 0.74);
        tree.add(orb);
      }
    }
  });

  if (decorated) {
    const starMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fde047',
        emissive: '#f59e0b',
        emissiveIntensity: 1.35,
        roughness: 0.2,
      })
    );
    const star = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.18, 0)), starMat);
    star.position.y = 3.25;
    tree.add(star);
  }

  parent.add(tree);
}

/** Shared builder for all 4 rooms (delegates 'cinema' to existing roomBuilder.ts) */
export function buildAnyCinema3DRoom(
  roomType: Cinema3DRoomType,
  theme: Cinema3DTheme,
  maxAnisotropy: number,
  castShadows: boolean
): BuiltCinemaRoom {
  if (roomType === 'cinema') {
    const cinemaTheme = theme === 'space' ? 'space' : 'newyear';
    return buildCinemaRoom(cinemaTheme, maxAnisotropy, castShadows);
  }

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
  const layout = getRoomLayout(roomType);
  const { screen } = layout;

  const garlandBulbs: THREE.MeshStandardMaterial[] = [];
  const seatHitBoxes: THREE.Mesh[] = [];
  let snowPoints: THREE.Points | null = null;
  let snowPositions: Float32Array | null = null;
  let fireLight: THREE.PointLight | null = null;
  let flameMeshes: THREE.Mesh[] = [];
  let emberPoints: THREE.Points | null = null;
  let emberPositions: Float32Array | null = null;

  const addMesh = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x = 0,
    y = 0,
    z = 0
  ) => {
    const m = new THREE.Mesh(trackGeo(geo), mat);
    m.position.set(x, y, z);
    m.castShadow = castShadows;
    m.receiveShadow = castShadows;
    parent.add(m);
    return m;
  };

  // --- Screen / TV (shared binding logic for local video files!) ---
  const standbyTitle =
    roomType === 'cabin'
      ? 'Уютный домик'
      : roomType === 'rooftop'
      ? 'Кинотеатр на крыше'
      : 'Ночной костёр';
  const standbySub =
    roomType === 'cabin'
      ? `${isNewYear ? 'Новогодний вечер' : 'Уютная ночь'} • 2 места • Парные и раздельные позы`
      : roomType === 'rooftop'
      ? `${isNewYear ? 'Новогодняя терраса' : 'Летняя ночь'} • 12 пуфов • Над ночным городом`
      : `${isNewYear ? 'Зимний лес' : 'Звёздная ночь'} • 8 мест • У живого костра`;

  const standbyTex = trackTex(createStandbyTexture(standbyTitle, standbySub, theme));
  const screenBackingMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#05070d', roughness: 0.75, metalness: 0.25 })
  );
  const screenMat = trackMat(
    new THREE.MeshBasicMaterial({ map: standbyTex, toneMapped: false })
  );

  // Outer bezel frame
  const bezelPad = roomType === 'cabin' ? 0.22 : 0.36;
  const bezel = addMesh(
    root,
    new RoundedBoxGeometry(screen.width + bezelPad, screen.height + bezelPad, 0.16, 3, 0.05),
    screenBackingMat,
    screen.centerX,
    screen.centerY,
    screen.centerZ - 0.1
  );
  bezel.castShadow = false;

  const screenGeo = trackGeo(new THREE.PlaneGeometry(screen.width, screen.height));
  const screenMesh = new THREE.Mesh(screenGeo, screenMat);
  screenMesh.position.set(screen.centerX, screen.centerY, screen.centerZ);
  root.add(screenMesh);

  const screenBounceLight = new THREE.PointLight(
    isNewYear ? '#fde68a' : '#7dd3fc',
    roomType === 'cabin' ? 1.45 : 2.1,
    roomType === 'cabin' ? 11 : 22,
    1.5
  );
  screenBounceLight.position.set(screen.centerX, screen.centerY, screen.centerZ + 1.8);
  root.add(screenBounceLight);

  // --- Seat highlight ring ---
  const ringRadius = roomType === 'cabin' ? 0.44 : 0.68;
  const seatHighlightRing = new THREE.Mesh(
    trackGeo(new THREE.RingGeometry(ringRadius * 0.82, ringRadius, 28)),
    trackMat(
      new THREE.MeshBasicMaterial({
        color: roomType === 'cabin' ? '#fb7185' : '#38bdf8',
        transparent: true,
        opacity: 0.7,
        side: THREE.DoubleSide,
      })
    )
  );
  seatHighlightRing.rotation.x = -Math.PI / 2;
  root.add(seatHighlightRing);

  const setSeatHighlight = (seatIndex: number | null) => {
    if (seatIndex === null) {
      seatHighlightRing.visible = false;
      return;
    }
    const s = layout.seats[Math.max(0, Math.min(layout.seats.length - 1, seatIndex))];
    seatHighlightRing.visible = true;
    seatHighlightRing.position.set(s.x, s.floorY + 0.025, s.z);
  };

  // --- Helper: string light bulbs between two points ---
  const addGarlandSpan = (
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    sag: number,
    count: number,
    colors: string[]
  ) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= count; i++) {
      const u = i / count;
      const p = new THREE.Vector3().lerpVectors(p1, p2, u);
      p.y -= Math.sin(u * Math.PI) * sag;
      pts.push(p);
      if (i > 0 && i < count) {
        const c = colors[i % colors.length];
        const bMat = trackMat(
          new THREE.MeshStandardMaterial({
            color: c,
            emissive: c,
            emissiveIntensity: 0.9,
            roughness: 0.25,
          })
        );
        garlandBulbs.push(bMat);
        const bulb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.065, 7, 6)), bMat);
        bulb.position.copy(p);
        root.add(bulb);
      }
    }
    const lineGeo = trackGeo(new THREE.BufferGeometry().setFromPoints(pts));
    const lineMat = trackMat(new THREE.LineBasicMaterial({ color: '#1f2937' }));
    root.add(new THREE.Line(lineGeo, lineMat));
  };

  // --- Helper: snowfall particle system ---
  const addSnowfall = (spreadX: number, spreadZ: number, maxY: number, count: number) => {
    snowPositions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      snowPositions[i * 3] = (Math.random() - 0.5) * spreadX;
      snowPositions[i * 3 + 1] = Math.random() * maxY;
      snowPositions[i * 3 + 2] = (Math.random() - 0.5) * spreadZ - 1.5;
    }
    const snowGeo = trackGeo(new THREE.BufferGeometry());
    snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
    const snowMat = trackMat(
      new THREE.PointsMaterial({
        size: 0.14,
        map: trackTex(createStarDotTexture()),
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
      })
    );
    snowPoints = new THREE.Points(snowGeo, snowMat);
    root.add(snowPoints);
  };

  // --- Helper: starfield dome ---
  const addStars = (count: number, radius: number) => {
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.44;
      pos[i * 3] = Math.sin(phi) * Math.cos(theta) * radius;
      pos[i * 3 + 1] = Math.cos(phi) * radius * 0.72 + 4;
      pos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * radius - 3;
    }
    const starGeo = trackGeo(new THREE.BufferGeometry());
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const starMat = trackMat(
      new THREE.PointsMaterial({
        size: 0.28,
        map: trackTex(createStarDotTexture()),
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      })
    );
    root.add(new THREE.Points(starGeo, starMat));
  };

  // =========================================================================
  // 1) COZY COUPLE CABIN (strictly 2 bed spots)
  // =========================================================================
  if (roomType === 'cabin') {
    const hemi = new THREE.HemisphereLight(
      isNewYear ? '#fed7aa' : '#a5b4fc',
      isNewYear ? '#431407' : '#1e1b4b',
      isNewYear ? 0.65 : 0.5
    );
    root.add(hemi);

    const key = new THREE.DirectionalLight(isNewYear ? '#ffdfb3' : '#c7d2fe', 0.9);
    key.position.set(3, 6, 4);
    key.castShadow = castShadows;
    key.shadow.mapSize.set(1024, 1024);
    root.add(key);

    const floorTex = trackTex(createWoodPlanksTexture('#5a3921', '#3b2414'));
    const wallTex = trackTex(createWoodPlanksTexture(isNewYear ? '#4a2e1d' : '#28233a', '#1d1414'));
    const floorMat = trackMat(new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.85 }));
    const wallMat = trackMat(new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.9 }));
    const trimMat = trackMat(new THREE.MeshStandardMaterial({ color: '#2b1b12', roughness: 0.82 }));

    // Floor, walls, ceiling
    const floor = addMesh(root, new THREE.PlaneGeometry(9.6, 8.6), floorMat, 0, 0, -0.4);
    floor.rotation.x = -Math.PI / 2;
    floor.castShadow = false;

    addMesh(root, new THREE.BoxGeometry(9.6, 5.2, 0.2), wallMat, 0, 2.6, -3.75); // Front TV wall
    addMesh(root, new THREE.BoxGeometry(9.6, 5.2, 0.2), wallMat, 0, 2.6, 3.05); // Back headboard wall
    addMesh(root, new THREE.BoxGeometry(0.2, 5.2, 8.6), wallMat, -4.8, 2.6, -0.4); // Left wall
    addMesh(root, new THREE.BoxGeometry(0.2, 5.2, 8.6), wallMat, 4.8, 2.6, -0.4); // Right wall

    const ceiling = addMesh(
      root,
      new THREE.PlaneGeometry(9.6, 8.6),
      trackMat(new THREE.MeshStandardMaterial({ color: isNewYear ? '#2e1d14' : '#161426', roughness: 0.95 })),
      0,
      5.1,
      -0.4
    );
    ceiling.rotation.x = Math.PI / 2;
    // Wooden ceiling rafters
    for (let bz = -2.8; bz <= 2.2; bz += 2.5) {
      addMesh(root, new THREE.BoxGeometry(9.4, 0.22, 0.24), trimMat, 0, 4.95, bz);
    }

    // Soft area rug beneath bed
    const rugMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: isNewYear ? '#7f1d1d' : '#312e81',
        roughness: 0.95,
      })
    );
    addMesh(root, new RoundedBoxGeometry(4.4, 0.04, 4.2, 2, 0.02), rugMat, 0, 0.02, 0.4);

    // Panoramic window on right wall looking out at winter forest / night sky
    const winSkyTex = trackTex(createWindowSkyTexture(isNewYear));
    const winPlane = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(3.4, 2.1)),
      trackMat(new THREE.MeshBasicMaterial({ map: winSkyTex }))
    );
    winPlane.position.set(4.67, 2.45, -0.6);
    winPlane.rotation.y = -Math.PI / 2;
    root.add(winPlane);
    // Window frame mullions
    addMesh(root, new THREE.BoxGeometry(0.12, 2.26, 0.14), trimMat, 4.65, 2.45, -2.32);
    addMesh(root, new THREE.BoxGeometry(0.12, 2.26, 0.14), trimMat, 4.65, 2.45, 1.12);
    addMesh(root, new THREE.BoxGeometry(0.12, 0.14, 3.6), trimMat, 4.65, 3.55, -0.6);
    addMesh(root, new THREE.BoxGeometry(0.14, 0.16, 3.65), trimMat, 4.65, 1.35, -0.6);
    addMesh(root, new THREE.BoxGeometry(0.08, 2.1, 0.08), trimMat, 4.64, 2.45, -0.6);

    // Ambient LED accent strip behind TV
    const ledColor = isNewYear ? '#f59e0b' : '#a855f7';
    const ledMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: ledColor,
        emissive: ledColor,
        emissiveIntensity: 1.1,
        roughness: 0.3,
      })
    );
    addMesh(root, new THREE.BoxGeometry(5.15, 0.06, 0.05), ledMat, 0, screen.centerY + screen.height / 2 + 0.16, -3.6);
    addMesh(root, new THREE.BoxGeometry(5.15, 0.06, 0.05), ledMat, 0, screen.centerY - screen.height / 2 - 0.16, -3.6);

    // TV Console table + candles & cocoa mugs
    addMesh(root, new RoundedBoxGeometry(4.4, 0.56, 0.72, 2, 0.04), trimMat, 0, 0.28, -3.22);
    const mugMat = trackMat(new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.4 }));
    addMesh(root, new THREE.CylinderGeometry(0.075, 0.065, 0.13, 10), mugMat, -1.5, 0.62, -3.18);
    addMesh(root, new THREE.CylinderGeometry(0.075, 0.065, 0.13, 10), mugMat, -1.28, 0.62, -3.22);
    const candleMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#fef3c7', emissive: '#f59e0b', emissiveIntensity: 0.9 })
    );
    addMesh(root, new THREE.CylinderGeometry(0.06, 0.06, 0.16, 10), candleMat, 1.45, 0.64, -3.18);
    addMesh(root, new THREE.CylinderGeometry(0.05, 0.05, 0.11, 10), candleMat, 1.66, 0.61, -3.24);

    // --- Double Bed (mattress top at CABIN_BED_TOP_Y = 0.62) ---
    const frameMat = trackMat(new THREE.MeshStandardMaterial({ color: '#3b2416', roughness: 0.78 }));
    const mattressMat = trackMat(
      new THREE.MeshStandardMaterial({ color: isNewYear ? '#fef2f2' : '#e0e7ff', roughness: 0.92 })
    );
    const pillowMat = trackMat(
      new THREE.MeshStandardMaterial({ color: isNewYear ? '#fca5a5' : '#c4b5fd', roughness: 0.9 })
    );
    const blanketMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: isNewYear ? '#be123c' : '#4338ca',
        roughness: 0.88,
      })
    );

    // Bed base + headboard
    addMesh(root, new RoundedBoxGeometry(2.58, 0.34, 2.7, 3, 0.06), frameMat, 0, 0.17, 0.12);
    addMesh(root, new RoundedBoxGeometry(2.74, 1.38, 0.18, 3, 0.07), frameMat, 0, 0.92, 1.45);
    // Mattress
    addMesh(root, new RoundedBoxGeometry(2.4, 0.32, 2.52, 4, 0.09), mattressMat, 0, 0.46, 0.12);
    // Two plump pillows leaning slightly against headboard
    const pLeft = addMesh(root, new RoundedBoxGeometry(0.92, 0.24, 0.56, 4, 0.1), pillowMat, -0.52, 0.76, 1.12);
    pLeft.rotation.x = 0.34;
    const pRight = addMesh(root, new RoundedBoxGeometry(0.92, 0.24, 0.56, 4, 0.1), pillowMat, 0.52, 0.76, 1.12);
    pRight.rotation.x = 0.34;
    // Foot-of-bed folded cozy blanket
    addMesh(root, new RoundedBoxGeometry(2.48, 0.18, 0.95, 4, 0.08), blanketMat, 0, 0.67, -0.68);

    // Two nightstands with warm glowing lamps
    const lampShadeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fef3c7',
        emissive: '#fbbf24',
        emissiveIntensity: 0.85,
        roughness: 0.6,
      })
    );
    for (const side of [-1, 1]) {
      const nx = side * 1.88;
      addMesh(root, new RoundedBoxGeometry(0.72, 0.62, 0.62, 2, 0.04), frameMat, nx, 0.31, 0.96);
      addMesh(root, new THREE.CylinderGeometry(0.08, 0.12, 0.26, 10), trimMat, nx, 0.75, 0.96);
      addMesh(root, new THREE.CylinderGeometry(0.18, 0.26, 0.28, 12, 1, true), lampShadeMat, nx, 1.02, 0.96);
      const lampPt = new THREE.PointLight('#fbbf24', 1.15, 6.5, 1.7);
      lampPt.position.set(nx, 1.1, 0.96);
      root.add(lampPt);
    }

    // Invisible click hitboxes for the 2 bed spots
    layout.seats.forEach((s) => {
      const hit = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.12, 0.6, 1.6)),
        trackMat(new THREE.MeshBasicMaterial({ visible: false }))
      );
      hit.position.set(s.x, CABIN_BED_TOP_Y + 0.25, s.z - 0.1);
      hit.userData = { seatIndex: s.seatIndex };
      hit.layers.set(1);
      root.add(hit);
      seatHitBoxes.push(hit);
    });

    if (isNewYear) {
      addPineTree(root, trackGeo, trackMat, -3.55, 0, -2.55, 0.9, true, castShadows, true, garlandBulbs);
      // Warm garland along headboard & front ceiling
      addGarlandSpan(
        new THREE.Vector3(-4.5, 4.1, -3.45),
        new THREE.Vector3(4.5, 4.1, -3.45),
        0.38,
        14,
        ['#fde047', '#fb7185', '#fef3c7', '#fbbf24']
      );
      addGarlandSpan(
        new THREE.Vector3(-2.6, 2.2, 1.48),
        new THREE.Vector3(2.6, 2.2, 1.48),
        0.24,
        10,
        ['#fde047', '#fbbf24', '#f87171']
      );
      // Cozy gift boxes under tree
      const g1 = trackMat(new THREE.MeshStandardMaterial({ color: '#e11d48', roughness: 0.6 }));
      const g2 = trackMat(new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.55 }));
      addMesh(root, new RoundedBoxGeometry(0.45, 0.42, 0.45, 2, 0.03), g1, -2.95, 0.21, -2.2);
      addMesh(root, new RoundedBoxGeometry(0.35, 0.3, 0.35, 2, 0.03), g2, -3.45, 0.15, -1.75);
      addSnowfall(9, 7, 4.8, 70);
    } else {
      addGarlandSpan(
        new THREE.Vector3(-4.4, 4.15, -3.45),
        new THREE.Vector3(4.4, 4.15, -3.45),
        0.34,
        12,
        ['#c4b5fd', '#7dd3fc', '#fef3c7']
      );
    }
  }

  // =========================================================================
  // 2) ROOFTOP SUMMER CINEMA (12 cozy beanbags above night city skyline)
  // =========================================================================
  else if (roomType === 'rooftop') {
    const hemi = new THREE.HemisphereLight(
      isNewYear ? '#93c5fd' : '#6366f1',
      '#1e293b',
      isNewYear ? 0.62 : 0.58
    );
    root.add(hemi);
    const key = new THREE.DirectionalLight(isNewYear ? '#fde68a' : '#bae6fd', 0.85);
    key.position.set(5, 11, 8);
    key.castShadow = castShadows;
    key.shadow.mapSize.set(1024, 1024);
    root.add(key);

    // Wooden terrace deck
    const deckTex = trackTex(createWoodPlanksTexture(isNewYear ? '#3b2e2a' : '#4a3525', '#221712'));
    const deckMat = trackMat(new THREE.MeshStandardMaterial({ map: deckTex, roughness: 0.86 }));
    addMesh(root, new THREE.BoxGeometry(15.2, 0.4, 13.4), deckMat, 0, -0.2, -2.2);

    // Parapet railing around terrace perimeter
    const railMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.65, roughness: 0.35 })
    );
    addMesh(root, new THREE.BoxGeometry(15.2, 0.08, 0.08), railMat, 0, 1.08, -8.85);
    addMesh(root, new THREE.BoxGeometry(15.2, 0.08, 0.08), railMat, 0, 1.08, 4.45);
    addMesh(root, new THREE.BoxGeometry(0.08, 0.08, 13.4), railMat, -7.55, 1.08, -2.2);
    addMesh(root, new THREE.BoxGeometry(0.08, 0.08, 13.4), railMat, 7.55, 1.08, -2.2);

    // Screen truss frame legs
    addMesh(root, new THREE.BoxGeometry(0.24, 6.6, 0.24), railMat, -screen.width / 2 - 0.3, 3.3, screen.centerZ - 0.14);
    addMesh(root, new THREE.BoxGeometry(0.24, 6.6, 0.24), railMat, screen.width / 2 + 0.3, 3.3, screen.centerZ - 0.14);

    // Overhead pergola string light posts
    const posts = [
      [-6.8, -7.4],
      [6.8, -7.4],
      [-6.8, 3.4],
      [6.8, 3.4],
    ];
    posts.forEach(([px, pz]) => {
      addMesh(root, new THREE.BoxGeometry(0.18, 5.1, 0.18), railMat, px, 2.55, pz);
    });
    const bulbColors = isNewYear
      ? ['#fde047', '#fb7185', '#fef3c7', '#fbbf24']
      : ['#fef08a', '#fde68a', '#fcd34d'];
    addGarlandSpan(new THREE.Vector3(-6.8, 4.95, -7.4), new THREE.Vector3(6.8, 4.95, 3.4), 0.72, 16, bulbColors);
    addGarlandSpan(new THREE.Vector3(6.8, 4.95, -7.4), new THREE.Vector3(-6.8, 4.95, 3.4), 0.72, 16, bulbColors);
    addGarlandSpan(new THREE.Vector3(-6.8, 4.95, 3.4), new THREE.Vector3(6.8, 4.95, 3.4), 0.55, 14, bulbColors);

    // Glowing city skyline towers surrounding the roof
    const bldgTex = trackTex(createCityBuildingTexture());
    const bldgMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: bldgTex,
        emissiveMap: bldgTex,
        emissive: '#ffffff',
        emissiveIntensity: 0.45,
        roughness: 0.8,
      })
    );
    const towerCoords = [
      [-17, -18, 4.5, 15],
      [-12, -22, 3.8, 19],
      [-6, -24, 4.2, 14],
      [2, -25, 4.8, 21],
      [10, -23, 3.9, 17],
      [16, -18, 4.4, 15],
      [-19, -5, 4.2, 13],
      [19, -4, 4.5, 14],
      [-16, 11, 5.2, 12],
      [16, 11, 4.8, 13],
    ];
    towerCoords.forEach(([tx, tz, tw, th]) => {
      const m = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(tw, th, tw)), bldgMat);
      m.position.set(tx, th / 2 - 9.5, tz);
      root.add(m);
    });

    // Moon & stars
    const moon = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(2.1, 18, 16)),
      trackMat(new THREE.MeshBasicMaterial({ color: '#fef3c7' }))
    );
    moon.position.set(-14, 13, -34);
    root.add(moon);
    addStars(180, 42);

    // 12 sculpted beanbag chairs
    const bagColors = isNewYear
      ? ['#9f1239', '#1e3a5f', '#14532d', '#78350f']
      : ['#0369a1', '#4338ca', '#be185d', '#0f766e'];
    layout.seats.forEach((s, i) => {
      const bagGroup = new THREE.Group();
      bagGroup.position.set(s.x, s.floorY, s.z);
      bagGroup.rotation.y = s.rotationY;

      const mat = trackMat(
        new THREE.MeshStandardMaterial({
          color: bagColors[i % bagColors.length],
          roughness: 0.92,
        })
      );
      const cushion = addMesh(bagGroup, new RoundedBoxGeometry(0.95, 0.44, 0.95, 4, 0.2), mat, 0, 0.22, 0.04);
      const back = addMesh(bagGroup, new RoundedBoxGeometry(0.92, 0.72, 0.36, 4, 0.16), mat, 0, 0.56, 0.34);
      back.rotation.x = -0.22;
      void cushion;
      root.add(bagGroup);

      const hit = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.05, 0.9, 1.05)),
        trackMat(new THREE.MeshBasicMaterial({ visible: false }))
      );
      hit.position.set(s.x, s.floorY + 0.45, s.z);
      hit.userData = { seatIndex: s.seatIndex };
      hit.layers.set(1);
      root.add(hit);
      seatHitBoxes.push(hit);
    });

    if (isNewYear) {
      addPineTree(root, trackGeo, trackMat, -5.8, 0, -5.8, 0.95, true, castShadows, true, garlandBulbs);
      addPineTree(root, trackGeo, trackMat, 5.8, 0, -5.8, 0.95, true, castShadows, true, garlandBulbs);
      addSnowfall(18, 16, 8.5, 110);
    }
  }

  // =========================================================================
  // 3) NIGHT CAMPFIRE CLEARING (8 seats on logs & blankets around fire pit)
  // =========================================================================
  else {
    const hemi = new THREE.HemisphereLight(
      isNewYear ? '#93c5fd' : '#475569',
      '#1a140f',
      isNewYear ? 0.58 : 0.48
    );
    root.add(hemi);

    // Forest ground
    const groundMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: isNewYear ? '#cbd5e1' : '#16281c',
        roughness: 0.96,
      })
    );
    const ground = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(28, 32)), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = castShadows;
    root.add(ground);

    // Screen stretched between two sturdy wooden posts
    const poleMat = trackMat(new THREE.MeshStandardMaterial({ color: '#4b2e19', roughness: 0.9 }));
    addMesh(root, new THREE.CylinderGeometry(0.16, 0.2, 6.4, 8), poleMat, -screen.width / 2 - 0.25, 3.2, screen.centerZ - 0.12);
    addMesh(root, new THREE.CylinderGeometry(0.16, 0.2, 6.4, 8), poleMat, screen.width / 2 + 0.25, 3.2, screen.centerZ - 0.12);
    addMesh(root, new THREE.BoxGeometry(screen.width + 0.8, 0.22, 0.22), poleMat, 0, screen.centerY + screen.height / 2 + 0.2, screen.centerZ - 0.12);

    // Campfire stone ring & crossed logs in the middle of clearing
    const stoneMat = trackMat(new THREE.MeshStandardMaterial({ color: '#57534e', roughness: 0.9 }));
    const fireZ = -1.6;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      addMesh(root, new THREE.DodecahedronGeometry(0.24, 0), stoneMat, Math.cos(a) * 0.72, 0.12, fireZ + Math.sin(a) * 0.72);
    }
    for (let i = 0; i < 3; i++) {
      const log = addMesh(root, new THREE.CylinderGeometry(0.09, 0.1, 1.15, 7), poleMat, 0, 0.14, fireZ);
      log.rotation.z = Math.PI / 2 - 0.2;
      log.rotation.y = (i / 3) * Math.PI;
    }

    // Animated campfire flame cones
    const flameColors = ['#f97316', '#facc15', '#ef4444'];
    flameColors.forEach((col, i) => {
      const fm = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(0.32 - i * 0.08, 0.85 - i * 0.12, 7)),
        trackMat(new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.9 }))
      );
      fm.position.set((i - 1) * 0.08, 0.52 + i * 0.06, fireZ);
      root.add(fm);
      flameMeshes.push(fm);
    });

    fireLight = new THREE.PointLight('#fb923c', 3.4, 15, 1.45);
    fireLight.position.set(0, 1.25, fireZ);
    root.add(fireLight);

    // Cozy canvas A-frame tent to the right with warm lantern glow inside
    const tentGroup = new THREE.Group();
    tentGroup.position.set(6.2, 0, -2.5);
    tentGroup.rotation.y = -0.65;
    const tentMat = trackMat(
      new THREE.MeshStandardMaterial({ color: isNewYear ? '#9a3412' : '#d97706', roughness: 0.88 })
    );
    const tentBody = addMesh(tentGroup, new THREE.ConeGeometry(2.1, 2.2, 4), tentMat, 0, 1.1, 0);
    tentBody.rotation.y = Math.PI / 4;
    const lanternMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#fef3c7', emissive: '#f59e0b', emissiveIntensity: 1.2 })
    );
    addMesh(tentGroup, new THREE.SphereGeometry(0.14, 8, 6), lanternMat, 0, 0.35, 1.05);
    root.add(tentGroup);

    // Surrounding layered pine forest ring
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const z = Math.sin(a) * 11.2 - 1.5;
      const x = Math.cos(a) * 12.2;
      // Leave sightline open directly behind the screen
      if (z < -7.5 && Math.abs(x) < 5.5) continue;
      addPineTree(
        root,
        trackGeo,
        trackMat,
        x,
        0,
        z,
        1.15 + (i % 3) * 0.25,
        isNewYear,
        castShadows,
        isNewYear && i % 4 === 0,
        garlandBulbs
      );
    }

    // Moon & starry sky
    const moon = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(1.9, 16, 14)),
      trackMat(new THREE.MeshBasicMaterial({ color: '#fef3c7' }))
    );
    moon.position.set(11, 13, -28);
    root.add(moon);
    addStars(200, 38);

    // 8 log & blanket seats
    const blanketColors = ['#991b1b', '#1e40af', '#6d28d9', '#0f766e'];
    layout.seats.forEach((s, i) => {
      const sg = new THREE.Group();
      sg.position.set(s.x, 0, s.z);
      sg.rotation.y = s.rotationY;

      if (s.seatKind === 'log') {
        const seatLog = addMesh(sg, new THREE.CylinderGeometry(0.28, 0.28, 1.02, 10), poleMat, 0, 0.28, 0);
        seatLog.rotation.z = Math.PI / 2;
      } else {
        const bMat = trackMat(
          new THREE.MeshStandardMaterial({
            color: blanketColors[i % blanketColors.length],
            roughness: 0.94,
          })
        );
        addMesh(sg, new RoundedBoxGeometry(1.12, 0.08, 1.18, 2, 0.03), bMat, 0, 0.04, 0);
      }
      root.add(sg);

      const hit = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.1, 0.8, 1.1)),
        trackMat(new THREE.MeshBasicMaterial({ visible: false }))
      );
      hit.position.set(s.x, 0.4, s.z);
      hit.userData = { seatIndex: s.seatIndex };
      hit.layers.set(1);
      root.add(hit);
      seatHitBoxes.push(hit);
    });

    if (isNewYear) {
      addGarlandSpan(
        new THREE.Vector3(-screen.width / 2 - 0.2, 6.2, screen.centerZ),
        new THREE.Vector3(screen.width / 2 + 0.2, 6.2, screen.centerZ),
        0.28,
        14,
        ['#fde047', '#fb7185', '#fef3c7', '#fbbf24']
      );
      addSnowfall(18, 18, 9.0, 120);
    }

    // Rising embers / golden fireflies
    const eCount = 36;
    emberPositions = new Float32Array(eCount * 3);
    for (let i = 0; i < eCount; i++) {
      emberPositions[i * 3] = (Math.random() - 0.5) * (isNewYear ? 2.2 : 11);
      emberPositions[i * 3 + 1] = 0.6 + Math.random() * 4.2;
      emberPositions[i * 3 + 2] = fireZ + (Math.random() - 0.5) * (isNewYear ? 2.2 : 9);
    }
    const eGeo = trackGeo(new THREE.BufferGeometry());
    eGeo.setAttribute('position', new THREE.BufferAttribute(emberPositions, 3));
    const eMat = trackMat(
      new THREE.PointsMaterial({
        size: 0.14,
        color: isNewYear ? '#fb923c' : '#fde047',
        map: trackTex(createStarDotTexture()),
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      })
    );
    emberPoints = new THREE.Points(eGeo, eMat);
    root.add(emberPoints);
  }

  let currentExternalTex: THREE.Texture | null = null;
  const setVideoTexture = (tex: THREE.Texture | null, videoAspect?: number) => {
    currentExternalTex = tex;
    if (tex) {
      screenMat.map = tex;
      const frameAspect = screen.width / screen.height;
      const vAspect =
        videoAspect && Number.isFinite(videoAspect) && videoAspect > 0.1 ? videoAspect : frameAspect;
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
    for (let i = 0; i < garlandBulbs.length; i++) {
      garlandBulbs[i].emissiveIntensity = 0.6 + Math.sin(elapsed * 2.3 + i * 1.1) * 0.38;
    }

    if (snowPoints && snowPositions) {
      snowPoints.visible = quality !== 'low';
      if (quality !== 'low') {
        const pos = snowPoints.geometry.attributes.position as THREE.BufferAttribute;
        const maxY = roomType === 'cabin' ? 4.8 : 8.8;
        for (let i = 0; i < snowPositions.length; i += 3) {
          snowPositions[i + 1] -= dt * 0.58;
          if (snowPositions[i + 1] < 0.05) snowPositions[i + 1] = maxY;
          snowPositions[i] += Math.sin(elapsed * 0.8 + i) * dt * 0.12;
        }
        pos.needsUpdate = true;
      }
    }

    if (flameMeshes.length > 0) {
      flameMeshes.forEach((fm, i) => {
        fm.scale.y = 0.88 + Math.sin(elapsed * (9 + i * 3) + i) * 0.18;
        fm.scale.x = 0.92 + Math.cos(elapsed * (7 + i * 2) + i) * 0.1;
      });
    }
    if (fireLight) {
      fireLight.intensity = 3.1 + Math.sin(elapsed * 11) * 0.45 + Math.cos(elapsed * 17) * 0.25;
    }
    if (emberPoints && emberPositions) {
      emberPoints.visible = quality !== 'low';
      if (quality !== 'low') {
        const pos = emberPoints.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < emberPositions.length; i += 3) {
          emberPositions[i + 1] += dt * (isNewYear ? 0.65 : 0.22);
          if (emberPositions[i + 1] > 4.6) emberPositions[i + 1] = 0.6;
          emberPositions[i] += Math.sin(elapsed * 1.4 + i) * dt * 0.16;
        }
        pos.needsUpdate = true;
      }
    }

    if (quality === 'low') {
      screenBounceLight.intensity = currentExternalTex ? 1.4 : 0.95;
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
