/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import { StudioHeader } from './components/StudioHeader';
import { UploadWaveformStep } from './components/UploadWaveformStep';
import { DirectionStep } from './components/DirectionStep';
import { StoryboardTimelineStep } from './components/StoryboardTimelineStep';
import { RenderStudioStep } from './components/RenderStudioStep';
import { RenderProgressDrawer } from './components/RenderProgressDrawer';
import { BlueprintDrawerView } from './components/BlueprintDrawerView';
import {
  DEFAULT_DEMO_CONCEPT,
  DEFAULT_DEMO_LYRICS,
  getStylePreset,
} from './data/presets';
import { analyzeAudioBlob } from './lib/audioAnalysis';
import { generateDemoTrackBlob } from './lib/demoTrack';
import type {
  AudioAnalysis,
  CreativeDirection,
  RenderJobState,
  SelectionRange,
  StoryboardScene,
  WorkflowStep,
} from './shared/types';

export default function App() {
  const [activeStep, setActiveStep] = useState<WorkflowStep>('upload');
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<AudioAnalysis | null>(null);
  const [selection, setSelection] = useState<SelectionRange>({ startSec: 0, endSec: 36 });
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  const [direction, setDirection] = useState<CreativeDirection>({
    concept: DEFAULT_DEMO_CONCEPT,
    styleId: 'cinematic_realism',
    aspectRatio: '16:9',
    pacing: 60,
    lyricsRaw: DEFAULT_DEMO_LYRICS,
    kineticLyricsEnabled: true,
    characterNotes: 'Lone courier wearing a dark wool trench coat holding a subtle glowing brass frequency case.',
    continuitySeed: 40219,
    providerMode: 'mock',
  });

  const [projectTitle, setProjectTitle] = useState('Midnight Frequency');
  const [globalStylePrompt, setGlobalStylePrompt] = useState(
    getStylePreset('cinematic_realism').promptSuffix
  );
  const [scenes, setScenes] = useState<StoryboardScene[]>([]);
  const [isGeneratingStoryboard, setIsGeneratingStoryboard] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);

  const [renderJob, setRenderJob] = useState<RenderJobState | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const eventSourceRef = useRef<EventSource | null>(null);

  // Revoke previous object URL when replaced or unmounted
  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  useEffect(() => {
    return () => {
      eventSourceRef.current?.close();
    };
  }, []);

  const handleLoadAudio = async (blob: Blob, fileName: string, mimeType: string, sourceType: 'upload' | 'demo') => {
    setIsAnalyzing(true);
    setGenerationError(null);
    try {
      const nextUrl = URL.createObjectURL(blob);
      const result = await analyzeAudioBlob(blob, fileName, mimeType, sourceType);

      if (audioUrl) URL.revokeObjectURL(audioUrl);
      setAudioBlob(blob);
      setAudioUrl(nextUrl);
      setAnalysis(result);
      setSelection({ startSec: 0, endSec: Math.min(result.durationSec, 36) });
      setScenes([]);
      setRenderJob(null);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleAudioFileSelected = async (file: File) => {
    // Also validate server-side MIME & 50MB policy
    const formData = new FormData();
    formData.append('audio', file);
    const valRes = await fetch('/api/audio/validate', { method: 'POST', body: formData });
    if (!valRes.ok) {
      const payload = (await valRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(payload.error || 'Audio file validation failed.');
    }

    await handleLoadAudio(file, file.name, file.type || 'audio/mpeg', 'upload');
  };

  const handleLoadDemoTrack = async () => {
    const demoBlob = await generateDemoTrackBlob();
    await handleLoadAudio(demoBlob, 'midnight-signal-demo.wav', 'audio/wav', 'demo');
  };

  const handleGenerateStoryboard = async () => {
    if (!analysis) return;
    setIsGeneratingStoryboard(true);
    setGenerationError(null);

    try {
      const res = await fetch('/api/director/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          concept: direction.concept,
          styleId: direction.styleId,
          aspectRatio: direction.aspectRatio,
          pacing: direction.pacing,
          lyricsRaw: direction.lyricsRaw,
          characterNotes: direction.characterNotes,
          continuitySeed: direction.continuitySeed,
          selectionStartSec: selection.startSec,
          selectionEndSec: selection.endSec,
          analysis: {
            fileName: analysis.fileName,
            bpm: analysis.bpm,
            musicalKey: analysis.musicalKey,
            mood: analysis.mood,
            beatTimestamps: analysis.beatTimestamps,
            segments: analysis.segments,
          },
        }),
      });

      const payload = (await res.json()) as {
        projectTitle?: string;
        visualBible?: { globalStylePrompt?: string };
        scenes?: StoryboardScene[];
        error?: string;
      };

      if (!res.ok) {
        throw new Error(payload.error || 'AI Director could not build the storyboard.');
      }

      if (payload.projectTitle) setProjectTitle(payload.projectTitle);
      if (payload.visualBible?.globalStylePrompt) {
        setGlobalStylePrompt(payload.visualBible.globalStylePrompt);
      } else {
        setGlobalStylePrompt(getStylePreset(direction.styleId).promptSuffix);
      }
      if (payload.scenes && payload.scenes.length > 0) {
        setScenes(payload.scenes);
        setActiveStep('storyboard');
      } else {
        throw new Error('AI Director returned zero scenes.');
      }
    } catch (err) {
      setGenerationError(err instanceof Error ? err.message : 'Storyboard generation failed.');
    } finally {
      setIsGeneratingStoryboard(false);
    }
  };

  const handleUpdateScene = (id: string, patch: Partial<StoryboardScene>) => {
    setScenes((prev) => prev.map((sc) => (sc.id === id ? { ...sc, ...patch } : sc)));
  };

  const handleNudgeDuration = (sceneId: string, deltaSec: number) => {
    setScenes((prev) => {
      const idx = prev.findIndex((s) => s.id === sceneId);
      if (idx === -1 || idx >= prev.length - 1) return prev;
      const cur = prev[idx];
      const next = prev[idx + 1];
      const proposedEnd = Number((cur.endSec + deltaSec).toFixed(2));
      if (proposedEnd - cur.startSec < 1.0 || next.endSec - proposedEnd < 1.0) {
        return prev;
      }
      const copy = [...prev];
      copy[idx] = { ...cur, endSec: proposedEnd };
      copy[idx + 1] = { ...next, startSec: proposedEnd };
      return copy;
    });
  };

  const handleStartRenderJob = async (resolution: '1080p' | '4K', simulateRetry: boolean) => {
    if (scenes.length === 0) return;

    eventSourceRef.current?.close();
    setDrawerOpen(true);

    try {
      const res = await fetch('/api/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectTitle,
          providerId: direction.providerMode,
          resolution,
          aspectRatio: direction.aspectRatio,
          burnInLyrics: direction.kineticLyricsEnabled,
          globalStylePrompt,
          consistencySeed: direction.continuitySeed,
          audioStartSec: selection.startSec,
          audioEndSec: selection.endSec,
          simulateRetry,
          scenes: scenes.map((sc) => ({
            id: sc.id,
            index: sc.index,
            startSec: sc.startSec,
            endSec: sc.endSec,
            lyricsSnippet: sc.lyricsSnippet,
            visualPrompt: sc.visualPrompt,
            cameraMotion: sc.cameraMotion,
            transitionIn: sc.transitionIn,
            keyframeUrl: sc.keyframeUrl,
            keyframeSeed: sc.keyframeSeed,
          })),
        }),
      });

      const payload = (await res.json()) as { jobId?: string; job?: RenderJobState; error?: string };
      if (!res.ok || !payload.jobId) {
        throw new Error(payload.error || 'Could not start render queue.');
      }

      if (payload.job) setRenderJob(payload.job);

      // Subscribe to real-time SSE progress updates
      const es = new EventSource(`/api/render/${payload.jobId}/stream`);
      eventSourceRef.current = es;
      es.onmessage = (event) => {
        try {
          const updated = JSON.parse(event.data) as RenderJobState;
          setRenderJob(updated);
          if (updated.stage === 'completed' || updated.stage === 'failed') {
            es.close();
          }
        } catch {
          // ignore malformed keepalive
        }
      };
      es.onerror = () => {
        es.close();
      };
    } catch (err) {
      setGenerationError(err instanceof Error ? err.message : 'Failed to enqueue render job.');
      setDrawerOpen(false);
    }
  };

  const isRendering =
    renderJob !== null &&
    renderJob.stage !== 'completed' &&
    renderJob.stage !== 'failed';

  const handlePrimaryHeaderAction = () => {
    if (!analysis) {
      void handleLoadDemoTrack();
    } else if (activeStep === 'upload') {
      setActiveStep('direct');
    } else if (activeStep === 'direct') {
      void handleGenerateStoryboard();
    } else if (activeStep === 'storyboard') {
      setActiveStep('render');
      void handleStartRenderJob('1080p', true);
    } else if (activeStep === 'blueprint') {
      setActiveStep(analysis ? (scenes.length ? 'storyboard' : 'direct') : 'upload');
    } else {
      void handleStartRenderJob('1080p', true);
    }
  };

  const primaryActionLabel = !analysis
    ? 'Try Demo Track'
    : activeStep === 'upload'
      ? 'Direct Video'
      : activeStep === 'direct'
        ? isGeneratingStoryboard
          ? 'Directing…'
          : 'Generate Storyboard'
        : activeStep === 'storyboard'
          ? 'Render Cut'
          : activeStep === 'blueprint'
            ? 'Back to Studio'
            : 'Render Again';

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 flex flex-col">
      <StudioHeader
        activeStep={activeStep}
        onSelectStep={setActiveStep}
        hasAudio={Boolean(analysis)}
        hasScenes={scenes.length > 0}
        isRendering={isRendering}
        onOpenProgressDrawer={() => setDrawerOpen(true)}
        onPrimaryAction={handlePrimaryHeaderAction}
        primaryActionLabel={primaryActionLabel}
      />

      {/* Mobile step switcher */}
      <div className="flex md:hidden items-center gap-2 overflow-x-auto border-b border-white/[0.08] px-4 py-2 text-xs">
        {(['upload', 'direct', 'storyboard', 'render', 'blueprint'] as WorkflowStep[]).map((step) => {
          const disabled =
            (step === 'direct' && !analysis) ||
            ((step === 'storyboard' || step === 'render') && scenes.length === 0);
          return (
            <button
              key={step}
              type="button"
              disabled={disabled}
              onClick={() => setActiveStep(step)}
              className={`px-3 py-1.5 rounded-md whitespace-nowrap shrink-0 capitalize ${
                activeStep === step
                  ? 'bg-cyan-400/15 text-cyan-300 font-medium'
                  : disabled
                    ? 'text-zinc-600'
                    : 'text-zinc-400'
              }`}
            >
              {step === 'blueprint' ? 'Architecture' : step}
            </button>
          );
        })}
      </div>

      <main className="flex-1">
        {activeStep === 'upload' && (
          <UploadWaveformStep
            audioUrl={audioUrl}
            analysis={analysis}
            selection={selection}
            isAnalyzing={isAnalyzing}
            onAudioFileSelected={handleAudioFileSelected}
            onLoadDemoTrack={handleLoadDemoTrack}
            onSelectionChange={setSelection}
            onProceedToDirect={() => setActiveStep('direct')}
          />
        )}

        {activeStep === 'direct' && analysis && (
          <DirectionStep
            direction={direction}
            analysis={analysis}
            selection={selection}
            audioBlob={audioBlob}
            isGeneratingStoryboard={isGeneratingStoryboard}
            generationError={generationError}
            onChange={setDirection}
            onBack={() => setActiveStep('upload')}
            onGenerateStoryboard={handleGenerateStoryboard}
          />
        )}

        {activeStep === 'storyboard' && analysis && scenes.length > 0 && (
          <StoryboardTimelineStep
            projectTitle={projectTitle}
            analysis={analysis}
            selection={selection}
            aspectRatio={direction.aspectRatio}
            concept={direction.concept}
            styleId={direction.styleId}
            audioUrl={audioUrl}
            scenes={scenes}
            onUpdateScene={handleUpdateScene}
            onNudgeDuration={handleNudgeDuration}
            onBack={() => setActiveStep('direct')}
            onStartRender={() => {
              setActiveStep('render');
              void handleStartRenderJob('1080p', true);
            }}
          />
        )}

        {activeStep === 'render' && analysis && scenes.length > 0 && (
          <RenderStudioStep
            projectTitle={projectTitle}
            analysis={analysis}
            selection={selection}
            direction={direction}
            scenes={scenes}
            audioUrl={audioUrl}
            renderJob={renderJob}
            onStartRenderJob={handleStartRenderJob}
            onOpenProgressDrawer={() => setDrawerOpen(true)}
            onBack={() => setActiveStep('storyboard')}
          />
        )}

        {activeStep === 'blueprint' && <BlueprintDrawerView />}
      </main>

      <footer className="border-t border-white/[0.06] py-5 px-6">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 text-xs text-zinc-500">
          <span>SoundFrame · AI Music Video Studio</span>
          <button
            type="button"
            onClick={() => setActiveStep('blueprint')}
            className="text-zinc-400 hover:text-cyan-300 transition-colors cursor-pointer"
          >
            Architecture, Prisma Schema & FFmpeg Worker Spec
          </button>
        </div>
      </footer>

      <RenderProgressDrawer
        isOpen={drawerOpen}
        job={renderJob}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  );
}
