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

## How to build and install the native app on your phone

The app uses `react-native-webrtc` which **cannot run in Expo Go** — it needs a real native build.
Build it with EAS (Expo's cloud build service — free tier available).

### Step 1 — one-time setup (on your computer)
```bash
npm install -g eas-cli        # install the EAS build tool
eas login                     # sign in or create a free account at expo.dev
```

### Step 2 — link the project to your Expo account
Run this from inside `artifacts/whisper-app/`:
```bash
eas init                      # creates/links the project on expo.dev
```
This adds your `projectId` to `app.json` automatically.

### Step 3 — set the server domain
Before building, set `EXPO_PUBLIC_DOMAIN` so the app knows which server to connect to.
- For **testing**: use the Replit dev domain shown in the Expo workflow logs (e.g. `2634605f-...pike.replit.dev`)
- For **production**: deploy the server first (see Deployment section) and use that domain

Add it to `eas.json` under the build profile:
```json
"preview": {
  "env": { "EXPO_PUBLIC_DOMAIN": "your-domain-here" },
  ...
}
```

### Step 4 — build the Android APK
```bash
eas build --platform android --profile preview
```
- EAS builds in the cloud (~10–15 min) — no Android Studio needed
- When done, EAS shows a **download link** for the APK file

### Step 5 — install on your phone
1. Transfer the APK to your Android phone (AirDrop, Google Drive, USB, email)
2. Open it on your phone → "Install anyway" if prompted (it's not from Play Store)
3. Grant camera + microphone permission when asked
4. App opens → starts streaming immediately via WebRTC HD

### iOS
Requires an Apple Developer account ($99/year). Build with:
```bash
eas build --platform ios --profile preview
```
Then install via TestFlight or direct IPA install (Xcode required).

### What the native app does differently from Expo Go
| Feature | Expo Go | Native build |
|---|---|---|
| Video quality | JPEG frames ~8fps | WebRTC HD 720p/30fps |
| Audio | No | Yes (WebRTC) |
| Background running | No | Yes (Android foreground service + notification) |
| Auto-reconnect | Yes | Yes |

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
