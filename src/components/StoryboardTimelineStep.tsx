import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ImageIcon,
  Loader2,
  Minus,
  Pause,
  Play,
  Plus,
  RefreshCw,
} from 'lucide-react';
import type {
  AspectRatio,
  AudioAnalysis,
  CameraMotion,
  SelectionRange,
  StoryboardScene,
  TransitionStyle,
} from '../shared/types';
import { CAMERA_MOTIONS, STYLE_PRESETS, TRANSITION_STYLES } from '../data/presets';
import { formatTimecode } from '../lib/audioAnalysis';

interface StoryboardTimelineStepProps {
  projectTitle: string;
  analysis: AudioAnalysis;
  selection: SelectionRange;
  aspectRatio: AspectRatio;
  concept: string;
  styleId: string;
  audioUrl: string | null;
  scenes: StoryboardScene[];
  onUpdateScene: (id: string, patch: Partial<StoryboardScene>) => void;
  onNudgeDuration: (sceneId: string, deltaSec: number) => void;
  onBack: () => void;
  onStartRender: () => void;
}

export function StoryboardTimelineStep({
  projectTitle,
  analysis,
  selection,
  aspectRatio,
  concept,
  styleId,
  audioUrl,
  scenes,
  onUpdateScene,
  onNudgeDuration,
  onBack,
  onStartRender,
}: StoryboardTimelineStepProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [activeSceneId, setActiveSceneId] = useState<string>(scenes[0]?.id ?? '');
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(selection.startSec);
  const [regenError, setRegenError] = useState<string | null>(null);

  const totalRange = Math.max(1, selection.endSec - selection.startSec);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const handleTime = () => {
      const t = audio.currentTime;
      setPlayheadSec(t);
      const match = scenes.find((s) => t >= s.startSec && t < s.endSec);
      if (match) setActiveSceneId(match.id);
      if (t >= selection.endSec) {
        audio.pause();
        audio.currentTime = selection.startSec;
        setIsPlaying(false);
      }
    };
    const handleEnded = () => setIsPlaying(false);
    audio.addEventListener('timeupdate', handleTime);
    audio.addEventListener('ended', handleEnded);
    return () => {
      audio.removeEventListener('timeupdate', handleTime);
      audio.removeEventListener('ended', handleEnded);
    };
  }, [scenes, selection]);

  const jumpToScene = (scene: StoryboardScene) => {
    setActiveSceneId(scene.id);
    setPlayheadSec(scene.startSec);
    if (audioRef.current) {
      audioRef.current.currentTime = scene.startSec;
    }
  };

  const togglePlayback = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      if (audio.currentTime < selection.startSec || audio.currentTime >= selection.endSec - 0.1) {
        audio.currentTime = selection.startSec;
      }
      void audio.play();
      setIsPlaying(true);
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  };

  const handleRegeneratePrompt = async (scene: StoryboardScene) => {
    setRegeneratingId(scene.id);
    setRegenError(null);
    try {
      const res = await fetch('/api/director/regenerate-scene', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          concept,
          styleId,
          sectionLabel: scene.sectionLabel,
          lyricsSnippet: scene.lyricsSnippet,
          currentPrompt: scene.visualPrompt,
          cameraMotion: scene.cameraMotion,
        }),
      });
      const data = (await res.json()) as { visualPrompt?: string; error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not regenerate prompt.');
      if (data.visualPrompt) {
        onUpdateScene(scene.id, {
          visualPrompt: data.visualPrompt,
          keyframeSeed: Math.floor(10000 + Math.random() * 89999),
        });
      }
    } catch (err) {
      setRegenError(err instanceof Error ? err.message : 'Failed to regenerate scene.');
    } finally {
      setRegeneratingId(null);
    }
  };

  const handleSwapKeyframe = (scene: StoryboardScene) => {
    const candidates = STYLE_PRESETS.filter((p) => Boolean(p.previewImage)).map((p) => p.previewImage!);
    const curIdx = candidates.indexOf(scene.keyframeUrl);
    const nextUrl = candidates[(curIdx + 1) % candidates.length] || '';
    onUpdateScene(scene.id, {
      keyframeUrl: nextUrl,
      keyframeSeed: Math.floor(10000 + Math.random() * 89999),
    });
  };

  const previewAspectClass =
    aspectRatio === '9:16'
      ? 'aspect-[9/12] max-h-56 mx-auto'
      : aspectRatio === '1:1'
        ? 'aspect-square max-h-52 mx-auto'
        : 'aspect-[16/9]';

  const playheadPct = Math.max(0, Math.min(100, ((playheadSec - selection.startSec) / totalRange) * 100));

  return (
    <section className="mx-auto max-w-[1440px] px-6 py-8 space-y-8">
      {audioUrl && <audio ref={audioRef} src={audioUrl} preload="auto" />}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-mono text-cyan-400">03. Storyboard & Scene Control</p>
          <h1 className="text-2xl lg:text-3xl font-bold tracking-tight text-white">
            {projectTitle}
          </h1>
          <p className="text-xs text-zinc-400 font-mono tabular-nums">
            {scenes.length} scenes · {analysis.bpm.toFixed(1)} BPM · {formatTimecode(selection.startSec)}–{formatTimecode(selection.endSec)} · {aspectRatio}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-white/[0.12] text-zinc-300 hover:bg-white/[0.05] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Direct
          </button>
          <button
            type="button"
            onClick={onStartRender}
            className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold rounded-lg bg-cyan-400 text-[#09090B] hover:bg-cyan-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Approve & Render Video
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {regenError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200"
        >
          {regenError}
        </div>
      )}

      {/* Interactive Waveform-Mapped Scene Timeline */}
      <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={togglePlayback}
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/[0.08] text-white hover:bg-cyan-400 hover:text-[#09090B] transition-colors cursor-pointer shrink-0"
              aria-label={isPlaying ? 'Pause timeline' : 'Play timeline'}
            >
              {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
            </button>
            <div>
              <p className="text-xs font-medium text-white">Beat-Locked Scene Timeline</p>
              <p className="text-[11px] font-mono text-zinc-500 tabular-nums">
                Playhead {formatTimecode(playheadSec)} · Click any block to inspect & edit
              </p>
            </div>
          </div>
          <span className="text-xs text-zinc-500">Pre-render edit mode · zero GPU credits spent</span>
        </div>

        <div className="relative overflow-hidden rounded-lg border border-white/[0.08] bg-[#09090B] p-2">
          {/* Playhead line */}
          <div
            className="pointer-events-none absolute top-0 bottom-0 z-20 w-[2px] bg-cyan-300"
            style={{ left: `${playheadPct}%` }}
          />
          <div className="flex w-full gap-1.5 min-h-[68px]">
            {scenes.map((scene) => {
              const dur = Math.max(0.5, scene.endSec - scene.startSec);
              const pct = (dur / totalRange) * 100;
              const isSelected = activeSceneId === scene.id;
              return (
                <button
                  key={scene.id}
                  type="button"
                  onClick={() => jumpToScene(scene)}
                  style={{ width: `${Math.max(4, pct)}%` }}
                  className={`relative flex flex-col justify-between overflow-hidden rounded-md border p-2 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-cyan-400 bg-cyan-400/[0.12]'
                      : 'border-white/[0.06] bg-white/[0.03] hover:bg-white/[0.06]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-[10px] font-semibold text-cyan-300">
                      S{String(scene.index).padStart(2, '0')}
                    </span>
                    <span className="text-[10px] text-zinc-400 truncate">
                      {scene.sectionLabel}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-zinc-500 tabular-nums mt-2">
                    <span>{dur.toFixed(1)}s</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Editable Scene Card Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
        {scenes.map((scene, idx) => {
          const isSelected = activeSceneId === scene.id;
          const dur = Math.max(0.5, scene.endSec - scene.startSec);
          const isGalleryCropped = scene.keyframeUrl.includes('surreal_oil');

          return (
            <article
              key={scene.id}
              onClick={() => setActiveSceneId(scene.id)}
              className={`flex flex-col overflow-hidden rounded-xl border bg-[#111114] transition-colors ${
                isSelected ? 'border-cyan-400/70' : 'border-white/[0.08] hover:border-white/[0.18]'
              }`}
            >
              {/* Keyframe Preview */}
              <div className={`relative w-full overflow-hidden bg-[#09090B] ${previewAspectClass}`}>
                {scene.keyframeUrl ? (
                  <img
                    src={scene.keyframeUrl}
                    alt={`Scene ${scene.index} keyframe preview`}
                    referrerPolicy="no-referrer"
                    className={`h-full w-full object-cover ${isGalleryCropped ? 'scale-[1.32]' : ''}`}
                  />
                ) : (
                  <div
                    className="h-full w-full"
                    style={{
                      background: `radial-gradient(circle at 30% 35%, ${scene.colorPalette[1]}, transparent 60%), radial-gradient(circle at 70% 70%, ${scene.colorPalette[2]}, transparent 60%), ${scene.colorPalette[0]}`,
                    }}
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#09090B]/85 via-transparent to-[#09090B]/40" />

                <div className="absolute top-3 left-3 right-3 flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-white tabular-nums">
                    Scene {String(scene.index).padStart(2, '0')} · {scene.sectionLabel}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      jumpToScene(scene);
                    }}
                    className="flex h-7 w-7 items-center justify-center rounded-md bg-black/50 text-white hover:bg-cyan-400 hover:text-[#09090B] transition-colors cursor-pointer"
                    aria-label={`Jump playhead to scene ${scene.index}`}
                  >
                    <Play className="h-3 w-3 ml-0.5" />
                  </button>
                </div>

                <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between text-[11px] font-mono text-zinc-200 tabular-nums">
                  <span>
                    {formatTimecode(scene.startSec)} – {formatTimecode(scene.endSec)} ({dur.toFixed(1)}s)
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSwapKeyframe(scene);
                    }}
                    className="inline-flex items-center gap-1 rounded bg-black/60 px-2 py-1 text-[10px] text-zinc-200 hover:bg-white/20 transition-colors cursor-pointer"
                  >
                    <ImageIcon className="h-3 w-3" />
                    Swap Frame
                  </button>
                </div>
              </div>

              {/* Card editor fields */}
              <div className="flex flex-1 flex-col p-4 space-y-3.5">
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] text-zinc-400">Visual Prompt</label>
                    <button
                      type="button"
                      disabled={regeneratingId === scene.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleRegeneratePrompt(scene);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300 disabled:opacity-50 cursor-pointer"
                    >
                      {regeneratingId === scene.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                      Regenerate
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    value={scene.visualPrompt}
                    onChange={(e) => onUpdateScene(scene.id, { visualPrompt: e.target.value })}
                    className="w-full rounded-lg border border-white/[0.08] bg-[#09090B] px-3 py-2 text-xs text-zinc-200 focus:border-cyan-400/50 focus:outline-none leading-relaxed"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-500">Camera Motion</label>
                    <select
                      value={scene.cameraMotion}
                      onChange={(e) =>
                        onUpdateScene(scene.id, { cameraMotion: e.target.value as CameraMotion })
                      }
                      className="w-full rounded-md border border-white/[0.08] bg-[#09090B] px-2 py-1.5 text-[11px] text-zinc-200 focus:border-cyan-400/50 focus:outline-none"
                    >
                      {CAMERA_MOTIONS.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-500">Transition In</label>
                    <select
                      value={scene.transitionIn}
                      onChange={(e) =>
                        onUpdateScene(scene.id, { transitionIn: e.target.value as TransitionStyle })
                      }
                      className="w-full rounded-md border border-white/[0.08] bg-[#09090B] px-2 py-1.5 text-[11px] text-zinc-200 focus:border-cyan-400/50 focus:outline-none"
                    >
                      {TRANSITION_STYLES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-500">Lyrics Caption</label>
                  <input
                    type="text"
                    value={scene.lyricsSnippet}
                    onChange={(e) => onUpdateScene(scene.id, { lyricsSnippet: e.target.value })}
                    placeholder="Instrumental (no caption)"
                    className="w-full rounded-md border border-white/[0.08] bg-[#09090B] px-2.5 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-cyan-400/50 focus:outline-none"
                  />
                </div>

                <div className="mt-auto flex items-center justify-between pt-2 border-t border-white/[0.06]">
                  <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                    Seed #{scene.keyframeSeed}
                  </span>
                  {idx < scenes.length - 1 ? (
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-zinc-500">Dur</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNudgeDuration(scene.id, -0.5);
                        }}
                        aria-label="Shorten scene by 0.5 seconds"
                        className="p-1 rounded border border-white/[0.1] text-zinc-300 hover:bg-white/[0.08] cursor-pointer"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNudgeDuration(scene.id, 0.5);
                        }}
                        aria-label="Extend scene by 0.5 seconds"
                        className="p-1 rounded border border-white/[0.1] text-zinc-300 hover:bg-white/[0.08] cursor-pointer"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                  ) : (
                    <span className="text-[11px] text-zinc-500">Final cut</span>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
