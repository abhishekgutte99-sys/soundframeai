import type { AspectRatio, CameraMotion, VideoProviderId } from '../../src/shared/types.ts';

/**
 * Input contract shared across every AI Video Generation adapter.
 * Ensures visual consistency via global style seed + optional character reference.
 */
export interface GenerateClipInput {
  sceneId: string;
  sceneIndex: number;
  prompt: string;
  globalStylePrompt: string;
  keyframeUrl: string;
  characterReferenceUrl?: string;
  durationSec: number;
  aspectRatio: AspectRatio;
  cameraMotion: CameraMotion;
  seed: number;
  signal?: AbortSignal;
}

export interface GenerateClipResult {
  providerId: VideoProviderId;
  clipUrl: string;
  durationSec: number;
  seedUsed: number;
  generationMs: number;
  simulated: boolean;
  metadata?: Record<string, string | number | boolean>;
}

export interface VideoProviderAdapter {
  readonly id: VideoProviderId;
  readonly displayName: string;
  readonly supportsCharacterRef: boolean;
  readonly supportsExactDuration: boolean;
  generateClip(input: GenerateClipInput): Promise<GenerateClipResult>;
}

export interface RetryOptions {
  maxAttempts: number;
  baseDelayMs: number;
  onRetry?: (attempt: number, maxAttempts: number, error: Error) => void;
}

/**
 * Generic exponential backoff wrapper for transient video API failures (429 / 5xx).
 */
