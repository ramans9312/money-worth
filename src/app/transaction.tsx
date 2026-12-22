import { useEffect, useMemo, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { z } from "zod";

import { listCategories } from "@/features/categories/repository";
import {
  createTransaction,
  duplicateTransaction,
  getTransaction,
  softDeleteTransaction,
  updateTransaction,
} from "@/features/expenditure/repository";
import {
  isValidLocalDate,
  isValidTime,
  localDate,
  localTime,
  toUtcIso,
} from "@/shared/dates";
import { DateField, TimeField } from "@/shared/date-field";
import { useUnsavedChanges } from "@/shared/unsaved-changes";
import { parseMoneyToMinor, minorToInput } from "@/shared/money";
import type { TransactionKind } from "@/shared/models";
import { queryKeys } from "@/shared/query-keys";
import { useAppTheme } from "@/shared/theme";
import {
  AppButton,
  BodyText,
  Card,
  ChoiceChips,
  Disclosure,
  SelectionField,
  QueryError,
  Field,
  LoadingState,
  Screen,
  SectionTitle,
  uiStyles,
} from "@/shared/ui";

const schema = z.object({
  kind: z.enum(["income", "expense"]),
  amount: z
    .string()
    .refine(
      (value) => parseMoneyToMinor(value) !== null,
      "Enter a positive amount with at most two decimals.",
    ),
  categoryId: z.string().min(1, "Choose a category."),
  occurredOn: z.string().refine(isValidLocalDate, "Choose a valid date."),
  occurredTime: z.string().refine(isValidTime, "Choose a valid time."),
  note: z.string(),
  paymentLabel: z.string(),
});
type FormValues = z.infer<typeof schema>;

export default function TransactionScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const db = useSQLiteContext();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { colors } = useAppTheme();
  const [pageError, setPageError] = useState<string | null>(null);
  const existing = useQuery({
    queryKey: queryKeys.transaction(id ?? "new"),
    queryFn: () => (id ? getTransaction(db, id) : Promise.resolve(null)),
  });
  const existingFormValues = useMemo<FormValues | undefined>(() => {
    if (!existing.data) return undefined;
    const date = new Date(existing.data.occurredAt);
    return {
      kind: existing.data.kind,
      amount: minorToInput(existing.data.amountMinor),
      categoryId: existing.data.categoryId,
      occurredOn: existing.data.occurredOn,
      occurredTime: `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`,
      note: existing.data.note ?? "",
      paymentLabel: existing.data.paymentLabelName ?? "",
    };
  }, [existing.data]);
  const {
    control,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      kind: "expense",
      amount: "",
      categoryId: "",
      occurredOn: localDate(),
      occurredTime: localTime(),
      note: "",
      paymentLabel: "",
    },
    values: existingFormValues,
  });
  const kind = useWatch({ control, name: "kind" });
  const markSaved = useUnsavedChanges(isDirty);
  const categoryId = useWatch({ control, name: "categoryId" });
  const categories = useQuery({
    queryKey: queryKeys.transactionCategories(kind),
    queryFn: () => listCategories(db, "transaction", kind),
  });

  useEffect(() => {
    if (!categories.data?.length) return;
    if (!categories.data.some((category) => category.id === categoryId)) {
      setValue("categoryId", categories.data[0].id, { shouldValidate: true });
    }
  }, [categories.data, categoryId, setValue]);

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["transactions"] }),
      queryClient.invalidateQueries({ queryKey: ["monthly-summary"] }),
      queryClient.invalidateQueries({ queryKey: ["expenditure-insights"] }),
      queryClient.invalidateQueries({ queryKey: ["budgets"] }),
      queryClient.invalidateQueries({ queryKey: ["discretionary"] }),
      queryClient.invalidateQueries({ queryKey: ["bank-completeness"] }),
      queryClient.invalidateQueries({ queryKey: ["review-transactions"] }),
    ]);
  }

  const submit = handleSubmit(async (values) => {
    setPageError(null);
    const amountMinor = parseMoneyToMinor(values.amount);
    if (!amountMinor) return;
    try {
      const input = {
        kind: values.kind,
        amountMinor,
        categoryId: values.categoryId,
        occurredAt: toUtcIso(values.occurredOn, values.occurredTime),
        occurredOn: values.occurredOn,
        note: values.note,
        paymentLabel: values.paymentLabel,
      };
      if (id) await updateTransaction(db, id, input);
      else await createTransaction(db, input);
      await refresh();
      markSaved();
      router.back();
    } catch (reason) {
      setPageError(
        reason instanceof Error
          ? reason.message
          : "Could not save the transaction.",
      );
    }
  });

  function confirmDelete() {
    if (!id) return;
    Alert.alert(
      "Delete transaction?",
      "The entry will disappear from monthly totals.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            await softDeleteTransaction(db, id);
            await refresh();
            markSaved();
            router.back();
          },
        },
      ],
    );
  }

  if (id && existing.isSuccess && !existing.data)
    return (
      <Screen>
        <SectionTitle>Entry not found</SectionTitle>
        <BodyText>The transaction may have been deleted.</BodyText>
      </Screen>
    );

  if (existing.isError || categories.isError)
    return (
      <Screen>
        <QueryError queries={[existing, categories]} />
      </Screen>
    );
  if ((id && existing.isPending) || categories.isPending)
    return (
      <Screen>
        <LoadingState />
      </Screen>
    );

  return (
    <Screen safeTop={false}>
      <SectionTitle>{id ? "Edit entry" : "New entry"}</SectionTitle>
      <Card>
        <Controller
          control={control}
          name="kind"
          render={({ field }) => (
            <ChoiceChips<TransactionKind>
              value={field.value}
              onChange={field.onChange}
              options={[
                { value: "expense", label: "Expense" },
                { value: "income", label: "Income" },
              ]}
            />
          )}
        />
        <Controller
          control={control}
          name="amount"
          render={({ field }) => (
            <Field
              label="Amount"
              amount
              keyboardType="decimal-pad"
              placeholder="0.00"
              value={field.value}
              onChangeText={field.onChange}
              onBlur={field.onBlur}
              error={errors.amount?.message}
            />
          )}
        />
        <View style={uiStyles.between}>
          <BodyText>Category</BodyText>
          <Pressable
            onPress={() =>
              router.push({
                pathname: "/category-manager",
                params: { domain: "transaction", kind },
              })
            }
          >
            <Text style={{ color: colors.primary, fontWeight: "700" }}>
              Manage
            </Text>
          </Pressable>
        </View>
        <Controller
          control={control}
          name="categoryId"
          render={({ field }) => (
            <SelectionField
              label="Category"
              value={field.value}
              onChange={field.onChange}
              error={errors.categoryId?.message}
              options={(categories.data ?? []).map((category) => ({
                value: category.id,
                label: `${category.icon} ${category.name}`,
                color: category.color,
              }))}
            />
          )}
        />
        {errors.categoryId ? (
          <BodyText>{errors.categoryId.message}</BodyText>
        ) : null}
        <Controller
          control={control}
          name="occurredOn"
          render={({ field }) => (
            <DateField
              value={field.value}
              onChange={field.onChange}
              error={errors.occurredOn?.message}
            />
          )}
        />
        <Disclosure title="More details" hint="Time, payment label and note">
          <Controller
            control={control}
            name="occurredTime"
            render={({ field }) => (
              <TimeField
                value={field.value}
                onChange={field.onChange}
                error={errors.occurredTime?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="paymentLabel"
            render={({ field }) => (
              <Field
                label="Payment label (optional)"
                placeholder="Card, cash…"
                value={field.value}
                onChangeText={field.onChange}
              />
            )}
          />
          <Controller
            control={control}
            name="note"
            render={({ field }) => (
              <Field
                label="Note (optional)"
                multiline
                value={field.value}
                onChangeText={field.onChange}
              />
            )}
          />
        </Disclosure>
        {pageError ? <BodyText>{pageError}</BodyText> : null}
        <AppButton
          label={isSubmitting ? "Saving…" : "Save entry"}
          onPress={submit}
          disabled={isSubmitting}
        />
      </Card>
      {id ? (
        <View style={uiStyles.gap}>
          <AppButton
            label="Duplicate entry"
            variant="secondary"
            onPress={async () => {
              await duplicateTransaction(db, id);
              await refresh();
              markSaved();
              router.back();
            }}
          />
          <AppButton
            label="Delete entry"
            variant="danger"
            onPress={confirmDelete}
          />
        </View>
      ) : null}
    </Screen>
  );
}
