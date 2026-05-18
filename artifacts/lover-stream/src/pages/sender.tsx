import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";

type Status = "idle" | "starting" | "waiting" | "streaming" | "paused" | "error";

const ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun2.l.google.com:19302" },
];

export default function Sender() {
  const [status, setStatus] = useState<Status>("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const startedRef = useRef(false);

  const createOffer = useCallback(async (socket: Socket, stream: MediaStream) => {
    // Close previous connection
    pcRef.current?.close();

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    pcRef.current = pc;

    // Add all tracks (video + audio) to the peer connection
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));

    pc.onicecandidate = (e) => {
      if (e.candidate) socket.emit("ice-candidate", { candidate: e.candidate.toJSON() });
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") setStatus("streaming");
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
        setStatus("waiting");
        pc.close();
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit("offer", { sdp: pc.localDescription });
  }, []);

  const startStreaming = useCallback(async () => {
    if (startedRef.current) return;
    startedRef.current = true;
    setStatus("starting");

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
          frameRate: { ideal: 30 },
        },
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch {
      setErrorMsg("Camera or mic access denied");
      setStatus("error");
      startedRef.current = false;
      return;
    }

    streamRef.current = stream;

    // Attach to hidden video element to keep camera active on iOS
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
    }

    const socket: Socket = io({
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

    socket.on("joined-as-sender", () => setStatus("waiting"));

    socket.on("receiver-ready", () => {
      if (streamRef.current) createOffer(socket, streamRef.current);
    });

    socket.on("answer", async ({ sdp }: { sdp: RTCSessionDescriptionInit }) => {
      await pcRef.current?.setRemoteDescription(new RTCSessionDescription(sdp));
    });

    socket.on("ice-candidate", ({ candidate }: { candidate: RTCIceCandidateInit }) => {
      pcRef.current?.addIceCandidate(new RTCIceCandidate(candidate));
    });

    socket.on("stream-control", ({ action }: { action: "stop" | "resume" }) => {
      if (!streamRef.current) return;
      const enable = action === "resume";
      streamRef.current.getTracks().forEach((t) => { t.enabled = enable; });
      setStatus(enable ? "streaming" : "paused");
    });

    socket.on("disconnect", () => setStatus("waiting"));
    socket.on("connect_error", () => setStatus("waiting"));
  }, [createOffer]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      pcRef.current?.close();
      socketRef.current?.disconnect();
    };
  }, []);

  const dotColor =
    status === "streaming" ? "bg-green-500" :
    status === "paused" ? "bg-amber-500" :
    status === "waiting" || status === "starting" ? "bg-indigo-400" :
    "bg-gray-600";

  const label =
    status === "streaming" ? "live" :
    status === "paused" ? "paused — waiting for partner" :
    status === "waiting" ? "waiting for viewer" :
    status === "starting" ? "starting…" :
    status === "error" ? errorMsg :
    "";

  return (
    <div className="relative min-h-screen w-full bg-[#080202] flex flex-col items-center justify-center overflow-hidden select-none">
      {/* Hidden self-preview — keeps camera active on iOS Safari */}
      <video
        ref={localVideoRef}
        autoPlay
        muted
        playsInline
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          opacity: 0,
          pointerEvents: "none",
        }}
      />

      {status === "idle" ? (
        /* Tap-to-start — required for iOS getUserMedia */
        <button
          onClick={startStreaming}
          className="flex flex-col items-center gap-6 group outline-none"
        >
          <div className="w-16 h-16 rounded-full border border-white/10 bg-white/5 flex items-center justify-center group-active:scale-95 transition-transform">
            <div className="w-5 h-5 rounded-full bg-rose-600/80" />
          </div>
          <span className="text-white/30 text-sm tracking-[0.3em] lowercase font-serif italic">
            tap to begin
          </span>
        </button>
      ) : (
        /* Live status indicator */
        <div className="flex flex-col items-center gap-5">
          <div className="relative">
            {status === "streaming" && (
              <div className="absolute inset-0 rounded-full bg-green-500/25 animate-ping" />
            )}
            <div className={`w-3 h-3 rounded-full ${dotColor}`} />
          </div>
          {label && (
            <p className="text-white/25 text-xs tracking-[0.35em] lowercase font-serif italic text-center px-8">
              {label}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
