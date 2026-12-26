import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Check, RotateCw, Shirt, Sparkles, User as UserIcon, X } from 'lucide-react';
import {
  CINEMA_3D_CLOTHES_COLORS,
  CINEMA_3D_HAIR_COLORS,
  CINEMA_3D_PANTS_COLORS,
  CINEMA_3D_SKIN_HEX,
  type Cinema3DAccessory,
  type Cinema3DAvatarConfig,
  type Cinema3DGender,
  type Cinema3DHairStyle,
  type Cinema3DOutfitStyle,
  type Cinema3DSkinTone,
} from '../types/cinema3d.ts';
import { buildRobloxAvatar, type AvatarRig } from '../cinema3d/avatarBuilder.ts';

interface AvatarStudio3DProps {
  initialAvatar: Cinema3DAvatarConfig;
  nickname: string;
  prefix?: string;
  onChange: (next: Cinema3DAvatarConfig) => void;
  onClose: () => void;
}

type StudioTab = 'body' | 'clothes' | 'hair' | 'acc';

const HAIR_OPTIONS: Array<{ id: Cinema3DHairStyle; label: string }> = [
  { id: 'short', label: 'Короткие' },
  { id: 'spiky', label: 'Ёжик' },
  { id: 'long', label: 'Длинные' },
  { id: 'ponytail', label: 'Хвост' },
  { id: 'bun', label: 'Пучок' },
];

const OUTFIT_OPTIONS: Array<{ id: Cinema3DOutfitStyle; label: string }> = [
  { id: 'tshirt', label: 'Футболка' },
  { id: 'hoodie', label: 'Худи' },
  { id: 'jacket', label: 'Куртка' },
  { id: 'sweater', label: 'Свитер' },
];

const ACCESSORY_OPTIONS: Array<{ id: Cinema3DAccessory; label: string }> = [
  { id: 'none', label: 'Нет' },
  { id: 'glasses', label: 'Очки' },
  { id: 'headphones', label: 'Наушники' },
  { id: 'cap', label: 'Кепка' },
];

