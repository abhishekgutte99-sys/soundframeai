import { useState } from 'react';
import { ArrowLeft, ArrowRight, Dices, Loader2, Mic } from 'lucide-react';
import type {
  AspectRatio,
  AudioAnalysis,
  CreativeDirection,
  SelectionRange,
  VideoProviderId,
} from '../shared/types';
import { STYLE_PRESETS, VIDEO_PROVIDERS } from '../data/presets';
import { formatTimecode } from '../lib/audioAnalysis';

interface DirectionStepProps {
  direction: CreativeDirection;
  analysis: AudioAnalysis;
  selection: SelectionRange;
  audioBlob: Blob | null;
  isGeneratingStoryboard: boolean;
  generationError: string | null;
  onChange: (next: CreativeDirection) => void;
  onBack: () => void;
  onGenerateStoryboard: () => Promise<void>;
}

const ASPECT_OPTIONS: Array<{ id: AspectRatio; label: string; useCase: string }> = [
  { id: '16:9', label: '16:9', useCase: 'YouTube / Widescreen' },
  { id: '9:16', label: '9:16', useCase: 'Reels / TikTok' },
  { id: '1:1', label: '1:1', useCase: 'Album / Square' },
];

export function DirectionStep({
  direction,
  analysis,
  selection,
  audioBlob,
  isGeneratingStoryboard,
  generationError,
  onChange,
  onBack,
  onGenerateStoryboard,
}: DirectionStepProps) {
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeStatus, setTranscribeStatus] = useState<string | null>(null);

  const update = <K extends keyof CreativeDirection>(key: K, value: CreativeDirection[K]) => {
    onChange({ ...direction, [key]: value });
  };

  const handleTranscribe = async () => {
    if (!audioBlob) {
      setTranscribeStatus('Load or upload an audio track first.');
      return;
    }
    setIsTranscribing(true);
    setTranscribeStatus('Transcribing vocals with Gemini 3.5 Transcribe…');

    try {
      const formData = new FormData();
      formData.append('audio', audioBlob, analysis.fileName);

      const res = await fetch('/api/lyrics/transcribe', {
        method: 'POST',
        body: formData,
      });
      const payload = (await res.json()) as { transcript?: string; error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'Transcription request failed.');
      }
      if (payload.transcript) {
        update('lyricsRaw', payload.transcript);
        setTranscribeStatus('Transcription added to lyrics field.');
      } else {
        setTranscribeStatus('No vocals detected in this clip.');
      }
    } catch (err) {
      setTranscribeStatus(err instanceof Error ? err.message : 'Transcription failed.');
    } finally {
      setIsTranscribing(false);
    }
  };

  const pacingLabel =
    direction.pacing < 33
      ? 'Slow & Dreamy'
      : direction.pacing < 67
        ? 'Balanced Narrative'
        : 'Fast Beat-Cut';

  const snippetDuration = Math.max(4, selection.endSec - selection.startSec);
  const estimatedScenes = Math.max(
    4,
    Math.min(12, Math.round(snippetDuration / (6.5 - (direction.pacing / 100) * 4.1)))
  );

  return (
    <section className="mx-auto max-w-[1440px] px-6 py-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-mono text-cyan-400">02. Creative Direction Studio</p>
          <h1 className="text-2xl lg:text-3xl font-bold tracking-tight text-white">
            Shape the visual treatment.
          </h1>
          <p className="text-xs text-zinc-400 font-mono tabular-nums">
            {analysis.fileName} · {formatTimecode(selection.startSec)}–{formatTimecode(selection.endSec)} · {analysis.bpm.toFixed(1)} BPM · {estimatedScenes} estimated beat-locked scenes
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-white/[0.12] text-zinc-300 hover:bg-white/[0.05] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Waveform
          </button>
          <button
            type="button"
            disabled={isGeneratingStoryboard || direction.concept.trim().length < 8}
            onClick={() => void onGenerateStoryboard()}
            className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold rounded-lg bg-cyan-400 text-[#09090B] hover:bg-cyan-300 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {isGeneratingStoryboard ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Directing Scenes…
              </>
            ) : (
              <>
                Generate Storyboard
                <ArrowRight className="h-3.5 w-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {generationError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          {generationError}
        </div>
      )}

      {/* Main 2-column studio form */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left column: Concept, Visual Styles, Continuity */}
        <div className="lg:col-span-8 space-y-8">
          <div className="space-y-2.5">
            <label htmlFor="storyline" className="block text-sm font-medium text-white">
              Concept & Narrative Arc
            </label>
            <textarea
              id="storyline"
              rows={4}
              value={direction.concept}
              onChange={(e) => update('concept', e.target.value)}
              placeholder="Describe the characters, setting, lighting mood, and story beat progression across the song…"
              className="w-full rounded-xl border border-white/[0.1] bg-[#111114] px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-cyan-400/60 focus:outline-none transition-colors leading-relaxed"
            />
          </div>

          {/* Style Preset Selector (7 curated presets) */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-white">Visual Style Preset</h2>
              <span className="text-xs text-zinc-500">Select one global aesthetic anchor</span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5">
              {STYLE_PRESETS.map((preset) => {
                const selected = direction.styleId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => update('styleId', preset.id)}
                    className={`group flex flex-col overflow-hidden rounded-xl border text-left transition-all cursor-pointer ${
                      selected
                        ? 'border-cyan-400 bg-cyan-400/[0.06]'
                        : 'border-white/[0.08] bg-[#111114] hover:border-white/[0.22]'
                    }`}
                  >
                    <div className="relative aspect-[16/9] w-full overflow-hidden bg-zinc-900">
                      {preset.previewImage ? (
                        <img
                          src={preset.previewImage}
                          alt={preset.name}
                          referrerPolicy="no-referrer"
                          className={`h-full w-full object-cover transition-transform duration-300 group-hover:scale-105 ${
                            preset.isGalleryCropped ? 'scale-[1.32] group-hover:scale-[1.38]' : ''
                          }`}
                        />
                      ) : (
                        <div
                          className="h-full w-full"
                          style={{
                            background:
                              'radial-gradient(circle at 28% 35%, #22d3ee 0%, transparent 55%), radial-gradient(circle at 75% 65%, #8b5cf6 0%, transparent 55%), #09090b',
                          }}
                        />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
                      {selected && (
                        <span className="absolute top-2 right-2 px-2 py-0.5 text-[10px] font-semibold rounded bg-cyan-400 text-[#09090B]">
                          Selected
                        </span>
                      )}
                    </div>
                    <div className="p-3 space-y-0.5">
                      <p className="text-xs font-semibold text-white whitespace-nowrap truncate">
                        {preset.name}
                      </p>
                      <p className="text-[11px] text-zinc-400 line-clamp-1">{preset.subtitle}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Lyrics Integration */}
          <div className="space-y-3 border-t border-white/[0.08] pt-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-medium text-white">Lyrics & Kinetic Captions</h2>
                <p className="text-xs text-zinc-500">
                  Paste timestamped lyrics or transcribe directly from the loaded audio.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isTranscribing}
                  onClick={() => void handleTranscribe()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-white/[0.12] text-zinc-200 hover:bg-white/[0.05] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {isTranscribing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Mic className="h-3.5 w-3.5 text-cyan-400" />
                  )}
                  Auto-Transcribe Audio
                </button>
              </div>
            </div>

            <textarea
              rows={5}
              value={direction.lyricsRaw}
              onChange={(e) => update('lyricsRaw', e.target.value)}
              placeholder="[00:00] Optional timestamped lyrics for kinetic caption alignment…"
              className="w-full rounded-xl border border-white/[0.1] bg-[#111114] px-4 py-3 font-mono text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-cyan-400/60 focus:outline-none leading-relaxed"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={direction.kineticLyricsEnabled}
                  onChange={(e) => update('kineticLyricsEnabled', e.target.checked)}
                  className="h-4 w-4 accent-cyan-400 rounded"
                />
                Overlay kinetic typography synced to scene timings
              </label>
              {transcribeStatus && (
                <span className="text-xs text-cyan-300">{transcribeStatus}</span>
              )}
            </div>
          </div>
        </div>

        {/* Right column: Aspect ratio, Pacing, Continuity & Video Provider */}
        <div className="lg:col-span-4 space-y-6 rounded-xl border border-white/[0.08] bg-[#111114] p-6 h-fit">
          <div className="space-y-3">
            <h2 className="text-sm font-medium text-white">Aspect Ratio</h2>
            <div className="grid grid-cols-3 gap-2">
              {ASPECT_OPTIONS.map((opt) => {
                const active = direction.aspectRatio === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => update('aspectRatio', opt.id)}
                    className={`rounded-lg border py-2.5 px-2 text-center transition-colors cursor-pointer ${
                      active
                        ? 'border-cyan-400 bg-cyan-400/10 text-cyan-200'
                        : 'border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <p className="font-mono text-sm font-semibold">{opt.label}</p>
                    <p className="text-[10px] text-zinc-500 mt-0.5 truncate">{opt.useCase}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-3 border-t border-white/[0.06] pt-5">
            <div className="flex items-center justify-between">
              <label htmlFor="pacing-slider" className="text-sm font-medium text-white">
                Cut Pacing
              </label>
              <span className="font-mono text-xs text-cyan-300 tabular-nums">
                {pacingLabel} · {direction.pacing}%
              </span>
            </div>
            <input
              id="pacing-slider"
              type="range"
              min={0}
              max={100}
              value={direction.pacing}
              onChange={(e) => update('pacing', Number(e.target.value))}
              className="studio-slider w-full"
            />
            <div className="flex justify-between text-[11px] text-zinc-500">
              <span>Slow / Dreamy</span>
              <span>Fast / Beat-Cut</span>
            </div>
          </div>

          <div className="space-y-2.5 border-t border-white/[0.06] pt-5">
            <label htmlFor="character-notes" className="block text-sm font-medium text-white">
              Character & Continuity Notes
            </label>
            <textarea
              id="character-notes"
              rows={3}
              value={direction.characterNotes}
              onChange={(e) => update('characterNotes', e.target.value)}
              placeholder="e.g. Lone courier in dark wool trench coat carrying a glowing brass case…"
              className="w-full rounded-lg border border-white/[0.1] bg-[#09090B] px-3 py-2 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-cyan-400/60 focus:outline-none"
            />
            <div className="flex items-center justify-between pt-1">
              <span className="text-xs text-zinc-500">Global style seed</span>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs text-zinc-200 tabular-nums">
                  {direction.continuitySeed}
                </span>
                <button
                  type="button"
                  onClick={() => update('continuitySeed', Math.floor(10000 + Math.random() * 89999))}
                  aria-label="Randomize continuity seed"
                  className="p-1.5 rounded-md border border-white/[0.1] text-zinc-400 hover:text-white hover:bg-white/[0.05] cursor-pointer"
                >
                  <Dices className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2 border-t border-white/[0.06] pt-5">
            <label htmlFor="provider-select" className="block text-sm font-medium text-white">
              Video Generation Adapter
            </label>
            <select
              id="provider-select"
              value={direction.providerMode}
              onChange={(e) => update('providerMode', e.target.value as VideoProviderId)}
              className="w-full rounded-lg border border-white/[0.1] bg-[#09090B] px-3 py-2 text-xs text-zinc-200 focus:border-cyan-400/60 focus:outline-none"
            >
              {VIDEO_PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-zinc-500">
              {VIDEO_PROVIDERS.find((p) => p.id === direction.providerMode)?.note}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
