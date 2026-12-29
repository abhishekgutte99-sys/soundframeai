import type { AspectRatio, CameraMotion, StoryboardScene } from '../shared/types';
import { getStylePreset } from '../data/presets';

export interface CanvasRenderOptions {
  scenes: StoryboardScene[];
  currentTimeSec: number;
  selectionStartSec: number;
  beatTimestamps: number[];
  aspectRatio: AspectRatio;
  kineticLyricsEnabled: boolean;
  images: Map<string, HTMLImageElement>;
}

/**
 * Computes canvas dimensions tuned for smooth real-time playback & crisp WebM/MP4 export.
 */
export function getCanvasDimensions(aspectRatio: AspectRatio, highRes = false): { width: number; height: number } {
  if (aspectRatio === '9:16') {
    return highRes ? { width: 720, height: 1280 } : { width: 405, height: 720 };
  }
  if (aspectRatio === '1:1') {
    return highRes ? { width: 960, height: 960 } : { width: 640, height: 640 };
  }
  return highRes ? { width: 1280, height: 720 } : { width: 960, height: 540 };
}

function getCameraTransform(
  motion: CameraMotion,
  progress: number,
  beatPulse: number,
  isGalleryCropped: boolean
): { scale: number; tx: number; ty: number; rot: number } {
  const baseCrop = isGalleryCropped ? 1.32 : 1.04;
  const pulseBoost = beatPulse * 0.025;

  switch (motion) {
    case 'Slow Dolly In':
      return { scale: baseCrop + progress * 0.14 + pulseBoost, tx: 0, ty: 0, rot: 0 };
    case 'Slow Dolly Out':
      return { scale: baseCrop + 0.16 - progress * 0.14 + pulseBoost, tx: 0, ty: 0, rot: 0 };
    case 'Drone Orbit':
      return {
        scale: baseCrop + 0.12 + pulseBoost,
        tx: Math.sin(progress * Math.PI) * 32 - 16,
        ty: Math.cos(progress * Math.PI) * 14 - 7,
        rot: (progress - 0.5) * 0.02,
      };
    case 'Handheld Shake':
      return {
        scale: baseCrop + 0.09 + pulseBoost,
        tx: Math.sin(progress * 28) * (4 + beatPulse * 6),
        ty: Math.cos(progress * 34) * (3 + beatPulse * 4),
        rot: Math.sin(progress * 17) * 0.008,
      };
    case 'Whip Pan Left':
      return { scale: baseCrop + 0.16 + pulseBoost, tx: (0.5 - progress) * 56, ty: 0, rot: 0 };
    case 'Whip Pan Right':
      return { scale: baseCrop + 0.16 + pulseBoost, tx: (progress - 0.5) * 56, ty: 0, rot: 0 };
    case 'Crane Rise':
      return { scale: baseCrop + 0.1 + pulseBoost, tx: 0, ty: (0.5 - progress) * 34, rot: 0 };
    case 'Rack Focus':
      return { scale: baseCrop + 0.06 + Math.sin(progress * Math.PI) * 0.08 + pulseBoost, tx: 0, ty: 0, rot: 0 };
    case 'Static Wide':
    default:
      return { scale: baseCrop + pulseBoost * 0.6, tx: 0, ty: 0, rot: 0 };
  }
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  w: number,
  h: number,
  transform: { scale: number; tx: number; ty: number; rot: number }
) {
  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const canvasRatio = w / h;
  let drawW = w;
  let drawH = h;

  if (imgRatio > canvasRatio) {
    drawH = h;
    drawW = h * imgRatio;
  } else {
    drawW = w;
    drawH = w / imgRatio;
  }

  ctx.save();
  ctx.translate(w / 2 + transform.tx, h / 2 + transform.ty);
  ctx.rotate(transform.rot);
  ctx.scale(transform.scale, transform.scale);
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

function drawAbstractFluidBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  palette: [string, string, string],
  t: number,
  beatPulse: number
) {
  ctx.fillStyle = palette[0] || '#09090B';
  ctx.fillRect(0, 0, w, h);

  const cx1 = w * (0.35 + Math.sin(t * 0.6) * 0.18);
  const cy1 = h * (0.4 + Math.cos(t * 0.5) * 0.16);
  const g1 = ctx.createRadialGradient(cx1, cy1, 10, cx1, cy1, Math.max(w, h) * (0.55 + beatPulse * 0.1));
  g1.addColorStop(0, palette[1] || '#22D3EE');
  g1.addColorStop(1, 'rgba(9,9,11,0)');
  ctx.globalAlpha = 0.72;
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, w, h);

  const cx2 = w * (0.68 + Math.cos(t * 0.45) * 0.18);
  const cy2 = h * (0.58 + Math.sin(t * 0.7) * 0.14);
  const g2 = ctx.createRadialGradient(cx2, cy2, 10, cx2, cy2, Math.max(w, h) * 0.5);
  g2.addColorStop(0, palette[2] || '#8B5CF6');
  g2.addColorStop(1, 'rgba(9,9,11,0)');
  ctx.globalAlpha = 0.65;
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 1;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 2);
}

/**
 * Draws a single synchronized frame of the music video onto a 2D Canvas.
 */
