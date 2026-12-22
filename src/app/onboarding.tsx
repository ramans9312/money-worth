import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { getLocales } from "expo-localization";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { z } from "zod";

import { createAppProfile } from "@/features/settings/repository";
import { queryKeys } from "@/shared/query-keys";
import { AppButton, BodyText, Card, Field, Screen, Title } from "@/shared/ui";

const schema = z.object({
  currency: z.string().trim().length(3, "Enter a three-letter currency code."),
});
type FormValues = z.infer<typeof schema>;

export default function OnboardingScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const queryClient = useQueryClient();
  const locale = getLocales()[0];
  const [error, setError] = useState<string | null>(null);
  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { currency: locale?.currencyCode ?? "AUD" },
  });

  const submit = handleSubmit(async ({ currency }) => {
    setError(null);
    try {
      await createAppProfile(db, currency, locale?.languageTag ?? "en-AU");
      await queryClient.invalidateQueries({ queryKey: queryKeys.profile });
      router.replace("/(tabs)/month");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Setup failed.");
    }
  });

  return (
    <Screen>
      <Title>MoneyWorth</Title>
      <BodyText muted>
        Your spending and net worth, private on this Android device.
      </BodyText>
      <Card>
        <BodyText>
          Choose the single currency used throughout the app. It cannot be
          changed after you add financial records because MoneyWorth does not
          convert values.
        </BodyText>
        <Controller
          control={control}
          name="currency"
          render={({ field }) => (
            <Field
              label="Currency code"
              autoCapitalize="characters"
              maxLength={3}
              value={field.value}
              onBlur={field.onBlur}
              onChangeText={field.onChange}
              error={errors.currency?.message}
            />
          )}
        />
        {error ? <BodyText>{error}</BodyText> : null}
        <AppButton
          label={isSubmitting ? "Setting up…" : "Continue"}
          onPress={submit}
          disabled={isSubmitting}
        />
      </Card>
      <BodyText muted>
        No account is created and no financial data is sent over the internet.
      </BodyText>
    </Screen>
  );
}
