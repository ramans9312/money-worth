import { Platform, TurboModuleRegistry } from "react-native";

if (Platform.OS === "android" && TurboModuleRegistry.get("AndroidWidget")) {
  // Register before Expo Router mounts, so background tasks work with no UI.
  const { registerWidgetTaskHandler } = require("react-native-android-widget");
  const { discretionaryWidgetTaskHandler } = require("./widget-runtime");
  registerWidgetTaskHandler(discretionaryWidgetTaskHandler);
}
