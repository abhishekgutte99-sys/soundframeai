/**
 * Generates a real, musical 36-second stereo synthwave WAV track in-browser (118 BPM, A Minor)
 * so users can immediately audition SoundFrame's waveform player, trimmer, beat detection,
 * AI Director storyboard alignment, and real-time audio-synced video export.
 */

export async function generateDemoTrackBlob(): Promise<Blob> {
  const sampleRate = 44100;
  const durationSec = 36;
  const bpm = 118;
  const beatDur = 60 / bpm;
  const totalSamples = sampleRate * durationSec;

  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  // Chord progression in A Minor: Am -> F -> C -> G (each chord lasts 4 beats)
  const bassNotes = [110.0, 87.31, 130.81, 98.0];
  const chords = [
    [220.0, 261.63, 329.63], // Am
    [174.61, 220.0, 261.63], // F
    [261.63, 329.63, 392.0], // C
    [196.0, 246.94, 293.66], // G
  ];
  const arpScale = [440, 523.25, 659.25, 783.99, 659.25, 523.25, 587.33, 659.25];

  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / sampleRate;
    const beatPos = t / beatDur;
    const beatIdx = Math.floor(beatPos);
    const beatFrac = beatPos - beatIdx;
    const barIdx = Math.floor(beatIdx / 4);
    const chordIdx = barIdx % 4;

    // Song envelope dynamics (Intro -> Verse -> Chorus Drop -> Outro)
    let sectionGain = 0.5;
    let hasKick = false;
    let hasHat = false;
    let hasArp = false;

    if (t < 8) {
      sectionGain = 0.35 + (t / 8) * 0.25;
      hasKick = beatIdx >= 8 && beatIdx % 2 === 0;
      hasArp = t > 4;
    } else if (t < 16) {
      sectionGain = 0.65;
      hasKick = true;
      hasHat = true;
      hasArp = false;
    } else if (t < 29) {
      // Chorus / Peak
      sectionGain = 0.92;
      hasKick = true;
      hasHat = true;
      hasArp = true;
    } else {
      const outRatio = Math.max(0, 1 - (t - 29) / 7);
      sectionGain = 0.25 + outRatio * 0.55;
      hasKick = t < 32;
      hasArp = outRatio > 0.3;
    }

    // Sidechain duck on kick
    const sidechain = hasKick ? 0.35 + 0.65 * Math.min(1, beatFrac * 2.4) : 1.0;

    // Analog saw/triangle bass
    const bassFreq = bassNotes[chordIdx];
    const bassPhase = 2 * Math.PI * bassFreq * t;
    const bassSub = Math.sin(bassPhase) * 0.34;
    const bassSaw = (((bassFreq * t) % 1) * 2 - 1) * 0.14;
    const bass = (bassSub + bassSaw) * sidechain * sectionGain;

    // Lush stereo pad
    const chord = chords[chordIdx];
    let padL = 0;
    let padR = 0;
    for (let c = 0; c < chord.length; c += 1) {
      const f = chord[c];
      const detune = 1 + (c - 1) * 0.0028;
      padL += Math.sin(2 * Math.PI * f * detune * t);
      padR += Math.sin(2 * Math.PI * f * (1 / detune) * t + 0.5);
    }
    const padScale = 0.095 * sidechain * sectionGain;
    padL *= padScale;
    padR *= padScale;

    // Kick drum
    let kick = 0;
    if (hasKick && beatFrac < 0.42) {
      const kt = beatFrac * beatDur;
      const pitchEnv = 148 * Math.exp(-kt * 28) + 46;
      const ampEnv = Math.exp(-kt * 9.5);
      kick = Math.sin(2 * Math.PI * pitchEnv * kt) * ampEnv * 0.58;
    }

    // Crisp offbeat hi-hat
    let hat = 0;
    const eighthFrac = (beatPos * 2) % 1;
    if (hasHat && Math.floor(beatPos * 2) % 2 === 1 && eighthFrac < 0.18) {
      const ht = eighthFrac * beatDur * 0.5;
      const noise = Math.sin(12345.678 * Math.sin(i * 0.713));
      hat = noise * Math.exp(-ht * 48) * 0.12 * sectionGain;
    }

    // Shimmering 16th-note arpeggio
    let arpL = 0;
    let arpR = 0;
    if (hasArp) {
      const stepPos = beatPos * 2;
      const stepIdx = Math.floor(stepPos);
      const stepFrac = stepPos - stepIdx;
      const arpFreq = arpScale[(stepIdx + chordIdx * 2) % arpScale.length];
      const arpEnv = Math.exp(-stepFrac * 6.5) * 0.11 * sectionGain;
      const wave = Math.sin(2 * Math.PI * arpFreq * t) + 0.3 * Math.sin(4 * Math.PI * arpFreq * t);
      if (stepIdx % 2 === 0) {
        arpL = wave * arpEnv;
        arpR = wave * arpEnv * 0.45;
      } else {
        arpL = wave * arpEnv * 0.45;
        arpR = wave * arpEnv;
      }
    }

    // Gentle fade-in and fade-out
    const masterFade = Math.min(1, t / 0.8) * Math.min(1, (durationSec - t) / 1.5);
    left[i] = Math.tanh((kick + bass + padL + hat * 0.9 + arpL) * masterFade) * 0.86;
    right[i] = Math.tanh((kick + bass + padR + hat * 1.1 + arpR) * masterFade) * 0.86;
  }

  return encodeStereoWav(left, right, sampleRate);
}

function encodeStereoWav(left: Float32Array, right: Float32Array, sampleRate: number): Blob {
  const numChannels = 2;
  const numFrames = left.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk length
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // 16-bit
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i += 1) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 4;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}
