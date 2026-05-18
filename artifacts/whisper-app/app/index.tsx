import { CameraView, useCameraPermissions } from "expo-camera";
import { LinearGradient } from "expo-linear-gradient";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { io, type Socket } from "socket.io-client";
import { setBaseUrl } from "@workspace/api-client-react";

type StreamState = "connecting" | "streaming" | "paused" | "offline";

const DOMAIN = process.env.EXPO_PUBLIC_DOMAIN ?? "";
if (DOMAIN) setBaseUrl(`https://${DOMAIN}`);

export default function StreamingScreen() {
  const [permission, requestPermission] = useCameraPermissions();
  const [streamState, setStreamState] = useState<StreamState>("offline");
  const cameraRef = useRef<CameraView>(null);
  const socketRef = useRef<Socket | null>(null);
  const captureIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isCapturingRef = useRef(false);
  const insets = useSafeAreaInsets();

  const stopCapture = useCallback(() => {
    if (captureIntervalRef.current) {
      clearInterval(captureIntervalRef.current);
      captureIntervalRef.current = null;
    }
  }, []);

  const startCapture = useCallback(() => {
    stopCapture();
    captureIntervalRef.current = setInterval(async () => {
      if (isCapturingRef.current || !cameraRef.current) return;
      if (!socketRef.current?.connected) return;
      isCapturingRef.current = true;
      try {
        const photo = await cameraRef.current.takePictureAsync({
          base64: true,
          quality: 0.15,
          exif: false,
          skipProcessing: true,
        });
        if (photo?.base64) {
          socketRef.current.emit("frame", { data: photo.base64 });
        }
      } catch {
        // silent
      } finally {
        isCapturingRef.current = false;
      }
    }, 200);
  }, [stopCapture]);

  useEffect(() => {
    if (!permission?.granted) return;

    const baseUrl = DOMAIN ? `https://${DOMAIN}` : "";
    if (!baseUrl) return;

    setStreamState("connecting");

    const socket: Socket = io(baseUrl, {
      path: "/api/socket.io",
      transports: ["polling", "websocket"],
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      socket.emit("join-as-sender");
    });

    socket.on("joined-as-sender", () => {
      setStreamState("streaming");
      startCapture();
    });

    socket.on("receiver-ready", () => {
      startCapture();
    });

    socket.on("stream-control", ({ action }: { action: "stop" | "resume" }) => {
      if (action === "stop") {
        setStreamState("paused");
        stopCapture();
      } else {
        setStreamState("streaming");
        startCapture();
      }
    });

    socket.on("disconnect", () => {
      setStreamState("offline");
      stopCapture();
    });

    return () => {
      stopCapture();
      socket.disconnect();
    };
  }, [permission?.granted, startCapture, stopCapture]);

  if (!permission) {
    return <View style={styles.container} />;
  }

  if (!permission.granted) {
    return (
      <View style={styles.container}>
        <LinearGradient
          colors={["#080202", "#120404"]}
          style={StyleSheet.absoluteFill}
        />
        <View style={[styles.permissionBox, { paddingTop: insets.top + 60 }]}>
          <View style={styles.heartOrb} />
          <Text style={styles.permTitle}>Allow Camera</Text>
          <Text style={styles.permText}>
            Whisper streams your camera to your partner. No preview is shown on your screen.
          </Text>
          <Pressable
            onPress={requestPermission}
            style={({ pressed }) => [styles.permBtn, pressed && { opacity: 0.75 }]}
          >
            <Text style={styles.permBtnText}>Allow</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const dotColor =
    streamState === "streaming"
      ? "#22c55e"
      : streamState === "paused"
      ? "#f59e0b"
      : streamState === "connecting"
      ? "#818cf8"
      : "#374151";

  return (
    <View style={styles.container}>
      <StatusBar style="light" hidden />

      {/*
        Camera is mounted here so it can capture frames via takePictureAsync.
        The solid black overlay placed after it completely hides the preview.
      */}
      <CameraView
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        facing="front"
        mode="picture"
      />

      {/* Solid cover — hides the camera preview entirely */}
      <View style={[StyleSheet.absoluteFill, styles.cover]} pointerEvents="none" />

      {/* Subtle pulsing dot to show stream is alive */}
      <View style={[styles.dotWrap, { top: insets.top + 16 }]}>
        <View style={[styles.dot, { backgroundColor: dotColor }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#080202",
  },
  cover: {
    backgroundColor: "#080202",
  },
  dotWrap: {
    position: "absolute",
    left: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    opacity: 0.6,
  },
  permissionBox: {
    flex: 1,
    alignItems: "center",
    paddingHorizontal: 44,
    gap: 16,
  },
  heartOrb: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: "rgba(196,69,105,0.12)",
    borderWidth: 1,
    borderColor: "rgba(196,69,105,0.25)",
    marginBottom: 8,
  },
  permTitle: {
    color: "#f0ecec",
    fontSize: 24,
    fontFamily: "Inter_600SemiBold",
    textAlign: "center",
  },
  permText: {
    color: "rgba(255,255,255,0.38)",
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    textAlign: "center",
    lineHeight: 21,
  },
  permBtn: {
    marginTop: 10,
    backgroundColor: "#7a1528",
    paddingHorizontal: 40,
    paddingVertical: 13,
    borderRadius: 12,
  },
  permBtnText: {
    color: "#fff",
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    letterSpacing: 0.4,
  },
});
