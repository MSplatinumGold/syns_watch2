import React, { useState } from 'react';
import { Box, Users, Sparkles, LogOut } from 'lucide-react';
import {
  CINEMA_3D_ROOMS,
  CINEMA_3D_THEME_LABELS,
  type Cinema3DRoomType,
  type Cinema3DTheme,
} from '../types/cinema3d.ts';

interface Cinema3DLobbyProps {
  isHost: boolean;
  isRoomFull?: { roomName: string; maxSeats: number } | null;
  onCreateRoom: (roomType: Cinema3DRoomType, theme: Cinema3DTheme) => void;
  onClose: () => void;
}

const ACCENT_RING: Record<string, string> = {
  rose: 'border-rose-400/70 bg-rose-950/35',
  sky: 'border-sky-400/70 bg-sky-950/35',
  amber: 'border-amber-400/70 bg-amber-950/35',
  fuchsia: 'border-fuchsia-400/70 bg-fuchsia-950/35',
};

export const Cinema3DLobby: React.FC<Cinema3DLobbyProps> = ({
  isHost,
  isRoomFull,
  onCreateRoom,
  onClose,
}) => {
  const [selectedRoom, setSelectedRoom] = useState<Cinema3DRoomType>('cabin');
  const [selectedTheme, setSelectedTheme] = useState<Cinema3DTheme>('newyear');

  const activeMeta = CINEMA_3D_ROOMS.find((r) => r.id === selectedRoom) || CINEMA_3D_ROOMS[0];

  const handleSelectRoom = (id: Cinema3DRoomType) => {
    setSelectedRoom(id);
    const meta = CINEMA_3D_ROOMS.find((r) => r.id === id);
    if (meta && !meta.themes.includes(selectedTheme)) {
      setSelectedTheme(meta.defaultTheme);
    }
  };

  if (isRoomFull) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-[#060916] text-neutral-100">
        <div className="w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-400/40 flex items-center justify-center text-3xl mb-3">
          🏡
        </div>
        <h2 className="text-base font-bold text-white">Комната заполнена</h2>
        <p className="text-xs text-neutral-400 mt-1.5 max-w-xs leading-relaxed">
          В «{isRoomFull.roomName}» максимум {isRoomFull.maxSeats}{' '}
          {isRoomFull.maxSeats === 2 ? 'места' : 'мест'}. Подождите, пока кто-то выйдет, или попросите хоста выбрать другую 3D-комнату.
        </p>
        <button
          type="button"
          onClick={onClose}
          className="mt-5 px-4 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 border border-neutral-600 text-xs font-semibold text-white cursor-pointer flex items-center gap-1.5"
        >
          <LogOut className="w-3.5 h-3.5" />
          Вернуться к видео
        </button>
      </div>
    );
  }

  if (!isHost) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-[#060916] text-neutral-100">
        <div className="w-14 h-14 rounded-2xl bg-fuchsia-500/15 border border-fuchsia-400/40 flex items-center justify-center mb-3">
          <Box className="w-7 h-7 text-fuchsia-300" />
        </div>
        <h2 className="text-base font-bold text-white">3D-комната пока не создана</h2>
        <p className="text-xs text-neutral-400 mt-1.5 max-w-xs leading-relaxed">
          Подождите, пока хост выберет и создаст 3D-комнату — в общем чате сразу появится приглашение с кнопкой входа.
        </p>
        <button
          type="button"
          onClick={onClose}
          className="mt-5 px-4 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 border border-neutral-600 text-xs font-semibold text-white cursor-pointer flex items-center gap-1.5"
        >
          <LogOut className="w-3.5 h-3.5" />
          Вернуться к чату
        </button>
      </div>
    );
  }

  return (
    <div className="w-full h-full overflow-y-auto bg-[#060916] text-neutral-100 flex flex-col">
      <div className="w-full max-w-xl mx-auto p-4 sm:p-6 flex-1 flex flex-col justify-center">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-fuchsia-400" />
              Выберите 3D-комнату
            </h2>
            <p className="text-[11px] sm:text-xs text-neutral-400 mt-0.5">
              После создания в общий чат отправится приглашение для участников.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-neutral-300 cursor-pointer shrink-0"
            title="Назад к видео"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {CINEMA_3D_ROOMS.map((room) => {
            const active = selectedRoom === room.id;
            return (
              <button
                key={room.id}
                type="button"
                onClick={() => handleSelectRoom(room.id)}
                className={`text-left p-3.5 rounded-2xl border transition cursor-pointer flex flex-col justify-between ${
                  active
                    ? ACCENT_RING[room.accent]
                    : 'bg-slate-900/70 border-slate-800 hover:border-slate-600'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-2xl leading-none">{room.emoji}</span>
                    <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/40 border border-white/10 text-[10px] font-semibold text-neutral-200">
                      <Users className="w-3 h-3 opacity-80" />
                      {room.maxSeats === 2 ? '2 места' : `до ${room.maxSeats}`}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-white leading-snug">{room.name}</div>
                  <p className="text-[11px] text-neutral-300/85 mt-1 leading-relaxed">
                    {room.description}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1 mt-2.5">
                  {room.themes.map((t) => (
                    <span
                      key={t}
                      className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[9px] text-neutral-300"
                    >
                      {CINEMA_3D_THEME_LABELS[t].emoji} {CINEMA_3D_THEME_LABELS[t].label}
                    </span>
                  ))}
                </div>
              </button>
            );
          })}
        </div>

        {/* Theme picker for selected room */}
        <div className="mt-4 p-3 rounded-2xl bg-slate-900/80 border border-slate-800">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400 mb-2">
            Атмосфера для «{activeMeta.shortName}»
          </div>
          <div className="grid grid-cols-2 gap-2">
            {activeMeta.themes.map((t) => {
              const info = CINEMA_3D_THEME_LABELS[t];
              const isSel = selectedTheme === t;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => setSelectedTheme(t)}
                  className={`py-2 px-3 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                    isSel
                      ? 'bg-fuchsia-600 border-fuchsia-300/70 text-white shadow'
                      : 'bg-slate-950 border-slate-700 text-neutral-300 hover:bg-slate-800'
                  }`}
                >
                  {info.emoji} {info.label}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onCreateRoom(selectedRoom, selectedTheme)}
          className="mt-4 w-full py-3 px-4 rounded-2xl bg-fuchsia-600 hover:bg-fuchsia-500 text-sm font-bold text-white shadow-lg transition cursor-pointer"
        >
          Создать «{activeMeta.shortName}» и пригласить в чат
        </button>
      </div>
    </div>
  );
};
