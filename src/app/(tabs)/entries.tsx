import { useLocalSearchParams } from "expo-router";
import { ReviewWorkspace } from "@/features/banking/review-workspace";

export default function EntriesScreen() {
  const { reminder } = useLocalSearchParams<{ reminder?: string }>();
  // A reminder tap starts a fresh review queue instead of retaining old filters.
  return <ReviewWorkspace key={reminder ?? "transactions"} />;
}
