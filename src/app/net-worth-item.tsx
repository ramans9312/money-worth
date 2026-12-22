import { useEffect, useMemo, useState } from "react";
import { Alert, FlatList, Pressable, Text, View } from "react-native";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { z } from "zod";
import { DateField, TimeField } from "@/shared/date-field";
import { useUnsavedChanges } from "@/shared/unsaved-changes";

import { listCategories } from "@/features/categories/repository";
import {
  archiveNetWorthItem,
  createNetWorthItem,
  getNetWorthItem,
  listNetWorthValues,
  restoreNetWorthItem,
  softDeleteNetWorthItem,
  updateNetWorthMetadata,
} from "@/features/net-worth/repository";
import { getAppProfile } from "@/features/settings/repository";
import {
  displayDate,
  isValidLocalDate,
  isValidTime,
  localDate,
  localTime,
  toUtcIso,
} from "@/shared/dates";
import { formatMoney, parseNonNegativeMoneyToMinor } from "@/shared/money";
import type { NetWorthKind, NetWorthValue } from "@/shared/models";
import { queryKeys } from "@/shared/query-keys";
import { useAppTheme } from "@/shared/theme";
import {
  AppButton,
  BodyText,
  Card,
  ChoiceChips,
  Disclosure,
  SelectionField,
  Sheet,
  QueryError,
  Field,
  LoadingState,
  Screen,
  SectionTitle,
  uiStyles,
} from "@/shared/ui";

const schema = z.object({
  kind: z.enum(["asset", "liability"]),
  name: z.string().trim().min(1, "Enter a name."),
  categoryId: z.string().min(1, "Choose a category."),
  note: z.string(),
  initialValue: z.string(),
  effectiveOn: z.string().refine(isValidLocalDate, "Choose a valid date."),
  effectiveTime: z.string().refine(isValidTime, "Choose a valid time."),
});
type FormValues = z.infer<typeof schema>;

