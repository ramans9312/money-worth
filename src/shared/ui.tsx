import type { PropsWithChildren, ReactNode } from "react";
import { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Keyboard,
  Modal,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  type StyleProp,
  type ViewStyle,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useAppTheme } from "./theme";
import { Icon } from "./icons";

export function Screen({
  children,
  scroll = true,
  safeTop = true,
}: PropsWithChildren<{ scroll?: boolean; safeTop?: boolean }>) {
  const { colors } = useAppTheme();
  const content = scroll ? (
    <ScrollView
      contentContainerStyle={styles.screenContent}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  ) : (
    <View style={{ flex: 1 }}>{children}</View>
  );
  return (
    <SafeAreaView
      edges={safeTop ? undefined : ["left", "right", "bottom"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <KeyboardAvoidingView
        behavior="padding"
        style={{ flex: 1 }}
        keyboardVerticalOffset={safeTop ? 0 : 64}
      >
        {content}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Card({
  children,
  style,
}: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const { colors } = useAppTheme();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.border },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Title({ children }: PropsWithChildren) {
  const { colors } = useAppTheme();
  return <Text style={[styles.title, { color: colors.text }]}>{children}</Text>;
}

export function SectionTitle({ children }: PropsWithChildren) {
  const { colors } = useAppTheme();
  return (
    <Text style={[styles.sectionTitle, { color: colors.text }]}>
      {children}
    </Text>
  );
}

export function BodyText({
  children,
  muted = false,
}: PropsWithChildren<{ muted?: boolean }>) {
  const { colors } = useAppTheme();
  return (
    <Text style={[styles.body, { color: muted ? colors.muted : colors.text }]}>
      {children}
    </Text>
  );
}

export function AppButton({
  label,
  onPress,
  variant = "primary",
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean;
}) {
  const { colors } = useAppTheme();
  const backgroundColor =
    variant === "primary"
      ? colors.primary
      : variant === "danger"
        ? colors.danger
        : variant === "secondary"
          ? colors.elevated
          : "transparent";
  const textColor =
    variant === "primary"
      ? colors.onPrimary
      : variant === "danger"
        ? colors.onDanger
        : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      accessibilityState={{ disabled }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor,
          borderColor: colors.border,
          opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
        },
      ]}
    >
      <Text style={[styles.buttonText, { color: textColor }]}>{label}</Text>
    </Pressable>
  );
}

export function Field({
  label,
  error,
  amount = false,
  style,
  ...props
}: TextInputProps & { label: string; error?: string; amount?: boolean }) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.fieldWrap}>
      <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        style={[
          styles.input,
          {
            backgroundColor: colors.surface,
            borderColor: error ? colors.danger : colors.border,
            color: colors.text,
          },
          amount ? styles.amountInput : null,
          style,
        ]}
        {...props}
      />
      {error ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.error, { color: colors.danger }]}
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}

