import { useCallback, useEffect, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js';
import {
  ArrowRight,
  AudioWaveform,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Upload,
} from 'lucide-react';
import type { AudioAnalysis, SelectionRange } from '../shared/types';
import { formatBytes, formatTimecode } from '../lib/audioAnalysis';

const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_DURATION_SEC = 15 * 60; // 15 minutes
const VALID_EXT = ['.mp3', '.wav', '.m4a'];

interface UploadWaveformStepProps {
  audioUrl: string | null;
  analysis: AudioAnalysis | null;
  selection: SelectionRange;
  isAnalyzing: boolean;
  onAudioFileSelected: (file: File) => Promise<void>;
  onLoadDemoTrack: () => Promise<void>;
  onSelectionChange: (range: SelectionRange) => void;
  onProceedToDirect: () => void;
}

export function UploadWaveformStep({
  audioUrl,
  analysis,
  selection,
  isAnalyzing,
  onAudioFileSelected,
  onLoadDemoTrack,
  onSelectionChange,
  onProceedToDirect,
}: UploadWaveformStepProps) {
  const waveformContainerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const regionRef = useRef<{ setOptions: (o: { start?: number; end?: number }) => void; start: number; end: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selectionRef = useRef<SelectionRange>(selection);

  const [isDragging, setIsDragging] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [loopSelection, setLoopSelection] = useState(true);
  const loopSelectionRef = useRef(loopSelection);
  const [beatFlash, setBeatFlash] = useState(false);

  useEffect(() => {
    selectionRef.current = selection;
  }, [selection]);

  useEffect(() => {
    loopSelectionRef.current = loopSelection;
  }, [loopSelection]);

  // Initialize WaveSurfer + RegionsPlugin whenever audioUrl updates
  useEffect(() => {
    if (!audioUrl || !waveformContainerRef.current) return;

    const regions = RegionsPlugin.create();
    const ws = WaveSurfer.create({
      container: waveformContainerRef.current,
      url: audioUrl,
      height: 112,
      waveColor: 'rgba(161, 161, 170, 0.32)',
      progressColor: '#22D3EE',
      cursorColor: '#67E8F9',
      cursorWidth: 2,
      barWidth: 2,
      barGap: 2,
      barRadius: 2,
      normalize: true,
      plugins: [regions],
    });

    wsRef.current = ws;

    ws.on('ready', (duration) => {
      const safeStart = Math.min(selectionRef.current.startSec, Math.max(0, duration - 1));
      const safeEnd =
        selectionRef.current.endSec > safeStart
          ? Math.min(selectionRef.current.endSec, duration)
          : duration;

      const reg = regions.addRegion({
        id: 'trim-range',
        start: safeStart,
        end: safeEnd,
        color: 'rgba(34, 211, 238, 0.14)',
        drag: true,
        resize: true,
      });
      regionRef.current = reg;
    });

    regions.on('region-updated', (reg) => {
      if (reg.id === 'trim-range') {
        const start = Number(Math.max(0, reg.start).toFixed(2));
        const end = Number(Math.max(start + 4, reg.end).toFixed(2));
        onSelectionChange({ startSec: start, endSec: end });
      }
    });

    ws.on('play', () => setIsPlaying(true));
    ws.on('pause', () => setIsPlaying(false));
    ws.on('finish', () => setIsPlaying(false));

    ws.on('audioprocess', (t) => {
      setCurrentTime(t);
      if (loopSelectionRef.current && t >= selectionRef.current.endSec) {
        ws.setTime(selectionRef.current.startSec);
      }
    });

    ws.on('seeking', (t) => setCurrentTime(t));

    return () => {
      ws.destroy();
      wsRef.current = null;
      regionRef.current = null;
    };
  }, [audioUrl]);

  // Flash beat indicator when playhead crosses a detected beat timestamp
  useEffect(() => {
    if (!isPlaying || !analysis) return;
    const hit = analysis.beatTimestamps.some((b) => Math.abs(currentTime - b) < 0.065);
    if (hit) {
      setBeatFlash(true);
      const timer = setTimeout(() => setBeatFlash(false), 110);
      return () => clearTimeout(timer);
    }
  }, [currentTime, isPlaying, analysis]);

  const validateAndForwardFile = useCallback(
    async (file: File) => {
      setUploadError(null);
      const lowerName = file.name.toLowerCase();
      const hasValidExt = VALID_EXT.some((ext) => lowerName.endsWith(ext));
      const hasValidMime =
        file.type.startsWith('audio/') || file.type === 'video/mp4';

      if (!hasValidExt && !hasValidMime) {
        setUploadError('Unsupported file format. Please select an .mp3, .wav, or .m4a audio file.');
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        setUploadError(`File exceeds 50 MB limit (${formatBytes(file.size)}). Please trim or compress it first.`);
        return;
      }

      try {
        await onAudioFileSelected(file);
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : 'Could not decode audio file.');
      }
    },
    [onAudioFileSelected]
  );

  // Enforce 15-minute duration cap message if uploaded file exceeds threshold
  useEffect(() => {
    if (analysis && analysis.durationSec > MAX_DURATION_SEC) {
      setUploadError('Track exceeds 15 minutes. Please trim a shorter snippet inside the waveform.');
    }
  }, [analysis]);

  const applyRangePreset = (startSec: number, endSec: number) => {
    if (!analysis) return;
    const clampedStart = Math.max(0, Math.min(startSec, analysis.durationSec - 4));
    const clampedEnd = Math.min(analysis.durationSec, Math.max(clampedStart + 4, endSec));
    const next = { startSec: Number(clampedStart.toFixed(2)), endSec: Number(clampedEnd.toFixed(2)) };
    onSelectionChange(next);
    regionRef.current?.setOptions({ start: next.startSec, end: next.endSec });
    wsRef.current?.setTime(next.startSec);
  };

  const togglePlay = () => {
    const ws = wsRef.current;
    if (!ws) return;
    if (!ws.isPlaying() && (ws.getCurrentTime() < selection.startSec || ws.getCurrentTime() >= selection.endSec - 0.1)) {
      ws.setTime(selection.startSec);
    }
    ws.playPause();
  };

  const selectionDuration = Math.max(0, selection.endSec - selection.startSec);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void validateAndForwardFile(file);
  };

  // Empty state: crisp 2-column studio split
  if (!audioUrl || !analysis) {
    return (
      <section className="mx-auto max-w-[1440px] px-6 py-12 lg:py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-between space-y-8">
            <div className="space-y-4">
              <p className="text-xs font-mono tracking-wider text-cyan-400">
                01. Audio Upload & Feature Extraction
              </p>
              <h1
                className="text-4xl lg:text-5xl font-bold tracking-tight text-white leading-[1.08]"
                style={{ textWrap: 'balance' }}
              >
                Turn any track into a beat-locked music video.
              </h1>
              <p className="text-base text-zinc-400 max-w-xl leading-relaxed">
                Upload a master audio file to map BPM, loudness peaks, musical key, and song sections automatically—then direct visuals, refine every cut on the waveform, and render your finished cut.
              </p>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`rounded-xl border border-dashed p-8 transition-colors ${
                isDragging
                  ? 'border-cyan-400 bg-cyan-400/[0.06]'
                  : 'border-white/[0.16] bg-[#111114] hover:border-white/[0.28]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".mp3,.wav,.m4a,audio/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void validateAndForwardFile(file);
                }}
              />

              <div className="flex flex-col items-start gap-5">
                <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-white/[0.05] border border-white/[0.08] text-cyan-400">
                  {isAnalyzing ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <Upload className="h-5 w-5" />
                  )}
                </div>

                <div className="space-y-1.5">
                  <p className="text-sm font-medium text-white">
                    {isAnalyzing
                      ? 'Decoding waveform & extracting beat grid…'
                      : 'Drop your .mp3, .wav, or .m4a file here'}
                  </p>
                  <p className="text-xs text-zinc-500">
                    Up to 15 minutes · 50 MB max · Processed locally before storyboard generation
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={isAnalyzing}
                    onClick={() => fileInputRef.current?.click()}
                    className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-cyan-400 text-[#09090B] hover:bg-cyan-300 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Choose Audio File
                  </button>
                  <button
                    type="button"
                    disabled={isAnalyzing}
                    onClick={() => void onLoadDemoTrack()}
                    className="px-5 py-2.5 text-sm font-medium rounded-lg border border-white/[0.12] text-zinc-200 hover:bg-white/[0.05] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Load 36s Demo Track (118 BPM)
                  </button>
                </div>

                {uploadError && (
                  <p className="text-xs text-rose-400" role="alert">
                    {uploadError}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-zinc-500 font-mono">
              <span>BPM & beat grid</span>
              <span aria-hidden="true">·</span>
              <span>Key & mood detection</span>
              <span aria-hidden="true">·</span>
              <span>Section segmentation</span>
            </div>
          </div>

          <div className="lg:col-span-6 relative min-h-[380px] rounded-xl overflow-hidden border border-white/[0.08] bg-[#111114]">
            <img
              src="/src/assets/images/style_cinematic_realism_1798555511222.jpg"
              alt="Cinematic rain-lit urban bridge scene preview representing SoundFrame visual output"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#09090B]/90 via-[#09090B]/20 to-transparent" />
            <div className="absolute bottom-6 left-6 right-6 flex items-end justify-between gap-4">
              <div>
                <p className="text-xs font-mono text-cyan-300">Sample Direction Preset</p>
                <p className="text-lg font-semibold text-white">Cinematic Realism · 35mm Twilight</p>
              </div>
              <span className="text-xs font-mono text-zinc-300 tabular-nums">16:9 · 24fps</span>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const peakSegment = analysis.segments.reduce(
    (best, cur) => (cur.avgEnergy > best.avgEnergy ? cur : best),
    analysis.segments[0]
  );

  return (
    <section className="mx-auto max-w-[1440px] px-6 py-8 space-y-8">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-mono text-cyan-400">01. Waveform & Audio Analysis</p>
          <h1 className="text-2xl lg:text-3xl font-bold tracking-tight text-white">
            {analysis.fileName}
          </h1>
          <p className="text-xs text-zinc-400 font-mono tabular-nums">
            {formatTimecode(analysis.durationSec)} total · {formatBytes(analysis.fileSizeBytes)} · {analysis.sampleRate / 1000} kHz · {analysis.channels === 2 ? 'Stereo' : 'Mono'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept=".mp3,.wav,.m4a,audio/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void validateAndForwardFile(file);
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-white/[0.12] text-zinc-200 hover:bg-white/[0.05] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Replace Audio
          </button>
          <button
            type="button"
            onClick={onProceedToDirect}
            className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold rounded-lg bg-cyan-400 text-[#09090B] hover:bg-cyan-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Continue to Direct
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {uploadError && (
        <p className="text-xs text-rose-400" role="alert">
          {uploadError}
        </p>
      )}

      {/* Waveform Trimmer Console */}
      <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Pause audio' : 'Play selected region'}
              className="flex h-10 w-10 items-center justify-center rounded-lg bg-cyan-400 text-[#09090B] hover:bg-cyan-300 transition-colors cursor-pointer shrink-0"
            >
              {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
            </button>
            <button
              type="button"
              onClick={() => wsRef.current?.setTime(selection.startSec)}
              aria-label="Restart selection"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.1] text-zinc-300 hover:bg-white/[0.05] transition-colors cursor-pointer shrink-0"
            >
              <RotateCcw className="h-4 w-4" />
            </button>

            <div className="pl-1">
              <div className="flex items-center gap-2 font-mono text-sm text-white tabular-nums">
                <span>{formatTimecode(currentTime)}</span>
                <span className="text-zinc-600">/</span>
                <span className="text-zinc-400">{formatTimecode(analysis.durationSec)}</span>
              </div>
              <p className="text-xs text-zinc-500 font-mono tabular-nums">
                Active snippet: {formatTimecode(selection.startSec)} – {formatTimecode(selection.endSec)} ({selectionDuration.toFixed(1)}s)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => applyRangePreset(0, analysis.durationSec)}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-white/[0.1] text-zinc-300 hover:bg-white/[0.05] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Full Track
            </button>
            {peakSegment && (
              <button
                type="button"
                onClick={() =>
                  applyRangePreset(
                    Math.max(0, peakSegment.startSec),
                    Math.min(analysis.durationSec, Math.max(peakSegment.endSec, peakSegment.startSec + 18))
                  )
                }
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-white/[0.1] text-zinc-300 hover:bg-white/[0.05] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Peak {peakSegment.label}
              </button>
            )}
            <button
              type="button"
              onClick={() => applyRangePreset(selection.startSec, selection.startSec + 15)}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-white/[0.1] text-zinc-300 hover:bg-white/[0.05] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              15s Reel
            </button>
            <button
              type="button"
              onClick={() => setLoopSelection((v) => !v)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                loopSelection
                  ? 'border-cyan-400/50 bg-cyan-400/10 text-cyan-300'
                  : 'border-white/[0.1] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {loopSelection ? 'Loop Trim On' : 'Loop Trim Off'}
            </button>
          </div>
        </div>

        {/* Real wavesurfer.js interactive canvas */}
        <div className="relative pt-2 pb-1">
          <div ref={waveformContainerRef} className="w-full" />
        </div>

        {/* Structural song segments bar mapped proportionally under waveform */}
        <div className="space-y-2 pt-2 border-t border-white/[0.06]">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Detected segments (click to select range)</span>
            <span className="font-mono tabular-nums flex items-center gap-1.5">
              <AudioWaveform
                className={`h-3.5 w-3.5 transition-colors duration-75 ${
                  beatFlash ? 'text-cyan-300' : 'text-zinc-600'
                }`}
              />
              Drag cyan handles to fine-tune clip window
            </span>
          </div>
          <div className="flex w-full gap-1.5 overflow-x-auto">
            {analysis.segments.map((seg) => {
              const widthPct = ((seg.endSec - seg.startSec) / analysis.durationSec) * 100;
              const isSelected =
                seg.startSec >= selection.startSec - 0.5 && seg.endSec <= selection.endSec + 0.5;
              return (
                <button
                  key={seg.id}
                  type="button"
                  style={{ width: `${Math.max(12, widthPct)}%` }}
                  onClick={() => applyRangePreset(seg.startSec, seg.endSec)}
                  className={`flex flex-col items-start rounded-md px-3 py-2 text-left transition-colors cursor-pointer shrink-0 ${
                    isSelected
                      ? 'bg-cyan-400/12 border border-cyan-400/40'
                      : 'bg-white/[0.03] border border-white/[0.06] hover:bg-white/[0.06]'
                  }`}
                >
                  <span className={`text-xs font-medium ${isSelected ? 'text-cyan-200' : 'text-zinc-200'}`}>
                    {seg.label}
                  </span>
                  <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                    {formatTimecode(seg.startSec)} – {formatTimecode(seg.endSec)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 4-column unboxed extracted audio telemetry strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 border-t border-white/[0.08] pt-6">
        <div>
          <p className="text-xs text-zinc-500">Detected Tempo</p>
          <p className="mt-1 text-2xl font-semibold text-white font-mono tabular-nums">
            {analysis.bpm.toFixed(1)} <span className="text-sm font-normal text-zinc-500">BPM</span>
          </p>
        </div>
        <div>
          <p className="text-xs text-zinc-500">Estimated Key</p>
          <p className="mt-1 text-2xl font-semibold text-white">{analysis.musicalKey}</p>
        </div>
        <div>
          <p className="text-xs text-zinc-500">Mood & Energy</p>
          <p className="mt-1 text-xl font-semibold text-white">{analysis.mood}</p>
        </div>
        <div>
          <p className="text-xs text-zinc-500">Beat Markers</p>
          <p className="mt-1 text-2xl font-semibold text-white font-mono tabular-nums">
            {analysis.beatTimestamps.length}{' '}
            <span className="text-sm font-normal text-zinc-500">beats</span>
          </p>
        </div>
      </div>

      {/* Loudness energy contour */}
      <div className="space-y-2 border-t border-white/[0.08] pt-6">
        <div className="flex items-center justify-between text-xs text-zinc-500">
          <span>Energy & loudness contour ({analysis.energyPeaks.length} peak transients)</span>
          <span className="font-mono tabular-nums">0% – 100% normalized RMS</span>
        </div>
        <div className="flex h-16 items-end gap-[3px] w-full rounded-lg bg-[#111114] border border-white/[0.06] px-3 py-2">
          {analysis.energyCurve.map((val, idx) => {
            const binTime = (idx / analysis.energyCurve.length) * analysis.durationSec;
            const inRange = binTime >= selection.startSec && binTime <= selection.endSec;
            return (
              <div
                key={idx}
                style={{ height: `${Math.max(8, Math.round(val * 100))}%` }}
                className={`flex-1 rounded-t-[1px] transition-colors ${
                  inRange
                    ? val > 0.78
                      ? 'bg-cyan-300'
                      : 'bg-cyan-500/70'
                    : 'bg-zinc-700/40'
                }`}
              />
            );
          })}
        </div>
      </div>
    </section>
  );
}
