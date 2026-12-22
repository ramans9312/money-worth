import { useQuery } from "@tanstack/react-query";
import { Redirect } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { getAppProfile } from "@/features/settings/repository";
import { queryKeys } from "@/shared/query-keys";
import { LoadingState, QueryError, Screen } from "@/shared/ui";

export default function IndexScreen() {
  const db = useSQLiteContext();
  const profile = useQuery({
    queryKey: queryKeys.profile,
    queryFn: () => getAppProfile(db),
  });
  if (profile.isError)
    return (
      <Screen>
        <QueryError queries={[profile]} />
      </Screen>
    );
  if (profile.isPending) {
    return (
      <Screen scroll={false}>
        <LoadingState />
      </Screen>
    );
  }
  return <Redirect href={profile.data ? "/(tabs)/month" : "/onboarding"} />;
}
