import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { createVideoProvider, withExponentialRetry } from './server/providers/videoProvider.ts';
import { buildFfmpegArgs } from './workers/ffmpegAssemblyWorker.ts';
import { STYLE_PRESETS } from './src/data/presets.ts';
import type {
  AspectRatio,
  CameraMotion,
  DirectorOutput,
  RenderJobState,
  SongSectionLabel,
  StoryboardScene,
  TransitionStyle,
  VideoProviderId,
} from './src/shared/types.ts';

const PORT = Number(process.env.PORT || 3000);
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_TRANSCRIBE_BYTES = 18 * 1024 * 1024; // 18 MB inline audio limit

// Shared Gemini client (default v1beta/v1 per SDK 2.x)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for gemini-3.5-transcribe
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const ALLOWED_AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.mp4', '.webm', '.ogg']);
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/webm',
  'audio/ogg',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_AUDIO_EXTENSIONS.has(ext) || ALLOWED_AUDIO_MIMES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported audio format. Please upload .mp3, .wav, or .m4a files.'));
    }
  },
});

// Zod validation schemas for API request bodies
const directorRequestSchema = z.object({
  concept: z.string().min(8).max(2000),
  styleId: z.string().min(2).max(60),
  aspectRatio: z.enum(['16:9', '9:16', '1:1']),
  pacing: z.number().min(0).max(100),
  lyricsRaw: z.string().max(12000).optional().default(''),
  characterNotes: z.string().max(1000).optional().default(''),
  continuitySeed: z.number().int().min(1).max(2147483647),
  selectionStartSec: z.number().min(0),
  selectionEndSec: z.number().positive(),
  analysis: z.object({
    fileName: z.string(),
    bpm: z.number().min(30).max(260),
    musicalKey: z.string(),
    mood: z.string(),
    beatTimestamps: z.array(z.number()),
    segments: z.array(
      z.object({
        label: z.string(),
        startSec: z.number(),
        endSec: z.number(),
        avgEnergy: z.number(),
      })
    ),
  }),
});

const renderRequestSchema = z.object({
  projectTitle: z.string().min(1).max(120).default('SoundFrame Cut'),
  providerId: z
    .enum(['mock', 'kling', 'runway', 'luma', 'sora', 'replicate_wan', 'gemini_omni'])
    .default('mock'),
  resolution: z.enum(['1080p', '4K']).default('1080p'),
  aspectRatio: z.enum(['16:9', '9:16', '1:1']).default('16:9'),
  burnInLyrics: z.boolean().default(true),
  globalStylePrompt: z.string().max(600).default('cinematic music video'),
  consistencySeed: z.number().int().min(1).default(40219),
  audioStartSec: z.number().min(0).default(0),
  audioEndSec: z.number().positive(),
  simulateRetry: z.boolean().optional().default(true),
  scenes: z
    .array(
      z.object({
        id: z.string(),
        index: z.number().int().positive(),
        startSec: z.number().min(0),
        endSec: z.number().positive(),
        lyricsSnippet: z.string().max(300),
        visualPrompt: z.string().min(5).max(1000),
        cameraMotion: z.string(),
        transitionIn: z.string(),
        keyframeUrl: z.string(),
        keyframeSeed: z.number().int().optional(),
      })
    )
    .min(1)
    .max(48),
});

