# SoundFrame — System Architecture & Folder Structure

## 1. High-Level Architecture Diagram

```mermaid
flowchart TB
    subgraph Client["Frontend Studio (React / Next.js App Router)"]
        U["Upload & Waveform Trimmer\n(wavesurfer.js + Web Audio DSP)"]
        D["Creative Direction Studio\n(Prompts, Style Presets, Lyrics, Aspect)"]
        S["Storyboard Timeline Editor\n(Beat-Locked Scenes, Keyframe Swap)"]
        R["Render Queue Drawer & Canvas Preview\n(SSE Live Stream + Video Export)"]
    end

    subgraph API["API Gateway & Control Plane (Express / Next.js API)"]
        UP["POST /api/audio/upload\n(50MB / MIME Validation -> S3/R2)"]
        TR["POST /api/lyrics/transcribe\n(Gemini 3.5 Transcribe / Whisper)"]
        DIR["POST /api/director/storyboard\n(Gemini Helium Structured JSON)"]
        KF["POST /api/scenes/keyframe\n(Flux / SDXL / Mock Provider)"]
        RQ["POST /api/render\n(Enqueue Job -> BullMQ / Redis)"]
        SSE["GET /api/render/:id/stream\n(Server-Sent Events Progress)"]
    end

    subgraph Queue["Async Workers & Media Pipeline"]
        REDIS[("Redis + BullMQ\nRetry w/ Exponential Backoff")]
        LIB["Audio Analysis Worker\n(Python librosa + Whisper)"]
        VID["Video Generation Worker\n(Modular Provider Adapter:\nMock / Kling / Runway / Luma / Sora / Wan)"]
        FF["FFmpeg Assembly Worker\n(Trim to Beats, xfade, ASS Lyrics, Audio Mux)"]
    end

    subgraph Storage["Persistence & Object Storage"]
        PG[("PostgreSQL (Prisma)\nUsers, Projects, AudioTracks,\nScenes, RenderJobs")]
        S3[("S3 / Cloudflare R2\nRaw Audio, Keyframes,\nClips, Final .mp4")]
    end

    U --> UP
    D --> TR
    D --> DIR
    S --> KF
    R --> RQ
    SSE --> R

    UP --> S3
    UP --> LIB
    LIB --> PG
    DIR --> PG
    KF --> S3
    RQ --> REDIS
    REDIS --> VID
    VID --> S3
    VID --> FF
    FF --> S3
    FF --> PG
    REDIS -.-> SSE
```

## 2. Production Folder Structure

```text
soundframe/
├── .env.example
├── package.json
├── server.ts                         # Full-stack Express API + SSE render broker + Vite middleware
├── docs/
│   └── ARCHITECTURE.md               # Architecture diagram & deployment notes
├── prisma/
│   └── schema.prisma                 # PostgreSQL schema (Users, Projects, AudioTracks, Scenes, RenderJobs)
├── workers/
│   ├── audio_analyzer.py             # Optional Python librosa + Whisper microservice snippet
│   └── ffmpegAssemblyWorker.ts       # Production FFmpeg worker (beat-cut trim, xfade, ASS captions, mux)
├── server/
│   └── providers/
│       └── videoProvider.ts          # Modular AI video adapter interface (Mock default, Kling, Runway, Luma, Sora, Wan)
└── src/
    ├── main.tsx
    ├── index.css                     # Tailwind v4 obsidian studio theme tokens
    ├── App.tsx                       # Studio shell, top bar contract, step pipeline & SSE drawer
    ├── shared/
    │   ├── types.ts                  # Shared TypeScript interfaces
    │   └── directorSchema.json       # Formal JSON Schema contract for AI Director output
    ├── data/
    │   └── presets.ts                # 7 visual style presets, camera motions, transitions, demo brief
    ├── lib/
    │   ├── audioAnalysis.ts          # Web Audio API BPM, beat grid, RMS energy, key & segment detector
    │   ├── demoTrack.ts              # Built-in synthesized stereo music generator for instant testing
    │   └── canvasVideoRenderer.ts    # Real-time beat-synced video preview & MediaRecorder export engine
    └── components/
        ├── StudioHeader.tsx          # Clean 3-zone top bar + 4-step workflow rail
        ├── UploadWaveformStep.tsx    # Drag-and-drop upload + wavesurfer.js waveform trimmer
        ├── DirectionStep.tsx         # Storyline, visual style gallery, lyrics/transcription, pacing
        ├── StoryboardTimelineStep.tsx# Waveform-mapped timeline + editable scene card grid
        ├── RenderStudioStep.tsx      # Beat-synced preview player, FFmpeg spec, export controls
        ├── RenderProgressDrawer.tsx  # Slide-over SSE progress drawer with live stage & retry logs
        └── BlueprintDrawerView.tsx   # In-app viewer for architecture, Prisma SQL, JSON schema & workers
```

## 3. Security & Reliability Safeguards

- **Server-side Gemini credentials**: `GEMINI_API_KEY` stays strictly in `server.ts` via `process.env.GEMINI_API_KEY`; client calls `/api/*` endpoints only.
- **Upload validation**: Multer enforces strict `.mp3`/`.wav`/`.m4a`/`.webm` MIME/extension checks and a `50MB` file-size cap; audio duration is verified client-side and capped at `15 min` (`900s`).
- **Safe FFmpeg execution**: `workers/ffmpegAssemblyWorker.ts` invokes `spawn(ffmpegPath, args, { shell: false })` with resolved path confinement checks to prevent command injection and path traversal.
- **Per-scene retry logic**: Video clip jobs retry automatically with exponential backoff (`retryCount` capped at `3`) and surface actionable errors without losing already-rendered scenes.
