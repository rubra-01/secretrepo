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
  const [streamMode, setStreamMode] = useState<StreamMode>("idle");

  const [streamStatus, setStreamStatus] = useState<StreamStatus>({
    state: "offline",
    connectedAt: null,
    pausedAt: null,
  });

  const [connectedTime, setConnectedTime] = useState<number>(0);

  const controlMutation = useControlStream();

  useEffect(() => {
    const socket = io({ path: "/api/socket.io" });
    socketRef.current = socket;
    socket.emit("join-as-receiver");

    socket.on("joined-as-receiver", ({ status }: { status: StreamStatus }) => {
      setStreamStatus(status);
    });

    socket.on("sender-joined", ({ status }: { status: StreamStatus }) => {
      setStreamStatus(status);
    });

    socket.on("stream-status-update", ({ status }: { status: StreamStatus }) => {
      setStreamStatus(status);
    });

    // Frame-based streaming (from Expo Go / React Native app)
    socket.on("frame", ({ data }: { data: string }) => {
      setStreamMode("frames");
      setStreamStatus((prev) => ({ ...prev, state: "streaming" }));
      if (imgRef.current) {
        imgRef.current.src = `data:image/jpeg;base64,${data}`;
      }
    });

    // WebRTC-based streaming (from native builds with react-native-webrtc)
    socket.on("offer", async ({ sdp }: { sdp: RTCSessionDescriptionInit }) => {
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
      setStreamMode("idle");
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
    <div
      data-testid="viewer-container"
      className="relative min-h-screen w-full bg-background overflow-hidden flex items-center justify-center"
    >
      {/* Warm vignette overlay */}
      <div
        className="absolute inset-0 pointer-events-none z-10"
        style={{
          background:
            "radial-gradient(ellipse at center, transparent 40%, rgba(8,2,2,0.75) 100%)",
        }}
      />

      {/* Frame-based video (from Expo / React Native) */}
      <img
        ref={imgRef}
        alt="Live stream"
        data-testid="frame-display"
        className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-700 ${
          streamMode === "frames" && streamStatus.state === "streaming"
            ? "opacity-100"
            : streamMode === "frames" && streamStatus.state === "paused"
            ? "opacity-25 blur-sm"
            : "opacity-0"
        }`}
      />

      {/* WebRTC video (from native builds) */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        data-testid="webrtc-video"
        className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-700 ${
          streamMode === "webrtc" && streamStatus.state === "streaming"
            ? "opacity-100"
            : streamMode === "webrtc" && streamStatus.state === "paused"
            ? "opacity-25 blur-sm"
            : "opacity-0"
        }`}
      />

      {/* Offline overlay */}
      {streamStatus.state === "offline" && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center text-center animate-in fade-in duration-1000">
          <div className="w-3 h-3 rounded-full bg-muted-foreground/40 mb-6" />
          <p className="text-lg text-muted-foreground font-light tracking-[0.3em] lowercase font-serif italic">
            waiting
          </p>
          <p className="text-sm text-muted-foreground/40 mt-3 tracking-wide">
            open the Whisper app on the phone
          </p>
        </div>
      )}

      {/* Paused overlay */}
      {streamStatus.state === "paused" && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center text-center animate-in fade-in duration-700">
          <div className="w-3 h-3 rounded-full bg-amber-500/60 mb-6 shadow-[0_0_18px_rgba(245,158,11,0.4)]" />
          <p className="text-lg text-foreground/60 font-light tracking-[0.3em] lowercase font-serif italic">
            paused
          </p>
        </div>
      )}

      {/* Status dot + timer — top left */}
      <div
        data-testid="status-bar"
        className="absolute top-8 left-8 z-30 flex items-center gap-3 opacity-40 hover:opacity-100 transition-opacity duration-500"
      >
        <div className="relative flex items-center justify-center">
          {streamStatus.state === "streaming" && (
            <div className="absolute w-4 h-4 rounded-full bg-green-500/40 animate-ping" />
          )}
          <div
            className={`w-2 h-2 rounded-full ${
              streamStatus.state === "streaming"
                ? "bg-green-500"
                : streamStatus.state === "paused"
                ? "bg-amber-500"
                : "bg-muted-foreground/50"
            }`}
          />
        </div>
        {streamStatus.state === "streaming" && connectedTime > 0 && (
          <span
            data-testid="uptime-display"
            className="font-mono text-xs tracking-[0.2em] text-foreground/60"
          >
            {formatUptime(connectedTime)}
          </span>
        )}
      </div>

      {/* Controls — bottom center, visible on hover */}
      {streamStatus.state !== "offline" && (
        <div
          data-testid="controls-bar"
          className="absolute bottom-10 left-1/2 -translate-x-1/2 z-30 flex items-center gap-4 px-5 py-2.5 rounded-full bg-black/35 backdrop-blur-md border border-white/[0.06] opacity-0 hover:opacity-100 transition-opacity duration-500"
        >
          {streamStatus.state === "streaming" ? (
            <Button
              data-testid="button-pause"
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
              data-testid="button-resume"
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