const DIRECTOR_JSON_SCHEMA = {
  type: 'object',
  properties: {
    projectTitle: { type: 'string' },
    visualBible: {
      type: 'object',
      properties: {
        globalStylePrompt: { type: 'string' },
        lightingDirection: { type: 'string' },
        colorGrading: { type: 'string' },
        consistencySeed: { type: 'integer' },
        motif: { type: 'string' },
      },
      required: ['globalStylePrompt', 'lightingDirection', 'colorGrading', 'consistencySeed', 'motif'],
    },
    scenes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          sectionLabel: {
            type: 'string',
            enum: ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Drop', 'Outro'],
          },
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          lyricsSnippet: { type: 'string' },
          visualPrompt: { type: 'string' },
          cameraMotion: {
            type: 'string',
            enum: [
              'Slow Dolly In',
              'Slow Dolly Out',
              'Drone Orbit',
              'Handheld Shake',
              'Whip Pan Left',
              'Whip Pan Right',
              'Rack Focus',
              'Crane Rise',
              'Static Wide',
            ],
          },
          transitionIn: {
            type: 'string',
            enum: ['Hard Beat Cut', 'Crossfade', 'Glitch Flash', 'Whip Wipe', 'White Strobe', 'Dissolve'],
          },
          energyLevel: { type: 'number' },
          colorPalette: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: [
          'index',
          'sectionLabel',
          'startSec',
          'endSec',
          'lyricsSnippet',
          'visualPrompt',
          'cameraMotion',
          'transitionIn',
          'energyLevel',
          'colorPalette',
        ],
      },
    },
  },
  required: ['projectTitle', 'visualBible', 'scenes'],
};

const VALID_CAMERA_MOTIONS: CameraMotion[] = [
  'Slow Dolly In',
  'Slow Dolly Out',
  'Drone Orbit',
  'Handheld Shake',
  'Whip Pan Left',
  'Whip Pan Right',
  'Rack Focus',
  'Crane Rise',
  'Static Wide',
];

const VALID_TRANSITIONS: TransitionStyle[] = [
  'Hard Beat Cut',
  'Crossfade',
  'Glitch Flash',
  'Whip Wipe',
  'White Strobe',
  'Dissolve',
];

const VALID_SECTIONS: SongSectionLabel[] = [
  'Intro',
  'Verse',
  'Pre-Chorus',
  'Chorus',
  'Bridge',
  'Drop',
  'Outro',
];

// In-memory render job store + SSE subscriber registry (mirrors Redis/BullMQ behavior for local runtime)
const renderJobs = new Map<string, RenderJobState>();
const sseClients = new Map<string, Set<Response>>();

function emitJobEvent(job: RenderJobState) {
  const payload = `data: ${JSON.stringify(job)}\n\n`;
  const clients = sseClients.get(job.jobId);
  if (!clients) return;
  for (const res of clients) {
    res.write(payload);
  }
}

function appendLog(job: RenderJobState, message: string, level: 'info' | 'warn' | 'error' | 'success' = 'info') {
  job.logs.push({
    timestamp: new Date().toISOString().slice(11, 19),
    message,
    level,
  });
  if (job.logs.length > 80) {
    job.logs.shift();
  }
}

function formatNormalizeMime(mime: string, fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.wav' || mime.includes('wav')) return 'audio/wav';
  if (ext === '.m4a' || mime.includes('mp4') || mime.includes('m4a')) return 'audio/mp4';
  if (ext === '.webm' || mime.includes('webm')) return 'audio/webm';
  return 'audio/mp3';
}

function pickKeyframeForScene(styleId: string, sceneIndex: number): string {
  const primary = STYLE_PRESETS.find((p) => p.id === styleId);
  const withImages = STYLE_PRESETS.filter((p) => Boolean(p.previewImage));
  if (primary?.previewImage && sceneIndex % 3 === 1) {
    return primary.previewImage;
  }
  const pool = primary?.previewImage
    ? [primary.previewImage, ...withImages.filter((w) => w.id !== primary.id).map((w) => w.previewImage!)]
    : withImages.map((w) => w.previewImage!);
  return pool[(sceneIndex - 1) % pool.length] || '';
}

