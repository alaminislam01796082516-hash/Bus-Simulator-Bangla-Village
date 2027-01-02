import React, { useEffect, useRef, useState } from 'react';

import {
  AlertTriangle,
  Camera,
  DoorClosed,
  DoorOpen,
  Eye,
  EyeOff,
  Fuel,
  Lightbulb,
  Megaphone,
  Moon,
  Package,
  Pause,
  Play,
  RotateCcw,
  Sun,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';

import { GramBanglaBusEngine } from './game/engine';

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GramBanglaBusEngine | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const engine = new GramBanglaBusEngine(container);
    engineRef.current = engine;

    const handleKeyDown = (e: KeyboardEvent) => {
      engine.handleInput(e.key, true);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      engine.handleInput(e.key, false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    const handleResize = () => {
      if (engineRef.current) {
        // Force resize update if engine supports it
      }
    };
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('resize', handleResize);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const triggerInput = (key: string, active: boolean) => {
    if (engineRef.current) {
      engineRef.current.handleInput(key, active);
    }
  };

  const bindHold = (key: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      triggerInput(key, true);
    },
    onPointerUp: () => triggerInput(key, false),
    onPointerCancel: () => triggerInput(key, false),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });

  const handlePlay = () => {
    setIsPlaying(true);
    triggerInput(' ', true);
  };

  return (
    <div className="fixed inset-0 w-screen h-screen overflow-hidden bg-slate-950 select-none">
      <div
        ref={mountRef}
        className="absolute inset-0 w-full h-full touch-none"
        style={{ width: '100vw', height: '100vh', position: 'absolute', top: 0, left: 0 }}
      />

      <div
        className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between"
        style={{
          paddingTop: 'calc(env(safe-area-inset-top, 0px) + 12px)',
          paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)',
          paddingLeft: 'calc(env(safe-area-inset-left, 0px) + 12px)',
          paddingRight: 'calc(env(safe-area-inset-right, 0px) + 12px)',
          width: '100vw',
          height: '100vh',
        }}
      >
        <div className="flex items-center justify-between">
          <div className="rounded-lg bg-slate-950/80 px-3 py-1.5 text-xs font-semibold text-amber-400 border border-white/15">
            ইতিহাস পরিবহন
          </div>
          {isPlaying && (
            <button
              type="button"
              onClick={() => setIsPlaying(false)}
              className="pointer-events-auto flex items-center gap-1.5 rounded-lg bg-slate-900/90 px-3 py-1.5 text-xs font-semibold text-white border border-white/20 active:scale-95"
            >
              <Pause className="h-3.5 w-3.5" />
              Pause
            </button>
          )}
        </div>

        {!isPlaying && (
          <div className="pointer-events-auto m-auto flex flex-col items-center gap-4 rounded-3xl bg-slate-950/90 px-8 py-7 text-white border border-amber-400/50 shadow-2xl backdrop-blur-md">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-400">
              <Play className="h-6 w-6 fill-current ml-0.5" />
            </div>
            <div className="text-center space-y-1">
              <h1 className="text-2xl font-bold text-white tracking-wide">
                ইতিহাস পরিবহন
              </h1>
              <p className="text-xs text-slate-400 max-w-xs">
                গ্রামীণ পথে লোকাল বাস চালাতে প্রস্তুত হোন
              </p>
            </div>
            <button
              type="button"
              onClick={handlePlay}
              className="mt-2 flex items-center justify-center gap-2 rounded-2xl bg-amber-500 px-10 py-3.5 text-base font-bold text-slate-950 shadow-lg shadow-amber-500/20 active:scale-95 transition-transform"
            >
              <Play className="h-4 w-4 fill-current" />
              Play Game
            </button>
          </div>
        )}

        {isPlaying && (
          <div className="pointer-events-auto flex items-end justify-between gap-4">
            <div className="flex items-center gap-2">
              <button
                type="button"
                {...bindHold('ArrowLeft')}
                className="flex h-16 w-20 items-center justify-center rounded-2xl bg-slate-950/80 text-white border border-white/20 active:bg-amber-500 active:text-slate-950 active:border-amber-300 transition-colors shadow-lg"
              >
                <span className="text-xl font-bold">◄</span>
              </button>
              <button
                type="button"
                {...bindHold('ArrowRight')}
                className="flex h-16 w-20 items-center justify-center rounded-2xl bg-slate-950/80 text-white border border-white/20 active:bg-amber-500 active:text-slate-950 active:border-amber-300 transition-colors shadow-lg"
              >
                <span className="text-xl font-bold">►</span>
              </button>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                {...bindHold('h')}
                className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-300 border border-amber-400/40 active:bg-amber-400 active:text-slate-950 transition-colors shadow-lg"
                title="Horn"
              >
                <Megaphone className="h-5 w-5" />
              </button>
              <button
                type="button"
                {...bindHold('ArrowDown')}
                className="flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-950/85 text-rose-200 border border-rose-500/40 active:bg-rose-600 active:text-white transition-colors shadow-lg"
              >
                <span className="text-xs font-bold uppercase tracking-wider">
                  Brake
                </span>
              </button>
              <button
                type="button"
                {...bindHold('ArrowUp')}
                className="flex h-16 w-20 items-center justify-center rounded-2xl bg-emerald-600 text-slate-950 font-bold border border-emerald-400/50 active:bg-emerald-400 transition-colors shadow-lg"
              >
                <span className="text-sm font-bold uppercase tracking-wider">
                  Gas
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
