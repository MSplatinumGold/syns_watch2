import * as THREE from 'three';
import {
  CINEMA_3D_ACTIONS,
  type Cinema3DActionEvent,
  type Cinema3DActionId,
} from '../types/cinema3d.ts';
import type { AvatarRig } from './avatarBuilder.ts';

interface ActiveAvatarAction {
  action: Cinema3DActionId;
  startedAt: number;
  endsAt: number;
  isNeighbor: boolean;
  /** True for the player who initiated the hug/kiss, false for the receiving partner */
  isInitiator: boolean;
  /** Direction toward partner in local X (-1 left, +1 right, 0 front/self) */
  partnerSide: number;
  /** Horizontal distance between the two seats in meters */
  partnerDist: number;
}

interface FloatingParticle {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface FlyingProjectile {
  sprite: THREE.Sprite;
  start: THREE.Vector3;
  end: THREE.Vector3;
  progress: number;
  duration: number;
}

function createEmojiSpriteTexture(emoji: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 96, 96);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '68px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  ctx.fillText(emoji, 48, 52);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const ACTION_DURATION_MAP = new Map<Cinema3DActionId, number>(
  CINEMA_3D_ACTIONS.map((a) => [a.id, a.durationMs])
);

const _origin = new THREE.Vector3();
const _target = new THREE.Vector3();
const _mid = new THREE.Vector3();

export class Cinema3DAnimationController {
  private scene: THREE.Scene;
  private activeActions = new Map<string, ActiveAvatarAction>();
  private particles: FloatingParticle[] = [];
  private projectiles: FlyingProjectile[] = [];
  private emojiTexCache = new Map<string, THREE.CanvasTexture>();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  private getEmojiTex(emoji: string): THREE.CanvasTexture {
    let tex = this.emojiTexCache.get(emoji);
    if (!tex) {
      tex = createEmojiSpriteTexture(emoji);
      this.emojiTexCache.set(emoji, tex);
    }
    return tex;
  }

