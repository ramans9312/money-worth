import { View } from "react-native";
import { BodyText, Field } from "./ui";
import { useAppTheme } from "./theme";

export function DateField({
  label = "Date",
  value,
  onChange,
  error,
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  optional?: boolean;
  locale?: string;
}) {
  const { colors } = useAppTheme();
  return (
    <View style={{ gap: 8 }}>
      <BodyText>{label}</BodyText>
      <input
        aria-label={label}
        type="date"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        style={{
          minHeight: 48,
          padding: 12,
          borderRadius: 12,
          border: `1px solid ${colors.border}`,
          background: colors.surface,
          color: colors.text,
          fontSize: 16,
        }}
      />
      {error ? <BodyText>{error}</BodyText> : null}
    </View>
  );
}

export function TimeField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  return (
    <Field
      label="Time"
      value={value}
      onChangeText={onChange}
      placeholder="HH:MM"
      error={error}
    />
  );
}
