/**
 * SoundFrame Production FFmpeg Assembly Worker
 *
 * Designed to run inside a containerized Node.js BullMQ worker with FFmpeg >= 6.0 installed.
 * - Trims each generated scene clip to exact beat-aligned timestamps
 * - Applies crossfade / flash / wipe / glitch transitions via FFmpeg xfade filtergraph
 * - Burns in stylized ASS kinetic lyric subtitles when enabled
 * - Muxes the original high-bitrate audio track segment into a final downloadable H.264/AAC .mp4
 *
 * Security: Invokes spawn(ffmpegPath, args, { shell: false }) with strict path confinement
 * so untrusted filenames or lyric text can never execute shell commands.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AspectRatio, StoryboardScene, TransitionStyle } from '../src/shared/types.ts';

export interface AssemblyJobPayload {
  jobId: string;
  workDir: string;
  audioInputPath: string;
  audioStartSec: number;
  audioEndSec: number;
  outputFilePath: string;
  aspectRatio: AspectRatio;
  resolution: '1080p' | '4K';
  fps?: number;
  burnInLyrics: boolean;
  scenes: Array<
    Pick<
      StoryboardScene,
      'index' | 'startSec' | 'endSec' | 'transitionIn' | 'lyricsSnippet' | 'videoClipUrl'
    > & { localClipPath: string }
  >;
}

const ASPECT_DIMENSIONS: Record<AspectRatio, Record<'1080p' | '4K', [number, number]>> = {
  '16:9': { '1080p': [1920, 1080], '4K': [3840, 2160] },
  '9:16': { '1080p': [1080, 1920], '4K': [2160, 3840] },
  '1:1': { '1080p': [1080, 1080], '4K': [2160, 2160] },
};

function mapTransitionToXfade(style: TransitionStyle): { name: string; durationSec: number } {
  switch (style) {
    case 'Crossfade':
      return { name: 'fade', durationSec: 0.45 };
    case 'Dissolve':
      return { name: 'dissolve', durationSec: 0.55 };
    case 'Whip Wipe':
      return { name: 'wipeleft', durationSec: 0.28 };
    case 'White Strobe':
      return { name: 'fadewhite', durationSec: 0.22 };
    case 'Glitch Flash':
      return { name: 'pixelize', durationSec: 0.25 };
    case 'Hard Beat Cut':
    default:
      return { name: 'fade', durationSec: 0.06 };
  }
}

function formatAssTimestamp(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const centis = Math.round((safe - Math.floor(safe)) * 100) % 100;
  return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

function sanitizeAssText(raw: string): string {
  // Strip ASS override braces/control codes from user-edited lyrics
  return raw.replace(/[{}\\]/g, '').replace(/\r?\n/g, '\\N').trim();
}

export function buildAssSubtitles(
  scenes: Array<Pick<StoryboardScene, 'startSec' | 'endSec' | 'lyricsSnippet'>>,
  selectionStartSec: number,
  width: number,
  height: number
): string {
  const fontSize = Math.round(height * 0.044);
  const marginBottom = Math.round(height * 0.09);

  const header = `[Script Info]
Title: SoundFrame Kinetic Lyrics
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Plus Jakarta Sans,${fontSize},&H00FFFFFF,&H00EED322,&H8009090B,&H8009090B,1,0,0,0,100,100,1.2,0,1,3,1.5,2,64,64,${marginBottom},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const events = scenes
    .filter((s) => s.lyricsSnippet.trim().length > 0)
    .map((s) => {
      const start = formatAssTimestamp(s.startSec - selectionStartSec);
      const end = formatAssTimestamp(s.endSec - selectionStartSec);
      const text = sanitizeAssText(s.lyricsSnippet);
      return `Dialogue: 0,${start},${end},Default,,0,0,0,,{\\fad(180,180)}${text}`;
    })
    .join('\n');

  return `${header}${events}\n`;
}

function assertConfinedPath(baseDir: string, candidatePath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(candidatePath);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error(`Path escapes worker directory boundary: ${candidatePath}`);
  }
  return resolvedTarget;
}

/**
 * Generates the exact FFmpeg argument list for previewing in the SoundFrame studio UI
 * or executing inside the production media worker.
 */
