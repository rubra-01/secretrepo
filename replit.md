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

- **Frame streaming over socket.io** (not WebRTC) for the Expo Go mobile app — expo-camera captures JPEG frames (~6fps) and emits them via socket.io. This works in Expo Go without any native module compilation.
- **Dual stream mode** in the web viewer — handles both socket.io frame streaming (from Expo Go) and WebRTC (for future native builds). The viewer switches mode automatically when the first signal type arrives.
- **In-memory room state** — a single `StreamRoom` object on the API server tracks sender/receiver socket IDs and stream state. No database needed.
- **Single reverse proxy at `/api`** — socket.io path is `/api/socket.io`, REST routes live under `/api/stream/*`. All traffic routes through the Replit shared proxy.
- **Pause/resume** — web viewer emits `control` event, server sets room state and relays `stream-control` to mobile app, which stops/starts the frame capture interval.

## Product

- **Mobile (Whisper app)**: Open the app → grants camera permission → auto-connects to server → starts streaming JPEG frames via socket.io → green "live" indicator confirms connection
- **Web (Lover Stream)**: Visit `/` in a browser → connects via socket.io → displays the live stream full-screen → hover bottom of screen to reveal Pause/Resume button → a subtle status dot + uptime timer in top-left corner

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
