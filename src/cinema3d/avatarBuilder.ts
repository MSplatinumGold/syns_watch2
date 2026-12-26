import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  CINEMA_3D_SKIN_HEX,
  type Cinema3DAvatarConfig,
} from '../types/cinema3d.ts';

export interface AvatarRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  torsoPivot: THREE.Group;
  headPivot: THREE.Group;
  headMeshGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  popcornCup: THREE.Group;
  nameSprite: THREE.Sprite;
  speechSprite: THREE.Sprite;
  speechHideAt: number;
  baseTorsoY: number;
  baseHeadY: number;
  dispose: () => void;
}

function createFaceTexture(
  skinHex: string,
  gender: 'male' | 'female',
  expression: 'normal' | 'happy' | 'sleep' | 'angry' | 'kiss' = 'normal'
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = skinHex;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle rosy cheeks
  ctx.fillStyle = gender === 'female' ? 'rgba(244, 114, 142, 0.34)' : 'rgba(235, 130, 120, 0.16)';
  ctx.beginPath();
  ctx.ellipse(66, 152, 24, 14, 0, 0, Math.PI * 2);
  ctx.ellipse(190, 152, 24, 14, 0, 0, Math.PI * 2);
  ctx.fill();

  const eyeY = 114;
  const leftX = 88;
  const rightX = 168;

  // Eyebrows
  ctx.strokeStyle = '#241812';
  ctx.lineWidth = gender === 'female' ? 7 : 10;
  ctx.lineCap = 'round';
  if (expression === 'angry') {
    ctx.beginPath();
    ctx.moveTo(64, 78);
    ctx.lineTo(106, 94);
    ctx.moveTo(192, 78);
    ctx.lineTo(150, 94);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(68, 86);
    ctx.quadraticCurveTo(88, 76, 108, 85);
    ctx.moveTo(148, 85);
    ctx.quadraticCurveTo(168, 76, 188, 86);
    ctx.stroke();
  }

  // Eyes
  if (expression === 'sleep' || expression === 'kiss') {
    ctx.strokeStyle = '#181414';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(leftX, eyeY + 6, 16, Math.PI * 0.1, Math.PI * 0.9);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(rightX, eyeY + 6, 16, Math.PI * 0.1, Math.PI * 0.9);
    ctx.stroke();
  } else if (expression === 'happy') {
    ctx.strokeStyle = '#181414';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(leftX, eyeY + 12, 16, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(rightX, eyeY + 12, 16, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
  } else {
    ctx.fillStyle = '#171417';
    ctx.beginPath();
    ctx.ellipse(leftX, eyeY, 13, 18, 0, 0, Math.PI * 2);
    ctx.ellipse(rightX, eyeY, 13, 18, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cute white specular highlights
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(leftX - 4, eyeY - 6, 5, 0, Math.PI * 2);
    ctx.arc(rightX - 4, eyeY - 6, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(leftX + 4, eyeY + 6, 2.5, 0, Math.PI * 2);
    ctx.arc(rightX + 4, eyeY + 6, 2.5, 0, Math.PI * 2);
    ctx.fill();

    if (gender === 'female') {
      ctx.strokeStyle = '#171417';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(leftX - 11, eyeY - 11);
      ctx.lineTo(leftX - 21, eyeY - 18);
      ctx.moveTo(rightX + 11, eyeY - 11);
      ctx.lineTo(rightX + 21, eyeY - 18);
      ctx.stroke();
    }
  }

  // Mouth
  ctx.strokeStyle = gender === 'female' ? '#a23b4e' : '#3a231c';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  if (expression === 'kiss') {
    ctx.fillStyle = '#e11d48';
    ctx.beginPath();
    ctx.arc(128, 174, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fecdd3';
    ctx.beginPath();
    ctx.arc(125, 171, 3, 0, Math.PI * 2);
    ctx.fill();
  } else if (expression === 'happy') {
    ctx.fillStyle = '#7f1d1d';
    ctx.beginPath();
    ctx.arc(128, 162, 26, 0, Math.PI, false);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#f87171';
    ctx.beginPath();
    ctx.ellipse(128, 178, 12, 6, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (expression === 'angry') {
    ctx.beginPath();
    ctx.arc(128, 186, 22, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
  } else if (expression === 'sleep') {
    ctx.beginPath();
    ctx.arc(128, 174, 8, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(128, 152, 28, Math.PI * 0.22, Math.PI * 0.78);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createNameTagTexture(nickname: string, prefix?: string, isSelf = false): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 128);

  const label = nickname.slice(0, 18) || 'Гость';
  const cleanPrefix = (prefix || '').trim().slice(0, 14);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Pill background
  ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
  const nickW = ctx.measureText(label).width;
  const boxW = Math.min(480, Math.max(150, nickW + 52));
  const boxH = cleanPrefix ? 96 : 60;
  const x = (512 - boxW) / 2;
  const y = (128 - boxH) / 2;

  ctx.fillStyle = isSelf ? 'rgba(225, 29, 72, 0.85)' : 'rgba(12, 16, 28, 0.82)';
  ctx.strokeStyle = isSelf ? 'rgba(255, 200, 210, 0.8)' : 'rgba(148, 163, 184, 0.5)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(x, y, boxW, boxH, 22);
  ctx.fill();
  ctx.stroke();

  if (cleanPrefix) {
    ctx.font = '600 22px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#f0abfc';
    ctx.fillText(cleanPrefix, 256, y + 28);
    ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, 256, y + 66);
  } else {
    ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, 256, 64);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function drawSpeechBubbleTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 176;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 176);

  const clean = text.trim().slice(0, 80);
  ctx.font = '600 28px system-ui, -apple-system, sans-serif';
  // Word wrap into max 2 lines
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (ctx.measureText(candidate).width <= 430) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = w.slice(0, 26);
      if (lines.length === 1) break;
    }
  }
  if (current && lines.length < 2) lines.push(current);

  const maxLineW = Math.max(
    120,
    ...lines.map((l) => ctx.measureText(l).width)
  );
  const boxW = Math.min(488, maxLineW + 48);
  const boxH = lines.length > 1 ? 104 : 68;
  const x = (512 - boxW) / 2;
  const y = lines.length > 1 ? 30 : 54;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.32)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(x, y, boxW, boxH, 24);
  ctx.fill();
  ctx.stroke();

  // Bubble pointer tail
  ctx.beginPath();
  ctx.moveTo(240, y + boxH - 2);
  ctx.lineTo(256, y + boxH + 22);
  ctx.lineTo(272, y + boxH - 2);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.fill();

  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (lines.length === 1) {
    ctx.fillText(lines[0], 256, y + boxH / 2);
  } else {
    ctx.fillText(lines[0], 256, y + 34);
    ctx.fillText(lines[1], 256, y + 72);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds a stylized Roblox-inspired composite avatar (seated pose, facing local -Z).
 * Budget: ~1,200 - 2,600 triangles per character (smooth RoundedBox limbs & layered hair/outfit).
 */
export function buildRobloxAvatar(
  config: Cinema3DAvatarConfig,
  nickname: string,
  prefix: string | undefined,
  isSelf: boolean,
  castShadows: boolean,
  pose: 'seated' | 'standing' | 'lounging' = 'seated'
): AvatarRig {
  const disposablesGeo: THREE.BufferGeometry[] = [];
  const disposablesMat: THREE.Material[] = [];
  const disposablesTex: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposablesGeo.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposablesMat.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    disposablesTex.push(t);
    return t;
  };

  const isFemale = config.gender === 'female';
  const skinHex = CINEMA_3D_SKIN_HEX[config.skinTone] || CINEMA_3D_SKIN_HEX[1];

  const skinMat = trackMat(
    new THREE.MeshStandardMaterial({ color: skinHex, roughness: 0.62, metalness: 0.02 })
  );
  const topMat = trackMat(
    new THREE.MeshStandardMaterial({ color: config.topColor, roughness: 0.78, metalness: 0.04 })
  );
  const topAccentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(config.topColor).offsetHSL(0, 0, isFemale ? 0.08 : -0.1),
      roughness: 0.68,
      metalness: 0.05,
    })
  );
  const pantsMat = trackMat(
    new THREE.MeshStandardMaterial({ color: config.pantsColor, roughness: 0.82, metalness: 0.04 })
  );
  const shoeMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#171717', roughness: 0.48, metalness: 0.15 })
  );
  const shoeSoleMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#e5e7eb', roughness: 0.65, metalness: 0.05 })
  );
  const hairMat = trackMat(
    new THREE.MeshStandardMaterial({ color: config.hairColor, roughness: 0.56, metalness: 0.08 })
  );

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  // Hip height: seated aligns onto cinema seat cushion top (y = 0.46), lounging rests flat on bed (y = 0.14), standing rests feet at y = 0
  const isStanding = pose === 'standing';
  const isLounging = pose === 'lounging';
  const seatTopY = isStanding ? 0.8 : isLounging ? 0.14 : 0.46;
  const baseTorsoY = isLounging ? seatTopY + 0.04 : seatTopY + 0.08;
  const torsoPivot = new THREE.Group();
  torsoPivot.rotation.order = 'YXZ';
  torsoPivot.position.set(0, baseTorsoY, isStanding ? 0 : isLounging ? 0.14 : 0.06);
  bodyGroup.add(torsoPivot);

  const addMesh = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(trackGeo(geo), mat);
    m.position.set(x, y, z);
    m.castShadow = castShadows;
    m.receiveShadow = castShadows;
    parent.add(m);
    return m;
  };

  // --- Torso (Roblox-style beveled block; female has subtly tapered waist) ---
  const torsoH = isFemale ? 0.72 : 0.76;
  const torsoW = isFemale ? 0.64 : 0.74;
  const torsoD = isFemale ? 0.36 : 0.4;
  addMesh(torsoPivot, new RoundedBoxGeometry(torsoW, torsoH, torsoD, 3, 0.075), topMat, 0, torsoH / 2, 0);

  // Female subtle waist cinch / skirt flare detail
  if (isFemale) {
    addMesh(torsoPivot, new RoundedBoxGeometry(0.58, 0.22, 0.33, 3, 0.06), topMat, 0, 0.14, 0);
  }

  // Outfit details (distinct silhouette & accents)
  if (config.outfitStyle === 'hoodie') {
    // Hood rim behind neck + kangaroo front pocket + drawstrings
    addMesh(torsoPivot, new RoundedBoxGeometry(torsoW * 0.86, 0.18, 0.22, 3, 0.07), topAccentMat, 0, torsoH + 0.02, 0.13);
    addMesh(torsoPivot, new RoundedBoxGeometry(torsoW * 0.62, 0.22, 0.05, 2, 0.02), topAccentMat, 0, 0.2, -torsoD / 2 - 0.02);
    const cordMat = trackMat(new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.7 }));
    addMesh(torsoPivot, new THREE.CylinderGeometry(0.012, 0.012, 0.24, 6), cordMat, -0.09, torsoH - 0.16, -torsoD / 2 - 0.025);
    addMesh(torsoPivot, new THREE.CylinderGeometry(0.012, 0.012, 0.24, 6), cordMat, 0.09, torsoH - 0.16, -torsoD / 2 - 0.025);
  } else if (config.outfitStyle === 'jacket') {
    // Open jacket lapels + inner white shirt stripe + zipper detail
    const teeMat = trackMat(new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.85 }));
    addMesh(torsoPivot, new RoundedBoxGeometry(0.24, torsoH * 0.96, 0.035, 2, 0.015), teeMat, 0, torsoH / 2, -torsoD / 2 - 0.015);
    addMesh(torsoPivot, new RoundedBoxGeometry(0.11, torsoH * 0.9, 0.045, 2, 0.015), topAccentMat, -0.17, torsoH / 2, -torsoD / 2 - 0.02);
    addMesh(torsoPivot, new RoundedBoxGeometry(0.11, torsoH * 0.9, 0.045, 2, 0.015), topAccentMat, 0.17, torsoH / 2, -torsoD / 2 - 0.02);
    addMesh(torsoPivot, new RoundedBoxGeometry(torsoW * 0.9, 0.12, torsoD * 0.95, 2, 0.04), topAccentMat, 0, torsoH - 0.03, 0.03);
  } else if (config.outfitStyle === 'sweater') {
    // Ribbed cozy collar + bottom hem + diagonal stripe
    addMesh(torsoPivot, new RoundedBoxGeometry(torsoW * 0.62, 0.11, torsoD * 0.85, 3, 0.045), topAccentMat, 0, torsoH + 0.01, 0);
    addMesh(torsoPivot, new RoundedBoxGeometry(torsoW * 1.03, 0.09, torsoD * 1.03, 2, 0.03), topAccentMat, 0, 0.06, 0);
    const stripeMat = trackMat(new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.78 }));
    addMesh(torsoPivot, new RoundedBoxGeometry(torsoW * 1.01, 0.07, torsoD * 1.02, 2, 0.02), stripeMat, 0, torsoH * 0.52, 0);
  } else {
    // T-shirt crisp round collar
    addMesh(torsoPivot, new THREE.TorusGeometry(0.145, 0.028, 8, 16), topAccentMat, 0, torsoH + 0.005, 0).rotation.x = Math.PI / 2;
  }

  // Pelvis block (grounds avatar nicely on seat cushion)
  addMesh(torsoPivot, new RoundedBoxGeometry(torsoW * 0.94, 0.22, torsoD * 0.98, 2, 0.05), pantsMat, 0, -0.02, 0.01);

  // --- Head & Neck ---
  const neckMat = skinMat;
  addMesh(torsoPivot, new THREE.CylinderGeometry(0.11, 0.12, 0.14, 12), neckMat, 0, torsoH + 0.06, 0);

  const baseHeadY = torsoH + 0.14;
  const headPivot = new THREE.Group();
  headPivot.position.set(0, baseHeadY, 0);
  torsoPivot.add(headPivot);

  const headMeshGroup = new THREE.Group();
  headPivot.add(headMeshGroup);

  // Classic Roblox cylinder-rounded head (smooth beveled vertical cylinder)
  const faceTex = trackTex(createFaceTexture(skinHex, config.gender, 'normal'));
  const faceMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: faceTex,
      roughness: 0.58,
      metalness: 0.02,
    })
  );
  // Head box with strong corner rounding so it looks unmistakably like polished Roblox R15
  const headGeo = new RoundedBoxGeometry(0.5, 0.48, 0.46, 5, 0.12);
  const headMesh = addMesh(headMeshGroup, headGeo, skinMat, 0, 0.24, 0);
  void headMesh;

  // Front face decal curved slightly forward (-Z is forward!)
  const facePlaneGeo = trackGeo(new THREE.PlaneGeometry(0.36, 0.34));
  const facePlane = new THREE.Mesh(facePlaneGeo, faceMat);
  facePlane.position.set(0, 0.23, -0.236);
  facePlane.rotation.y = Math.PI; // normal faces -Z
  headMeshGroup.add(facePlane);

  // Hair styles (composite sculpted volumes)
  const hair = config.hairStyle;
  // Base skull cap
  addMesh(headMeshGroup, new RoundedBoxGeometry(0.54, 0.22, 0.5, 4, 0.09), hairMat, 0, 0.43, 0.01);
  // Back hair shell
  addMesh(headMeshGroup, new RoundedBoxGeometry(0.52, 0.36, 0.16, 3, 0.06), hairMat, 0, 0.26, 0.2);

  if (hair === 'spiky') {
    for (let i = -2; i <= 2; i++) {
      const spike = addMesh(headMeshGroup, new THREE.ConeGeometry(0.085, 0.22, 7), hairMat, i * 0.09, 0.57, -0.05 + Math.abs(i) * 0.03);
      spike.rotation.x = -0.35;
      spike.rotation.z = -i * 0.14;
    }
    addMesh(headMeshGroup, new RoundedBoxGeometry(0.46, 0.12, 0.12, 2, 0.04), hairMat, 0, 0.42, -0.21);
  } else if (hair === 'long') {
    // Flowing sides + long back drape
    addMesh(headMeshGroup, new RoundedBoxGeometry(0.14, 0.52, 0.36, 3, 0.05), hairMat, -0.26, 0.14, 0.04);
    addMesh(headMeshGroup, new RoundedBoxGeometry(0.14, 0.52, 0.36, 3, 0.05), hairMat, 0.26, 0.14, 0.04);
    addMesh(headMeshGroup, new RoundedBoxGeometry(0.52, 0.54, 0.18, 3, 0.06), hairMat, 0, 0.08, 0.24);
    addMesh(headMeshGroup, new RoundedBoxGeometry(0.48, 0.11, 0.11, 2, 0.04), hairMat, -0.02, 0.43, -0.22);
  } else if (hair === 'ponytail') {
    addMesh(headMeshGroup, new RoundedBoxGeometry(0.46, 0.11, 0.11, 2, 0.04), hairMat, 0, 0.43, -0.22);
    const tailBandMat = trackMat(new THREE.MeshStandardMaterial({ color: config.topColor, roughness: 0.5 }));
    addMesh(headMeshGroup, new THREE.TorusGeometry(0.08, 0.025, 8, 12), tailBandMat, 0, 0.36, 0.28);
    const tail = addMesh(headMeshGroup, new RoundedBoxGeometry(0.18, 0.42, 0.18, 3, 0.07), hairMat, 0, 0.18, 0.36);
    tail.rotation.x = 0.28;
  } else if (hair === 'bun') {
    addMesh(headMeshGroup, new RoundedBoxGeometry(0.46, 0.11, 0.11, 2, 0.04), hairMat, 0, 0.43, -0.22);
    addMesh(headMeshGroup, new THREE.SphereGeometry(0.15, 12, 10), hairMat, 0, 0.58, 0.12);
    const bandMat = trackMat(new THREE.MeshStandardMaterial({ color: config.topColor, roughness: 0.5 }));
    addMesh(headMeshGroup, new THREE.TorusGeometry(0.12, 0.022, 8, 14), bandMat, 0, 0.51, 0.12).rotation.x = Math.PI / 2;
  } else {
    // Classic neat short hair with front swoop
    addMesh(headMeshGroup, new RoundedBoxGeometry(0.5, 0.12, 0.14, 3, 0.045), hairMat, 0, 0.43, -0.2);
    addMesh(headMeshGroup, new RoundedBoxGeometry(0.09, 0.2, 0.34, 2, 0.03), hairMat, -0.26, 0.32, 0.04);
    addMesh(headMeshGroup, new RoundedBoxGeometry(0.09, 0.2, 0.34, 2, 0.03), hairMat, 0.26, 0.32, 0.04);
  }

  // Accessories
  if (config.accessory === 'glasses') {
    const frameMat = trackMat(new THREE.MeshStandardMaterial({ color: '#111827', metalness: 0.7, roughness: 0.25 }));
    const lensMat = trackMat(
      new THREE.MeshPhysicalMaterial({ color: '#93c5fd', transparent: true, opacity: 0.35, roughness: 0.1, metalness: 0.1 })
    );
    addMesh(headMeshGroup, new THREE.TorusGeometry(0.075, 0.012, 6, 16), frameMat, -0.095, 0.26, -0.255);
    addMesh(headMeshGroup, new THREE.TorusGeometry(0.075, 0.012, 6, 16), frameMat, 0.095, 0.26, -0.255);
    addMesh(headMeshGroup, new THREE.CircleGeometry(0.07, 14), lensMat, -0.095, 0.26, -0.252).rotation.y = Math.PI;
    addMesh(headMeshGroup, new THREE.CircleGeometry(0.07, 14), lensMat, 0.095, 0.26, -0.252).rotation.y = Math.PI;
    addMesh(headMeshGroup, new THREE.BoxGeometry(0.05, 0.016, 0.016), frameMat, 0, 0.26, -0.255);
  } else if (config.accessory === 'headphones') {
    const hpMat = trackMat(new THREE.MeshStandardMaterial({ color: '#1f2937', metalness: 0.55, roughness: 0.32 }));
    const hpGlow = trackMat(
      new THREE.MeshStandardMaterial({ color: '#38bdf8', emissive: '#38bdf8', emissiveIntensity: 0.9, roughness: 0.25 })
    );
    addMesh(headMeshGroup, new THREE.TorusGeometry(0.285, 0.032, 8, 20, Math.PI), hpMat, 0, 0.29, 0);
    addMesh(headMeshGroup, new THREE.CylinderGeometry(0.11, 0.11, 0.07, 14), hpMat, -0.29, 0.25, 0).rotation.z = Math.PI / 2;
    addMesh(headMeshGroup, new THREE.CylinderGeometry(0.11, 0.11, 0.07, 14), hpMat, 0.29, 0.25, 0).rotation.z = Math.PI / 2;
    addMesh(headMeshGroup, new THREE.TorusGeometry(0.068, 0.012, 6, 14), hpGlow, -0.328, 0.25, 0).rotation.y = Math.PI / 2;
    addMesh(headMeshGroup, new THREE.TorusGeometry(0.068, 0.012, 6, 14), hpGlow, 0.328, 0.25, 0).rotation.y = Math.PI / 2;
  } else if (config.accessory === 'cap') {
    const capMat = trackMat(new THREE.MeshStandardMaterial({ color: config.topColor, roughness: 0.72 }));
    addMesh(headMeshGroup, new THREE.SphereGeometry(0.295, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), capMat, 0, 0.37, 0);
    addMesh(headMeshGroup, new RoundedBoxGeometry(0.46, 0.04, 0.28, 2, 0.015), capMat, 0, 0.38, -0.32);
  }

  // --- Articulated Arms (shoulders attached to torsoPivot) ---
  const armW = isFemale ? 0.22 : 0.26;
  const armH = 0.62;
  const sleeveMat = config.outfitStyle === 'tshirt' ? skinMat : topMat;

  const makeArm = (side: -1 | 1) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * (torsoW / 2 + armW / 2 + 0.015), torsoH - 0.1, 0);
    torsoPivot.add(pivot);

    // Upper sleeve
    addMesh(pivot, new RoundedBoxGeometry(armW, 0.34, armW, 3, 0.06), topMat, 0, -0.1, 0);
    // Forearm
    addMesh(pivot, new RoundedBoxGeometry(armW * 0.94, 0.32, armW * 0.94, 3, 0.055), sleeveMat, 0, -0.36, 0);
    // Hand
    addMesh(pivot, new RoundedBoxGeometry(armW * 0.86, 0.14, armW * 0.86, 3, 0.05), skinMat, 0, -armH + 0.06, 0);
    return pivot;
  };
  const leftArmPivot = makeArm(-1);
  const rightArmPivot = makeArm(1);

  // Relaxed resting arm angle (positive +X rotation moves downward -Y arms forward toward -Z lap/armrest)
  leftArmPivot.rotation.x = isStanding ? 0.05 : 0.48;
  leftArmPivot.rotation.z = isStanding ? -0.08 : -0.05;
  rightArmPivot.rotation.x = isStanding ? 0.05 : 0.48;
  rightArmPivot.rotation.z = isStanding ? 0.08 : 0.05;

  // --- Popcorn Cup Prop (hidden unless 'popcorn' action plays) ---
  const popcornCup = new THREE.Group();
  const cupMat = trackMat(new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.6 }));
  const stripeCupMat = trackMat(new THREE.MeshStandardMaterial({ color: '#fef2f2', roughness: 0.65 }));
  const cornMat = trackMat(new THREE.MeshStandardMaterial({ color: '#fde047', roughness: 0.85 }));
  addMesh(popcornCup, new THREE.CylinderGeometry(0.11, 0.08, 0.22, 10), cupMat, 0, 0, 0);
  addMesh(popcornCup, new THREE.CylinderGeometry(0.112, 0.098, 0.06, 10), stripeCupMat, 0, 0.03, 0);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    addMesh(popcornCup, new THREE.SphereGeometry(0.042, 6, 5), cornMat, Math.cos(a) * 0.05, 0.125, Math.sin(a) * 0.05);
  }
  addMesh(popcornCup, new THREE.SphereGeometry(0.05, 6, 5), cornMat, 0, 0.145, 0);
  popcornCup.position.set(0, -armH + 0.04, -0.12);
  popcornCup.rotation.x = -1.35; // counter-rotates +1.35 arm pitch so cup stays upright!
  popcornCup.visible = false;
  rightArmPivot.add(popcornCup);

  // --- Legs (standing straight down to y=0, or seated bent forward onto cushion) ---
  const legW = isFemale ? 0.24 : 0.28;
  const makeLeg = (side: -1 | 1) => {
    const pivot = new THREE.Group();
    pivot.position.set(
      side * (legW / 2 + 0.03),
      isStanding ? seatTopY : seatTopY + 0.04,
      isStanding ? 0 : 0.02
    );
    bodyGroup.add(pivot);

    if (isStanding) {
      // Straight thigh + shin down to shoe sole at y=0
      addMesh(pivot, new RoundedBoxGeometry(legW, 0.4, 0.26, 3, 0.055), pantsMat, 0, -0.2, 0);
      addMesh(pivot, new RoundedBoxGeometry(legW * 0.94, 0.36, 0.24, 3, 0.055), pantsMat, 0, -0.52, 0);
      addMesh(pivot, new RoundedBoxGeometry(legW * 0.96, 0.13, 0.35, 3, 0.045), shoeMat, 0, -0.71, -0.05);
      addMesh(pivot, new RoundedBoxGeometry(legW * 0.98, 0.035, 0.36, 2, 0.015), shoeSoleMat, 0, -0.785, -0.05);
    } else if (isLounging) {
      // Straight cozy legs resting flat forward along the bed mattress (-Z)
      addMesh(pivot, new RoundedBoxGeometry(legW, 0.23, 0.48, 3, 0.058), pantsMat, 0, 0.0, -0.18);
      addMesh(pivot, new RoundedBoxGeometry(legW * 0.94, 0.21, 0.46, 3, 0.055), pantsMat, 0, -0.01, -0.58);
      // Soft socks / feet tipped slightly upward
      addMesh(pivot, new RoundedBoxGeometry(legW * 0.94, 0.2, 0.16, 3, 0.05), shoeSoleMat, 0, 0.05, -0.84);
    } else {
      // Thigh extending forward along -Z
      addMesh(pivot, new RoundedBoxGeometry(legW, 0.24, 0.56, 3, 0.06), pantsMat, 0, 0.02, -0.26);
      // Shin dropping straight down
      addMesh(pivot, new RoundedBoxGeometry(legW * 0.94, 0.44, 0.24, 3, 0.055), pantsMat, 0, -0.22, -0.48);
      // Sneaker
      addMesh(pivot, new RoundedBoxGeometry(legW * 0.96, 0.13, 0.34, 3, 0.045), shoeMat, 0, -0.42, -0.54);
      addMesh(pivot, new RoundedBoxGeometry(legW * 0.98, 0.035, 0.35, 2, 0.015), shoeSoleMat, 0, -0.475, -0.54);
    }
    return pivot;
  };
  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);

  // --- Overhead Nameplate Sprite ---
  const nameTex = trackTex(createNameTagTexture(nickname, prefix, isSelf));
  const nameMat = trackMat(
    new THREE.SpriteMaterial({ map: nameTex, transparent: true, depthTest: false })
  );
  const nameSprite = new THREE.Sprite(nameMat);
  nameSprite.scale.set(1.55, 0.39, 1);
  nameSprite.position.set(0, baseTorsoY + baseHeadY + 0.92, 0.06);
  nameSprite.renderOrder = 20;
  root.add(nameSprite);

  // --- Overhead Speech Bubble Sprite (hidden until chat message arrives) ---
  const speechMat = trackMat(
    new THREE.SpriteMaterial({ transparent: true, depthTest: false })
  );
  const speechSprite = new THREE.Sprite(speechMat);
  speechSprite.scale.set(2.35, 0.81, 1);
  speechSprite.position.set(0, baseTorsoY + baseHeadY + 1.48, 0.06);
  speechSprite.visible = false;
  speechSprite.renderOrder = 22;
  root.add(speechSprite);

  return {
    root,
    bodyGroup,
    torsoPivot,
    headPivot,
    headMeshGroup,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    popcornCup,
    nameSprite,
    speechSprite,
    speechHideAt: 0,
    baseTorsoY,
    baseHeadY,
    dispose: () => {
      for (const g of disposablesGeo) g.dispose();
      for (const m of disposablesMat) m.dispose();
      for (const t of disposablesTex) t.dispose();
      if (speechSprite.material.map) speechSprite.material.map.dispose();
    },
  };
}
