import type { AudioAnalysis, AudioSegment, EnergyPeak, SongSectionLabel } from '../shared/types';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/**
 * Decodes an uploaded or generated audio File/Blob in the browser using Web Audio API
 * and computes BPM, beat timestamps, RMS energy curve, loudness peaks, estimated key,
 * mood label, and structural song segments (Intro, Verse, Chorus, Bridge, Outro).
 */
export async function analyzeAudioBlob(
  blob: Blob,
  fileName: string,
  mimeType: string,
  sourceType: 'upload' | 'demo'
): Promise<AudioAnalysis> {
  const arrayBuffer = await blob.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();

  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const durationSec = audioBuffer.duration;
    const sampleRate = audioBuffer.sampleRate;
    const channels = audioBuffer.numberOfChannels;

    // Mix down to mono Float32Array for DSP analysis
    const mono = new Float32Array(audioBuffer.length);
    for (let ch = 0; ch < channels; ch += 1) {
      const channelData = audioBuffer.getChannelData(ch);
      for (let i = 0; i < channelData.length; i += 1) {
        mono[i] += channelData[i] / channels;
      }
    }

    const energyCurve = computeNormalizedEnergyCurve(mono, 120);
    const { bpm, beatOffsetSec } = estimateTempoAndPhase(mono, sampleRate);
    const beatTimestamps = generateBeatGrid(durationSec, bpm, beatOffsetSec);
    const energyPeaks = detectEnergyPeaks(energyCurve, durationSec);
    const musicalKey = estimateKeyFromWaveform(mono, sampleRate);
    const segments = detectSongSegments(energyCurve, durationSec);
    const avgEnergy = energyCurve.reduce((acc, v) => acc + v, 0) / Math.max(1, energyCurve.length);
    const mood = classifyMood(bpm, avgEnergy);

    return {
      fileName,
      mimeType,
      fileSizeBytes: blob.size,
      durationSec: Number(durationSec.toFixed(2)),
      sampleRate,
      channels,
      bpm: Number(bpm.toFixed(1)),
      musicalKey,
      mood,
      beatTimestamps,
      energyPeaks,
      energyCurve,
      segments,
      sourceType,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

function computeNormalizedEnergyCurve(mono: Float32Array, bins: number): number[] {
  const windowSize = Math.max(1, Math.floor(mono.length / bins));
  const raw: number[] = [];
  let maxRms = 0.0001;

  for (let i = 0; i < bins; i += 1) {
    const start = i * windowSize;
    const end = Math.min(mono.length, start + windowSize);
    let sumSq = 0;
    for (let j = start; j < end; j += 1) {
      sumSq += mono[j] * mono[j];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    raw.push(rms);
    if (rms > maxRms) maxRms = rms;
  }

  return raw.map((v) => Number((v / maxRms).toFixed(3)));
}

function estimateTempoAndPhase(
  mono: Float32Array,
  sampleRate: number
): { bpm: number; beatOffsetSec: number } {
  // Analyze up to the first 60 seconds using low-frequency onset flux autocorrelation
  const maxSamples = Math.min(mono.length, sampleRate * 60);
  const hop = Math.floor(sampleRate * 0.02); // 50 Hz envelope rate
  const envLen = Math.floor(maxSamples / hop);

  if (envLen < 120) {
    return { bpm: 120, beatOffsetSec: 0 };
  }

  const envelope = new Float32Array(envLen);
  let prevEnergy = 0;
  for (let i = 0; i < envLen; i += 1) {
    const start = i * hop;
    const end = Math.min(maxSamples, start + hop);
    let sum = 0;
    for (let j = start; j < end; j += 1) {
      sum += mono[j] * mono[j];
    }
    const energy = Math.sqrt(sum / Math.max(1, end - start));
    envelope[i] = Math.max(0, energy - prevEnergy);
    prevEnergy = energy;
  }

  const envRate = sampleRate / hop;
  const minLag = Math.floor((envRate * 60) / 168); // 168 BPM max
  const maxLag = Math.floor((envRate * 60) / 76); // 76 BPM min

  let bestLag = Math.round((envRate * 60) / 120);
  let bestScore = -1;

  for (let lag = minLag; lag <= maxLag && lag < envLen / 2; lag += 1) {
    let score = 0;
    for (let i = 0; i < envLen - lag; i += 1) {
      score += envelope[i] * envelope[i + lag];
    }
    // Slight perceptual preference toward 105–132 BPM range
    const candidateBpm = (envRate * 60) / lag;
    const prior = Math.exp(-Math.pow((candidateBpm - 120) / 38, 2));
    const weighted = score * (0.8 + 0.2 * prior);
    if (weighted > bestScore) {
      bestScore = weighted;
      bestLag = lag;
    }
  }

  const bpm = Math.max(76, Math.min(168, (envRate * 60) / bestLag));

  // Find strongest initial beat offset within one beat period
  let bestPhase = 0;
  let bestPhaseScore = -1;
  for (let phase = 0; phase < bestLag; phase += 1) {
    let sum = 0;
    for (let idx = phase; idx < envLen; idx += bestLag) {
      sum += envelope[idx];
    }
    if (sum > bestPhaseScore) {
      bestPhaseScore = sum;
      bestPhase = phase;
    }
  }

  return {
    bpm,
    beatOffsetSec: bestPhase / envRate,
  };
}

function generateBeatGrid(durationSec: number, bpm: number, offsetSec: number): number[] {
  const interval = 60 / Math.max(40, bpm);
  const beats: number[] = [];
  for (let t = offsetSec; t < durationSec; t += interval) {
    beats.push(Number(t.toFixed(3)));
  }
  return beats;
}

function detectEnergyPeaks(energyCurve: number[], durationSec: number): EnergyPeak[] {
  const peaks: EnergyPeak[] = [];
  for (let i = 2; i < energyCurve.length - 2; i += 1) {
    const val = energyCurve[i];
    if (
      val > 0.68 &&
      val >= energyCurve[i - 1] &&
      val >= energyCurve[i + 1] &&
      val >= energyCurve[i - 2] &&
      val >= energyCurve[i + 2]
    ) {
      peaks.push({
        timeSec: Number(((i / energyCurve.length) * durationSec).toFixed(2)),
        energy: val,
      });
    }
  }
  return peaks.slice(0, 18);
}

function estimateKeyFromWaveform(mono: Float32Array, sampleRate: number): string {
  // Deterministic lightweight zero-crossing + pitch salience proxy
  const start = Math.floor(mono.length * 0.2);
  const window = Math.min(sampleRate * 4, mono.length - start);
  if (window <= 1024) return 'A Minor';

  // Sample pitch-class distribution using Goertzel power at C3..B4 semitones
  const chroma = new Array(12).fill(0);
  const sampleSliceLen = Math.min(window, 16384);

  for (let semi = 0; semi < 12; semi += 1) {
    const freqLow = 130.81 * Math.pow(2, semi / 12);
    const freqHigh = freqLow * 2;
    chroma[semi] =
      goertzelMagnitude(mono, start, sampleSliceLen, sampleRate, freqLow) +
      goertzelMagnitude(mono, start, sampleSliceLen, sampleRate, freqHigh) * 0.85;
  }

  let bestIdx = 0;
  let maxVal = -1;
  for (let i = 0; i < 12; i += 1) {
    if (chroma[i] > maxVal) {
      maxVal = chroma[i];
      bestIdx = i;
    }
  }

  const minorThird = chroma[(bestIdx + 3) % 12];
  const majorThird = chroma[(bestIdx + 4) % 12];
  return `${NOTE_NAMES[bestIdx]} ${minorThird >= majorThird ? 'Minor' : 'Major'}`;
}

function goertzelMagnitude(
  samples: Float32Array,
  offset: number,
  length: number,
  sampleRate: number,
  targetFreq: number
): number {
  const k = Math.round((length * targetFreq) / sampleRate);
  const omega = (2 * Math.PI * k) / length;
  const coeff = 2 * Math.cos(omega);
  let q1 = 0;
  let q2 = 0;

  for (let i = 0; i < length; i += 1) {
    const q0 = coeff * q1 - q2 + (samples[offset + i] || 0);
    q2 = q1;
    q1 = q0;
  }
  return Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - q1 * q2 * coeff));
}

function detectSongSegments(energyCurve: number[], durationSec: number): AudioSegment[] {
  const segCount = durationSec <= 48 ? 4 : durationSec <= 110 ? 5 : 6;
  const templates: Record<number, SongSectionLabel[]> = {
    4: ['Intro', 'Verse', 'Chorus', 'Outro'],
    5: ['Intro', 'Verse', 'Chorus', 'Bridge', 'Outro'],
    6: ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Outro'],
  };
  const labels = templates[segCount] ?? templates[5];
  const binsPerSeg = Math.max(1, Math.floor(energyCurve.length / segCount));

  return labels.map((label, idx) => {
    const startBin = idx * binsPerSeg;
    const endBin = idx === segCount - 1 ? energyCurve.length : Math.min(energyCurve.length, startBin + binsPerSeg);
    const slice = energyCurve.slice(startBin, endBin);
    const avg = slice.reduce((acc, v) => acc + v, 0) / Math.max(1, slice.length);

    return {
      id: `seg-${idx + 1}`,
      label,
      startSec: Number(((idx / segCount) * durationSec).toFixed(2)),
      endSec: Number((((idx + 1) / segCount) * durationSec).toFixed(2)),
      avgEnergy: Number(avg.toFixed(2)),
    };
  });
}

function classifyMood(bpm: number, avgEnergy: number): string {
  if (bpm >= 126 && avgEnergy >= 0.52) return 'High-Energy & Kinetic';
  if (bpm >= 112 && avgEnergy >= 0.4) return 'Driving & Nocturnal';
  if (bpm < 100 && avgEnergy < 0.45) return 'Dreamy & Atmospheric';
  if (bpm >= 100 && avgEnergy < 0.42) return 'Reflective & Cinematic';
  return 'Moody & Pulsing';
}

export function formatTimecode(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const tenths = Math.floor((clamped - Math.floor(clamped)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
