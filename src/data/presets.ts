import type { CameraMotion, StylePreset, TransitionStyle, VideoProviderId } from '../shared/types';

export const STYLE_PRESETS: StylePreset[] = [
  {
    id: 'cinematic_realism',
    name: 'Cinematic Realism',
    subtitle: '35mm anamorphic grain, twilight sodium light',
    promptSuffix:
      'shot on 35mm anamorphic lens, natural film grain, shallow depth of field, moody atmospheric lighting, theatrical color grade, photorealistic',
    previewImage: '/src/assets/images/style_cinematic_realism_1798555511222.jpg',
    accentHex: '#F59E0B',
    palette: ['#0F172A', '#D97706', '#334155'],
  },
  {
    id: 'cyberpunk_neon',
    name: 'Cyberpunk Neon',
    subtitle: 'Rain-soaked glass towers, electric cyan sheen',
    promptSuffix:
      'neo-noir futuristic rain-slicked metropolis, wet asphalt reflections, volumetric haze, cyan and indigo lighting, moody blade runner cinematography',
    previewImage: '/src/assets/images/style_cyberpunk_neon_1798555512179.jpg',
    accentHex: '#22D3EE',
    palette: ['#090D16', '#06B6D4', '#4F46E5'],
  },
  {
    id: 'hand_drawn_anime',
    name: 'Hand-Drawn Anime',
    subtitle: 'Painterly twilight skies, crisp cel linework',
    promptSuffix:
      'hand-drawn feature anime film frame, lush painterly clouds, luminous city lights, expressive cel shading, cinematic composition',
    previewImage: '/src/assets/images/style_hand_drawn_anime_1798555514353.jpg',
    accentHex: '#38BDF8',
    palette: ['#0C1A35', '#38BDF8', '#FB7185'],
  },
  {
    id: '3d_pixar',
    name: '3D Pixar-Style',
    subtitle: 'Tactile PBR shaders, warm volumetric glow',
    promptSuffix:
      'stylized 3D animated theatrical short frame, rich tactile materials, warm key light against cool moonlight, subtle depth of field',
    previewImage: '/src/assets/images/style_3d_pixar_1798555515020.jpg',
    accentHex: '#FBBF24',
    palette: ['#0A1F28', '#F59E0B', '#2DD4BF'],
  },
  {
    id: 'surreal_oil',
    name: 'Surreal Oil Painting',
    subtitle: 'Impasto brushwork, dreamlike gilded skies',
    promptSuffix:
      'museum-grade surrealist oil painting, thick visible impasto brushstrokes, ultramarine and antique gold palette, poetic dream architecture',
    previewImage: '/src/assets/images/style_surreal_oil_1798555514517.jpg',
    accentHex: '#EAB308',
    palette: ['#0F172A', '#CA8A04', '#7C2D12'],
    isGalleryCropped: true,
  },
  {
    id: 'retro_vhs',
    name: 'Retro VHS',
    subtitle: '1988 analog halation, warm coastal dusk',
    promptSuffix:
      'nostalgic 1988 analog film still, soft lens halation, gentle tape grain, faded coral and teal twilight tones, poetic road trip cinematography',
    previewImage: '/src/assets/images/style_retro_vhs_1798555515092.jpg',
    accentHex: '#FB7185',
    palette: ['#1C1917', '#F97316', '#3B82F6'],
  },
  {
    id: 'abstract_fluid',
    name: 'Abstract Fluid',
    subtitle: 'Chromatic ink currents synced to bass',
    promptSuffix:
      'macro liquid ink and metallic pigment suspended in dark obsidian water, iridescent teal and violet waves reacting to low-frequency sound, studio lighting',
    accentHex: '#A78BFA',
    palette: ['#09090B', '#22D3EE', '#8B5CF6'],
  },
];

export const CAMERA_MOTIONS: CameraMotion[] = [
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

export const TRANSITION_STYLES: TransitionStyle[] = [
  'Hard Beat Cut',
  'Crossfade',
  'Glitch Flash',
  'Whip Wipe',
  'White Strobe',
  'Dissolve',
];

export const VIDEO_PROVIDERS: Array<{
  id: VideoProviderId;
  name: string;
  note: string;
}> = [
  { id: 'mock', name: 'Mock Studio (Default)', note: 'Zero-credit local simulation & canvas assembly' },
  { id: 'kling', name: 'Kling 1.6 Pro', note: 'High-motion cinematic clips via API' },
  { id: 'runway', name: 'Runway Gen-3 Alpha', note: 'Consistent camera paths & image-to-video' },
  { id: 'luma', name: 'Luma Dream Machine', note: 'Fast atmospheric looping shots' },
  { id: 'sora', name: 'Sora Adapter', note: 'Long narrative continuity clips' },
  { id: 'replicate_wan', name: 'Wan 2.1 (Replicate)', note: 'Open-weights diffusion video worker' },
  { id: 'gemini_omni', name: 'Gemini Omni Flash', note: 'Multimodal image-to-video adapter' },
];

export const DEFAULT_DEMO_CONCEPT =
  'A lone courier crosses a rain-lit suspension bridge at dusk carrying a glowing brass frequency case. As the chorus breaks, streetlights pulse in sync with the kick drum, the skyline dissolves into towering cyan reflections, and the courier reaches an overlook where dawn breaks over the harbor.';

export const DEFAULT_DEMO_LYRICS = `[00:00] Static hums beneath the steel tonight
[00:06] Footsteps echo out of amber light
[00:12] Hold the signal till the skyline wakes
[00:18] Feel the city bend before it breaks
[00:24] Run the wire through the midnight rain
[00:30] Every heartbeat cuts another frame`;

export function getStylePreset(id: string): StylePreset {
  return STYLE_PRESETS.find((s) => s.id === id) ?? STYLE_PRESETS[0];
}