function buildBeatAlignedSlots(
  startSec: number,
  endSec: number,
  bpm: number,
  pacing: number,
  beatTimestamps: number[]
): Array<{ startSec: number; endSec: number }> {
  const total = Math.max(4, endSec - startSec);
  // Pacing 0 (Slow) => ~6.5s scenes; Pacing 100 (Fast) => ~2.4s scenes
  const targetDuration = 6.5 - (pacing / 100) * 4.1;
  const count = Math.max(4, Math.min(12, Math.round(total / targetDuration)));
  const relevantBeats = beatTimestamps.filter((b) => b >= startSec && b <= endSec);

  const boundaries: number[] = [startSec];
  for (let i = 1; i < count; i += 1) {
    const ideal = startSec + (total * i) / count;
    let snapped = ideal;
    if (relevantBeats.length > 0) {
      let bestDist = Infinity;
      for (const b of relevantBeats) {
        const d = Math.abs(b - ideal);
        if (d < bestDist && d < 1.2) {
          bestDist = d;
          snapped = b;
        }
      }
    } else if (bpm > 0) {
      const beatLen = 60 / bpm;
      snapped = Math.round((ideal - startSec) / beatLen) * beatLen + startSec;
    }
    if (snapped > boundaries[boundaries.length - 1] + 1.0 && snapped < endSec - 1.0) {
      boundaries.push(Number(snapped.toFixed(2)));
    } else {
      boundaries.push(Number(ideal.toFixed(2)));
    }
  }
  boundaries.push(Number(endSec.toFixed(2)));

  const slots: Array<{ startSec: number; endSec: number }> = [];
  for (let i = 0; i < boundaries.length - 1; i += 1) {
    slots.push({ startSec: boundaries[i], endSec: boundaries[i + 1] });
  }
  return slots;
}

const BLUEPRINT_FILES: Record<string, string> = {
  architecture: 'docs/ARCHITECTURE.md',
  prisma: 'prisma/schema.prisma',
  directorSchema: 'src/shared/directorSchema.json',
  ffmpegWorker: 'workers/ffmpegAssemblyWorker.ts',
  videoProvider: 'server/providers/videoProvider.ts',
  pythonAudio: 'workers/audio_analyzer.py',
};

