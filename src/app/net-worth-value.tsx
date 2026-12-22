import { useMemo, useState } from "react";
import { Alert } from "react-native";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { z } from "zod";
import { DateField, TimeField } from "@/shared/date-field";
import { useUnsavedChanges } from "@/shared/unsaved-changes";
import { getAppProfile } from "@/features/settings/repository";

import {
  deleteNetWorthValue,
  getNetWorthItem,
  getNetWorthValue,
  recordNetWorthValue,
  updateNetWorthValue,
} from "@/features/net-worth/repository";
import {
  displayDate,
  isValidLocalDate,
  isValidTime,
  localDate,
  localTime,
  toUtcIso,
} from "@/shared/dates";
import {
  formatMoney,
  minorToInput,
  parseNonNegativeMoneyToMinor,
} from "@/shared/money";
import { queryKeys } from "@/shared/query-keys";
import {
  AppButton,
  BodyText,
  Card,
  Disclosure,
  QueryError,
  Field,
  LoadingState,
  Screen,
  SectionTitle,
} from "@/shared/ui";

const schema = z.object({
  amount: z
    .string()
    .refine(
      (value) => parseNonNegativeMoneyToMinor(value) !== null,
      "Enter a non-negative amount with at most two decimals.",
    ),
  effectiveOn: z.string().refine(isValidLocalDate, "Choose a valid date."),
  effectiveTime: z.string().refine(isValidTime, "Choose a valid time."),
  note: z.string(),
});
type FormValues = z.infer<typeof schema>;

export default function NetWorthValueScreen() {
  const { itemId, valueId } = useLocalSearchParams<{
    itemId: string;
    valueId?: string;
  }>();
  const db = useSQLiteContext();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [pageError, setPageError] = useState<string | null>(null);
  const profile = useQuery({
    queryKey: queryKeys.profile,
    queryFn: () => getAppProfile(db),
  });
  const item = useQuery({
    queryKey: queryKeys.netWorthItem(itemId),
    queryFn: () => getNetWorthItem(db, itemId),
  });
  const value = useQuery({
    queryKey: queryKeys.netWorthValue(valueId ?? "new"),
    queryFn: () =>
      valueId ? getNetWorthValue(db, valueId) : Promise.resolve(null),
  });
  const existingFormValues = useMemo<FormValues | undefined>(() => {
    if (!value.data) return undefined;
    const date = new Date(value.data.effectiveAt);
    return {
      amount: minorToInput(value.data.valueMinor),
      effectiveOn: value.data.effectiveOn,
      effectiveTime: `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`,
      note: value.data.note ?? "",
    };
  }, [value.data]);
  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      amount: "",
      effectiveOn: localDate(),
      effectiveTime: localTime(),
      note: "",
    },
    values: existingFormValues,
  });

  const markSaved = useUnsavedChanges(isDirty);
  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.netWorth }),
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolioHistory }),
      queryClient.invalidateQueries({ queryKey: ["net-worth-insights"] }),
      queryClient.invalidateQueries({ queryKey: ["net-worth-goal"] }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.netWorthItem(itemId),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.netWorthValues(itemId),
      }),
    ]);
  }

  const submit = handleSubmit(async (form) => {
    const valueMinor = parseNonNegativeMoneyToMinor(form.amount);
    if (valueMinor === null) return;
    setPageError(null);
    try {
      const input = {
        valueMinor,
        effectiveAt: toUtcIso(form.effectiveOn, form.effectiveTime),
        effectiveOn: form.effectiveOn,
        note: form.note,
      };
      if (valueId) await updateNetWorthValue(db, valueId, input);
      else await recordNetWorthValue(db, itemId, input);
      await refresh();
      markSaved();
      router.back();
    } catch (reason) {
      setPageError(
        reason instanceof Error ? reason.message : "Could not save the value.",
      );
    }
  });

  function confirmDelete() {
    if (!valueId) return;
    Alert.alert(
      "Delete history entry?",
      "Historical and current totals will be recalculated.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await deleteNetWorthValue(db, valueId);
              await refresh();
              markSaved();
              router.back();
            } catch (reason) {
              setPageError(
                reason instanceof Error
                  ? reason.message
                  : "Could not delete value.",
              );
            }
          },
        },
      ],
    );
  }

  if (valueId && value.isSuccess && !value.data)
    return (
      <Screen>
        <SectionTitle>Value not found</SectionTitle>
        <BodyText>The history entry may have been deleted.</BodyText>
      </Screen>
    );

  if ([item, value, profile].some((query) => query.isError))
    return (
      <Screen>
        <QueryError queries={[item, value, profile]} />
      </Screen>
    );
  if (item.isPending || !profile.data || (valueId && value.isPending))
    return (
      <Screen>
        <LoadingState />
      </Screen>
    );
  return (
    <Screen safeTop={false}>
      <SectionTitle>
        {valueId
          ? "Correct value history"
          : `Update ${item.data?.name ?? "value"}`}
      </SectionTitle>
      <Card>
        <BodyText muted>
          Current value ·{" "}
          {formatMoney(
            item.data?.currentValueMinor ?? 0,
            profile.data.baseCurrency,
            profile.data.locale,
          )}
        </BodyText>
        {value.data ? (
          <BodyText muted>
            Correcting the record from{" "}
            {displayDate(value.data.effectiveOn, profile.data.locale)}
          </BodyText>
        ) : (
          <BodyText muted>
            Enter the total new value, not the amount of change.
          </BodyText>
        )}
        <Controller
          control={control}
          name="amount"
          render={({ field }) => (
            <Field
              label="Total value"
              amount
              keyboardType="decimal-pad"
              placeholder="0.00"
              value={field.value}
              onChangeText={field.onChange}
              error={errors.amount?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="effectiveOn"
          render={({ field }) => (
            <DateField
              value={field.value}
              onChange={field.onChange}
              error={errors.effectiveOn?.message}
              locale={profile.data?.locale}
            />
          )}
        />
        <Disclosure title="More details" hint="Time and note">
          <Controller
            control={control}
            name="effectiveTime"
            render={({ field }) => (
              <TimeField
                value={field.value}
                onChange={field.onChange}
                error={errors.effectiveTime?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="note"
            render={({ field }) => (
              <Field
                label="Note (optional)"
                value={field.value}
                onChangeText={field.onChange}
                multiline
              />
            )}
          />
        </Disclosure>
        {pageError ? <BodyText>{pageError}</BodyText> : null}
        <AppButton
          label={isSubmitting ? "Saving…" : "Save value"}
          onPress={submit}
          disabled={isSubmitting}
        />
      </Card>
      {valueId ? (
        <AppButton
          label="Delete history entry"
          variant="danger"
          onPress={confirmDelete}
        />
      ) : null}
    </Screen>
  );
}
