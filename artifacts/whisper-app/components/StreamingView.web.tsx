import { StyleSheet, Text, View } from "react-native";

export default function StreamingView() {
  return (
    <View style={styles.container}>
      <View style={styles.center}>
        <View style={styles.orb} />
        <Text style={styles.title}>Native build required</Text>
        <Text style={styles.body}>
          The Whisper app needs to be built and installed natively on your
          phone. Follow the build instructions to get the real app.
        </Text>
      </View>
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
  orb: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "rgba(196,69,105,0.1)",
    borderWidth: 1,
    borderColor: "rgba(196,69,105,0.2)",
    marginBottom: 4,
  },
  title: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 18,
    textAlign: "center",
    fontWeight: "600",
  },
  body: {
    color: "rgba(255,255,255,0.28)",
    fontSize: 13,
    textAlign: "center",
    lineHeight: 21,
  },
});
