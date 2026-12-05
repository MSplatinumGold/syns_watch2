import React, { useState, useEffect } from 'react';
import { Play, Server, ChevronDown, ChevronUp } from 'lucide-react';
import { UI_THEMES, type UiThemeId } from '../utils/themes.ts';
import {
  type ServerConfigSnapshot,
  parseInviteInput,
  setManualServerUrl,
} from '../utils/serverConfig.ts';
import { ServerConfigPanel } from './ServerConfigPanel.tsx';

interface JoinModalProps {
  initialRoomId?: string;
  serverConfig: ServerConfigSnapshot;
  uiTheme: UiThemeId;
  onChangeUiTheme: (theme: UiThemeId) => void;
  onCreateRoom: (nickname: string) => void;
  onJoinRoom: (roomId: string, nickname: string) => void;
}

export const JoinModal: React.FC<JoinModalProps> = ({
  initialRoomId,
  serverConfig,
  uiTheme,
  onChangeUiTheme,
  onCreateRoom,
  onJoinRoom,
}) => {
  const [activeTab, setActiveTab] = useState<'create' | 'join'>(
    initialRoomId ? 'join' : 'create'
  );
  const [nickname, setNickname] = useState('');
  const [roomId, setRoomId] = useState(initialRoomId || '');
  const [error, setError] = useState('');
  const [showServerPanel, setShowServerPanel] = useState(
    () => serverConfig.isNativeApp && !serverConfig.activeServerUrl
  );

  useEffect(() => {
    if (initialRoomId) {
      setRoomId(initialRoomId);
      setActiveTab('join');
    }
  }, [initialRoomId]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanNick = nickname.trim();
    if (!cleanNick) {
      setError('Пожалуйста, введите ваш никнейм');
      return;
    }

    if (serverConfig.isNativeApp && !serverConfig.activeServerUrl) {
      setError('Сначала укажите адрес Render-сервера или ссылку-маяк ниже');
      setShowServerPanel(true);
      return;
    }

    if (activeTab === 'create') {
      onCreateRoom(cleanNick);
    } else {
      const parsed = parseInviteInput(roomId);
      if (parsed.serverUrl) {
        setManualServerUrl(parsed.serverUrl);
      }
      if (!parsed.roomId) {
        setError('Введите ID комнаты или вставьте ссылку-приглашение');
        return;
      }
      onJoinRoom(parsed.roomId, cleanNick);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/85 backdrop-blur-md pt-[calc(1rem+var(--safe-top))] pb-[calc(1rem+var(--safe-bottom))] pl-[calc(1rem+var(--safe-left))] pr-[calc(1rem+var(--safe-right))] flex flex-col items-center">
      <div className="my-auto w-full max-w-md flex flex-col items-center">
        <div className="relative w-full bg-neutral-900 border border-neutral-800 rounded-3xl p-6 md:p-7 shadow-2xl overflow-hidden">
        {/* Glow ambient background */}
        <div className="absolute -top-24 -left-24 w-48 h-48 bg-rose-600/20 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -right-24 w-48 h-48 bg-amber-500/20 rounded-full blur-3xl pointer-events-none" />

        {/* Tabs Switch */}
        <div className="relative flex p-1 bg-neutral-950 rounded-xl mb-5 border border-neutral-800">
          <button
            type="button"
            onClick={() => {
              setActiveTab('create');
              setError('');
            }}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg transition cursor-pointer ${
              activeTab === 'create'
                ? 'bg-neutral-800 text-white shadow'
                : 'text-neutral-400 hover:text-white'
            }`}
          >
            Создать комнату
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('join');
              setError('');
            }}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg transition cursor-pointer ${
              activeTab === 'join'
                ? 'bg-neutral-800 text-white shadow'
                : 'text-neutral-400 hover:text-white'
            }`}
          >
            Войти по коду
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="relative space-y-4">
          {activeTab === 'join' && (
            <div>
              <label className="block text-xs font-medium text-neutral-400 mb-1.5">
                Код комнаты или ссылка-приглашение
              </label>
              <input
                type="text"
                placeholder="например: 7x9k2a или ссылка"
                value={roomId}
                onChange={(e) => {
                  const val = e.target.value;
                  const parsed = parseInviteInput(val);
                  if (parsed.serverUrl) {
                    setManualServerUrl(parsed.serverUrl);
                    setRoomId(parsed.roomId);
                  } else {
                    setRoomId(val);
                  }
                }}
                className="w-full min-h-[44px] bg-neutral-950 border border-neutral-700 focus:border-rose-500 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-neutral-500 font-mono outline-none transition"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-neutral-400 mb-1.5">
              Ваш никнейм
            </label>
            <input
              type="text"
              placeholder="Введите имя (например: Alex)"
              value={nickname}
              maxLength={24}
              onChange={(e) => setNickname(e.target.value)}
              className="w-full bg-neutral-950 border border-neutral-700 focus:border-rose-500 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-neutral-500 outline-none transition"
            />
          </div>

          {error && (
            <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 px-3 py-2 rounded-xl">
              {error}
            </p>
          )}

          <button
            type="submit"
            className="w-full min-h-[44px] py-3 bg-gradient-to-r from-rose-600 to-amber-500 hover:from-rose-500 hover:to-amber-400 text-white font-semibold text-sm rounded-xl shadow-lg shadow-rose-600/30 transition transform active:scale-[0.98] cursor-pointer flex items-center justify-center gap-2"
          >
            <Play className="w-4 h-4 fill-white" />
            <span>
              {activeTab === 'create' ? 'Создать и начать просмотр' : 'Присоединиться к просмотру'}
            </span>
          </button>
        </form>

        {/* Server & Beacon Configuration Drawer */}
        <div className="relative mt-4 pt-3 border-t border-neutral-800/80">
          <button
            type="button"
            onClick={() => setShowServerPanel((prev) => !prev)}
            className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-neutral-950/75 hover:bg-neutral-800/80 border border-neutral-800 flex items-center justify-between gap-2 text-left transition cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Server className="w-4 h-4 text-rose-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-neutral-200 leading-tight">
                  Сервер подключения
                </div>
                <div className="text-[11px] font-mono text-neutral-400 truncate mt-0.5">
                  {serverConfig.activeServerUrl
                    ? serverConfig.activeServerUrl.replace(/^https?:\/\//, '')
                    : serverConfig.isNativeApp
                    ? 'Не настроен (нажмите для выбора)'
                    : 'Текущий сайт'}
                </div>
              </div>
            </div>
            {showServerPanel ? (
              <ChevronUp className="w-4 h-4 text-neutral-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-neutral-400 shrink-0" />
            )}
          </button>

          {showServerPanel && (
            <div className="mt-3 p-3 rounded-2xl bg-neutral-950/70 border border-neutral-800">
              <ServerConfigPanel serverConfig={serverConfig} />
            </div>
          )}
        </div>
      </div>

      {/* Compact Theme Switcher below the card */}
      <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5 w-full">
        {UI_THEMES.map((theme) => {
          const isActive = uiTheme === theme.id;
          return (
            <button
              key={theme.id}
              type="button"
              onClick={() => onChangeUiTheme(theme.id)}
              title={theme.description}
              className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-medium transition cursor-pointer flex items-center gap-1.5 ${
                isActive
                  ? 'bg-neutral-800 border-rose-500/60 text-white shadow'
                  : 'bg-neutral-900/70 border-neutral-800 text-neutral-400 hover:text-neutral-200 hover:border-neutral-700'
              }`}
            >
              <span className="flex items-center -space-x-1 shrink-0">
                <span
                  className="w-2.5 h-2.5 rounded-full border border-white/20"
                  style={{ backgroundColor: theme.swatches[1] }}
                />
                <span
                  className="w-2.5 h-2.5 rounded-full border border-white/20"
                  style={{ backgroundColor: theme.swatches[2] }}
                />
              </span>
              <span>{theme.name}</span>
            </button>
          );
        })}
      </div>
      </div>
    </div>
  );
};
