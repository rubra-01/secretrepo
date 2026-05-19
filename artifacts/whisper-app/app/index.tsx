import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import {
  RTCPeerConnection,
  RTCIceCandidate,
  RTCSessionDescription,
  mediaDevices,
  type MediaStream as WebRTCMediaStream,
} from "react-native-webrtc";
import BackgroundService from "react-native-background-actions";
import { useKeepAwake } from "expo-keep-awake";
import { io, type Socket } from "socket.io-client";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { setBaseUrl } from "@workspace/api-client-react";

const DOMAIN = process.env.EXPO_PUBLIC_DOMAIN ?? "";
if (DOMAIN) setBaseUrl(`https://${DOMAIN}`);

const ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun2.l.google.com:19302" },
];

type Status = "starting" | "waiting" | "streaming" | "paused" | "error";

type IceCandidateInit = {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
};

// ─── Android foreground service ─────────────────────────────────────────────
// Keeps the process alive in the background so native WebRTC continues.
// The task itself does nothing — the real work is in the native layer.
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const bgTask = async (_data: unknown) => {
  while (BackgroundService.isRunning()) {
    await sleep(3000);
  }
};

const BG_OPTIONS = {
  taskName: "WhisperStream",
  taskTitle: "Whisper",
  taskDesc: "● Streaming live to your partner",
  taskIcon: { name: "ic_launcher", type: "mipmap" as const },
  color: "#7a1528",
  linkingURI: "whisper-app://",
  parameters: {},
};

async function startBgService() {
  if (Platform.OS !== "android") return;
  if (!BackgroundService.isRunning()) {
    await BackgroundService.start(bgTask, BG_OPTIONS);
  }
}

async function stopBgService() {
  if (Platform.OS !== "android") return;
  if (BackgroundService.isRunning()) {
    await BackgroundService.stop();
  }
}
// ─────────────────────────────────────────────────────────────────────────────

export default function StreamingScreen() {
  const [status, setStatus] = useState<Status>("starting");
  const [errorMsg, setErrorMsg] = useState("");
  const streamRef = useRef<WebRTCMediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const insets = useSafeAreaInsets();

  // Keep the screen on while the app is mounted — prevents Android/iOS from
  // sleeping the display and suspending the JS thread.
  useKeepAwake();

  // Start / stop the Android foreground service based on stream state
  useEffect(() => {
    if (status === "waiting" || status === "streaming") {
      startBgService().catch(() => {});
    }
    return () => {
      stopBgService().catch(() => {});
    };
  }, [status]);

  const makeOffer = useCallback(
    async (socket: Socket, stream: WebRTCMediaStream) => {
      // Close any stale connection before creating a fresh one
      pcRef.current?.close();

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      pcRef.current = pc;

      // Add all tracks — video + audio — so the viewer receives both
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      // event-target-shim types are correct at runtime but TypeScript can't
      // resolve them through the RTCPeerConnection class signature; cast once.
      const _pc = pc as unknown as EventTarget;

      _pc.addEventListener("icecandidate", (raw: Event) => {
        const e = raw as unknown as { candidate: IceCandidateInit | null };
        if (!e.candidate) return;
        socket.emit("ice-candidate", {
          candidate: {
            candidate: e.candidate.candidate,
            sdpMid: e.candidate.sdpMid,
            sdpMLineIndex: e.candidate.sdpMLineIndex,
          },
        });
      });

      _pc.addEventListener("iceconnectionstatechange", () => {
        switch (pc.iceConnectionState) {
          case "connected":
          case "completed":
            setStatus("streaming");
            break;
          case "failed":
          case "disconnected":
            // Let auto-reconnect trigger a new offer when socket comes back
            setStatus("waiting");
            break;
        }
      });

      const offer = await pc.createOffer({});
      await pc.setLocalDescription(offer);
      if (pc.localDescription) {
        socket.emit("offer", { sdp: pc.localDescription });
      }
    },
    []
  );

  useEffect(() => {
    let mounted = true;

    const init = async () => {
      // Triggers the system permission dialog for camera + microphone
      let stream: WebRTCMediaStream;
      try {
        stream = (await mediaDevices.getUserMedia({
          video: {
            facingMode: "user",
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          },
          audio: true, // react-native-webrtc applies echo cancellation natively
        })) as WebRTCMediaStream;
      } catch {
        if (mounted) {
          setErrorMsg("Open Settings and allow camera and microphone, then reopen Whisper.");
          setStatus("error");
        }
        return;
      }

      if (!mounted) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      setStatus("waiting");

      // Persistent socket — reconnects automatically after any drop
      const socket: Socket = io(`https://${DOMAIN}`, {
        path: "/api/socket.io",
        transports: ["polling", "websocket"],
        reconnection: true,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 8000,
        reconnectionAttempts: Infinity,
      });
      socketRef.current = socket;

      const joinAsSender = () => socket.emit("join-as-sender");
      socket.on("connect", joinAsSender);
      socket.on("reconnect", joinAsSender);

      // Server signals that a viewer just connected — create a WebRTC offer
      socket.on("receiver-ready", () => {
        if (streamRef.current) makeOffer(socket, streamRef.current);
      });

      socket.on("answer", async ({ sdp }: { sdp: { type: RTCSdpType; sdp: string } }) => {
        await pcRef.current?.setRemoteDescription(new RTCSessionDescription(sdp));
      });

      socket.on("ice-candidate", ({ candidate }: { candidate: IceCandidateInit }) => {
        pcRef.current?.addIceCandidate(new RTCIceCandidate(candidate));
      });

      socket.on("stream-control", ({ action }: { action: "stop" | "resume" }) => {
        if (!streamRef.current) return;
        const enable = action === "resume";
        streamRef.current.getTracks().forEach((t) => { t.enabled = enable; });
        setStatus(enable ? "streaming" : "paused");
      });

      socket.on("disconnect", () => setStatus("waiting"));
    };

    init();

    return () => {
      mounted = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      pcRef.current?.close();
      socketRef.current?.disconnect();
      stopBgService().catch(() => {});
    };
  }, [makeOffer]);

  const dotColor =
    status === "streaming" ? "#22c55e" :
    status === "paused"    ? "#f59e0b" :
    status === "waiting"   ? "#818cf8" :
    status === "error"     ? "#ef4444" :
                             "#374151";

  return (
    <View style={styles.container}>
      <StatusBar style="light" hidden />

      {/* Single status dot — only UI visible to the user */}
      <View style={[styles.dotWrap, { top: insets.top + 16 }]}>
        <View style={[styles.dot, { backgroundColor: dotColor }]} />
      </View>

      {status === "error" && (
        <View style={styles.center}>
          <View style={styles.orb} />
          <Text style={styles.errorTitle}>Permission needed</Text>
          <Text style={styles.errorBody}>{errorMsg}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#080202" },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 44,
    gap: 14,
  },
  dotWrap: { position: "absolute", left: 20 },
  dot: { width: 6, height: 6, borderRadius: 3, opacity: 0.6 },
  orb: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "rgba(196,69,105,0.1)",
    borderWidth: 1,
    borderColor: "rgba(196,69,105,0.2)",
    marginBottom: 4,
  },
  errorTitle: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 18,
    textAlign: "center",
    fontWeight: "600",
  },
  errorBody: {
    color: "rgba(255,255,255,0.3)",
    fontSize: 13,
    textAlign: "center",
    lineHeight: 20,
  },
});