export const AvatarStudio3D: React.FC<AvatarStudio3DProps> = ({
  initialAvatar,
  nickname,
  prefix,
  onChange,
  onClose,
}) => {
  const [avatar, setAvatar] = useState<Cinema3DAvatarConfig>(initialAvatar);
  const [tab, setTab] = useState<StudioTab>('body');
  const [autoSpin, setAutoSpin] = useState(false);

  const mountRef = useRef<HTMLDivElement>(null);
  const avatarRef = useRef(avatar);
  avatarRef.current = avatar;
  const autoSpinRef = useRef(autoSpin);
  autoSpinRef.current = autoSpin;

  const sceneHandleRef = useRef<{
    rebuildAvatar: (cfg: Cinema3DAvatarConfig) => void;
    setYaw: (yaw: number) => void;
  } | null>(null);

  const patchAvatar = (patch: Partial<Cinema3DAvatarConfig>) => {
    const next = { ...avatarRef.current, ...patch };
    avatarRef.current = next;
    setAvatar(next);
    onChange(next);
  };

  // Dedicated crisp 3D dressing room with turntable pedestal
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(
      Math.max(1, container.clientWidth),
      Math.max(1, container.clientHeight),
      false
    );
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0f1426');
    scene.fog = new THREE.FogExp2('#0f1426', 0.055);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.5;

    const camera = new THREE.PerspectiveCamera(
      42,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      40
    );
    camera.position.set(0, 1.42, 4.35);
    camera.lookAt(0, 1.12, 0);

    // Studio 3-point lighting (warm key + cool fill + vibrant rim)
    const hemi = new THREE.HemisphereLight('#c7d2fe', '#1e1b4b', 0.72);
    scene.add(hemi);

    const key = new THREE.DirectionalLight('#fff1d6', 1.45);
    key.position.set(3.2, 4.8, 4.0);
    scene.add(key);

    const fill = new THREE.DirectionalLight('#7dd3fc', 0.65);
    fill.position.set(-3.5, 2.2, 2.2);
    scene.add(fill);

    const rim = new THREE.DirectionalLight('#f472b6', 0.9);
    rim.position.set(0, 3.2, -3.5);
    scene.add(rim);

    // Glowing dressing-room pedestal
    const pedestalGroup = new THREE.Group();
    const baseGeo = new THREE.CylinderGeometry(0.95, 1.08, 0.16, 40);
    const baseMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      metalness: 0.62,
      roughness: 0.28,
    });
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.y = -0.08;
    pedestalGroup.add(baseMesh);

    const ringGeo = new THREE.TorusGeometry(0.97, 0.022, 12, 48);
    const ringMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      emissive: '#38bdf8',
      emissiveIntensity: 1.5,
      roughness: 0.2,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.rotation.x = Math.PI / 2;
    ringMesh.position.y = -0.005;
    pedestalGroup.add(ringMesh);

    const floorGeo = new THREE.CircleGeometry(9, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      color: '#0b1020',
      roughness: 0.78,
      metalness: 0.2,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -0.16;
    pedestalGroup.add(floorMesh);

    // Subtle glowing backdrop arch ring
    const archGeo = new THREE.TorusGeometry(1.75, 0.028, 12, 64);
    const archMat = new THREE.MeshStandardMaterial({
      color: '#a78bfa',
      emissive: '#7c3aed',
      emissiveIntensity: 0.85,
      roughness: 0.3,
    });
    const archMesh = new THREE.Mesh(archGeo, archMat);
    archMesh.position.set(0, 1.35, -1.65);
    pedestalGroup.add(archMesh);

    scene.add(pedestalGroup);

    // Turntable group holding the standing avatar (face looks toward +Z camera by default -> rotate PI)
    const turntable = new THREE.Group();
    turntable.rotation.y = Math.PI; // avatar's face is local -Z -> PI faces camera!
    scene.add(turntable);

    let currentRig: AvatarRig | null = null;
    const rebuildAvatar = (cfg: Cinema3DAvatarConfig) => {
      if (currentRig) {
        turntable.remove(currentRig.root);
        currentRig.dispose();
      }
      currentRig = buildRobloxAvatar(cfg, nickname, prefix, true, false, 'standing');
      // Hide nameplate in studio for clean close-up framing
      currentRig.nameSprite.visible = false;
      currentRig.speechSprite.visible = false;
      turntable.add(currentRig.root);
    };
    rebuildAvatar(avatarRef.current);

    let targetYaw = Math.PI;
    let currentYaw = Math.PI;
    let zoomDist = 4.35;
    let targetZoom = 4.35;

    sceneHandleRef.current = {
      rebuildAvatar,
      setYaw: (yaw: number) => {
        targetYaw = yaw;
        setAutoSpin(false);
      },
    };

    // Drag to spin 360° + wheel to zoom
    let dragging = false;
    let lastX = 0;

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      setAutoSpin(false);
      renderer.domElement.setPointerCapture?.(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      targetYaw += dx * 0.012;
    };
    const onPointerUp = () => {
      dragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      targetZoom = THREE.MathUtils.clamp(targetZoom + e.deltaY * 0.0025, 2.35, 5.2);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let lastTime = performance.now();
    const startTime = lastTime;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.004, (now - lastTime) / 1000));
      const elapsed = (now - startTime) / 1000;
      lastTime = now;

      if (autoSpinRef.current && !dragging) {
        targetYaw += dt * 0.65;
      }

      currentYaw = THREE.MathUtils.damp(currentYaw, targetYaw, 10, dt);
      zoomDist = THREE.MathUtils.damp(zoomDist, targetZoom, 9, dt);
      turntable.rotation.y = currentYaw;
      camera.position.z = zoomDist;
      camera.lookAt(0, 1.12, 0);

      // Gentle alive idle breathing
      if (currentRig) {
        currentRig.torsoPivot.position.y = currentRig.baseTorsoY + Math.sin(elapsed * 2.2) * 0.015;
        currentRig.leftArmPivot.rotation.z = -0.08 - Math.sin(elapsed * 1.8) * 0.03;
        currentRig.rightArmPivot.rotation.z = 0.08 + Math.sin(elapsed * 1.8) * 0.03;
      }

      renderer.render(scene, camera);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      if (currentRig) {
        turntable.remove(currentRig.root);
        currentRig.dispose();
      }
      baseGeo.dispose();
      baseMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      archGeo.dispose();
      archMat.dispose();
      envRT.dispose();
      pmrem.dispose();
      renderer.dispose();
      sceneHandleRef.current = null;
    };
  }, [nickname, prefix]);

  useEffect(() => {
    sceneHandleRef.current?.rebuildAvatar(avatar);
  }, [avatar]);

  return (
    <div
      className="absolute inset-0 z-40 flex flex-col bg-[#0b1020] select-none overflow-hidden"
      role="dialog"
      aria-label="Примерочная персонажа"
    >
      {/* Top bar */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/10 bg-[#0b1020] shrink-0">
        <div>
          <h2 className="text-sm font-bold text-white">Примерочная 3D</h2>
          <p className="text-[11px] text-neutral-400">Крутите персонажа пальцем или мышью на 360°</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Готово</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-neutral-400 hover:text-white hover:bg-white/10 cursor-pointer"
            title="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Responsive split: turntable 3D stage + clean customization deck */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row">
        {/* 3D Preview Stage */}
        <div className="relative flex-1 min-h-[42vh] md:min-h-0">
          <div ref={mountRef} className="w-full h-full touch-none cursor-grab active:cursor-grabbing" />

          {/* Quick angle buttons */}
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2 py-1 rounded-2xl border border-white/15 bg-[#0f172a]/90">
            <button
              type="button"
              onClick={() => sceneHandleRef.current?.setYaw(Math.PI)}
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-neutral-200 hover:bg-white/10 cursor-pointer"
            >
              Спереди
            </button>
            <button
              type="button"
              onClick={() => sceneHandleRef.current?.setYaw(Math.PI * 0.5)}
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-neutral-200 hover:bg-white/10 cursor-pointer"
            >
              Сбоку
            </button>
            <button
              type="button"
              onClick={() => sceneHandleRef.current?.setYaw(0)}
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-neutral-200 hover:bg-white/10 cursor-pointer"
            >
              Сзади
            </button>
            <button
              type="button"
              onClick={() => setAutoSpin((s) => !s)}
              className={`p-1.5 rounded-lg cursor-pointer ${
                autoSpin ? 'bg-sky-600 text-white' : 'text-neutral-300 hover:bg-white/10'
              }`}
              title="Автовращение"
            >
              <RotateCw className={`w-3.5 h-3.5 ${autoSpin ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Customization Panel */}
        <div className="w-full md:w-[340px] max-h-[46vh] md:max-h-none flex flex-col border-t md:border-t-0 md:border-l border-white/10 bg-[#0d1222]">
          {/* Category Tabs */}
          <div className="grid grid-cols-4 gap-1 p-2 border-b border-white/10 shrink-0">
            {(
              [
                { id: 'body', label: 'Тело', icon: UserIcon },
                { id: 'clothes', label: 'Одежда', icon: Shirt },
                { id: 'hair', label: 'Волосы', icon: Sparkles },
                { id: 'acc', label: 'Детали', icon: Sparkles },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex flex-col items-center gap-0.5 py-1.5 px-1 rounded-xl text-[10px] font-semibold transition cursor-pointer ${
                    tab === item.id
                      ? 'bg-sky-600 text-white'
                      : 'bg-slate-900/70 text-neutral-400 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Active Category Controls */}
          <div className="p-3.5 overflow-y-auto flex-1 space-y-4 text-xs">
            {tab === 'body' && (
              <>
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400 mb-2">
                    Пол
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {(['male', 'female'] as Cinema3DGender[]).map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => patchAvatar({ gender: g })}
                        className={`py-2.5 rounded-xl border text-xs font-bold cursor-pointer ${
                          avatar.gender === g
                            ? 'bg-rose-600 border-rose-300 text-white'
                            : 'bg-slate-900 border-slate-700 text-neutral-300 hover:bg-slate-800'
                        }`}
                      >
                        {g === 'male' ? 'Мужской' : 'Женский'}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400 mb-2">
                    Тон кожи
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {([1, 2, 3] as Cinema3DSkinTone[]).map((tone) => (
                      <button
                        key={tone}
                        type="button"
                        onClick={() => patchAvatar({ skinTone: tone })}
                        className={`h-11 rounded-xl border-2 text-xs font-bold text-slate-900 cursor-pointer ${
                          avatar.skinTone === tone ? 'border-white scale-[1.03]' : 'border-transparent'
                        }`}
                        style={{ backgroundColor: CINEMA_3D_SKIN_HEX[tone] }}
                      >
                        Тип {tone}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {tab === 'clothes' && (
              <>
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400 mb-2">
                    Фасон
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {OUTFIT_OPTIONS.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => patchAvatar({ outfitStyle: o.id })}
                        className={`py-2 rounded-xl border font-semibold cursor-pointer ${
                          avatar.outfitStyle === o.id
                            ? 'bg-sky-600 border-sky-300 text-white'
                            : 'bg-slate-900 border-slate-700 text-neutral-300 hover:bg-slate-800'
                        }`}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400 mb-2">
                    Цвет верха
                  </div>
                  <div className="grid grid-cols-5 gap-2">
                    {CINEMA_3D_CLOTHES_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => patchAvatar({ topColor: hex })}
                        className={`h-9 rounded-xl border-2 cursor-pointer ${
                          avatar.topColor === hex ? 'border-white scale-105' : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400 mb-2">
                    Цвет брюк
                  </div>
                  <div className="grid grid-cols-7 gap-1.5">
                    {CINEMA_3D_PANTS_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => patchAvatar({ pantsColor: hex })}
                        className={`h-8 rounded-lg border-2 cursor-pointer ${
                          avatar.pantsColor === hex ? 'border-white scale-105' : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>
              </>
            )}

            {tab === 'hair' && (
              <>
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400 mb-2">
                    Причёска
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {HAIR_OPTIONS.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => patchAvatar({ hairStyle: h.id })}
                        className={`py-2 rounded-xl border font-semibold cursor-pointer ${
                          avatar.hairStyle === h.id
                            ? 'bg-violet-600 border-violet-300 text-white'
                            : 'bg-slate-900 border-slate-700 text-neutral-300 hover:bg-slate-800'
                        }`}
                      >
                        {h.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400 mb-2">
                    Цвет волос
                  </div>
                  <div className="grid grid-cols-5 gap-2">
                    {CINEMA_3D_HAIR_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => patchAvatar({ hairColor: hex })}
                        className={`h-9 rounded-xl border-2 cursor-pointer ${
                          avatar.hairColor === hex ? 'border-white scale-105' : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>
              </>
            )}

            {tab === 'acc' && (
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400 mb-2">
                  Аксессуары
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {ACCESSORY_OPTIONS.map((acc) => (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => patchAvatar({ accessory: acc.id })}
                      className={`py-2.5 rounded-xl border font-semibold cursor-pointer ${
                        avatar.accessory === acc.id
                          ? 'bg-emerald-600 border-emerald-300 text-white'
                          : 'bg-slate-900 border-slate-700 text-neutral-300 hover:bg-slate-800'
                      }`}
                    >
                      {acc.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
