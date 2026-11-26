import { useEffect, useRef, useState } from 'react';
import { GameEngine } from './engine/gameEngine';

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new GameEngine(canvas, (playing) => {
      setIsPlaying(playing);
    });
    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleStart = () => {
    engineRef.current?.startPlay();
  };

  return (
    <div className="relative h-screen w-screen overflow-hidden">
      <canvas ref={canvasRef} className="block h-full w-full cursor-pointer" />

      {/* Pointer-lock capture prompt ONLY when paused / before first click; 0 HUD during gameplay */}
      {!isPlaying && (
        <div
          onClick={handleStart}
          className="fixed inset-0 flex cursor-pointer items-center justify-center bg-slate-900/20 backdrop-blur-[2px] transition-opacity"
        >
          <div className="max-w-md rounded-xl border border-white/30 bg-slate-900/75 px-7 py-6 text-center text-slate-100 shadow-2xl">
            <p className="text-sm font-semibold tracking-widest uppercase text-slate-200">
              Click anywhere to play
            </p>
            <div className="mt-4 grid grid-cols-2 gap-x-5 gap-y-2 text-left text-xs text-slate-300">
              <div><span className="font-mono font-semibold text-white">WASD</span> Move / Air-Strafe</div>
              <div><span className="font-mono font-semibold text-white">SPACE / WHEEL</span> Jump &amp; Bhop</div>
              <div><span className="font-mono font-semibold text-white">SHIFT / CTRL / C</span> Slide &amp; Dive-Slam</div>
              <div><span className="font-mono font-semibold text-white">RMB / E / Q</span> Air-Dash</div>
              <div><span className="font-mono font-semibold text-white">WALL + SPACE</span> Wall-Kick</div>
              <div><span className="font-mono font-semibold text-white">V / R / M</span> Cam / Reset / Mute</div>
            </div>
            <p className="mt-4 text-[11px] text-slate-400">
              Dive-Slam onto slopes for instant speed transfer · Dive-Slam flat ground + Space for Super-Bounce
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
