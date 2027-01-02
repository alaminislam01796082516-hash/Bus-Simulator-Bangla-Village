import React, { Component, ErrorInfo, ReactNode, useEffect, useRef, useState } from 'react';
import { Megaphone, Pause, Play, RotateCcw } from 'lucide-react';
import { GramBanglaBusEngine } from './game/engine';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class GameErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unknown render error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Game crash:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="fixed inset-0 flex flex-col items-center justify-center gap-4 bg-slate-950 p-6 text-center text-white">
          <p className="text-base font-bold text-amber-400">গেম লোড হতে সমস্যা হয়েছে</p>
          <pre className="max-w-full overflow-auto rounded-xl bg-slate-900 p-3 text-xs text-rose-300 border border-white/10">
            {this.state.message}
          </pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-bold text-slate-950"
          >
            <RotateCcw className="h-4 w-4" />
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function BusGameContent() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GramBanglaBusEngine | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let engine: GramBanglaBusEngine | null = null;
    let rafId = 0;

    const initEngine = () => {
      try {
        const rect = container.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) {
          rafId = requestAnimationFrame(initEngine);
          return;
        }
        engine = new GramBanglaBusEngine(container);
        engineRef.current = engine;
        setEngineError(null);
        (engine as unknown as { resize?: () => void }).resize?.();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setEngineError(msg);
      }
    };

    rafId = requestAnimationFrame(initEngine);

    const handleKeyDown = (e: KeyboardEvent) => engineRef.current?.handleInput(e.key, true);
    const handleKeyUp = (e: KeyboardEvent) => engineRef.current?.handleInput(e.key, false);
    const handleResize = () => {
      (engineRef.current as unknown as { resize?: () => void } | null)?.resize?.();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      try {
        engineRef.current?.dispose();
      } catch {
        // ignore cleanup error
      }
      engineRef.current = null;
    };
  }, []);

  const triggerInput = (key: string, active: boolean) => {
    try {
      engineRef.current?.handleInput(key, active);
    } catch (err) {
      setEngineError(err instanceof Error ? err.message : String(err));
    }
  };

  const bindHold = (key: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore pointer capture error on older WebView
      }
      triggerInput(key, true);
    },
    onPointerUp: () => triggerInput(key, false),
    onPointerCancel: () => triggerInput(key, false),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });

  const handlePlay = () => {
    setIsPlaying(true);
    triggerInput(' ', true);
    setTimeout(() => triggerInput(' ', false), 120);
  };

  return (
    <div className="fixed inset-0 h-dvh w-screen overflow-hidden bg-slate-950 select-none">
      <div
        ref={mountRef}
        className="absolute inset-0 h-full w-full touch-none"
      />

      {engineError && (
        <div className="fixed inset-x-4 top-16 z-40 rounded-2xl border border-rose-500/40 bg-slate-950/95 p-4 text-xs text-rose-200 shadow-xl">
          <p className="font-bold text-rose-400">Engine Error:</p>
          <p className="mt-1 break-all">{engineError}</p>
        </div>
      )}

      <div
        className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between"
        style={{
          paddingTop: 'calc(env(safe-area-inset-top, 0px) + 12px)',
          paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)',
          paddingLeft: 'calc(env(safe-area-inset-left, 0px) + 12px)',
          paddingRight: 'calc(env(safe-area-inset-right, 0px) + 12px)',
        }}
      >
        <div className="flex items-center justify-between">
          <div className="rounded-lg border border-white/15 bg-slate-950/80 px-3 py-1.5 text-xs font-semibold text-amber-400">
            ইতিহাস পরিবহন
          </div>
          {isPlaying && (
            <button
              type="button"
              onClick={() => setIsPlaying(false)}
              className="pointer-events-auto flex items-center gap-1.5 rounded-lg border border-white/20 bg-slate-900/90 px-3 py-1.5 text-xs font-semibold text-white active:scale-95"
            >
              <Pause className="h-3.5 w-3.5" />
              Pause
            </button>
          )}
        </div>

        {!isPlaying && (
          <div className="pointer-events-auto m-auto flex flex-col items-center gap-4 rounded-3xl border border-amber-400/50 bg-slate-950/90 px-8 py-7 text-white shadow-2xl backdrop-blur-md">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-400">
              <Play className="ml-0.5 h-6 w-6 fill-current" />
            </div>
            <div className="space-y-1 text-center">
              <h1 className="text-2xl font-bold tracking-wide text-white">
                ইতিহাস পরিবহন
              </h1>
              <p className="max-w-xs text-xs text-slate-400">
                গ্রামীণ পথে লোকাল বাস চালাতে প্রস্তুত হোন
              </p>
            </div>
            <button
              type="button"
              onClick={handlePlay}
              className="mt-2 flex items-center justify-center gap-2 rounded-2xl bg-amber-500 px-10 py-3.5 text-base font-bold text-slate-950 shadow-lg shadow-amber-500/20 transition-transform active:scale-95"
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
                className="flex h-16 w-20 items-center justify-center rounded-2xl border border-white/20 bg-slate-950/80 text-white shadow-lg transition-colors active:border-amber-300 active:bg-amber-500 active:text-slate-950"
              >
                <span className="text-xl font-bold">◄</span>
              </button>
              <button
                type="button"
                {...bindHold('ArrowRight')}
                className="flex h-16 w-20 items-center justify-center rounded-2xl border border-white/20 bg-slate-950/80 text-white shadow-lg transition-colors active:border-amber-300 active:bg-amber-500 active:text-slate-950"
              >
                <span className="text-xl font-bold">►</span>
              </button>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                {...bindHold('h')}
                className="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/40 bg-amber-500/20 text-amber-300 shadow-lg transition-colors active:bg-amber-400 active:text-slate-950"
                title="Horn"
              >
                <Megaphone className="h-5 w-5" />
              </button>
              <button
                type="button"
                {...bindHold('ArrowDown')}
                className="flex h-16 w-16 items-center justify-center rounded-2xl border border-rose-500/40 bg-rose-950/85 text-rose-200 shadow-lg transition-colors active:bg-rose-600 active:text-white"
              >
                <span className="text-xs font-bold uppercase tracking-wider">
                  Brake
                </span>
              </button>
              <button
                type="button"
                {...bindHold('ArrowUp')}
                className="flex h-16 w-20 items-center justify-center rounded-2xl border border-emerald-400/50 bg-emerald-600 font-bold text-slate-950 shadow-lg transition-colors active:bg-emerald-400"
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

export default function App() {
  return (
    <GameErrorBoundary>
      <BusGameContent />
    </GameErrorBoundary>
  );
}
