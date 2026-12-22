import { TurboModuleRegistry } from "react-native";

export async function refreshDiscretionaryWidgets(): Promise<void> {
  // Expo Go and older APKs do not contain the widget's native module.
  if (!TurboModuleRegistry.get("AndroidWidget")) return;
  const runtime = await import("./widget-runtime");
  await runtime.refreshDiscretionaryWidgets();
}
