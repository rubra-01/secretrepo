# Whisper

A always-on, one-way video connection app for two lovers. The mobile sender auto-streams camera on launch; the web viewer displays the stream and can pause/resume it.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000 → served at `/api`)
- `pnpm --filter @workspace/lover-stream run dev` — run the web viewer (served at `/`)
- `pnpm --filter @workspace/whisper-app run dev` — run the Expo mobile app (served at `/mobile`)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5 + Socket.io v4 (WebRTC signaling + frame relay)
- Mobile: Expo (SDK 54), expo-camera, expo-router, socket.io-client
- Web viewer: React + Vite + Wouter + socket.io-client + Tailwind CSS (dark rose theme)
- Build: esbuild (CJS bundle for API server)

## Where things live

- `artifacts/api-server/src/lib/signaling.ts` — socket.io signaling: WebRTC relay + frame relay + stream control
- `artifacts/api-server/src/routes/stream.ts` — REST endpoints for stream status and control
- `artifacts/api-server/openapi.yaml` — API contract (source of truth)
- `artifacts/lover-stream/src/pages/viewer.tsx` — web viewer UI (full-screen, hover-reveal controls)
- `artifacts/whisper-app/app/index.tsx` — Expo mobile sender screen (camera capture + socket streaming)
- `lib/api-spec/` — OpenAPI spec + codegen config
- `lib/api-client-react/src/generated/` — generated React Query hooks and Zod schemas

## Architecture decisions

- **Two streaming paths**: (1) WebRTC via `/send` browser page — real-time video + audio, best quality; (2) JPEG frame relay over socket.io — Expo Go fallback at ~8fps, 640px wide.
- **Dual stream mode** in the web viewer — switches automatically based on which signal type arrives first: `offer` event → WebRTC mode; `frame` event → JPEG mode.
- **WebRTC signaling via socket.io** — sender creates offer → server relays to receiver → answer + ICE candidates exchanged → direct peer connection established.
- **In-memory room state** — a single `StreamRoom` object on the API server tracks sender/receiver socket IDs and stream state. No database needed.
- **Single reverse proxy at `/api`** — socket.io path is `/api/socket.io`, REST routes live under `/api/stream/*`. All traffic routes through the Replit shared proxy.
- **Pause/resume** — web viewer emits `control` event, server sets room state and relays `stream-control` to sender, which stops/starts capture.
- **Audio** — only available in WebRTC mode (`/send` page). Viewer starts muted (browser autoplay policy); unmute button appears at bottom controls when WebRTC is active.

## Product

- **Mobile sender option 1 — High quality (WebRTC)**: Open `<your-domain>/send` in Safari/Chrome on the phone → tap "tap to begin" → grant camera + mic → streams HD video + audio via WebRTC → green dot + "live" when connected.
- **Mobile sender option 2 — Expo Go (JPEG fallback)**: Open the Expo Go app, scan QR → auto-connects → streams JPEG frames (~8fps, 640px wide) via socket.io → no audio.
- **Web (Lover Stream)**: Visit `/` in a browser → connects via socket.io → displays the live stream full-screen → hover bottom to reveal Pause/Resume + audio unmute → green dot + HD badge + uptime in top-left when WebRTC active.

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

- Expo Go does NOT support react-native-webrtc (native modules required). Frame streaming via expo-camera is used instead.
- expo-camera version warning ("expected ~17.0.10") is non-critical — the CameraView + takePictureAsync API is backward-compatible.
- Socket.io path is `/api/socket.io` — if using curl for testing, always use `localhost:80/api/socket.io` (shared proxy), never the service port directly.
- Frame relay on server only fires when `room.state === "streaming"` — paused state blocks frame forwarding.
- The web viewer controls are hidden by default (`opacity-0`) — they appear on hover of the bottom area.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