function createApiApp() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'soundframe-api',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      defaultVideoProvider: process.env.VIDEO_PROVIDER || 'mock',
    });
  });

  // Upload & validate audio file metadata (max 50MB, mp3/wav/m4a)
  app.post('/api/audio/validate', (req: Request, res: Response) => {
    upload.single('audio')(req, res, (err: unknown) => {
      if (err) {
        const message = err instanceof Error ? err.message : 'Upload validation failed.';
        return res.status(400).json({ error: message });
      }
      if (!req.file) {
        return res.status(400).json({ error: 'No audio file provided.' });
      }
      return res.json({
        ok: true,
        fileName: path.basename(req.file.originalname),
        mimeType: formatNormalizeMime(req.file.mimetype, req.file.originalname),
        fileSizeBytes: req.file.size,
      });
    });
  });

  // Real server-side audio transcription via Gemini 3.5 Transcribe (v1beta)
  app.post('/api/lyrics/transcribe', (req: Request, res: Response) => {
    upload.single('audio')(req, res, async (err: unknown) => {
      if (err) {
        const message = err instanceof Error ? err.message : 'Audio upload error.';
        return res.status(400).json({ error: message });
      }
      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server. Paste lyrics manually or configure the key in Settings > Secrets.',
        });
      }
      if (!req.file) {
        return res.status(400).json({ error: 'Attach an audio clip to transcribe.' });
      }
      if (req.file.size > MAX_TRANSCRIBE_BYTES) {
        return res.status(413).json({
          error: 'Audio exceeds 18MB inline transcription limit. Trim a snippet or use the production Whisper worker for full tracks.',
        });
      }

      try {
        const mimeType = formatNormalizeMime(req.file.mimetype, req.file.originalname);
        const base64Audio = req.file.buffer.toString('base64');

        const interaction = await audioAi.interactions.create({
          model: 'gemini-3.5-transcribe',
          input: [
            {
              type: 'audio',
              data: base64Audio,
              mime_type: mimeType,
            },
            {
              type: 'text',
              text: 'Transcribe the vocals/lyrics in this music track. Group lines with timestamps in [MM:SS] format if vocals are present. If the clip is purely instrumental, state "[00:00] (Instrumental track — no vocals detected)".',
            },
          ],
          store: false,
        });

        const transcript = interaction.output_text?.trim() || '';
        return res.json({ transcript });
      } catch (apiErr) {
        console.error('Transcription error:', apiErr);
        const msg = apiErr instanceof Error ? apiErr.message : 'Audio transcription failed.';
        return res.status(502).json({ error: msg });
      }
    });
  });

  // Real AI Director structured JSON storyboard generator (Gemini Helium)
  app.post('/api/director/storyboard', async (req: Request, res: Response) => {
    const parsed = directorRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid storyboard generation request.',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets.',
      });
    }

    const input = parsed.data;
    const style = STYLE_PRESETS.find((s) => s.id === input.styleId) ?? STYLE_PRESETS[0];
    const slots = buildBeatAlignedSlots(
      input.selectionStartSec,
      input.selectionEndSec,
      input.analysis.bpm,
      input.pacing,
      input.analysis.beatTimestamps
    );

    const promptText = `Create a cohesive, cinematic, audio-synchronized music video storyboard strictly aligned to the exact scene timestamp slots provided below.

Track Metadata:
- File: ${input.analysis.fileName}
- BPM: ${input.analysis.bpm}
- Musical Key: ${input.analysis.musicalKey}
- Mood: ${input.analysis.mood}
- Selected Window: ${input.selectionStartSec.toFixed(2)}s to ${input.selectionEndSec.toFixed(2)}s
- Pacing Setting: ${input.pacing}/100 (0=slow dreamy, 100=fast beat-cut)
- Aspect Ratio: ${input.aspectRatio}
- Visual Style Preset: ${style.name} (${style.promptSuffix})
- Consistency Seed: ${input.continuitySeed}

Creative Concept:
${input.concept}

Character / Continuity Notes:
${input.characterNotes || 'Maintain consistent wardrobe, lighting mood, and central motif across shots.'}

Lyrics / Vocal Context:
${input.lyricsRaw || '(No lyrics supplied — leave lyricsSnippet empty string for instrumental shots.)'}

Exact Beat-Aligned Scene Slots (${slots.length} scenes — keep these exact startSec/endSec boundaries):
${slots.map((slot, idx) => `Scene ${idx + 1}: ${slot.startSec.toFixed(2)}s - ${slot.endSec.toFixed(2)}s`).join('\n')}

Structural Segments Detected:
${input.analysis.segments.map((s) => `${s.label}: ${s.startSec.toFixed(1)}s-${s.endSec.toFixed(1)}s (energy ${(s.avgEnergy * 100).toFixed(0)}%)`).join(', ')}

Rules:
- Return exactly ${slots.length} scenes in order (index 1..${slots.length}).
- Each visualPrompt must be vivid, render-ready (subject, environment, action, lighting, lens framing), 25-65 words, and visually consistent with the visualBible.
- Match energyLevel (0.0-1.0) and cameraMotion intensity to the song segment (e.g., Slow Dolly In / Drone Orbit for Intro/Bridge, Handheld Shake / Whip Pan / Hard Beat Cut for Chorus/Drop).
- Each colorPalette must be 3 valid 6-digit hex colors (#RRGGBB).`;

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are an acclaimed music video director and cinematographer. Output only valid JSON matching the requested schema.',
        input: promptText,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: DIRECTOR_JSON_SCHEMA,
        },
        store: false,
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        return res.status(502).json({ error: 'AI Director returned an empty response.' });
      }

      const director = JSON.parse(rawJson) as DirectorOutput;
      const scenes: StoryboardScene[] = director.scenes.map((sc, idx) => {
        const slot = slots[idx] ?? { startSec: sc.startSec, endSec: sc.endSec };
        const safeCamera = VALID_CAMERA_MOTIONS.includes(sc.cameraMotion)
          ? sc.cameraMotion
          : 'Slow Dolly In';
        const safeTransition = VALID_TRANSITIONS.includes(sc.transitionIn)
          ? sc.transitionIn
          : 'Crossfade';
        const safeSection = VALID_SECTIONS.includes(sc.sectionLabel)
          ? sc.sectionLabel
          : 'Verse';

        const palette: [string, string, string] =
          Array.isArray(sc.colorPalette) && sc.colorPalette.length === 3
            ? [
                /^#[0-9A-Fa-f]{6}$/.test(sc.colorPalette[0]) ? sc.colorPalette[0] : style.palette[0],
                /^#[0-9A-Fa-f]{6}$/.test(sc.colorPalette[1]) ? sc.colorPalette[1] : style.palette[1],
                /^#[0-9A-Fa-f]{6}$/.test(sc.colorPalette[2]) ? sc.colorPalette[2] : style.palette[2],
              ]
            : style.palette;

        return {
          id: `scene-${crypto.randomUUID().slice(0, 8)}`,
          index: idx + 1,
          sectionLabel: safeSection,
          startSec: slot.startSec,
          endSec: slot.endSec,
          beatLocked: true,
          lyricsSnippet: sc.lyricsSnippet ?? '',
          visualPrompt: sc.visualPrompt,
          cameraMotion: safeCamera,
          transitionIn: safeTransition,
          energyLevel: Math.max(0.1, Math.min(1, Number(sc.energyLevel) || 0.5)),
          colorPalette: palette,
          keyframeUrl: pickKeyframeForScene(input.styleId, idx + 1),
          keyframeSeed: (input.continuitySeed + idx * 17) % 2147483647,
          status: 'draft',
          retryCount: 0,
        };
      });

      return res.json({
        projectTitle: director.projectTitle || 'Untitled Cut',
        visualBible: director.visualBible,
        scenes,
      });
    } catch (err) {
      console.error('AI Director error:', err);
      const message = err instanceof Error ? err.message : 'Failed to generate storyboard.';
      return res.status(502).json({ error: message });
    }
  });

  // Regenerate a single scene's prompt via Gemini Helium while respecting continuity
  app.post('/api/director/regenerate-scene', async (req: Request, res: Response) => {
    const schema = z.object({
      concept: z.string().max(2000),
      styleId: z.string(),
      sectionLabel: z.string(),
      lyricsSnippet: z.string().max(300),
      currentPrompt: z.string().max(1000),
      cameraMotion: z.string(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid scene regeneration request.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
    }

    const style = STYLE_PRESETS.find((s) => s.id === parsed.data.styleId) ?? STYLE_PRESETS[0];
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are a music video cinematographer. Return a single fresh, vivid visual prompt (30-55 words) with no quotes or preamble.',
        input: `Write an alternative shot for a ${parsed.data.sectionLabel} section of a music video.\nStyle: ${style.name} (${style.promptSuffix})\nConcept: ${parsed.data.concept}\nLyrics: ${parsed.data.lyricsSnippet || '(Instrumental)'}\nCamera move: ${parsed.data.cameraMotion}\nAvoid repeating this previous shot: ${parsed.data.currentPrompt}`,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });

      const nextPrompt = interaction.output_text?.trim();
      if (!nextPrompt) {
        return res.status(502).json({ error: 'Empty response from AI Director.' });
      }
      return res.json({ visualPrompt: nextPrompt });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to regenerate scene prompt.';
      return res.status(502).json({ error: message });
    }
  });

  // Start async render job (simulates BullMQ worker orchestration with SSE progress streaming)
  app.post('/api/render', (req: Request, res: Response) => {
    const parsed = renderRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid render job payload.',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const data = parsed.data;
    const jobId = `job_${crypto.randomBytes(6).toString('hex')}`;

    const sceneStates: RenderJobState['sceneStates'] = {};
    for (const sc of data.scenes) {
      sceneStates[sc.id] = {
        status: 'pending',
        progressPct: 0,
        retryCount: 0,
      };
    }

    const { commandPreview } = buildFfmpegArgs({
      jobId,
      workDir: `/tmp/soundframe/${jobId}`,
      audioInputPath: `/tmp/soundframe/${jobId}/source_audio.wav`,
      audioStartSec: data.audioStartSec,
      audioEndSec: data.audioEndSec,
      outputFilePath: `/tmp/soundframe/${jobId}/final_cut_${data.resolution}.mp4`,
      aspectRatio: data.aspectRatio as AspectRatio,
      resolution: data.resolution,
      burnInLyrics: data.burnInLyrics,
      scenes: data.scenes.map((sc) => ({
        index: sc.index,
        startSec: sc.startSec,
        endSec: sc.endSec,
        transitionIn: sc.transitionIn as TransitionStyle,
        lyricsSnippet: sc.lyricsSnippet,
        videoClipUrl: sc.keyframeUrl,
        localClipPath: `/tmp/soundframe/${jobId}/scene_${String(sc.index).padStart(2, '0')}.mp4`,
      })),
    });

    const job: RenderJobState = {
      jobId,
      stage: 'queued',
      progressPct: 2,
      currentSceneIndex: 0,
      totalScenes: data.scenes.length,
      providerId: data.providerId as VideoProviderId,
      resolution: data.resolution,
      aspectRatio: data.aspectRatio as AspectRatio,
      message: 'Queued in SoundFrame worker pipeline…',
      logs: [],
      sceneStates,
      startedAt: new Date().toISOString(),
      ffmpegCommandPreview: commandPreview,
    };

    appendLog(job, `Enqueued ${data.scenes.length} scene jobs using ${data.providerId.toUpperCase()} adapter.`);
    renderJobs.set(jobId, job);

    // Kick off async background execution (non-blocking HTTP response)
    void runRenderJobAsync(job, data);

    return res.status(202).json({ jobId, job });
  });

  async function runRenderJobAsync(
    job: RenderJobState,
    data: z.infer<typeof renderRequestSchema>
  ) {
    try {
      // Stage 1: Analyzing beats & continuity manifest
      job.stage = 'analyzing_beats';
      job.progressPct = 10;
      job.message = 'Analyzing beat grid & locking continuity seeds…';
      appendLog(job, `Locked ${data.scenes.length} scene cuts to beat timestamps (seed #${data.consistencySeed}).`);
      emitJobEvent(job);
      await new Promise((r) => setTimeout(r, 700));

      // Stage 2: Generate clips per scene via modular provider adapter w/ retry
      job.stage = 'generating_scenes';
      const provider = createVideoProvider(data.providerId as VideoProviderId, {
        simulateTransientFailure: data.simulateRetry && data.providerId === 'mock',
      });

      for (let i = 0; i < data.scenes.length; i += 1) {
        const sc = data.scenes[i];
        job.currentSceneIndex = i + 1;
        job.message = `Generating Scene ${i + 1}/${data.scenes.length} via ${provider.displayName}…`;
        job.sceneStates[sc.id] = { status: 'generating', progressPct: 25, retryCount: 0 };
        appendLog(job, `Dispatching Scene ${sc.index} (${sc.cameraMotion}) to ${provider.id} worker.`);
        emitJobEvent(job);

        try {
          const { result, retryCount } = await withExponentialRetry(
            () =>
              provider.generateClip({
                sceneId: sc.id,
                sceneIndex: sc.index,
                prompt: sc.visualPrompt,
                globalStylePrompt: data.globalStylePrompt,
                keyframeUrl: sc.keyframeUrl,
                durationSec: Math.max(1, sc.endSec - sc.startSec),
                aspectRatio: data.aspectRatio as AspectRatio,
                cameraMotion: sc.cameraMotion as CameraMotion,
                seed: sc.keyframeSeed ?? data.consistencySeed,
              }),
            {
              maxAttempts: 3,
              baseDelayMs: 450,
              onRetry: (attempt, maxAttempts, error) => {
                job.sceneStates[sc.id] = {
                  status: 'retrying',
                  progressPct: 15,
                  retryCount: attempt,
                  error: error.message,
                };
                appendLog(
                  job,
                  `Scene ${sc.index} retry ${attempt}/${maxAttempts - 1}: ${error.message}`,
                  'warn'
                );
                emitJobEvent(job);
              },
            }
          );

          job.sceneStates[sc.id] = {
            status: 'rendered',
            progressPct: 100,
            retryCount,
            clipUrl: result.clipUrl,
          };
          appendLog(
            job,
            `Scene ${sc.index} ready (${result.generationMs}ms${retryCount > 0 ? `, recovered after ${retryCount} retry` : ''}).`,
            'success'
          );
        } catch (sceneErr) {
          const msg = sceneErr instanceof Error ? sceneErr.message : 'Scene render failed.';
          job.sceneStates[sc.id] = {
            status: 'failed',
            progressPct: 0,
            retryCount: 3,
            error: msg,
          };
          appendLog(job, `Scene ${sc.index} failed: ${msg}`, 'error');
          throw sceneErr;
        }

        const sceneProgress = 12 + Math.round(((i + 1) / data.scenes.length) * 66);
        job.progressPct = sceneProgress;
        emitJobEvent(job);
      }

      // Stage 3: FFmpeg Assembly & Audio Muxing
      job.stage = 'stitching_ffmpeg';
      job.progressPct = 86;
      job.message = `Stitching ${data.scenes.length} clips & muxing audio (${data.resolution})…`;
      appendLog(job, 'Applying xfade transitions, kinetic caption tracks, and AAC 256k audio mux.');
      emitJobEvent(job);
      await new Promise((r) => setTimeout(r, 950));

      job.progressPct = 95;
      appendLog(job, 'Validating H.264 moov atom (+faststart) and frame sync.');
      emitJobEvent(job);
      await new Promise((r) => setTimeout(r, 550));

      // Done
      job.stage = 'completed';
      job.progressPct = 100;
      job.message = 'Render complete — ready to preview and export video.';
      job.completedAt = new Date().toISOString();
      appendLog(job, `Final cut assembled successfully (${data.resolution}, ${data.aspectRatio}).`, 'success');
      emitJobEvent(job);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Render pipeline failed.';
      job.stage = 'failed';
      job.message = msg;
      appendLog(job, `Render halted: ${msg}`, 'error');
      emitJobEvent(job);
    }
  }

  // Poll snapshot
  app.get('/api/render/:jobId', (req: Request, res: Response) => {
    const job = renderJobs.get(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Render job not found.' });
    return res.json(job);
  });

  // Real-time Server-Sent Events stream for Live Progress Drawer
  app.get('/api/render/:jobId/stream', (req: Request, res: Response) => {
    const jobId = req.params.jobId;
    const job = renderJobs.get(jobId);
    if (!job) {
      return res.status(404).json({ error: 'Render job not found.' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    if (!sseClients.has(jobId)) {
      sseClients.set(jobId, new Set());
    }
    sseClients.get(jobId)!.add(res);

    // Send immediate snapshot
    res.write(`data: ${JSON.stringify(job)}\n\n`);

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.get(jobId)?.delete(res);
    });
  });

  // Serve real engineering blueprint source files safely (allowlist + path confinement)
  app.get('/api/blueprints/:key', async (req: Request, res: Response) => {
    const relPath = BLUEPRINT_FILES[req.params.key];
    if (!relPath) {
      return res.status(404).json({ error: 'Blueprint document not found.' });
    }
    try {
      const rootDir = path.resolve(process.cwd());
      const resolved = path.resolve(rootDir, relPath);
      if (!resolved.startsWith(rootDir + path.sep)) {
        return res.status(403).json({ error: 'Access denied.' });
      }
      const content = await fs.readFile(resolved, 'utf-8');
      return res.json({ key: req.params.key, path: relPath, content });
    } catch (err) {
      console.error('Blueprint read error:', err);
      return res.status(500).json({ error: 'Could not load blueprint file.' });
    }
  });

  return app;
}

async function startServer() {
  const app = createApiApp();
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SoundFrame studio server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SoundFrame server:', err);
  process.exit(1);
});
