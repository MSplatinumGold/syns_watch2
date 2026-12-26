import React from 'react';
import { X } from 'lucide-react';
import { CINEMA_3D_COLS, CINEMA_3D_ROWS, type Cinema3DRoomType } from '../types/cinema3d.ts';
import { formatUnifiedSeatLabel, getRoomLayout } from '../cinema3d/roomLayouts.ts';

interface CinemaSeatMapProps {
  roomType: Cinema3DRoomType;
  currentUserId: string;
  occupantBySeat: Map<number, { userId: string; nickname: string }>;
  onSelectSeat: (seatIndex: number) => void;
  onSeatTaken: (nickname: string) => void;
  onClose: () => void;
}

/** Sculpted miniature cinema armchair SVG icon (backrest + seat cushion + armrests) */
const ArmchairIcon: React.FC<{
  status: 'free' | 'me' | 'taken';
  seatNum: number;
}> = ({ status, seatNum }) => {
  const fillBody =
    status === 'me'
      ? '#e11d48'
      : status === 'taken'
      ? '#4f46e5'
      : '#1e293b';
  const fillCushion =
    status === 'me'
      ? '#fb7185'
      : status === 'taken'
      ? '#818cf8'
      : '#334155';
  const stroke =
    status === 'me'
      ? '#ffe4e6'
      : status === 'taken'
      ? '#c7d2fe'
      : '#475569';
  const textFill =
    status === 'me'
      ? '#ffffff'
      : status === 'taken'
      ? '#f8fafc'
      : '#cbd5e1';

  return (
    <svg
      viewBox="0 0 36 34"
      className="w-full h-auto block drop-shadow-sm"
      aria-hidden="true"
    >
      <path
        d="M7 5 C7 2.5 29 2.5 29 5 L28 19 L8 19 Z"
        fill={fillBody}
        stroke={stroke}
        strokeWidth="1.4"
      />
      <rect x="2.5" y="12" width="5" height="15" rx="2.2" fill={fillBody} stroke={stroke} strokeWidth="1.2" />
      <rect x="28.5" y="12" width="5" height="15" rx="2.2" fill={fillBody} stroke={stroke} strokeWidth="1.2" />
      <rect x="7.5" y="18.5" width="21" height="10.5" rx="3" fill={fillCushion} stroke={stroke} strokeWidth="1.2" />
      <rect x="10" y="29" width="16" height="2.6" rx="1.3" fill={stroke} opacity="0.55" />
      <text
        x="18"
        y="14.5"
        textAnchor="middle"
        fill={textFill}
        fontSize="10"
        fontWeight="700"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        {seatNum}
      </text>
    </svg>
  );
};

