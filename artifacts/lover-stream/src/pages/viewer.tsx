import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { useControlStream } from "@workspace/api-client-react";
import type { StreamStatus } from "@workspace/api-client-react/src/generated/api.schemas";
import { Button } from "@/components/ui/button";
import { Pause, Play } from "lucide-react";

type StreamMode = "idle" | "frames" | "webrtc";

export default function Viewer() {
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const socketRef = useRef<Socket | null>(null);
  const streamModeRef = useRef<StreamMode>("idle");

  const [streamMode, setStreamMode] = useState<StreamMode>("idle");
  const [streamStatus, setStreamStatus] = useState<StreamStatus>({
    state: "offline",
    connectedAt: null,
    pausedAt: null,
  });
  const [connectedTime, setConnectedTime] = useState<number>(0);

  const controlMutation = useControlStream();

  useEffect(() => {
    const socket = io({
      path: "/api/socket.io",
      transports: ["polling", "websocket"],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      reconnectionAttempts: Infinity,
    });
    socketRef.current = socket;

    // Emit join-as-receiver inside connect event — not before connection is established
    const joinAsReceiver = () => socket.emit("join-as-receiver");
    socket.on("connect", joinAsReceiver);
    socket.on("reconnect", joinAsReceiver);

    socket.on("joined-as-receiver", ({ status }: { status: StreamStatus }) => {
      setStreamStatus(status);
    });

    socket.on("sender-joined", ({ status }: { status: StreamStatus }) => {
      setStreamStatus(status);
    });

    socket.on("stream-status-update", ({ status }: { status: StreamStatus }) => {
      setStreamStatus(status);
    });

    // Frame-based streaming (Expo Go / React Native)
    socket.on("frame", ({ data }: { data: string }) => {
      if (!imgRef.current) return;

      // Update src directly — fast, no React re-render on every frame
      imgRef.current.src = `data:image/jpeg;base64,${data}`;

      // Only call setState once (first frame) to make the img visible via className
      if (streamModeRef.current !== "frames") {
        streamModeRef.current = "frames";
        setStreamMode("frames");
      }
    });

    // WebRTC-based streaming (native builds)
    socket.on("offer", async ({ sdp }: { sdp: RTCSessionDescriptionInit }) => {
      streamModeRef.current = "webrtc";
      setStreamMode("webrtc");

      const pc = new RTCPeerConnection({
        iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
      });
      pcRef.current = pc;

      pc.ontrack = (e) => {
        if (videoRef.current && e.streams[0]) {
          videoRef.current.srcObject = e.streams[0];
        }
      };

      pc.onicecandidate = (e) => {
        if (e.candidate) socket.emit("ice-candidate", { candidate: e.candidate.toJSON() });
      };

      await pc.setRemoteDescription(sdp);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      socket.emit("answer", { sdp: pc.localDescription });
    });

    socket.on("ice-candidate", ({ candidate }: { candidate: RTCIceCandidateInit }) => {
      pcRef.current?.addIceCandidate(new RTCIceCandidate(candidate));
    });

    socket.on("disconnect", () => {
      setStreamStatus({ state: "offline", connectedAt: null, pausedAt: null });
      streamModeRef.current = "idle";
      setStreamMode("idle");
      if (imgRef.current) {
        imgRef.current.style.opacity = "0";
        imgRef.current.src = "";
      }
    });

    return () => {
      socket.disconnect();
      pcRef.current?.close();
    };
  }, []);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    if (streamStatus.state === "streaming" && streamStatus.connectedAt) {
      interval = setInterval(() => {
        const start = new Date(streamStatus.connectedAt!).getTime();
        setConnectedTime(Math.floor((Date.now() - start) / 1000));
      }, 1000);
    } else {
      setConnectedTime(0);
    }
    return () => clearInterval(interval);
  }, [streamStatus.state, streamStatus.connectedAt]);

  const handleStop = () => {
    socketRef.current?.emit("control", { action: "stop" });
    controlMutation.mutate({ data: { action: "stop" } });
  };

  const handleResume = () => {
    socketRef.current?.emit("control", { action: "resume" });
    controlMutation.mutate({ data: { action: "resume" } });
  };

  const formatUptime = (seconds: number) => {
    if (!seconds) return "00:00";
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    if (hrs > 0) {
      return `${hrs.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
    }
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  return (
    <div className="relative min-h-screen w-full bg-background overflow-hidden flex items-center justify-center">
      {/* Warm vignette */}
      <div
        className="absolute inset-0 pointer-events-none z-10"
        style={{
          background:
            "radial-gradient(ellipse at center, transparent 35%, rgba(8,2,2,0.8) 100%)",
        }}
      />

      {/*
        Frame-based image — src updated imperatively per frame (no re-render),
        visibility driven by React state (one re-render on first frame only).
      */}
      <img
        ref={imgRef}
        alt=""
        className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ${
          streamMode === "frames" && streamStatus.state === "streaming"
            ? "opacity-100"
            : streamMode === "frames" && streamStatus.state === "paused"
            ? "opacity-20 blur-sm"
            : "opacity-0"
        }`}
      />

      {/* WebRTC video (native builds) */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-700 ${
          streamMode === "webrtc" && streamStatus.state === "streaming"
            ? "opacity-100"
            : "opacity-0"
        }`}
      />

      {/* Offline state */}
      {streamStatus.state === "offline" && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-5 animate-in fade-in duration-1000">
          <div className="w-2.5 h-2.5 rounded-full bg-muted-foreground/30" />
          <p className="text-base text-muted-foreground/50 font-light tracking-[0.35em] lowercase font-serif italic">
            waiting
          </p>
          <p className="text-xs text-muted-foreground/25 tracking-wide">
            open Whisper on the phone
          </p>
        </div>
      )}

      {/* Paused state */}
      {streamStatus.state === "paused" && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 animate-in fade-in duration-700">
          <div className="w-2.5 h-2.5 rounded-full bg-amber-500/50 shadow-[0_0_14px_rgba(245,158,11,0.35)]" />
          <p className="text-base text-foreground/50 font-light tracking-[0.35em] lowercase font-serif italic">
            paused
          </p>
        </div>
      )}

      {/* Status dot + uptime — top left */}
      <div className="absolute top-7 left-7 z-30 flex items-center gap-2.5 opacity-30 hover:opacity-90 transition-opacity duration-500">
        <div className="relative flex items-center justify-center">
          {streamStatus.state === "streaming" && (
            <div className="absolute w-3.5 h-3.5 rounded-full bg-green-500/40 animate-ping" />
          )}
          <div
            className={`w-2 h-2 rounded-full ${
              streamStatus.state === "streaming"
                ? "bg-green-500"
                : streamStatus.state === "paused"
                ? "bg-amber-500"
                : "bg-muted-foreground/40"
            }`}
          />
        </div>
        {streamStatus.state === "streaming" && connectedTime > 0 && (
          <span className="font-mono text-[11px] tracking-[0.2em] text-foreground/60">
            {formatUptime(connectedTime)}
          </span>
        )}
      </div>

      {/* Hover-reveal controls — bottom center */}
      {streamStatus.state !== "offline" && (
        <div className="absolute bottom-10 left-1/2 -translate-x-1/2 z-30 flex items-center gap-4 px-5 py-2.5 rounded-full bg-black/35 backdrop-blur-md border border-white/[0.06] opacity-0 hover:opacity-100 transition-opacity duration-500">
          {streamStatus.state === "streaming" ? (
            <Button
              variant="ghost"
              size="icon"
              className="text-foreground/60 hover:text-primary hover:bg-primary/10 rounded-full w-11 h-11 transition-colors"
              onClick={handleStop}
              title="Pause stream"
            >
              <Pause className="w-4 h-4" />
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="icon"
              className="text-foreground/60 hover:text-primary hover:bg-primary/10 rounded-full w-11 h-11 transition-colors"
              onClick={handleResume}
              title="Resume stream"
            >
              <Play className="w-4 h-4 ml-0.5" />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
