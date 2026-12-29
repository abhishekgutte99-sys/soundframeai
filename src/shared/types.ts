export type WorkflowStep = 'upload' | 'direct' | 'storyboard' | 'render' | 'blueprint';

export type AspectRatio = '16:9' | '9:16' | '1:1';

export type VisualStyleId =
  | 'cinematic_realism'
  | 'cyberpunk_neon'
  | 'hand_drawn_anime'
  | '3d_pixar'
  | 'surreal_oil'
  | 'retro_vhs'
  | 'abstract_fluid';

export type CameraMotion =
  | 'Slow Dolly In'
  | 'Slow Dolly Out'
  | 'Drone Orbit'
  | 'Handheld Shake'
  | 'Whip Pan Left'
  | 'Whip Pan Right'
  | 'Rack Focus'
  | 'Crane Rise'
  | 'Static Wide';

export type TransitionStyle =
  | 'Hard Beat Cut'
  | 'Crossfade'
  | 'Glitch Flash'
  | 'Whip Wipe'
  | 'White Strobe'
  | 'Dissolve';

export type SongSectionLabel = 'Intro' | 'Verse' | 'Pre-Chorus' | 'Chorus' | 'Bridge' | 'Drop' | 'Outro';

export interface AudioSegment {
  id: string;
  label: SongSectionLabel;
  startSec: number;
  endSec: number;
  avgEnergy: number; // 0..1
}

export interface EnergyPeak {
  timeSec: number;
  energy: number; // 0..1
}

export interface AudioAnalysis {
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  durationSec: number;
  sampleRate: number;
  channels: number;
  bpm: number;
  musicalKey: string;
  mood: string;
  beatTimestamps: number[];
  energyPeaks: EnergyPeak[];
  energyCurve: number[]; // Normalized 0..1 downsampled (~120 points)
  segments: AudioSegment[];
  sourceType: 'upload' | 'demo';
}

export interface SelectionRange {
  startSec: number;
  endSec: number;
}

export interface LyricLine {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
  words?: Array<{ word: string; startSec: number; endSec: number }>;
}

export interface CreativeDirection {
  concept: string;
  styleId: VisualStyleId;
  aspectRatio: AspectRatio;
  pacing: number; // 0 = Slow/Dreamy, 100 = Fast/Beat-Cut
  lyricsRaw: string;
  kineticLyricsEnabled: boolean;
  characterNotes: string;
  continuitySeed: number;
  providerMode: VideoProviderId;
}

export type VideoProviderId =
  | 'mock'
  | 'kling'
  | 'runway'
  | 'luma'
  | 'sora'
  | 'replicate_wan'
  | 'gemini_omni';

export interface StoryboardScene {
  id: string;
  index: number;
  sectionLabel: SongSectionLabel;
  startSec: number;
  endSec: number;
  beatLocked: boolean;
  lyricsSnippet: string;
  visualPrompt: string;
  cameraMotion: CameraMotion;
  transitionIn: TransitionStyle;
  energyLevel: number; // 0..1
  colorPalette: [string, string, string];
  keyframeUrl: string;
  keyframeSeed: number;
  status: 'draft' | 'approved' | 'generating' | 'rendered' | 'failed';
  videoClipUrl?: string;
  errorMessage?: string;
  retryCount: number;
}

export interface DirectorOutput {
  projectTitle: string;
  visualBible: {
    globalStylePrompt: string;
    lightingDirection: string;
    colorGrading: string;
    consistencySeed: number;
    motif: string;
  };
  scenes: Array<{
    index: number;
    sectionLabel: SongSectionLabel;
    startSec: number;
    endSec: number;
    lyricsSnippet: string;
    visualPrompt: string;
    cameraMotion: CameraMotion;
    transitionIn: TransitionStyle;
    energyLevel: number;
    colorPalette: [string, string, string];
  }>;
}

export type RenderStage =
  | 'queued'
  | 'analyzing_beats'
  | 'generating_scenes'
  | 'stitching_ffmpeg'
  | 'completed'
  | 'failed';

export interface RenderLogEntry {
  timestamp: string;
  message: string;
  level: 'info' | 'warn' | 'error' | 'success';
}

export interface RenderJobState {
  jobId: string;
  stage: RenderStage;
  progressPct: number;
  currentSceneIndex: number;
  totalScenes: number;
  providerId: VideoProviderId;
  resolution: '1080p' | '4K';
  aspectRatio: AspectRatio;
  message: string;
  logs: RenderLogEntry[];
  sceneStates: Record<
    string,
    {
      status: 'pending' | 'generating' | 'retrying' | 'rendered' | 'failed';
      progressPct: number;
      retryCount: number;
      error?: string;
      clipUrl?: string;
    }
  >;
  startedAt: string;
  completedAt?: string;
  ffmpegCommandPreview?: string;
  outputUrl?: string;
}

export interface StylePreset {
  id: VisualStyleId;
  name: string;
  subtitle: string;
  promptSuffix: string;
  previewImage?: string; // omitted for CSS-rendered Abstract Fluid
  accentHex: string;
  palette: [string, string, string];
  isGalleryCropped?: boolean;
}