export function ChoiceChips<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: {
    value: T;
    label: string;
    color?: string;
    labelColor?: string;
    swatchColor?: string;
    accessibilityLabel?: string;
  }[];
  onChange: (value: T) => void;
}) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.chips}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={option.accessibilityLabel}
            accessibilityState={{ selected }}
            key={option.value}
            onPress={() => onChange(option.value)}
            style={[
              styles.chip,
              {
                borderColor: selected
                  ? option.color || colors.primary
                  : colors.border,
                backgroundColor: selected ? colors.primarySoft : colors.surface,
              },
            ]}
          >
            {option.swatchColor ? (
              <View
                style={[
                  styles.chipSwatch,
                  { backgroundColor: option.swatchColor },
                ]}
              />
            ) : (
              <Text
                style={{
                  color: option.labelColor ?? colors.text,
                  fontWeight: selected ? "700" : "500",
                }}
              >
                {option.label}
              </Text>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

export function MultiChoiceChips<T extends string>({
  values,
  options,
  onChange,
  allLabel = "All",
}: {
  values: T[];
  options: { value: T; label: string }[];
  onChange: (values: T[]) => void;
  allLabel?: string;
}) {
  const { colors } = useAppTheme();
  const chip = (
    key: string,
    label: string,
    checked: boolean,
    onPress: () => void,
  ) => (
    <Pressable
      key={key}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      onPress={onPress}
      style={[
        styles.chip,
        {
          borderColor: checked ? colors.primary : colors.border,
          backgroundColor: checked ? colors.primarySoft : colors.surface,
        },
      ]}
    >
      <Text style={{ color: colors.text, fontWeight: checked ? "700" : "500" }}>
        {checked ? "☑ " : "☐ "}
        {label}
      </Text>
    </Pressable>
  );
  return (
    <View style={styles.chips}>
      {chip("all", allLabel, values.length === 0, () => onChange([]))}
      {options.map((option) =>
        chip(option.value, option.label, values.includes(option.value), () =>
          onChange(
            values.includes(option.value)
              ? values.filter((value) => value !== option.value)
              : [...values, option.value],
          ),
        ),
      )}
    </View>
  );
}

export function LoadingState() {
  const { colors } = useAppTheme();
  return (
    <View style={styles.centered}>
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}

type RetryableQuery = {
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
};
export function QueryError({ queries }: { queries: RetryableQuery[] }) {
  const failed = queries.filter((query) => query.isError);
  if (!failed.length) return null;
  return (
    <EmptyState
      title="Couldn't load this view"
      detail="Your saved data is still on this device. Try loading it again."
      action={
        <AppButton
          label="Try again"
          onPress={() =>
            failed.forEach((query) => {
              void query.refetch();
            })
          }
        />
      }
    />
  );
}

export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <View style={uiStyles.between}>
      <View style={uiStyles.flex}>
        <Title>{title}</Title>
        {subtitle ? <BodyText muted>{subtitle}</BodyText> : null}
      </View>
      {action}
    </View>
  );
}

export function Disclosure({
  title,
  children,
  initiallyOpen = false,
  hint,
}: PropsWithChildren<{
  title: string;
  initiallyOpen?: boolean;
  hint?: string;
}>) {
  const [open, setOpen] = useState(initiallyOpen);
  const { colors } = useAppTheme();
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={title}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(!open);
        }}
        style={[uiStyles.between, { minHeight: 52 }]}
      >
        <View style={uiStyles.flex}>
          <Text style={{ fontSize: 16, fontWeight: "600", color: colors.text }}>
            {title}
          </Text>
          {hint ? <BodyText muted>{hint}</BodyText> : null}
        </View>
        <Icon
          name={open ? "chevron-down" : "chevron-right"}
          color={colors.muted}
        />
      </Pressable>
      <View
        style={{ display: open ? "flex" : "none", gap: 16 }}
        accessibilityElementsHidden={!open}
        importantForAccessibility={open ? "auto" : "no-hide-descendants"}
      >
        {children}
      </View>
    </View>
  );
}

