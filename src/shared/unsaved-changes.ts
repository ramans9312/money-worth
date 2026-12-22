import { useRef } from "react";
import { Alert } from "react-native";
import { useNavigation, usePreventRemove } from "expo-router/react-navigation";

export function useUnsavedChanges(dirty: boolean) {
  const saved = useRef(false);
  const navigation = useNavigation();
  usePreventRemove(dirty, ({ data }) => {
    if (saved.current) {
      navigation.dispatch(data.action);
      return;
    }
    Alert.alert(
      "Discard unsaved changes?",
      "Your changes haven't been saved.",
      [
        { text: "Keep editing", style: "cancel" },
        {
          text: "Discard",
          style: "destructive",
          onPress: () => navigation.dispatch(data.action),
        },
      ],
    );
  });
  return () => {
    saved.current = true;
  };
}
