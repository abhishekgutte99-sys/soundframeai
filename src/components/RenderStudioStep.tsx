import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Film,
  Loader2,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import type {
  AudioAnalysis,
  CreativeDirection,
  RenderJobState,
  SelectionRange,
  StoryboardScene,
} from '../shared/types';
import { VIDEO_PROVIDERS } from '../data/presets';
import {
  getCanvasDimensions,
  preloadSceneImages,
  renderVideoFrame,
} from '../lib/canvasVideoRenderer';
import { formatTimecode } from '../lib/audioAnalysis';

interface RenderStudioStepProps {
  projectTitle: string;
  analysis: AudioAnalysis;
  selection: SelectionRange;
  direction: CreativeDirection;
  scenes: StoryboardScene[];
  audioUrl: string | null;
  renderJob: RenderJobState | null;
  onStartRenderJob: (resolution: '1080p' | '4K', simulateRetry: boolean) => Promise<void>;
  onOpenProgressDrawer: () => void;
  onBack: () => void;
}

export function RenderStudioStep({
  projectTitle,
  analysis,
  selection,
  direction,
  scenes,
  audioUrl,
  renderJob,
  onStartRenderJob,
  onOpenProgressDrawer,
  onBack,
}: RenderStudioStepProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const mediaSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const imagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const rafRef = useRef<number | null>(null);

  const [resolution, setResolution] = useState<'1080p' | '4K'>('1080p');
  const [simulateRetry, setSimulateRetry] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(selection.startSec);
  const [imagesReady, setImagesReady] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgressPct, setExportProgressPct] = useState(0);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportedUrl, setExportedUrl] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const dims = getCanvasDimensions(direction.aspectRatio, false);

  // Preload keyframe images once scenes change
  useEffect(() => {
    let active = true;
    void preloadSceneImages(scenes).then((map) => {
      if (!active) return;
      imagesRef.current = map;
      setImagesReady(true);
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          renderVideoFrame(ctx, {
            scenes,
            currentTimeSec: selection.startSec,
            selectionStartSec: selection.startSec,
            beatTimestamps: analysis.beatTimestamps,
            aspectRatio: direction.aspectRatio,
            kineticLyricsEnabled: direction.kineticLyricsEnabled,
            images: map,
          });
        }
      }
    });
    return () => {
      active = false;
    };
  }, [scenes, selection.startSec, analysis.beatTimestamps, direction.aspectRatio, direction.kineticLyricsEnabled]);

  // Animation loop synchronized to audio playback
  useEffect(() => {
    const draw = () => {
      const canvas = canvasRef.current;
      const audio = audioRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const t = audio ? audio.currentTime : selection.startSec;
      setCurrentTime(t);

      renderVideoFrame(ctx, {
        scenes,
        currentTimeSec: t,
        selectionStartSec: selection.startSec,
        beatTimestamps: analysis.beatTimestamps,
        aspectRatio: direction.aspectRatio,
        kineticLyricsEnabled: direction.kineticLyricsEnabled,
        images: imagesRef.current,
      });

      if (audio && !audio.paused) {
        if (t >= selection.endSec) {
          audio.pause();
          audio.currentTime = selection.startSec;
          setIsPlaying(false);
          return;
        }
        rafRef.current = requestAnimationFrame(draw);
      }
    };

    if (isPlaying) {
      rafRef.current = requestAnimationFrame(draw);
    } else if (imagesReady) {
      draw();
    }

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying, imagesReady, scenes, selection, analysis.beatTimestamps, direction.aspectRatio, direction.kineticLyricsEnabled]);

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

  const handleRestart = () => {
    const audio = audioRef.current;
    if (audio) {
      audio.currentTime = selection.startSec;
      setCurrentTime(selection.startSec);
    }
  };

  const handleExportVideo = async () => {
    const canvas = canvasRef.current;
    const audio = audioRef.current;
    if (!canvas || !audio) {
      setExportError('Audio preview is not ready yet.');
      return;
    }

    if (typeof MediaRecorder === 'undefined') {
      setExportError('Your browser does not support in-browser MediaRecorder export.');
      return;
    }

    setExportError(null);
    setExportedUrl(null);
    setIsExporting(true);
    setExportProgressPct(0);

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const actx = audioCtxRef.current;
      if (actx.state === 'suspended') {
        await actx.resume();
      }
      if (!mediaSourceRef.current) {
        mediaSourceRef.current = actx.createMediaElementSource(audio);
        mediaSourceRef.current.connect(actx.destination);
      }

      const dest = actx.createMediaStreamDestination();
      mediaSourceRef.current.connect(dest);

      const canvasStream = canvas.captureStream(30);
      const combinedTracks = [
        ...canvasStream.getVideoTracks(),
        ...dest.stream.getAudioTracks(),
      ];
      const stream = new MediaStream(combinedTracks);

      const preferredTypes = [
        'video/mp4;codecs=avc1,mp4a.40.2',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      const durationMs = Math.max(2000, (selection.endSec - selection.startSec) * 1000);
      const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';

      await new Promise<void>((resolve, reject) => {
        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
          const url = URL.createObjectURL(blob);
          setExportedUrl(url);
          setIsExporting(false);
          setExportProgressPct(100);

          // Automatically trigger download
          const a = document.createElement('a');
          a.href = url;
          a.download = `${projectTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'soundframe'}.${ext}`;
          a.click();
          resolve();
        };
        recorder.onerror = () => reject(new Error('Video recording failed.'));

        audio.currentTime = selection.startSec;
        recorder.start(250);
        setIsPlaying(true);
        void audio.play();

        const startWall = performance.now();
        const progressInterval = window.setInterval(() => {
          const elapsed = performance.now() - startWall;
          setExportProgressPct(Math.min(99, Math.round((elapsed / durationMs) * 100)));
          if (audio.currentTime >= selection.endSec - 0.05 || elapsed >= durationMs + 400) {
            window.clearInterval(progressInterval);
            audio.pause();
            setIsPlaying(false);
            if (recorder.state !== 'inactive') {
              recorder.stop();
            }
            mediaSourceRef.current?.disconnect(dest);
          }
        }, 120);
      });
    } catch (err) {
      setIsExporting(false);
      setIsPlaying(false);
      setExportError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleCopyCommand = () => {
    if (!renderJob?.ffmpegCommandPreview) return;
    void navigator.clipboard.writeText(renderJob.ffmpegCommandPreview);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1800);
  };

  const activeScene =
    scenes.find((s) => currentTime >= s.startSec && currentTime < s.endSec) ?? scenes[0];

  const isRunningJob =
    renderJob !== null &&
    renderJob.stage !== 'completed' &&
    renderJob.stage !== 'failed';

  return (
    <section className="mx-auto max-w-[1440px] px-6 py-8 space-y-8">
      {audioUrl && <audio ref={audioRef} src={audioUrl} preload="auto" crossOrigin="anonymous" />}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-mono text-cyan-400">04. Video Generation & Final Assembly</p>
          <h1 className="text-2xl lg:text-3xl font-bold tracking-tight text-white">
            {projectTitle}
          </h1>
          <p className="text-xs text-zinc-400 font-mono tabular-nums">
            {scenes.length} clips · {direction.aspectRatio} · {resolution} · {(selection.endSec - selection.startSec).toFixed(1)}s cut · Seed #{direction.continuitySeed}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-white/[0.12] text-zinc-300 hover:bg-white/[0.05] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Storyboard
          </button>
          {renderJob && (
            <button
              type="button"
              onClick={onOpenProgressDrawer}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-white/[0.12] text-zinc-200 hover:bg-white/[0.05] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Progress Drawer
            </button>
          )}
          <button
            type="button"
            disabled={isRunningJob}
            onClick={() => void onStartRenderJob(resolution, simulateRetry)}
            className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold rounded-lg bg-cyan-400 text-[#09090B] hover:bg-cyan-300 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {isRunningJob ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Rendering…
              </>
            ) : (
              <>
                <Film className="h-3.5 w-3.5" />
                {renderJob?.stage === 'completed' ? 'Re-Run Queue' : 'Run Render Queue'}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Main Preview & Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Beat-Synced Canvas Video Player */}
        <div className="lg:col-span-8 space-y-4">
          <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#111114]">
            <div className="flex items-center justify-center bg-black p-4 min-h-[340px]">
              <canvas
                ref={canvasRef}
                width={dims.width}
                height={dims.height}
                className={`rounded-md shadow-2xl ${
                  direction.aspectRatio === '9:16'
                    ? 'max-h-[480px] w-auto'
                    : direction.aspectRatio === '1:1'
                      ? 'max-h-[440px] w-auto'
                      : 'w-full h-auto max-h-[460px]'
                }`}
              />
            </div>

            {/* Player transport */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.08] px-5 py-3.5">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={togglePlayback}
                  disabled={isExporting}
                  aria-label={isPlaying ? 'Pause video preview' : 'Play video preview'}
                  className="flex h-9 w-9 items-center justify-center rounded-lg bg-cyan-400 text-[#09090B] hover:bg-cyan-300 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
                </button>
                <button
                  type="button"
                  onClick={handleRestart}
                  disabled={isExporting}
                  aria-label="Restart preview"
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.1] text-zinc-300 hover:bg-white/[0.05] cursor-pointer shrink-0"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
                <div className="font-mono text-xs tabular-nums">
                  <span className="text-white">{formatTimecode(currentTime)}</span>
                  <span className="text-zinc-600 mx-1.5">/</span>
                  <span className="text-zinc-400">{formatTimecode(selection.endSec)}</span>
                </div>
              </div>

              <div className="text-xs text-zinc-400 font-mono">
                {activeScene
                  ? `Scene ${String(activeScene.index).padStart(2, '0')} · ${activeScene.cameraMotion}`
                  : ''}
              </div>
            </div>
          </div>

          {renderJob?.ffmpegCommandPreview && (
            <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-white">
                  Production FFmpeg Assembly Command
                </h2>
                <button
                  type="button"
                  onClick={handleCopyCommand}
                  className="inline-flex items-center gap-1.5 text-xs text-cyan-400 hover:text-cyan-300 cursor-pointer"
                >
                  {copiedCmd ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedCmd ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-lg bg-[#09090B] border border-white/[0.06] p-3 font-mono text-[11px] text-zinc-300 leading-relaxed whitespace-pre-wrap break-all">
                {renderJob.ffmpegCommandPreview}
              </pre>
            </div>
          )}
        </div>

        {/* Right: Render Settings & Real Browser Export */}
        <div className="lg:col-span-4 rounded-xl border border-white/[0.08] bg-[#111114] p-6 space-y-6">
          <div className="space-y-2">
            <h2 className="text-sm font-semibold text-white">Output Specification</h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Active adapter: <span className="text-zinc-200">{VIDEO_PROVIDERS.find((p) => p.id === direction.providerMode)?.name}</span>. Every clip receives seed <span className="font-mono text-zinc-200">#{direction.continuitySeed}</span> for visual consistency.
            </p>
          </div>

          <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
            <span className="text-xs text-zinc-400">Export Resolution</span>
            <div className="grid grid-cols-2 gap-2">
              {(['1080p', '4K'] as const).map((res) => (
                <button
                  key={res}
                  type="button"
                  onClick={() => setResolution(res)}
                  className={`py-2 rounded-lg border text-xs font-mono font-semibold transition-colors cursor-pointer ${
                    resolution === res
                      ? 'border-cyan-400 bg-cyan-400/10 text-cyan-200'
                      : 'border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {res}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-start gap-2.5 text-xs text-zinc-300 border-t border-white/[0.06] pt-4 cursor-pointer">
            <input
              type="checkbox"
              checked={simulateRetry}
              onChange={(e) => setSimulateRetry(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-cyan-400 rounded"
            />
            <span>
              Demonstrate transient GPU retry logic (Mock Studio only — retries Scene 2 with exponential backoff)
            </span>
          </label>

          {/* Direct browser export */}
          <div className="border-t border-white/[0.06] pt-5 space-y-3">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-white">Download Synchronized Video</h3>
              <p className="text-xs text-zinc-500">
                Records the live audio-synced canvas cut directly in your browser using MediaRecorder.
              </p>
            </div>

            <button
              type="button"
              disabled={isExporting || !audioUrl}
              onClick={() => void handleExportVideo()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg border border-cyan-400/50 bg-cyan-400/10 text-cyan-200 hover:bg-cyan-400/20 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {isExporting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Recording Cut ({exportProgressPct}%)
                </>
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" />
                  Export Video File
                </>
              )}
            </button>

            {isExporting && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className="h-full bg-cyan-400 transition-all duration-150"
                  style={{ width: `${exportProgressPct}%` }}
                />
              </div>
            )}

            {exportedUrl && (
              <a
                href={exportedUrl}
                download={`${projectTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'soundframe'}.webm`}
                className="block text-center text-xs text-cyan-300 underline hover:text-cyan-200"
              >
                Download ready — click to save again
              </a>
            )}

            {exportError && (
              <p className="text-xs text-rose-400" role="alert">
                {exportError}
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