export function buildFfmpegArgs(payload: AssemblyJobPayload, assFilePath?: string): {
  args: string[];
  commandPreview: string;
} {
  const [width, height] = ASPECT_DIMENSIONS[payload.aspectRatio][payload.resolution];
  const fps = payload.fps ?? 30;
  const totalDuration = Math.max(1, payload.audioEndSec - payload.audioStartSec);

  const args: string[] = ['-y'];

  // Register every scene clip input
  for (const scene of payload.scenes) {
    args.push('-i', scene.localClipPath);
  }

  // Register trimmed source audio input as last stream
  const audioInputIndex = payload.scenes.length;
  args.push(
    '-ss',
    payload.audioStartSec.toFixed(3),
    '-t',
    totalDuration.toFixed(3),
    '-i',
    payload.audioInputPath
  );

  // Build filter_complex graph: scale/pad/trim each clip, then chain xfade transitions
  const filters: string[] = [];
  const durations: number[] = [];

  payload.scenes.forEach((scene, idx) => {
    const clipDur = Math.max(0.5, scene.endSec - scene.startSec);
    durations.push(clipDur);
    filters.push(
      `[${idx}:v]trim=0:${clipDur.toFixed(3)},setpts=PTS-STARTPTS,` +
        `scale=${width}:${height}:force_original_aspect_ratio=increase,` +
        `crop=${width}:${height},fps=${fps},format=yuv420p[v${idx}]`
    );
  });

  let currentLabel = 'v0';
  let cumulativeDuration = durations[0] ?? totalDuration;

  for (let i = 1; i < payload.scenes.length; i += 1) {
    const { name, durationSec } = mapTransitionToXfade(payload.scenes[i].transitionIn);
    const safeFade = Math.min(durationSec, durations[i - 1] * 0.4, durations[i] * 0.4);
    const offset = Math.max(0, cumulativeDuration - safeFade);
    const nextLabel = i === payload.scenes.length - 1 ? 'vcat' : `vx${i}`;
    filters.push(
      `[${currentLabel}][v${i}]xfade=transition=${name}:duration=${safeFade.toFixed(3)}:offset=${offset.toFixed(3)}[${nextLabel}]`
    );
    currentLabel = nextLabel;
    cumulativeDuration = offset + durations[i];
  }

  let finalVideoLabel = payload.scenes.length === 1 ? 'v0' : currentLabel;

  if (payload.burnInLyrics && assFilePath) {
    const escapedAss = assFilePath.replace(/:/g, '\\:').replace(/'/g, "\\'");
    filters.push(`[${finalVideoLabel}]ass='${escapedAss}'[vout]`);
    finalVideoLabel = 'vout';
  }

  args.push(
    '-filter_complex',
    filters.join('; '),
    '-map',
    `[${finalVideoLabel}]`,
    '-map',
    `${audioInputIndex}:a:0`,
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    payload.resolution === '4K' ? '18' : '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '256k',
    '-movflags',
    '+faststart',
    '-shortest',
    payload.outputFilePath
  );

  const commandPreview = `ffmpeg ${args.map((a) => (a.includes(' ') || a.includes(';') ? `"${a}"` : a)).join(' ')}`;
  return { args, commandPreview };
}

/**
 * Executes FFmpeg assembly with real progress callbacks parsed from stderr.
 */
export async function runFfmpegAssembly(
  payload: AssemblyJobPayload,
  onProgress?: (pct: number, stderrLine: string) => void
): Promise<{ outputPath: string; commandPreview: string }> {
  if (payload.scenes.length === 0) {
    throw new Error('Cannot assemble video with zero storyboard scenes.');
  }

  const safeWorkDir = path.resolve(payload.workDir);
  const safeAudioPath = assertConfinedPath(safeWorkDir, payload.audioInputPath);
  const safeOutputPath = assertConfinedPath(safeWorkDir, payload.outputFilePath);
  for (const scene of payload.scenes) {
    assertConfinedPath(safeWorkDir, scene.localClipPath);
  }

  let assPath: string | undefined;
  if (payload.burnInLyrics) {
    const [width, height] = ASPECT_DIMENSIONS[payload.aspectRatio][payload.resolution];
    const assContent = buildAssSubtitles(payload.scenes, payload.audioStartSec, width, height);
    assPath = path.join(safeWorkDir, `${payload.jobId}.captions.ass`);
    await fs.writeFile(assPath, assContent, 'utf-8');
  }

  const { args, commandPreview } = buildFfmpegArgs(
    { ...payload, audioInputPath: safeAudioPath, outputFilePath: safeOutputPath },
    assPath
  );

  const ffmpegBin = process.env.FFMPEG_PATH || 'ffmpeg';
  const totalSec = Math.max(1, payload.audioEndSec - payload.audioStartSec);

  await new Promise<void>((resolve, reject) => {
    const proc = spawn(ffmpegBin, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderrTail = '';

    proc.stderr.on('data', (chunk: Buffer) => {
      const line = chunk.toString('utf-8');
      stderrTail = (stderrTail + line).slice(-2400);

      const match = /time=(\d{2}):(\d{2}):(\d{2}\.\d+)/.exec(line);
      if (match && onProgress) {
        const currentSec =
          Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
        const pct = Math.min(99, Math.max(1, Math.round((currentSec / totalSec) * 100)));
        onProgress(pct, line.trim());
      }
    });

    proc.on('error', (err) => {
      reject(new Error(`Failed to spawn FFmpeg (${ffmpegBin}): ${err.message}`));
    });

    proc.on('close', (code) => {
      if (code === 0) {
        onProgress?.(100, 'Muxing complete.');
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with status ${code}. Tail: ${stderrTail}`));
      }
    });
  });

  return { outputPath: safeOutputPath, commandPreview };
}
