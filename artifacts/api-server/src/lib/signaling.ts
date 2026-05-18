import { Server, type Socket } from "socket.io";
import { type Server as HttpServer } from "http";
import { logger } from "./logger";

export type StreamState = "streaming" | "paused" | "offline";

interface StreamRoom {
  senderSocketId: string | null;
  receiverSocketId: string | null;
  state: StreamState;
  connectedAt: Date | null;
  pausedAt: Date | null;
}

const room: StreamRoom = {
  senderSocketId: null,
  receiverSocketId: null,
  state: "offline",
  connectedAt: null,
  pausedAt: null,
};

export function getStreamStatus() {
  return {
    state: room.state,
    connectedAt: room.connectedAt?.toISOString() ?? null,
    pausedAt: room.pausedAt?.toISOString() ?? null,
  };
}

export function applyStreamControl(action: "stop" | "resume") {
  if (action === "stop") {
    room.state = "paused";
    room.pausedAt = new Date();
  } else {
    room.state = room.senderSocketId ? "streaming" : "offline";
    room.pausedAt = null;
  }
  return getStreamStatus();
}

export function createSignalingServer(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    path: "/api/socket.io",
    maxHttpBufferSize: 10 * 1024 * 1024, // 10 MB — accommodate large JPEG frames
    cors: {
      origin: "*",
      methods: ["GET", "POST"],
    },
  });

  io.on("connection", (socket: Socket) => {
    logger.info({ socketId: socket.id }, "Socket connected");

    socket.on("join-as-sender", () => {
      room.senderSocketId = socket.id;
      room.state = "streaming";
      room.connectedAt = new Date();
      room.pausedAt = null;
      logger.info({ socketId: socket.id }, "Sender joined");

      if (room.receiverSocketId) {
        io.to(room.receiverSocketId).emit("sender-joined", {
          status: getStreamStatus(),
        });
        // Receiver already waiting — tell sender to create offer
        socket.emit("receiver-ready");
      }
      socket.emit("joined-as-sender", { status: getStreamStatus() });
    });

    socket.on("join-as-receiver", () => {
      room.receiverSocketId = socket.id;
      logger.info({ socketId: socket.id }, "Receiver joined");

      socket.emit("joined-as-receiver", { status: getStreamStatus() });

      if (room.senderSocketId) {
        io.to(room.senderSocketId).emit("receiver-ready");
      }
    });

    socket.on("offer", (payload: { sdp: RTCSessionDescriptionInit }) => {
      logger.info("Forwarding offer to receiver");
      if (room.receiverSocketId) {
        io.to(room.receiverSocketId).emit("offer", payload);
      }
    });

    socket.on("answer", (payload: { sdp: RTCSessionDescriptionInit }) => {
      logger.info("Forwarding answer to sender");
      if (room.senderSocketId) {
        io.to(room.senderSocketId).emit("answer", payload);
      }
    });

    socket.on("ice-candidate", (payload: { candidate: RTCIceCandidateInit }) => {
      const isSender = socket.id === room.senderSocketId;
      const targetId = isSender ? room.receiverSocketId : room.senderSocketId;
      if (targetId) {
        io.to(targetId).emit("ice-candidate", payload);
      }
    });

    let frameCount = 0;
    socket.on("frame", (payload: { data: string }) => {
      const isSender = socket.id === room.senderSocketId;
      frameCount++;
      if (frameCount % 20 === 1) {
        logger.info({
          frameCount,
          isSender,
          hasReceiver: !!room.receiverSocketId,
          state: room.state,
          payloadKb: Math.round(payload.data.length / 1024),
        }, "Frame relay status");
      }
      if (isSender && room.receiverSocketId && room.state === "streaming") {
        io.to(room.receiverSocketId).emit("frame", payload);
      }
    });

    socket.on("control", (payload: { action: "stop" | "resume" }) => {
      logger.info({ action: payload.action }, "Stream control command received");
      const status = applyStreamControl(payload.action);

      if (room.senderSocketId) {
        io.to(room.senderSocketId).emit("stream-control", { action: payload.action, status });
      }
      if (room.receiverSocketId) {
        io.to(room.receiverSocketId).emit("stream-status-update", { status });
      }
    });

    socket.on("disconnect", () => {
      logger.info({ socketId: socket.id }, "Socket disconnected");

      if (socket.id === room.senderSocketId) {
        room.senderSocketId = null;
        room.state = "offline";
        room.connectedAt = null;
        if (room.receiverSocketId) {
          io.to(room.receiverSocketId).emit("stream-status-update", {
            status: getStreamStatus(),
          });
        }
      } else if (socket.id === room.receiverSocketId) {
        room.receiverSocketId = null;
      }
    });
  });

  return io;
}
