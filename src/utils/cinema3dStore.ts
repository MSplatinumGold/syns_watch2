import {
  DEFAULT_CINEMA_3D_AVATAR,
  sanitizeCinema3DAvatar,
  type Cinema3DAvatarConfig,
  type Cinema3DCameraMode,
  type Cinema3DFps,
  type Cinema3DQuality,
  type Cinema3DTheme,
} from '../types/cinema3d.ts';

const AVATAR_KEY = 'watchparty_3d_avatar';
const THEME_KEY = 'watchparty_3d_theme';
const QUALITY_KEY = 'watchparty_3d_quality';
const FPS_KEY = 'watchparty_3d_fps';
const FOV_KEY = 'watchparty_3d_fov';
const SHOW_NAMES_KEY = 'watchparty_3d_show_names';
const CAMERA_MODE_KEY = 'watchparty_3d_camera_mode';

export function loadCinema3DAvatar(): Cinema3DAvatarConfig {
  try {
    const raw = localStorage.getItem(AVATAR_KEY);
    if (!raw) return { ...DEFAULT_CINEMA_3D_AVATAR };
    return sanitizeCinema3DAvatar(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CINEMA_3D_AVATAR };
  }
}

export function saveCinema3DAvatar(avatar: Cinema3DAvatarConfig): void {
  try {
    localStorage.setItem(AVATAR_KEY, JSON.stringify(sanitizeCinema3DAvatar(avatar)));
  } catch {}
}

export function loadCinema3DTheme(): Cinema3DTheme {
  try {
    return localStorage.getItem(THEME_KEY) === 'space' ? 'space' : 'newyear';
  } catch {
    return 'newyear';
  }
}

export function saveCinema3DTheme(theme: Cinema3DTheme): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {}
}

export function loadCinema3DQuality(): Cinema3DQuality {
  try {
    return localStorage.getItem(QUALITY_KEY) === 'low' ? 'low' : 'high';
  } catch {
    return 'high';
  }
}

export function saveCinema3DQuality(quality: Cinema3DQuality): void {
  try {
    localStorage.setItem(QUALITY_KEY, quality);
  } catch {}
}

export function loadCinema3DFps(): Cinema3DFps {
  try {
    return localStorage.getItem(FPS_KEY) === '30' ? 30 : 60;
  } catch {
    return 60;
  }
}

export function saveCinema3DFps(fps: Cinema3DFps): void {
  try {
    localStorage.setItem(FPS_KEY, String(fps));
  } catch {}
}

export function loadCinema3DFov(): number {
  try {
    const n = Number(localStorage.getItem(FOV_KEY));
    if (Number.isFinite(n) && n >= 45 && n <= 95) return Math.round(n);
    return 68;
  } catch {
    return 68;
  }
}

export function saveCinema3DFov(fov: number): void {
  try {
    localStorage.setItem(FOV_KEY, String(Math.max(45, Math.min(95, Math.round(fov)))));
  } catch {}
}

export function loadCinema3DShowNames(): boolean {
  try {
    const val = localStorage.getItem(SHOW_NAMES_KEY);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
}

export function saveCinema3DShowNames(show: boolean): void {
  try {
    localStorage.setItem(SHOW_NAMES_KEY, String(show));
  } catch {}
}

export function loadCinema3DCameraMode(): Cinema3DCameraMode {
  try {
    return localStorage.getItem(CAMERA_MODE_KEY) === 'third' ? 'third' : 'first';
  } catch {
    return 'first';
  }
}

export function saveCinema3DCameraMode(mode: Cinema3DCameraMode): void {
  try {
    localStorage.setItem(CAMERA_MODE_KEY, mode);
  } catch {}
}