export default function NetWorthItemScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const db = useSQLiteContext();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { colors } = useAppTheme();
  const [showHistory, setShowHistory] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const item = useQuery({
    queryKey: queryKeys.netWorthItem(id ?? "new"),
    queryFn: () => (id ? getNetWorthItem(db, id) : Promise.resolve(null)),
  });
  const values = useQuery({
    queryKey: queryKeys.netWorthValues(id ?? "new"),
    queryFn: () => listNetWorthValues(db, id!),
    enabled: Boolean(id),
  });
  const profile = useQuery({
    queryKey: queryKeys.profile,
    queryFn: () => getAppProfile(db),
  });
  const existingFormValues = useMemo<FormValues | undefined>(() => {
    if (!item.data) return undefined;
    return {
      kind: item.data.kind,
      name: item.data.name,
      categoryId: item.data.categoryId,
      note: item.data.note ?? "",
      initialValue: "",
      effectiveOn: localDate(),
      effectiveTime: localTime(),
    };
  }, [item.data]);
  const {
    control,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      kind: "asset",
      name: "",
      categoryId: "",
      note: "",
      initialValue: "",
      effectiveOn: localDate(),
      effectiveTime: localTime(),
    },
    values: existingFormValues,
  });
  const markSaved = useUnsavedChanges(isDirty);
  const kind = useWatch({ control, name: "kind" });
  const categoryId = useWatch({ control, name: "categoryId" });
  const categories = useQuery({
    queryKey: queryKeys.netWorthCategories(kind),
    queryFn: () => listCategories(db, "net-worth", kind),
  });

  useEffect(() => {
    if (!categories.data?.length) return;
    if (!categories.data.some((category) => category.id === categoryId))
      setValue("categoryId", categories.data[0].id, { shouldValidate: true });
  }, [categories.data, categoryId, setValue]);

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.netWorth }),
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolioHistory }),
      queryClient.invalidateQueries({ queryKey: ["net-worth-item"] }),
      queryClient.invalidateQueries({ queryKey: ["net-worth-values"] }),
      queryClient.invalidateQueries({ queryKey: ["net-worth-insights"] }),
      queryClient.invalidateQueries({ queryKey: ["net-worth-goal"] }),
    ]);
  }

  const submit = handleSubmit(async (form) => {
    setPageError(null);
    try {
      if (id) {
        await updateNetWorthMetadata(db, id, {
          kind: item.data?.kind ?? form.kind,
          categoryId: form.categoryId,
          name: form.name,
          note: form.note,
        });
      } else {
        const initialValueMinor = parseNonNegativeMoneyToMinor(
          form.initialValue,
        );
        if (initialValueMinor === null)
          return setPageError(
            "Enter an initial value with at most two decimals.",
          );
        await createNetWorthItem(db, {
          kind: form.kind,
          categoryId: form.categoryId,
          name: form.name,
          note: form.note,
          initialValueMinor,
          effectiveAt: toUtcIso(form.effectiveOn, form.effectiveTime),
          effectiveOn: form.effectiveOn,
        });
      }
      await refresh();
      markSaved();
      router.back();
    } catch (reason) {
      setPageError(
        reason instanceof Error ? reason.message : "Could not save the item.",
      );
    }
  });

  async function toggleArchived() {
    if (!id || !item.data) return;
    const now = new Date();
    const date = localDate(now);
    const iso = now.toISOString();
    if (item.data.status === "active")
      await archiveNetWorthItem(db, id, iso, date);
    else await restoreNetWorthItem(db, id, iso, date);
    await refresh();
    markSaved();
    router.back();
  }

  function confirmDelete() {
    if (!id) return;
    Alert.alert(
      "Permanently delete item?",
      "Its complete value and status history will be removed from all views.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            await softDeleteNetWorthItem(db, id);
            await refresh();
            markSaved();
            router.back();
          },
        },
      ],
    );
  }

  if (id && item.isSuccess && !item.data)
    return (
      <Screen>
        <SectionTitle>Item not found</SectionTitle>
        <BodyText>The item may have been deleted.</BodyText>
      </Screen>
    );

  if ([item, values, profile, categories].some((query) => query.isError))
    return (
      <Screen>
        <QueryError queries={[item, values, profile, categories]} />
      </Screen>
    );
  if (
    (id && (item.isPending || values.isPending)) ||
    !profile.data ||
    categories.isPending
  )
    return (
      <Screen>
        <LoadingState />
      </Screen>
    );
  const appProfile = profile.data;
  const money = (value: number) =>
    formatMoney(value, appProfile.baseCurrency, appProfile.locale);
  const valueRow = (value: NetWorthValue) => (
    <Pressable
      key={value.id}
      accessibilityRole="button"
      accessibilityLabel={
        "Correct value recorded on " +
        displayDate(value.effectiveOn, appProfile.locale)
      }
      onPress={() => {
        setShowHistory(false);
        router.push({
          pathname: "/net-worth-value",
          params: { itemId: id!, valueId: value.id },
        });
      }}
      style={[
        uiStyles.between,
        {
          minHeight: 64,
          paddingVertical: 12,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        },
      ]}
    >
      <View style={uiStyles.flex}>
        <BodyText>{displayDate(value.effectiveOn, appProfile.locale)}</BodyText>
        {value.note ? <BodyText muted>{value.note}</BodyText> : null}
      </View>
      <Text
        style={{
          color: colors.text,
          fontWeight: "600",
          fontSize: 16,
          fontVariant: ["tabular-nums"],
          flexShrink: 1,
        }}
      >
        {money(value.valueMinor)}
      </Text>
    </Pressable>
  );
  const details = (
    <View style={{ gap: 16 }}>
      {!id ? (
        <Controller
          control={control}
          name="kind"
          render={({ field }) => (
            <ChoiceChips<NetWorthKind>
              value={field.value}
              onChange={field.onChange}
              options={[
                { value: "asset", label: "Asset" },
                { value: "liability", label: "Liability" },
              ]}
            />
          )}
        />
      ) : null}
      <Controller
        control={control}
        name="name"
        render={({ field }) => (
          <Field
            label="Name"
            placeholder="Savings, home, mortgage…"
            value={field.value}
            onChangeText={field.onChange}
            error={errors.name?.message}
          />
        )}
      />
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
              label: category.icon + " " + category.name,
              color: category.color,
            }))}
          />
        )}
      />
      <AppButton
        label="Manage categories"
        variant="ghost"
        onPress={() =>
          router.push({
            pathname: "/category-manager",
            params: { domain: "net-worth", kind },
          })
        }
      />
      {!id ? (
        <>
          <Controller
            control={control}
            name="initialValue"
            render={({ field }) => (
              <Field
                amount
                label="Initial value"
                keyboardType="decimal-pad"
                placeholder="0.00"
                value={field.value}
                onChangeText={field.onChange}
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
                locale={appProfile.locale}
              />
            )}
          />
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
        </>
      ) : null}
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
      {pageError ? <BodyText>{pageError}</BodyText> : null}
      <AppButton
        label={isSubmitting ? "Saving…" : id ? "Save details" : "Add item"}
        onPress={submit}
        disabled={isSubmitting}
      />
    </View>
  );
  return (
    <Screen safeTop={false}>
      {id && item.data ? (
        <>
          <View style={{ gap: 8 }}>
            <SectionTitle>{item.data.name}</SectionTitle>
            <BodyText muted>
              {item.data.kind === "asset" ? "Asset" : "Liability"} ·{" "}
              {item.data.categoryName}
            </BodyText>
            <Text
              style={{
                fontSize: 36,
                fontWeight: "600",
                color: colors.text,
                fontVariant: ["tabular-nums"],
                letterSpacing: -1,
              }}
            >
              {money(item.data.currentValueMinor)}
            </Text>
            {values.data?.[0] ? (
              <BodyText muted>
                Last recorded{" "}
                {displayDate(values.data[0].effectiveOn, appProfile.locale)}
              </BodyText>
            ) : (
              <BodyText muted>No recorded value</BodyText>
            )}
          </View>
          {item.data.status === "archived" ? (
            <Card>
              <BodyText>
                Archived · Values will not contribute to active net worth until
                you restore this item.
              </BodyText>
            </Card>
          ) : null}
          <AppButton
            label="Record new value"
            onPress={() =>
              router.push({
                pathname: "/net-worth-value",
                params: { itemId: id },
              })
            }
          />
          <SectionTitle>Value history</SectionTitle>
          <Card>
            {values.data?.length ? (
              values.data.slice(0, 5).map(valueRow)
            ) : (
              <BodyText muted>No recorded values.</BodyText>
            )}
            {(values.data?.length ?? 0) > 5 ? (
              <AppButton
                label={"View all history · " + values.data!.length}
                variant="ghost"
                onPress={() => setShowHistory(true)}
              />
            ) : null}
          </Card>
          <Sheet
            title="Value history"
            visible={showHistory}
            onClose={() => setShowHistory(false)}
          >
            <FlatList
              data={values.data ?? []}
              keyExtractor={(value) => value.id}
              renderItem={({ item: value }) => valueRow(value)}
            />
          </Sheet>
          <Card>
            <Disclosure title="Item details" hint="Name, category and note">
              {details}
            </Disclosure>
          </Card>
          <Card>
            <Disclosure title="Manage item">
              <AppButton
                label={
                  item.data.status === "active"
                    ? "Archive item"
                    : "Restore item"
                }
                variant="secondary"
                onPress={() => {
                  void toggleArchived().catch((reason: unknown) =>
                    setPageError(
                      reason instanceof Error
                        ? reason.message
                        : "Could not update item.",
                    ),
                  );
                }}
              />
              <AppButton
                label="Permanently delete item"
                variant="danger"
                onPress={confirmDelete}
              />
              {pageError ? <BodyText>{pageError}</BodyText> : null}
            </Disclosure>
          </Card>
        </>
      ) : (
        <>
          <SectionTitle>New asset or liability</SectionTitle>
          <Card>{details}</Card>
        </>
      )}
    </Screen>
  );
}