  private spawnBurst(pos: THREE.Vector3, emoji: string, count: number, spread = 0.55) {
    const tex = this.getEmojiTex(emoji);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        opacity: 1,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(
        pos.x + (Math.random() - 0.5) * spread,
        pos.y + Math.random() * 0.25,
        pos.z + (Math.random() - 0.5) * spread
      );
      const s = 0.26 + Math.random() * 0.16;
      sprite.scale.set(s, s, 1);
      sprite.renderOrder = 25;
      this.scene.add(sprite);

      this.particles.push({
        sprite,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 0.5,
          0.7 + Math.random() * 0.55,
          (Math.random() - 0.5) * 0.5
        ),
        life: 0,
        maxLife: 1.4 + Math.random() * 0.7,
      });
    }
  }

  private spawnProjectile(fromPos: THREE.Vector3, toPos: THREE.Vector3, emoji: string) {
    const mat = new THREE.SpriteMaterial({
      map: this.getEmojiTex(emoji),
      transparent: true,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(0.55, 0.55, 1);
    sprite.position.copy(fromPos);
    sprite.renderOrder = 28;
    this.scene.add(sprite);
    this.projectiles.push({
      sprite,
      start: fromPos.clone(),
      end: toPos.clone(),
      progress: 0,
      duration: 1.05,
    });
  }

  public triggerEvent(
    event: Cinema3DActionEvent,
    rigs: Map<string, AvatarRig>,
    seatIndexByUser: Map<string, number>
  ) {
    const duration = ACTION_DURATION_MAP.get(event.action) ?? 2600;
    const now = performance.now();

    const fromRig = rigs.get(event.fromUserId);
    const targetRig = event.targetUserId ? rigs.get(event.targetUserId) : undefined;

    let sideForFrom = 0;
    let sideForTarget = 0;
    let partnerDist = 0;
    if (event.targetUserId && event.isNeighbor) {
      const sA = seatIndexByUser.get(event.fromUserId) ?? 0;
      const sB = seatIndexByUser.get(event.targetUserId) ?? 0;
      sideForFrom = sB > sA ? 1 : -1;
      sideForTarget = -sideForFrom;
      if (fromRig && targetRig) {
        partnerDist = Math.hypot(
          targetRig.root.position.x - fromRig.root.position.x,
          targetRig.root.position.z - fromRig.root.position.z
        );
      }
    }

    this.activeActions.set(event.fromUserId, {
      action: event.action,
      startedAt: now,
      endsAt: now + duration,
      isNeighbor: event.isNeighbor,
      isInitiator: true,
      partnerSide: sideForFrom,
      partnerDist,
    });

    if (fromRig) {
      _origin.copy(fromRig.root.position);
      _origin.y += 1.65;
    }

    if (event.action === 'kiss') {
      if (fromRig && targetRig) {
        _target.copy(targetRig.root.position);
        _target.y += 1.65;
        if (event.isNeighbor) {
          this.activeActions.set(event.targetUserId!, {
            action: 'kiss',
            startedAt: now,
            endsAt: now + duration,
            isNeighbor: true,
            isInitiator: false,
            partnerSide: sideForTarget,
            partnerDist,
          });
          _mid.addVectors(_origin, _target).multiplyScalar(0.5);
          this.spawnBurst(_mid, '❤️', 6, 0.45);
          this.spawnBurst(_mid, '💋', 2, 0.3);
        } else {
          // Distant kiss -> air kiss projectile arc across cinema hall!
          this.spawnProjectile(_origin, _target, '💋');
        }
      } else if (fromRig) {
        this.spawnBurst(_origin, '💋', 3, 0.4);
      }
    } else if (event.action === 'hug') {
      if (fromRig && targetRig) {
        _target.copy(targetRig.root.position);
        _target.y += 1.5;
        if (event.isNeighbor) {
          this.activeActions.set(event.targetUserId!, {
            action: 'hug',
            startedAt: now,
            endsAt: now + duration,
            isNeighbor: true,
            isInitiator: false,
            partnerSide: sideForTarget,
            partnerDist,
          });
          _mid.addVectors(_origin, _target).multiplyScalar(0.5);
          if (partnerDist > 1.8) {
            this.spawnProjectile(_origin, _target, '🤗');
          } else {
            this.spawnBurst(_mid, '💖', 5, 0.48);
          }
        } else {
          this.spawnProjectile(_origin, _target, '🤗');
        }
      } else if (fromRig) {
        this.spawnBurst(_origin, '🤗', 2, 0.35);
      }
    } else if (fromRig) {
      if (event.action === 'heart') this.spawnBurst(_origin, '❤️', 6, 0.6);
      else if (event.action === 'laugh') this.spawnBurst(_origin, '😂', 4, 0.5);
      else if (event.action === 'sleep') this.spawnBurst(_origin, '💤', 3, 0.35);
      else if (event.action === 'angry') this.spawnBurst(_origin, '💢', 3, 0.4);
      else if (event.action === 'clap') this.spawnBurst(_origin, '👏', 3, 0.45);
      else if (event.action === 'dance') this.spawnBurst(_origin, '🎵', 4, 0.6);
      else if (event.action === 'wave') this.spawnBurst(_origin, '👋', 1, 0.25);
    }
  }

  public update(
    dt: number,
    elapsed: number,
    rigs: Map<string, AvatarRig>,
    targetHeadAngles: Map<string, { yaw: number; pitch: number }>,
    bedContext?: {
      posesByUser: Map<string, string | undefined>;
      seatByUser: Map<string, number>;
    }
  ) {
    const now = performance.now();

    // Update each avatar rig (idle breathing + bed pose + head look + active action overlay)
    rigs.forEach((rig, userId) => {
      const look = targetHeadAngles.get(userId) || { yaw: 0, pitch: 0 };
      const active = this.activeActions.get(userId);
      if (active && now >= active.endsAt) {
        this.activeActions.delete(userId);
      }
      const curAction = this.activeActions.get(userId);
      const t = curAction ? (now - curAction.startedAt) / 1000 : 0;

      // Default seated resting pose targets (torsoPivot uses YXZ; rotation.x > 0 swings downward -Y arms forward toward -Z)
      let torsoX = 0;
      let torsoY = 0;
      let torsoZ = 0;
      let torsoPosX = 0;
      let torsoPosY = rig.baseTorsoY + Math.sin(elapsed * 1.9 + userId.length) * 0.014;
      let torsoPosZ = bedContext ? 0.14 : 0.06;
      let headYaw = look.yaw;
      let headPitch = look.pitch;
      let headRoll = 0;
      let lArmX = 0.48;
      let lArmZ = -0.05;
      let rArmX = 0.48;
      let rArmZ = 0.05;
      let lLegY = 0;
      let rLegY = 0;
      let lLegZ = 0;
      let rLegZ = 0;
      let showPopcorn = false;

      // Apply cozy solo / paired bed poses when inside the Couple Cabin
      if (bedContext) {
        const pose = bedContext.posesByUser.get(userId) || 'sit_chill';
        const seatIdx = bedContext.seatByUser.get(userId) ?? 0;
        // seat 0 is left (-0.5), seat 1 is right (+0.5)
        const partnerSide = seatIdx === 0 ? 1 : -1;
        const breathe = Math.sin(elapsed * 1.7 + seatIdx * 1.1) * 0.015;

        switch (pose) {
          case 'sit_chill':
            torsoX = 0.36;
            torsoPosY = rig.baseTorsoY + breathe;
            headPitch = look.pitch - 0.28;
            lArmX = 0.56;
            rArmX = 0.56;
            lArmZ = -0.14;
            rArmZ = 0.14;
            break;
          case 'lie_back':
            torsoX = 1.08;
            torsoPosY = rig.baseTorsoY + 0.08 + breathe;
            torsoPosZ = 0.08;
            headPitch = look.pitch - 0.72;
            lArmX = 0.18;
            rArmX = 0.18;
            lArmZ = -0.4;
            rArmZ = 0.4;
            break;
          case 'lie_side_left':
            torsoY = 0.92;
            torsoZ = 0.58;
            torsoPosY = rig.baseTorsoY + 0.06 + breathe;
            headYaw = look.yaw - 0.52;
            headPitch = look.pitch - 0.18;
            lArmX = 0.92;
            rArmX = 1.08;
            lArmZ = 0.16;
            rArmZ = -0.22;
            lLegY = 0.2;
            rLegY = 0.24;
            break;
          case 'lie_side_right':
            torsoY = -0.92;
            torsoZ = -0.58;
            torsoPosY = rig.baseTorsoY + 0.06 + breathe;
            headYaw = look.yaw + 0.52;
            headPitch = look.pitch - 0.18;
            lArmX = 1.08;
            rArmX = 0.92;
            lArmZ = 0.22;
            rArmZ = -0.16;
            lLegY = -0.24;
            rLegY = -0.2;
            break;
          case 'lie_stomach':
            torsoX = -0.86;
            torsoPosY = rig.baseTorsoY + 0.16 + breathe;
            torsoPosZ = -0.12;
            headPitch = look.pitch + 0.74;
            lArmX = 1.65;
            rArmX = 1.65;
            lArmZ = 0.26;
            rArmZ = -0.26;
            break;
          case 'cuddle_spoon':
            if (seatIdx === 0) {
              // Back spoon wraps warmly around partner on the right
              torsoPosX = 0.26;
              torsoPosZ = 0.2;
              torsoY = -0.78;
              torsoX = 0.26;
              torsoZ = -0.26;
              headYaw = 0.36;
              headPitch = -0.12;
              lArmX = 1.38;
              rArmX = 1.2;
              lArmZ = 0.28;
              rArmZ = -0.14;
            } else {
              // Front spoon cozily nestled against partner
              torsoPosX = -0.18;
              torsoPosZ = 0.02;
              torsoY = -0.68;
              torsoX = 0.28;
              torsoZ = -0.22;
              headYaw = 0.44;
              headPitch = -0.16;
              lArmX = 0.92;
              rArmX = 0.92;
              lArmZ = 0.2;
              rArmZ = -0.2;
            }
            lLegY = -0.18;
            rLegY = -0.18;
            break;
          case 'head_on_chest':
            if (seatIdx === 0) {
              // Leaning back relaxed with right arm around partner
              torsoPosX = 0.12;
              torsoX = 0.44;
              headPitch = -0.28;
              headRoll = -0.12;
              lArmX = 0.55;
              lArmZ = -0.15;
              rArmX = 1.12;
              rArmZ = -0.45;
            } else {
              // Head resting tenderly onto partner's shoulder/chest
              torsoPosX = -0.32;
              torsoX = 0.4;
              torsoZ = 0.34;
              headYaw = 0.22;
              headRoll = 0.26;
              headPitch = -0.24;
              lArmX = 1.1;
              lArmZ = 0.28;
              rArmX = 0.72;
              rArmZ = 0.06;
            }
            break;
          case 'hold_hands':
            torsoPosX = partnerSide * 0.14;
            torsoX = 0.38;
            headPitch = -0.26;
            headRoll = -partnerSide * 0.08;
            if (seatIdx === 0) {
              rArmX = 0.95;
              rArmZ = -0.52;
              lArmX = 0.5;
              lArmZ = -0.14;
            } else {
              lArmX = 0.95;
              lArmZ = 0.52;
              rArmX = 0.5;
              rArmZ = 0.14;
            }
            break;
          case 'under_blanket':
            torsoPosX = partnerSide * 0.26;
            torsoX = 0.46;
            torsoZ = -partnerSide * 0.16;
            headPitch = -0.32;
            headRoll = -partnerSide * 0.18;
            lArmX = 0.78;
            rArmX = 0.78;
            lArmZ = 0.2;
            rArmZ = -0.2;
            break;
          case 'kiss_lying':
            torsoPosX = partnerSide * 0.26;
            torsoY = -partnerSide * 1.12;
            torsoX = -0.16;
            torsoZ = -partnerSide * 0.08;
            headYaw = -partnerSide * 0.22;
            headRoll = -partnerSide * 0.16;
            headPitch = -0.04;
            lArmX = 1.18;
            rArmX = 1.18;
            lArmZ = 0.2;
            rArmZ = -0.2;
            break;
        }
      }

      if (curAction) {
        switch (curAction.action) {
          case 'kiss': {
            if (curAction.isNeighbor && curAction.partnerSide !== 0) {
              const side = curAction.partnerSide;
              const isAcrossAisle = curAction.partnerDist > 1.8;
              torsoPosX = side * (isAcrossAisle ? 0.34 : curAction.isInitiator ? 0.3 : 0.22);
              torsoY = -side * (isAcrossAisle ? 0.92 : 1.06);
              torsoX = isAcrossAisle ? -0.18 : curAction.isInitiator ? -0.28 : -0.22;
              torsoZ = -side * 0.06;
              headYaw = -side * 0.24;
              headPitch = -0.05;
              headRoll = -side * 0.14;
              lArmX = isAcrossAisle ? 1.5 : 1.15;
              rArmX = isAcrossAisle ? 1.5 : 1.15;
              lArmZ = 0.18;
              rArmZ = -0.18;
            } else {
              // Blowing an air kiss forward toward -Z
              headPitch = 0.08;
              rArmX = 1.75 + Math.sin(t * 6) * 0.16;
              rArmZ = -0.24;
            }
            break;
          }
          case 'hug': {
            if (curAction.isNeighbor && curAction.partnerSide !== 0) {
              const side = curAction.partnerSide;
              const isAcrossAisle = curAction.partnerDist > 1.8;
              const squeeze = Math.sin(t * 4.5) * 0.04;
              torsoPosX = side * (isAcrossAisle ? 0.38 : curAction.isInitiator ? 0.34 : 0.24);
              torsoY = -side * (isAcrossAisle ? 0.96 : 1.14);
              torsoX = (isAcrossAisle ? -0.2 : curAction.isInitiator ? -0.24 : -0.18) - Math.abs(squeeze) * 0.5;
              torsoZ = -side * 0.08;
              headYaw = -side * 0.18;
              headPitch = -0.04;
              headRoll = side * 0.1;
              // Over-under staggered arms in YXZ-rotated torso frame reach straight around neighbor!
              if (curAction.isInitiator) {
                lArmX = 1.56;
                rArmX = 1.38;
              } else {
                lArmX = 1.38;
                rArmX = 1.56;
              }
              lArmZ = 0.28 + squeeze;
              rArmZ = -0.28 - squeeze;
            } else {
              torsoX = -0.1;
              lArmX = 1.25;
              rArmX = 1.25;
              lArmZ = 0.44;
              rArmZ = -0.44;
            }
            break;
          }
          case 'wave': {
            rArmX = 2.55;
            rArmZ = 0.25 + Math.sin(t * 9.5) * 0.35;
            torsoZ = -0.06;
            break;
          }
          case 'clap': {
            lArmX = 1.35;
            rArmX = 1.35;
            const c = Math.abs(Math.sin(t * 11.5));
            lArmZ = 0.18 + c * 0.28;
            rArmZ = -0.18 - c * 0.28;
            break;
          }
          case 'laugh': {
            torsoX = Math.sin(t * 14) * 0.09 + 0.12;
            torsoPosY += Math.abs(Math.sin(t * 14)) * 0.04;
            headPitch = 0.22 + Math.sin(t * 14) * 0.1;
            lArmX = 0.85;
            lArmZ = 0.16;
            rArmX = 0.85;
            rArmZ = -0.16;
            break;
          }
          case 'sleep': {
            torsoX = -0.12;
            headPitch = -0.48 + Math.sin(t * 1.4) * 0.08;
            headRoll = 0.26;
            break;
          }
          case 'angry': {
            torsoZ = Math.sin(t * 22) * 0.07;
            headYaw = Math.sin(t * 18) * 0.22;
            lArmX = 1.65;
            rArmX = 1.65;
            lArmZ = 0.12;
            rArmZ = -0.12;
            break;
          }
          case 'facepalm': {
            rArmX = 2.15;
            rArmZ = -0.35;
            headPitch = -0.3;
            headYaw = -0.12;
            break;
          }
          case 'heart': {
            lArmX = 2.35;
            rArmX = 2.35;
            lArmZ = 0.38;
            rArmZ = -0.38;
            torsoPosY += Math.sin(t * 5) * 0.03;
            break;
          }
          case 'dance': {
            torsoZ = Math.sin(t * 7.5) * 0.18;
            torsoY = Math.sin(t * 3.8) * 0.22;
            torsoPosY += Math.abs(Math.sin(t * 7.5)) * 0.06;
            lArmX = 1.9 + Math.sin(t * 7.5) * 0.55;
            rArmX = 1.9 - Math.sin(t * 7.5) * 0.55;
            lArmZ = -0.18;
            rArmZ = 0.18;
            headRoll = Math.sin(t * 7.5) * 0.14;
            break;
          }
          case 'popcorn': {
            showPopcorn = true;
            rArmX = 1.35 + Math.sin(t * 4.5) * 0.22;
            rArmZ = -0.22;
            headPitch = -0.06 + Math.sin(t * 4.5) * 0.05;
            break;
          }
        }
      }

      rig.popcornCup.visible = showPopcorn;

      const damp = 9.5;
      rig.torsoPivot.position.x = THREE.MathUtils.damp(rig.torsoPivot.position.x, torsoPosX, damp, dt);
      rig.torsoPivot.position.y = THREE.MathUtils.damp(rig.torsoPivot.position.y, torsoPosY, damp, dt);
      rig.torsoPivot.position.z = THREE.MathUtils.damp(rig.torsoPivot.position.z, torsoPosZ, damp, dt);
      rig.torsoPivot.rotation.x = THREE.MathUtils.damp(rig.torsoPivot.rotation.x, torsoX, damp, dt);
      rig.torsoPivot.rotation.y = THREE.MathUtils.damp(rig.torsoPivot.rotation.y, torsoY, damp, dt);
      rig.torsoPivot.rotation.z = THREE.MathUtils.damp(rig.torsoPivot.rotation.z, torsoZ, damp, dt);

      rig.headPivot.rotation.y = THREE.MathUtils.damp(rig.headPivot.rotation.y, headYaw, 10, dt);
      rig.headPivot.rotation.x = THREE.MathUtils.damp(rig.headPivot.rotation.x, headPitch, 10, dt);
      rig.headPivot.rotation.z = THREE.MathUtils.damp(rig.headPivot.rotation.z, headRoll, 10, dt);

      rig.leftArmPivot.rotation.x = THREE.MathUtils.damp(rig.leftArmPivot.rotation.x, lArmX, 11, dt);
      rig.leftArmPivot.rotation.z = THREE.MathUtils.damp(rig.leftArmPivot.rotation.z, lArmZ, 11, dt);
      rig.rightArmPivot.rotation.x = THREE.MathUtils.damp(rig.rightArmPivot.rotation.x, rArmX, 11, dt);
      rig.rightArmPivot.rotation.z = THREE.MathUtils.damp(rig.rightArmPivot.rotation.z, rArmZ, 11, dt);

      rig.leftLegPivot.rotation.y = THREE.MathUtils.damp(rig.leftLegPivot.rotation.y, lLegY, 9, dt);
      rig.rightLegPivot.rotation.y = THREE.MathUtils.damp(rig.rightLegPivot.rotation.y, rLegY, 9, dt);
      rig.leftLegPivot.rotation.z = THREE.MathUtils.damp(rig.leftLegPivot.rotation.z, lLegZ, 9, dt);
      rig.rightLegPivot.rotation.z = THREE.MathUtils.damp(rig.rightLegPivot.rotation.z, rLegZ, 9, dt);

      // Hide expired overhead speech bubbles
      if (rig.speechSprite.visible && now >= rig.speechHideAt) {
        rig.speechSprite.visible = false;
      }
    });

    // Update flying air-kiss projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.progress += dt / p.duration;
      if (p.progress >= 1) {
        this.spawnBurst(p.end, '❤️', 6, 0.5);
        this.scene.remove(p.sprite);
        p.sprite.material.dispose();
        this.projectiles.splice(i, 1);
      } else {
        const u = p.progress;
        p.sprite.position.lerpVectors(p.start, p.end, u);
        p.sprite.position.y += Math.sin(u * Math.PI) * 2.1; // graceful arc
        const s = 0.55 + Math.sin(u * Math.PI) * 0.25;
        p.sprite.scale.set(s, s, 1);
      }
    }

    // Update floating particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life += dt;
      if (pt.life >= pt.maxLife) {
        this.scene.remove(pt.sprite);
        pt.sprite.material.dispose();
        this.particles.splice(i, 1);
      } else {
        pt.sprite.position.addScaledVector(pt.vel, dt);
        pt.vel.y *= 0.985;
        pt.sprite.material.opacity = 1 - pt.life / pt.maxLife;
      }
    }
  }

  public dispose() {
    for (const p of this.particles) {
      this.scene.remove(p.sprite);
      p.sprite.material.dispose();
    }
    this.particles = [];
    for (const p of this.projectiles) {
      this.scene.remove(p.sprite);
      p.sprite.material.dispose();
    }
    this.projectiles = [];
    this.emojiTexCache.forEach((t) => t.dispose());
    this.emojiTexCache.clear();
  }
}
