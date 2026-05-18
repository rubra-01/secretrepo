import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { useControlStream } from "@workspace/api-client-react";
import type { StreamStatus } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Pause, Play, Volume2, VolumeX } from "lucide-react";

type StreamMode = "idle" | "frames" | "webrtc";

export default function Viewer() {
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const socketRef = useRef<Socket | null>(null);
  const streamModeRef = useRef<StreamMode>("idle");

  const [streamMode, setStreamMode] = useState<StreamMode>("idle");
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [streamStatus, setStreamStatus] = useState<StreamStatus>({
    state: "offline",
    connectedAt: null,
    pausedAt: null,
  });
  const [connectedTime, setConnectedTime] = useState<number>(0);

  const controlMutation = useControlStream();

  // Set video muted state imperatively (React's muted prop is unreliable)
  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = true;
  }, []);

  const toggleAudio = useCallback(() => {
    if (!videoRef.current) return;
    const next = !audioEnabled;
    videoRef.current.muted = !next;
    if (next) {
      videoRef.current.play().catch(() => {});
    }
    setAudioEnabled(next);
  }, [audioEnabled]);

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

    // Frame-based streaming (Expo Go fallback)
    socket.on("frame", ({ data }: { data: string }) => {
      if (!imgRef.current) return;
      imgRef.current.src = `data:image/jpeg;base64,${data}`;
      if (streamModeRef.current !== "frames") {
        streamModeRef.current = "frames";
        setStreamMode("frames");
      }
    });

    // WebRTC streaming (high quality, from /send page or native build)
    socket.on("offer", async ({ sdp }: { sdp: RTCSessionDescriptionInit }) => {
      // Switch to WebRTC mode — takes precedence over frame mode
      streamModeRef.current = "webrtc";
      setStreamMode("webrtc");
      pcRef.current?.close();

      const pc = new RTCPeerConnection({
        iceServers: [
          { urls: "stun:stun.l.google.com:19302" },
          { urls: "stun:stun1.l.google.com:19302" },
        ],
      });
      pcRef.current = pc;

      pc.ontrack = (e) => {
        if (videoRef.current && e.streams[0]) {
          videoRef.current.srcObject = e.streams[0];
          videoRef.current.muted = true; // start muted for autoplay policy
          setAudioEnabled(false);
          videoRef.current.play().catch(() => {});
        }
      };

      pc.onicecandidate = (e) => {
        if (e.candidate) socket.emit("ice-candidate", { candidate: e.candidate.toJSON() });
      };

      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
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
      setAudioEnabled(false);
      if (imgRef.current) imgRef.current.src = "";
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

  const isStreaming = streamStatus.state === "streaming";
  const isPaused = streamStatus.state === "paused";
  const isOffline = streamStatus.state === "offline";
  const hasMedia = streamMode !== "idle";

  return (
    <div className="relative min-h-screen w-full bg-background overflow-hidden flex items-center justify-center">
      {/* Warm vignette */}
      <div
        className="absolute inset-0 pointer-events-none z-10"
        style={{
          background: "radial-gradient(ellipse at center, transparent 35%, rgba(8,2,2,0.85) 100%)",
        }}
      />

      {/*
        Frame-based image (Expo Go path).
        src updated imperatively per frame; visibility driven by React state.
      */}
      <img
        ref={imgRef}
        alt=""
        className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ${
          streamMode === "frames" && isStreaming
            ? "opacity-100"
            : streamMode === "frames" && isPaused
            ? "opacity-20 blur-sm"
            : "opacity-0"
        }`}
      />

      {/* WebRTC video (high-quality path from /send page) */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ${
          streamMode === "webrtc" && isStreaming
            ? "opacity-100"
            : streamMode === "webrtc" && isPaused
            ? "opacity-20 blur-sm"
            : "opacity-0"
        }`}
      />

      {/* Offline overlay */}
      {isOffline && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-5 animate-in fade-in duration-1000">
          <div className="w-2.5 h-2.5 rounded-full bg-muted-foreground/25" />
          <p className="text-base text-muted-foreground/40 font-light tracking-[0.4em] lowercase font-serif italic">
            waiting
          </p>
          <p className="text-xs text-muted-foreground/20 tracking-wider">
            open Whisper or go to /send on the phone
          </p>
        </div>
      )}

      {/* Paused overlay */}
      {isPaused && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 animate-in fade-in duration-700">
          <div className="w-2.5 h-2.5 rounded-full bg-amber-500/50 shadow-[0_0_14px_rgba(245,158,11,0.3)]" />
          <p className="text-base text-foreground/40 font-light tracking-[0.4em] lowercase font-serif italic">
            paused
          </p>
        </div>
      )}

      {/* Status dot + uptime — top left */}
      <div className="absolute top-7 left-7 z-30 flex items-center gap-3 opacity-25 hover:opacity-90 transition-opacity duration-500">
        <div className="relative flex items-center justify-center">
          {isStreaming && (
            <div className="absolute w-4 h-4 rounded-full bg-green-500/35 animate-ping" />
          )}
          <div
            className={`w-2 h-2 rounded-full ${
              isStreaming ? "bg-green-500" :
              isPaused ? "bg-amber-500" :
              "bg-muted-foreground/35"
            }`}
          />
        </div>
        {isStreaming && connectedTime > 0 && (
          <span className="font-mono text-[11px] tracking-[0.2em] text-foreground/55">
            {formatUptime(connectedTime)}
          </span>
        )}
        {streamMode === "webrtc" && isStreaming && (
          <span className="text-[10px] text-emerald-500/50 tracking-widest uppercase">
            hd
          </span>
        )}
      </div>

      {/* Hover-reveal controls — bottom center */}
      {!isOffline && (
        <div className="absolute bottom-10 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-4 py-2 rounded-full bg-black/35 backdrop-blur-md border border-white/[0.06] opacity-0 hover:opacity-100 transition-opacity duration-500">

          {/* Play / Pause */}
          {isStreaming ? (
            <Button
              variant="ghost" size="icon"
              className="text-foreground/60 hover:text-primary hover:bg-primary/10 rounded-full w-11 h-11 transition-colors"
              onClick={handleStop}
              title="Pause stream"
            >
              <Pause className="w-4 h-4" />
            </Button>
          ) : (
            <Button
              variant="ghost" size="icon"
              className="text-foreground/60 hover:text-primary hover:bg-primary/10 rounded-full w-11 h-11 transition-colors"
              onClick={handleResume}
              title="Resume stream"
            >
              <Play className="w-4 h-4 ml-0.5" />
            </Button>
          )}

          {/* Audio toggle — only shown for WebRTC streams */}
          {streamMode === "webrtc" && (
            <Button
              variant="ghost" size="icon"
              className="text-foreground/60 hover:text-primary hover:bg-primary/10 rounded-full w-11 h-11 transition-colors"
              onClick={toggleAudio}
              title={audioEnabled ? "Mute audio" : "Unmute audio"}
            >
              {audioEnabled
                ? <Volume2 className="w-4 h-4" />
                : <VolumeX className="w-4 h-4" />
              }
            </Button>
          )}
        </div>
      )}

      {/* WebRTC audio hint — appears briefly when stream starts */}
      {streamMode === "webrtc" && isStreaming && !audioEnabled && (
        <div
          className="absolute bottom-28 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-full bg-black/40 backdrop-blur-sm border border-white/[0.06] animate-in fade-in slide-in-from-bottom-2 duration-700 cursor-pointer"
          onClick={toggleAudio}
        >
          <p className="text-xs text-white/40 tracking-widest lowercase">tap to unmute audio</p>
        </div>
      )}
    </div>
  );
}
