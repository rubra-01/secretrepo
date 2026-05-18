import { CameraView, useCameraPermissions } from "expo-camera";
import * as ImageManipulator from "expo-image-manipulator";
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
  const [cameraReady, setCameraReady] = useState(false);

  const cameraRef = useRef<CameraView>(null);
  const socketRef = useRef<Socket | null>(null);
  const captureIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isCapturingRef = useRef(false);
  const shouldStreamRef = useRef(false); // tracks intent, survives re-renders
  const insets = useSafeAreaInsets();

  const stopCapture = useCallback(() => {
    shouldStreamRef.current = false;
    if (captureIntervalRef.current) {
      clearInterval(captureIntervalRef.current);
      captureIntervalRef.current = null;
    }
  }, []);

  const startCapture = useCallback(() => {
    shouldStreamRef.current = true;
    if (captureIntervalRef.current) return; // already running

    captureIntervalRef.current = setInterval(async () => {
      if (
        isCapturingRef.current ||
        !cameraRef.current ||
        !socketRef.current?.connected ||
        !shouldStreamRef.current
      ) {
        return;
      }
      isCapturingRef.current = true;
      try {
        // Take picture at native resolution first
        const photo = await cameraRef.current.takePictureAsync({
          quality: 1,
          base64: false,
          exif: false,
        });

        if (!photo?.uri) return;

        // Resize to 320px wide + compress heavily → ~10–30 KB per frame
        const resized = await ImageManipulator.manipulateAsync(
          photo.uri,
          [{ resize: { width: 320 } }],
          {
            format: ImageManipulator.SaveFormat.JPEG,
            base64: true,
            compress: 0.35,
          }
        );

        if (resized.base64 && socketRef.current?.connected) {
          socketRef.current.emit("frame", { data: resized.base64 });
        }
      } catch {
        // ignore individual capture errors
      } finally {
        isCapturingRef.current = false;
      }
    }, 250); // ~4 fps — balanced for quality and latency
  }, []);

  // When camera becomes ready AND socket says to stream, begin capture
  useEffect(() => {
    if (cameraReady && shouldStreamRef.current) {
      startCapture();
    }
  }, [cameraReady, startCapture]);

  useEffect(() => {
    if (!permission?.granted || !DOMAIN) return;

    const baseUrl = `https://${DOMAIN}`;

    const connect = () => {
      const socket: Socket = io(baseUrl, {
        path: "/api/socket.io",
        transports: ["polling", "websocket"],
        reconnection: true,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        reconnectionAttempts: Infinity,
      });
      socketRef.current = socket;

      socket.on("connect", () => {
        setStreamState("connecting");
        socket.emit("join-as-sender");
      });

      socket.on("joined-as-sender", () => {
        setStreamState("streaming");
        if (cameraReady) {
          startCapture();
        } else {
          // signal intent — startCapture fires once cameraReady becomes true
          shouldStreamRef.current = true;
        }
      });

      socket.on("receiver-ready", () => {
        if (shouldStreamRef.current) startCapture();
      });

      socket.on("stream-control", ({ action }: { action: "stop" | "resume" }) => {
        if (action === "stop") {
          setStreamState("paused");
          stopCapture();
        } else {
          setStreamState("streaming");
          if (cameraReady) startCapture();
          else shouldStreamRef.current = true;
        }
      });

      socket.on("connect_error", () => {
        setStreamState("offline");
      });

      socket.on("disconnect", (reason) => {
        setStreamState("offline");
        stopCapture();
        // socket.io reconnection handles re-dialing automatically
        if (reason === "io server disconnect") {
          // server forced disconnect — reconnect manually
          socket.connect();
        }
      });

      socket.on("reconnect", () => {
        socket.emit("join-as-sender");
      });
    };

    connect();

    return () => {
      stopCapture();
      socketRef.current?.disconnect();
    };
  }, [permission?.granted, cameraReady, startCapture, stopCapture]);

  if (!permission) {
    return <View style={styles.container} />;
  }

  if (!permission.granted) {
    return (
      <View style={styles.container}>
        <LinearGradient colors={["#080202", "#120404"]} style={StyleSheet.absoluteFill} />
        <View style={[styles.center, { paddingTop: insets.top + 60 }]}>
          <View style={styles.orb} />
          <Text style={styles.permTitle}>Allow Camera</Text>
          <Text style={styles.permText}>
            Whisper streams your camera to your partner. No preview is shown on your screen.
          </Text>
          <Pressable
            onPress={requestPermission}
            style={({ pressed }) => [styles.btn, pressed && { opacity: 0.75 }]}
          >
            <Text style={styles.btnText}>Allow</Text>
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
        CameraView must be mounted for takePictureAsync to work.
        The solid cover placed after it hides the preview entirely.
      */}
      <CameraView
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        facing="front"
        mode="picture"
        onCameraReady={() => setCameraReady(true)}
      />

      {/* Solid cover — hides camera preview */}
      <View style={[StyleSheet.absoluteFill, styles.cover]} pointerEvents="none" />

      {/* Minimal status dot */}
      <View style={[styles.dotWrap, { top: insets.top + 16 }]}>
        <View style={[styles.dot, { backgroundColor: dotColor }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#080202" },
  cover: { backgroundColor: "#080202" },
  center: { flex: 1, alignItems: "center", paddingHorizontal: 44, gap: 16 },
  dotWrap: { position: "absolute", left: 20 },
  dot: { width: 6, height: 6, borderRadius: 3, opacity: 0.55 },
  orb: {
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
  btn: {
    marginTop: 10,
    backgroundColor: "#7a1528",
    paddingHorizontal: 40,
    paddingVertical: 13,
    borderRadius: 12,
  },
  btnText: {
    color: "#fff",
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    letterSpacing: 0.4,
  },
});
