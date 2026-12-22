import { useState } from "react";
import { Keyboard, Pressable, Text, View } from "react-native";
import {
  DatePickerDialog,
  Host,
  TimePickerDialog,
} from "@expo/ui/jetpack-compose";
import {
  dateAtNoon,
  dateFromCalendarSelection,
  displayDate,
  isValidLocalDate,
  localDate,
  localTime,
} from "./dates";
import { Icon } from "./icons";
import { useAppTheme } from "./theme";
import { AppButton, BodyText, uiStyles } from "./ui";

export function DateField({
  label = "Date",
  value,
  onChange,
  error,
  optional = false,
  locale,
}: {
  label?: string;
  value: string;
  onChange: (date: string) => void;
  error?: string;
  optional?: boolean;
  locale?: string;
}) {
  const [open, setOpen] = useState(false);
  const { colors, isDark } = useAppTheme();
  return (
    <View style={{ gap: 8 }}>
      <BodyText>{label}</BodyText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value ? displayDate(value, locale) : "Not set"}. Open calendar`}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
        style={[
          uiStyles.between,
          {
            minHeight: 56,
            borderWidth: 1,
            borderRadius: 14,
            borderColor: error ? colors.danger : colors.border,
            backgroundColor: colors.surface,
            paddingHorizontal: 14,
            paddingVertical: 12,
          },
        ]}
      >
        <Text
          style={{ color: value ? colors.text : colors.muted, fontSize: 16 }}
        >
          {value ? displayDate(value, locale) : "Choose a date"}
        </Text>
        <Icon name="calendar" color={colors.primary} />
      </Pressable>
      {optional && value ? (
        <AppButton
          label="Clear date"
          variant="ghost"
          onPress={() => onChange("")}
        />
      ) : null}
      {error ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>
          {error}
        </Text>
      ) : null}
      {open ? (
        <Host
          colorScheme={isDark ? "dark" : "light"}
          seedColor={colors.primary}
          style={{ position: "absolute", width: 1, height: 1 }}
        >
          <DatePickerDialog
            initialDate={dateAtNoon(
              isValidLocalDate(value) ? value : localDate(),
            ).toISOString()}
            variant="picker"
            showVariantToggle={false}
            confirmButtonLabel="Set date"
            dismissButtonLabel="Cancel"
            onDismissRequest={() => setOpen(false)}
            onDateSelected={(date) => {
              if (Number.isFinite(date.getTime()))
                onChange(dateFromCalendarSelection(date));
              setOpen(false);
            }}
          />
        </Host>
      ) : null}
    </View>
  );
}

export function TimeField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (time: string) => void;
  error?: string;
}) {
  const [open, setOpen] = useState(false);
  const { colors, isDark } = useAppTheme();
  const initial = dateAtNoon(localDate());
  const [hour, minute] = value.split(":").map(Number);
  initial.setHours(hour || 0, minute || 0);
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Time: ${value}. Choose time`}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
        style={[
          uiStyles.between,
          {
            minHeight: 56,
            padding: 14,
            borderWidth: 1,
            borderRadius: 14,
            borderColor: colors.border,
          },
        ]}
      >
        <BodyText>Time · {value}</BodyText>
        <Icon name="clock" color={colors.primary} />
      </Pressable>
      {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
      {open ? (
        <Host
          colorScheme={isDark ? "dark" : "light"}
          seedColor={colors.primary}
          style={{ position: "absolute", width: 1, height: 1 }}
        >
          <TimePickerDialog
            initialDate={initial.toISOString()}
            is24Hour
            confirmButtonLabel="Set time"
            dismissButtonLabel="Cancel"
            onDismissRequest={() => setOpen(false)}
            onDateSelected={(date) => {
              onChange(localTime(date));
              setOpen(false);
            }}
          />
        </Host>
      ) : null}
    </View>
  );
}