export function renderVideoFrame(ctx: CanvasRenderingContext2D, opts: CanvasRenderOptions) {
  const { width: w, height: h } = ctx.canvas;
  const { scenes, currentTimeSec, beatTimestamps, kineticLyricsEnabled, images } = opts;

  if (scenes.length === 0) {
    ctx.fillStyle = '#09090B';
    ctx.fillRect(0, 0, w, h);
    return;
  }

  let activeIdx = scenes.findIndex((s) => currentTimeSec >= s.startSec && currentTimeSec < s.endSec);
  if (activeIdx === -1) {
    activeIdx = currentTimeSec < scenes[0].startSec ? 0 : scenes.length - 1;
  }

  const scene = scenes[activeIdx];
  const prevScene = activeIdx > 0 ? scenes[activeIdx - 1] : null;
  const sceneDur = Math.max(0.5, scene.endSec - scene.startSec);
  const localTime = Math.max(0, currentTimeSec - scene.startSec);
  const progress = Math.max(0, Math.min(1, localTime / sceneDur));

  // Beat pulse energy decay near nearest preceding beat
  let beatPulse = 0;
  for (let i = 0; i < beatTimestamps.length; i += 1) {
    const delta = currentTimeSec - beatTimestamps[i];
    if (delta >= 0 && delta < 0.28) {
      beatPulse = Math.max(beatPulse, Math.exp(-delta * 10));
    }
  }

  const preset = getStylePreset(
    scene.keyframeUrl.includes('surreal_oil') ? 'surreal_oil' : 'cinematic_realism'
  );
  const isGalleryCropped = scene.keyframeUrl.includes('surreal_oil');
  const transform = getCameraTransform(scene.cameraMotion, progress, beatPulse, isGalleryCropped);

  ctx.clearRect(0, 0, w, h);

  // Primary scene image or abstract fluid shader fallback
  const img = scene.keyframeUrl ? images.get(scene.keyframeUrl) : undefined;
  if (img && img.complete && img.naturalWidth > 0) {
    drawCoverImage(ctx, img, w, h, transform);
  } else {
    drawAbstractFluidBackground(ctx, w, h, scene.colorPalette || preset.palette, currentTimeSec, beatPulse);
  }

  // Transition overlay from previous scene
  const transitionWindow = scene.transitionIn === 'Crossfade' || scene.transitionIn === 'Dissolve' ? 0.5 : 0.22;
  if (prevScene && localTime < transitionWindow) {
    const fadeRatio = 1 - localTime / transitionWindow;
    if (scene.transitionIn === 'White Strobe') {
      ctx.fillStyle = `rgba(255,255,255,${(fadeRatio * 0.78).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    } else if (scene.transitionIn === 'Glitch Flash') {
      ctx.fillStyle = `rgba(34,211,238,${(fadeRatio * 0.35).toFixed(3)})`;
      ctx.fillRect(0, Math.sin(localTime * 90) * 14, w, h * 0.18);
      ctx.fillStyle = `rgba(9,9,11,${(fadeRatio * 0.55).toFixed(3)})`;
      ctx.fillRect(0, h * 0.62, w, h * 0.12);
    } else if (scene.transitionIn === 'Whip Wipe') {
      const prevImg = prevScene.keyframeUrl ? images.get(prevScene.keyframeUrl) : undefined;
      if (prevImg && prevImg.complete && prevImg.naturalWidth > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, w * fadeRatio, h);
        ctx.clip();
        drawCoverImage(ctx, prevImg, w, h, { scale: 1.06, tx: 0, ty: 0, rot: 0 });
        ctx.restore();
      }
    } else {
      const prevImg = prevScene.keyframeUrl ? images.get(prevScene.keyframeUrl) : undefined;
      if (prevImg && prevImg.complete && prevImg.naturalWidth > 0) {
        ctx.save();
        ctx.globalAlpha = fadeRatio;
        drawCoverImage(ctx, prevImg, w, h, { scale: 1.06, tx: 0, ty: 0, rot: 0 });
        ctx.restore();
      }
    }
  }

  // Subtle color vignette & cinematic scrim for legibility
  const vignette = ctx.createLinearGradient(0, h * 0.45, 0, h);
  vignette.addColorStop(0, 'rgba(9,9,11,0)');
  vignette.addColorStop(1, 'rgba(9,9,11,0.78)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);

  // Subtle audio-reactive bottom pulse bar
  const barAlpha = 0.25 + beatPulse * 0.65;
  ctx.fillStyle = `rgba(34,211,238,${barAlpha.toFixed(3)})`;
  ctx.fillRect(0, h - 3, w * progress, 3);

  // Kinetic lyrics typography overlay
  if (kineticLyricsEnabled && scene.lyricsSnippet.trim()) {
    const cleanText = scene.lyricsSnippet.replace(/^\[\d{1,2}:\d{2}\]\s*/, '').trim();
    if (cleanText) {
      const fontSize = Math.round(h * 0.046);
      const lift = Math.max(0, 1 - localTime * 3.5) * 14;
      const alpha = Math.min(1, localTime * 5) * Math.min(1, (sceneDur - localTime) * 4);

      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = 16;
      ctx.fillStyle = '#FFFFFF';

      const lines = wrapText(ctx, cleanText, w * 0.82);
      const lineHeight = fontSize * 1.24;
      const baseY = h * 0.9 - lift;
      lines.forEach((line, idx) => {
        const y = baseY - (lines.length - 1 - idx) * lineHeight;
        ctx.fillText(line, w / 2, y);
      });
      ctx.restore();
    }
  }
}

/**
 * Preloads unique keyframe images so Canvas rendering never flickers on scene cuts.
 */
export async function preloadSceneImages(scenes: StoryboardScene[]): Promise<Map<string, HTMLImageElement>> {
  const uniqueUrls = Array.from(new Set(scenes.map((s) => s.keyframeUrl).filter(Boolean)));
  const map = new Map<string, HTMLImageElement>();

  await Promise.all(
    uniqueUrls.map(
      (url) =>
        new Promise<void>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            map.set(url, img);
            resolve();
          };
          img.onerror = () => resolve();
          img.src = url;
        })
    )
  );
  return map;
}