export async function withExponentialRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions
): Promise<{ result: T; retryCount: number }> {
  let attempt = 0;
  let lastError: Error = new Error('Unknown generation failure');

  while (attempt < options.maxAttempts) {
    attempt += 1;
    try {
      const result = await operation(attempt);
      return { result, retryCount: attempt - 1 };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt >= options.maxAttempts) {
        break;
      }
      options.onRetry?.(attempt, options.maxAttempts, lastError);
      const jitter = Math.floor(Math.random() * 180);
      const delay = options.baseDelayMs * Math.pow(2, attempt - 1) + jitter;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw lastError;
}

/**
 * Default local Mock Studio adapter.
 * Simulates async GPU rendering latency and returns keyframe-backed metadata
 * so the entire UI queue, retry flow, and canvas export run with zero API credits.
 */
class MockVideoProvider implements VideoProviderAdapter {
  readonly id: VideoProviderId = 'mock';
  readonly displayName = 'Mock Studio (Zero-Credit Default)';
  readonly supportsCharacterRef = true;
  readonly supportsExactDuration = true;

  private shouldSimulateTransientFailure = false;

  constructor(simulateTransientFailure = false) {
    this.shouldSimulateTransientFailure = simulateTransientFailure;
  }

  async generateClip(input: GenerateClipInput): Promise<GenerateClipResult> {
    const start = Date.now();
    const waitMs = 650 + Math.min(900, Math.round(input.durationSec * 120));
    await new Promise((resolve) => setTimeout(resolve, waitMs));

    if (input.signal?.aborted) {
      throw new Error('Render job was cancelled by user');
    }

    // Optional deterministic transient error on scene 2 attempt 1 to demonstrate retry UX
    if (this.shouldSimulateTransientFailure && input.sceneIndex === 2 && Math.random() < 0.65) {
      throw new Error('Simulated upstream GPU timeout (HTTP 504) — retrying scene');
    }

    return {
      providerId: 'mock',
      clipUrl: input.keyframeUrl,
      durationSec: input.durationSec,
      seedUsed: input.seed,
      generationMs: Date.now() - start,
      simulated: true,
      metadata: {
        cameraMotion: input.cameraMotion,
        aspectRatio: input.aspectRatio,
        continuitySeed: input.seed,
      },
    };
  }
}

/**
 * Production adapter skeleton for Kling, Runway Gen-3, Luma, Sora, Replicate Wan, and Gemini Omni.
 * Reads API credentials strictly from server-side process.env.
 */
class RemoteHttpVideoProvider implements VideoProviderAdapter {
  readonly id: VideoProviderId;
  readonly displayName: string;
  readonly supportsCharacterRef: boolean;
  readonly supportsExactDuration: boolean;
  private readonly endpointEnvKey: string;
  private readonly apiKeyEnvKey: string;

  constructor(config: {
    id: VideoProviderId;
    displayName: string;
    supportsCharacterRef: boolean;
    supportsExactDuration: boolean;
    endpointEnvKey: string;
    apiKeyEnvKey: string;
  }) {
    this.id = config.id;
    this.displayName = config.displayName;
    this.supportsCharacterRef = config.supportsCharacterRef;
    this.supportsExactDuration = config.supportsExactDuration;
    this.endpointEnvKey = config.endpointEnvKey;
    this.apiKeyEnvKey = config.apiKeyEnvKey;
  }

  async generateClip(input: GenerateClipInput): Promise<GenerateClipResult> {
    const apiKey = process.env[this.apiKeyEnvKey] || process.env.VIDEO_PROVIDER_API_KEY;
    const baseUrl = process.env[this.endpointEnvKey];

    if (!apiKey) {
      throw new Error(
        `${this.displayName} requires ${this.apiKeyEnvKey} (or VIDEO_PROVIDER_API_KEY) on the server. Switch provider to Mock Studio to test locally without credentials.`
      );
    }

    const start = Date.now();
    const combinedPrompt = `${input.globalStylePrompt}. ${input.prompt}. Camera motion: ${input.cameraMotion}.`;

    // Adapter payload normalized to provider contract
    const response = await fetch(baseUrl || `https://api.${this.id}.invalid/v1/generations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        prompt: combinedPrompt,
        image_url: input.keyframeUrl,
        character_reference_url: input.characterReferenceUrl,
        aspect_ratio: input.aspectRatio,
        duration_seconds: Math.max(3, Math.min(10, Math.round(input.durationSec))),
        seed: input.seed,
      }),
      signal: input.signal,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => 'Upstream error');
      throw new Error(`${this.displayName} HTTP ${response.status}: ${errorText.slice(0, 240)}`);
    }

    const payload = (await response.json()) as { video_url?: string; clip_url?: string };
    const clipUrl = payload.video_url || payload.clip_url;
    if (!clipUrl) {
      throw new Error(`${this.displayName} completed without returning a video URL.`);
    }

    return {
      providerId: this.id,
      clipUrl,
      durationSec: input.durationSec,
      seedUsed: input.seed,
      generationMs: Date.now() - start,
      simulated: false,
    };
  }
}

export interface VideoProviderFactoryOptions {
  simulateTransientFailure?: boolean;
}

/**
 * Factory returning the active VideoProviderAdapter.
 * Defaults to Mock Studio unless VIDEO_PROVIDER is explicitly set.
 */
export function createVideoProvider(
  requestedId?: VideoProviderId,
  options?: VideoProviderFactoryOptions
): VideoProviderAdapter {
  const providerId: VideoProviderId =
    requestedId || (process.env.VIDEO_PROVIDER as VideoProviderId) || 'mock';

  switch (providerId) {
    case 'mock':
      return new MockVideoProvider(options?.simulateTransientFailure ?? false);
    case 'kling':
      return new RemoteHttpVideoProvider({
        id: 'kling',
        displayName: 'Kling 1.6 Pro',
        supportsCharacterRef: true,
        supportsExactDuration: false,
        endpointEnvKey: 'KLING_API_URL',
        apiKeyEnvKey: 'KLING_API_KEY',
      });
    case 'runway':
      return new RemoteHttpVideoProvider({
        id: 'runway',
        displayName: 'Runway Gen-3 Alpha',
        supportsCharacterRef: true,
        supportsExactDuration: false,
        endpointEnvKey: 'RUNWAY_API_URL',
        apiKeyEnvKey: 'RUNWAY_API_KEY',
      });
    case 'luma':
      return new RemoteHttpVideoProvider({
        id: 'luma',
        displayName: 'Luma Dream Machine',
        supportsCharacterRef: true,
        supportsExactDuration: false,
        endpointEnvKey: 'LUMA_API_URL',
        apiKeyEnvKey: 'LUMA_API_KEY',
      });
    case 'sora':
      return new RemoteHttpVideoProvider({
        id: 'sora',
        displayName: 'Sora Adapter',
        supportsCharacterRef: false,
        supportsExactDuration: true,
        endpointEnvKey: 'SORA_API_URL',
        apiKeyEnvKey: 'SORA_API_KEY',
      });
    case 'replicate_wan':
      return new RemoteHttpVideoProvider({
        id: 'replicate_wan',
        displayName: 'Wan 2.1 (Replicate)',
        supportsCharacterRef: false,
        supportsExactDuration: false,
        endpointEnvKey: 'REPLICATE_API_URL',
        apiKeyEnvKey: 'REPLICATE_API_TOKEN',
      });
    case 'gemini_omni':
      return new RemoteHttpVideoProvider({
        id: 'gemini_omni',
        displayName: 'Gemini Omni Flash',
        supportsCharacterRef: true,
        supportsExactDuration: true,
        endpointEnvKey: 'GEMINI_OMNI_BRIDGE_URL',
        apiKeyEnvKey: 'GEMINI_API_KEY',
      });
    default:
      return new MockVideoProvider(options?.simulateTransientFailure ?? false);
  }
}