export const CinemaSeatMap: React.FC<CinemaSeatMapProps> = ({
  roomType,
  currentUserId,
  occupantBySeat,
  onSelectSeat,
  onSeatTaken,
  onClose,
}) => {
  const layout = getRoomLayout(roomType);

  const renderSeatButton = (idx: number, labelNum: number, customLabel?: string) => {
    const occ = occupantBySeat.get(idx);
    const isMe = occ?.userId === currentUserId;
    const isTaken = Boolean(occ && !isMe);
    const status = isMe ? 'me' : isTaken ? 'taken' : 'free';
    const fullLabel = customLabel || formatUnifiedSeatLabel(roomType, idx);

    return (
      <button
        key={idx}
        type="button"
        onClick={() => {
          if (isTaken) {
            onSeatTaken(occ?.nickname || 'участником');
            return;
          }
          onSelectSeat(idx);
          onClose();
        }}
        title={isMe ? `Ваше место — ${fullLabel}` : isTaken ? `${occ?.nickname} — ${fullLabel}` : `Сесть: ${fullLabel}`}
        className={`group relative rounded-lg p-0.5 transition-transform active:scale-95 cursor-pointer ${
          isTaken ? 'opacity-90' : 'hover:-translate-y-0.5'
        }`}
      >
        <ArmchairIcon status={status} seatNum={labelNum} />
        {isTaken && (
          <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 px-1 rounded bg-indigo-950 border border-indigo-400/50 text-[8px] text-indigo-100 truncate max-w-full leading-tight pointer-events-none">
            {occ?.nickname.slice(0, 6)}
          </span>
        )}
      </button>
    );
  };

  const subtitle =
    roomType === 'cabin'
      ? 'Двуспальная кровать • строго 2 места'
      : roomType === 'rooftop'
      ? '2 ряда × 6 мягких пуфов на террасе'
      : roomType === 'campfire'
      ? '8 мест на брёвнах и пледах вокруг костра'
      : '5 рядов × 10 кресел • нажмите на свободное';

  return (
    <div
      className="absolute inset-0 z-40 flex items-center justify-center p-2 sm:p-4"
      style={{ backgroundColor: 'rgba(2, 6, 16, 0.82)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-[540px] max-h-[90vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
        style={{
          backgroundColor: 'rgba(11, 15, 28, 0.98)',
          borderColor: 'rgba(148, 163, 184, 0.28)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 shrink-0">
          <div>
            <h3 className="text-sm font-bold text-white">Выбор места</h3>
            <p className="text-[11px] text-neutral-400">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-neutral-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-3 sm:p-4 overflow-y-auto flex-1">
          {/* Screen arc */}
          <div className="mb-5 flex flex-col items-center">
            <svg viewBox="0 0 360 28" className="w-[88%] h-7 overflow-visible">
              <defs>
                <linearGradient id="screenArcGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.25" />
                  <stop offset="50%" stopColor="#7dd3fc" stopOpacity="0.95" />
                  <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.25" />
                </linearGradient>
              </defs>
              <path
                d="M 10 22 Q 180 2 350 22"
                fill="none"
                stroke="url(#screenArcGrad)"
                strokeWidth="5"
                strokeLinecap="round"
              />
              <text
                x="180"
                y="24"
                textAnchor="middle"
                fill="#bae6fd"
                fontSize="10"
                fontWeight="700"
                letterSpacing="3"
                fontFamily="system-ui, -apple-system, sans-serif"
              >
                {roomType === 'cabin' ? 'ТВ' : 'ЭКРАН'}
              </text>
            </svg>
          </div>

          {/* Room-specific visual seat map */}
          {roomType === 'cabin' && (
            <div className="grid grid-cols-2 gap-3 max-w-[320px] mx-auto p-3 rounded-2xl bg-rose-950/25 border border-rose-500/30">
              {layout.seats.map((s) => {
                const occ = occupantBySeat.get(s.seatIndex);
                const isMe = occ?.userId === currentUserId;
                const isTaken = Boolean(occ && !isMe);
                return (
                  <button
                    key={s.seatIndex}
                    type="button"
                    onClick={() => {
                      if (isTaken) {
                        onSeatTaken(occ?.nickname || 'участником');
                        return;
                      }
                      onSelectSeat(s.seatIndex);
                      onClose();
                    }}
                    className={`flex flex-col items-center p-3 rounded-xl border transition cursor-pointer ${
                      isMe
                        ? 'bg-rose-600/30 border-rose-400 text-white'
                        : isTaken
                        ? 'bg-indigo-900/40 border-indigo-400/60 text-indigo-100'
                        : 'bg-slate-900/80 border-slate-700 hover:border-rose-400/60 text-neutral-200'
                    }`}
                  >
                    <span className="text-2xl mb-1">🛏️</span>
                    <span className="text-xs font-bold">{s.seatIndex === 0 ? 'Слева' : 'Справа'}</span>
                    <span className="text-[10px] opacity-80 mt-0.5 truncate max-w-full">
                      {isMe ? 'Вы' : isTaken ? occ?.nickname : 'Свободно'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {roomType === 'rooftop' && (
            <div className="space-y-3 max-w-[440px] mx-auto">
              {[0, 1].map((r) => (
                <div key={r} className="flex items-center gap-2">
                  <span className="w-5 text-[10px] font-bold text-neutral-400 text-center font-mono shrink-0">
                    Р{r + 1}
                  </span>
                  <div className="flex-1 grid grid-cols-3 gap-2">
                    {[0, 1, 2].map((c) => renderSeatButton(r * 6 + c, c + 1))}
                  </div>
                  <div className="w-5 shrink-0 flex items-center justify-center">
                    <span className="w-1 h-1 rounded-full bg-slate-600" />
                  </div>
                  <div className="flex-1 grid grid-cols-3 gap-2">
                    {[3, 4, 5].map((c) => renderSeatButton(r * 6 + c, c + 1))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {roomType === 'campfire' && (
            <div className="space-y-4 max-w-[420px] mx-auto">
              <div className="flex flex-col items-center">
                <div className="w-14 h-14 rounded-full bg-amber-500/20 border border-amber-400/50 flex items-center justify-center text-2xl shadow-lg shadow-amber-900/40">
                  🔥
                </div>
                <span className="text-[10px] text-amber-300/80 mt-1 font-semibold">Костёр</span>
              </div>
              <div className="grid grid-cols-4 gap-2.5">
                {layout.seats.map((s) => (
                  <div key={s.seatIndex} className="flex flex-col items-center gap-0.5">
                    {renderSeatButton(s.seatIndex, s.seatIndex + 1, s.label)}
                    <span className="text-[9px] text-neutral-400">
                      {s.seatKind === 'log' ? 'Бревно' : 'Плед'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {roomType === 'cinema' && (
            <div className="space-y-2.5 sm:space-y-3">
              {Array.from({ length: CINEMA_3D_ROWS }).map((_, r) => {
                const padX = r === 0 ? 'px-2 sm:px-3' : r === 1 ? 'px-1 sm:px-1.5' : 'px-0';
                return (
                  <div key={r} className={`flex items-center gap-1.5 ${padX}`}>
                    <span className="w-5 text-[10px] font-bold text-neutral-400 text-center font-mono shrink-0">
                      Р{r + 1}
                    </span>
                    <div className="flex-1 grid grid-cols-5 gap-1 sm:gap-1.5">
                      {Array.from({ length: 5 }).map((__, c) =>
                        renderSeatButton(r * CINEMA_3D_COLS + c, c + 1)
                      )}
                    </div>
                    <div className="w-4 sm:w-7 shrink-0 flex items-center justify-center">
                      <span className="w-1 h-1 rounded-full bg-slate-700" />
                    </div>
                    <div className="flex-1 grid grid-cols-5 gap-1 sm:gap-1.5">
                      {Array.from({ length: 5 }).map((__, offset) =>
                        renderSeatButton(r * CINEMA_3D_COLS + offset + 5, offset + 6)
                      )}
                    </div>
                    <span className="w-5 text-[10px] font-bold text-neutral-400 text-center font-mono shrink-0">
                      Р{r + 1}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Legend */}
          <div className="mt-5 pt-3 border-t border-white/10 flex items-center justify-center gap-5 text-[11px] text-neutral-300">
            <div className="flex items-center gap-1.5">
              <div className="w-5 h-5">
                <ArmchairIcon status="me" seatNum={1} />
              </div>
              <span>Вы</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-5 h-5">
                <ArmchairIcon status="taken" seatNum={2} />
              </div>
              <span>Занято</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-5 h-5">
                <ArmchairIcon status="free" seatNum={3} />
              </div>
              <span>Свободно</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