export function Sheet({
  title,
  visible,
  onClose,
  children,
}: PropsWithChildren<{
  title: string;
  visible: boolean;
  onClose: () => void;
}>) {
  const { colors } = useAppTheme();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior="padding"
        style={{ flex: 1, justifyContent: "flex-end" }}
      >
        <Pressable
          accessibilityLabel="Close dialog"
          accessibilityRole="button"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        >
          <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)" }} />
        </Pressable>
        <SafeAreaView
          edges={["bottom"]}
          accessibilityViewIsModal
          style={{
            backgroundColor: colors.surface,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            maxHeight: "88%",
            padding: 20,
            gap: 16,
          }}
        >
          <View style={uiStyles.between}>
            <SectionTitle>{title}</SectionTitle>
            <AppButton label="Done" variant="ghost" onPress={onClose} />
          </View>
          {children}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function SelectionField({
  label,
  value,
  onChange,
  options,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string; color?: string }[];
  error?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const { colors } = useAppTheme();
  const selected = options.find((option) => option.value === value);
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${selected?.label ?? "Choose"}`}
        onPress={() => {
          Keyboard.dismiss();
          setSearch("");
          setOpen(true);
        }}
        style={[
          styles.input,
          uiStyles.between,
          {
            borderColor: error ? colors.danger : colors.border,
            backgroundColor: colors.surface,
          },
        ]}
      >
        <View style={uiStyles.flex}>
          <BodyText muted>{label}</BodyText>
          <BodyText>{selected?.label ?? "Choose a category"}</BodyText>
        </View>
        <Icon name="chevron-down" color={colors.muted} />
      </Pressable>
      {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
      <Sheet title={label} visible={open} onClose={() => setOpen(false)}>
        <Field
          label="Search categories"
          value={search}
          onChangeText={setSearch}
          placeholder="Find a category"
        />
        <FlatList
          keyboardShouldPersistTaps="handled"
          data={options.filter((option) =>
            option.label
              .toLocaleLowerCase()
              .includes(search.toLocaleLowerCase()),
          )}
          keyExtractor={(option) => option.value}
          ListEmptyComponent={
            <BodyText muted>No matching categories.</BodyText>
          }
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: item.value === value }}
              onPress={() => {
                onChange(item.value);
                setOpen(false);
              }}
              style={[uiStyles.between, { paddingVertical: 16, minHeight: 52 }]}
            >
              <View style={[uiStyles.row, uiStyles.flex]}>
                {item.color ? (
                  <View
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 5,
                      backgroundColor: item.color,
                    }}
                  />
                ) : null}
                <BodyText>{item.label}</BodyText>
              </View>
              {item.value === value ? (
                <Icon name="check" color={colors.primary} />
              ) : null}
            </Pressable>
          )}
        />
      </Sheet>
    </View>
  );
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
}) {
  const { colors } = useAppTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{
        gap: 4,
        padding: 4,
        backgroundColor: colors.elevated,
        borderRadius: 16,
      }}
    >
      {options.map((option) => (
        <Pressable
          key={option.value}
          accessibilityRole="button"
          accessibilityState={{ selected: option.value === value }}
          onPress={() => onChange(option.value)}
          style={{
            minHeight: 48,
            minWidth: 45,
            paddingHorizontal: 12,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: 12,
            backgroundColor:
              option.value === value ? colors.surface : "transparent",
          }}
        >
          <Text
            style={{
              color: option.value === value ? colors.primary : colors.muted,
              fontWeight: option.value === value ? "700" : "500",
              fontSize: 14,
            }}
          >
            {option.label}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

export function EmptyState({
  title,
  detail,
  action,
}: {
  title: string;
  detail: string;
  action?: ReactNode;
}) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.empty}>
      <Text style={[styles.emptyTitle, { color: colors.text }]}>{title}</Text>
      <Text style={[styles.body, { color: colors.muted, textAlign: "center" }]}>
        {detail}
      </Text>
      {action}
    </View>
  );
}

export const uiStyles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  between: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  gap: { gap: 12 },
  flex: { flex: 1 },
});

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  screenContent: {
    padding: 20,
    paddingBottom: 32,
    gap: 20,
    width: "100%",
    maxWidth: 760,
    alignSelf: "center",
  },
  card: { borderWidth: 1, borderRadius: 20, padding: 18, gap: 16 },
  title: {
    fontSize: 30,
    lineHeight: 36,
    fontWeight: "700",
    letterSpacing: -0.7,
  },
  sectionTitle: { fontSize: 18, lineHeight: 24, fontWeight: "700" },
  body: { fontSize: 15, lineHeight: 22, fontVariant: ["tabular-nums"] },
  button: {
    minHeight: 48,
    borderRadius: 14,
    paddingHorizontal: 18,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    flexShrink: 1,
  },
  buttonText: { fontSize: 15, fontWeight: "700" },
  amountInput: {
    fontSize: 34,
    fontWeight: "600",
    minHeight: 78,
    fontVariant: ["tabular-nums"],
  },
  fieldWrap: { gap: 7 },
  label: { fontSize: 14, fontWeight: "600" },
  input: {
    minHeight: 50,
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 16,
  },
  error: { fontSize: 12 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    minHeight: 48,
    justifyContent: "center",
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 9,
    paddingHorizontal: 13,
  },
  chipSwatch: { width: 16, height: 16, borderRadius: 8 },
  centered: { minHeight: 180, alignItems: "center", justifyContent: "center" },
  empty: {
    minHeight: 100,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    padding: 24,
  },
  emptyTitle: { fontSize: 18, fontWeight: "700" },
});
