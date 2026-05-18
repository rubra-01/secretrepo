import { CameraView, useCameraPermissions } from "expo-camera";
import { LinearGradient } from "expo-linear-gradient";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { io, type Socket } from "socket.io-client";

type StreamState = "connecting" | "streaming" | "paused" | "offline";

const DOMAIN = process.env.EXPO_PUBLIC_DOMAIN ?? "";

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
          quality: 0.2,
          exif: false,
        });
        if (photo?.base64) {
          socketRef.current.emit("frame", { data: photo.base64 });
        }
      } catch {
        // ignore
      } finally {
        isCapturingRef.current = false;
      }
    }, 180);
  }, [stopCapture]);

  useEffect(() => {
    if (!permission?.granted) return;

    const baseUrl = DOMAIN
      ? `https://${DOMAIN}`
      : Platform.OS === "web"
      ? window.location.origin
      : "";

    if (!baseUrl) return;

    setStreamState("connecting");

    const socket: Socket = io(baseUrl, {
      path: "/api/socket.io",
      transports: ["websocket", "polling"],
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
      if (streamState !== "paused") {
        setStreamState("streaming");
        startCapture();
      }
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
    return (
      <View style={styles.centered}>
        <ActivityIndicator color="#c44569" size="large" />
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.centered}>
        <LinearGradient
          colors={["#080202", "#150505"]}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.permissionInner}>
          <View style={styles.heartIcon}>
            <View style={styles.heartDot} />
          </View>
          <Text style={styles.permissionTitle}>Camera Access</Text>
          <Text style={styles.permissionText}>
            Whisper needs your camera so your partner can see you — always.
          </Text>
          <Pressable
            style={({ pressed }) => [
              styles.permissionButton,
              pressed && { opacity: 0.8 },
            ]}
            onPress={requestPermission}
          >
            <Text style={styles.permissionButtonText}>Allow Camera</Text>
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
      : "#4b5563";

  const statusLabel =
    streamState === "streaming"
      ? "live"
      : streamState === "paused"
      ? "paused"
      : streamState === "connecting"
      ? "connecting"
      : "offline";

  const subtitle =
    streamState === "streaming"
      ? "your partner can see you"
      : streamState === "paused"
      ? "paused from the web — tap on website to resume"
      : streamState === "connecting"
      ? "reaching your partner..."
      : "keep this app open to stay connected";

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <CameraView
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        facing="front"
        mode="picture"
      />

      <LinearGradient
        colors={[
          "rgba(8,2,2,0.3)",
          "transparent",
          "transparent",
          "rgba(8,2,2,0.7)",
        ]}
        locations={[0, 0.2, 0.7, 1]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />

      <View
        style={[styles.topBar, { paddingTop: insets.top + (Platform.OS === "web" ? 67 : 12) }]}
      >
        <View style={[styles.statusDot, { backgroundColor: dotColor }]}>
          {streamState === "streaming" && <View style={styles.pingRing} />}
        </View>
        <Text style={styles.statusLabel}>{statusLabel}</Text>
      </View>

      <View
        style={[
          styles.bottomBar,
          { paddingBottom: insets.bottom + (Platform.OS === "web" ? 34 : 20) },
        ]}
      >
        <Text style={styles.appName}>whisper</Text>
        <Text style={styles.subtitle}>{subtitle}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#080202",
  },
  centered: {
    flex: 1,
    backgroundColor: "#080202",
    alignItems: "center",
    justifyContent: "center",
  },
  permissionInner: {
    alignItems: "center",
    paddingHorizontal: 40,
    gap: 16,
  },
  heartIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: "rgba(196,69,105,0.15)",
    borderWidth: 1,
    borderColor: "rgba(196,69,105,0.3)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 8,
  },
  heartDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#c44569",
  },
  permissionTitle: {
    color: "#f5f0f0",
    fontSize: 26,
    fontFamily: "Inter_600SemiBold",
    textAlign: "center",
  },
  permissionText: {
    color: "rgba(255,255,255,0.45)",
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    textAlign: "center",
    lineHeight: 22,
  },
  permissionButton: {
    backgroundColor: "#8b1a2f",
    paddingHorizontal: 36,
    paddingVertical: 14,
    borderRadius: 14,
    marginTop: 12,
  },
  permissionButtonText: {
    color: "#ffffff",
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    letterSpacing: 0.3,
  },
  topBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 24,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    position: "relative",
  },
  pingRing: {
    position: "absolute",
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: "rgba(34,197,94,0.35)",
    top: -4,
    left: -4,
  },
  statusLabel: {
    color: "rgba(255,255,255,0.75)",
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    letterSpacing: 2.5,
    textTransform: "lowercase",
  },
  bottomBar: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 24,
    alignItems: "center",
    gap: 6,
  },
  appName: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 18,
    fontFamily: "Inter_400Regular",
    letterSpacing: 7,
    textTransform: "lowercase",
  },
  subtitle: {
    color: "rgba(255,255,255,0.35)",
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    textAlign: "center",
    letterSpacing: 0.3,
    paddingHorizontal: 20,
  },
});
