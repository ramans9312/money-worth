import { openDatabaseAsync } from "expo-sqlite";
import {
  getWidgetInfo,
  requestWidgetUpdateById,
  type WidgetInfo,
  type WidgetTaskHandlerProps,
} from "react-native-android-widget";
import { DATABASE_NAME } from "@/db/database";
import { DiscretionaryWidget } from "./discretionary-widget";
import {
  DISCRETIONARY_WIDGET_NAME,
  getDiscretionaryWidgetData,
  type DiscretionaryWidgetData,
} from "./widget-data";

async function loadWidgetData() {
  // Never close the foreground app's connection or run migrations in a task.
  const db = await openDatabaseAsync(DATABASE_NAME, { useNewConnection: true });
  try {
    let data: DiscretionaryWidgetData | null = null;
    await db.withTransactionAsync(async () => {
      data = await getDiscretionaryWidgetData(db);
    });
    return data;
  } finally {
    await db.closeAsync();
  }
}

function representation(
  data: DiscretionaryWidgetData | null,
  info: WidgetInfo,
  unavailable = false,
) {
  const widget = (dark: boolean) => (
    <DiscretionaryWidget
      data={data}
      dark={dark}
      width={info.width}
      height={info.height}
      unavailable={unavailable}
    />
  );
  return {
    light: widget(data?.theme === "dark"),
    dark: widget(data?.theme !== "light"),
  };
}

export async function discretionaryWidgetTaskHandler(
  props: WidgetTaskHandlerProps,
) {
  if (
    props.widgetInfo.widgetName !== DISCRETIONARY_WIDGET_NAME ||
    props.widgetAction === "WIDGET_DELETED"
  )
    return;
  let data: DiscretionaryWidgetData | null = null;
  let unavailable = false;
  try {
    data = await loadWidgetData();
  } catch {
    // A fresh install or database upgrade may need the foreground app first.
    unavailable = true;
  }
  props.renderWidget(representation(data, props.widgetInfo, unavailable));
}

export async function refreshDiscretionaryWidgets() {
  const widgets = await getWidgetInfo(DISCRETIONARY_WIDGET_NAME);
  if (!widgets.length) return;
  const data = await loadWidgetData();
  // Await each draw; requestWidgetUpdate's async forEach does not await renders.
  for (const info of widgets) {
    await requestWidgetUpdateById({
      widgetName: DISCRETIONARY_WIDGET_NAME,
      widgetId: info.widgetId,
      renderWidget: () => representation(data, info),
    });
  }
}
