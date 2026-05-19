import StreamingView from "@/components/StreamingView";

// Shown when Expo Router can't match a URL — e.g. when the Replit proxy serves
// the app at /mobile and Expo Router doesn't recognise that prefix.
// On web this replaces "This screen doesn't exist" with the correct sender UI.
// On native this handles unmatched deep-link URLs gracefully.
export default function NotFoundScreen() {
  return <StreamingView />;
}
