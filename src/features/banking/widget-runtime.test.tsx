import { openDatabaseAsync } from "expo-sqlite";
import {
  getWidgetInfo,
  requestWidgetUpdateById,
} from "react-native-android-widget";
import { buildWidgetTree } from "react-native-android-widget/src/api/build-widget-tree";
import { calculateDiscretionaryPlan } from "./discretionary-plan";
import { DiscretionaryWidget } from "./discretionary-widget";
import {
  DISCRETIONARY_WIDGET_NAME,
  getDiscretionaryWidgetData,
  discretionaryWidgetModel,
  type DiscretionaryWidgetData,
} from "./widget-data";
import {
  discretionaryWidgetTaskHandler,
  refreshDiscretionaryWidgets,
} from "./widget-runtime";

jest.mock("expo-sqlite", () => ({ openDatabaseAsync: jest.fn() }));
jest.mock("./widget-data", () => ({
  ...jest.requireActual("./widget-data"),
  getDiscretionaryWidgetData: jest.fn(),
}));
jest.mock("react-native-android-widget/src/NativeAndroidWidget", () => ({
  __esModule: true,
  default: {},
}));
jest.mock("react-native-android-widget", () => ({
  ...jest.requireActual("react-native-android-widget"),
  getWidgetInfo: jest.fn(),
  requestWidgetUpdateById: jest.fn(),
}));

const info = {
  widgetName: DISCRETIONARY_WIDGET_NAME,
  widgetId: 7,
  width: 300,
  height: 80,
  screenInfo: {
    screenHeightDp: 800,
    screenWidthDp: 400,
    density: 2,
    densityDpi: 320,
  },
};
function fixtureData(): DiscretionaryWidgetData {
  return {
    today: "2026-06-11",
    month: "2026-06",
    checkedAt: "2026-06-11T03:00:00Z",
    theme: "system",
    profile: {
      id: "profile",
      baseCurrency: "AUD",
      locale: "en-AU",
      createdAt: "",
      updatedAt: "",
      deletedAt: null,
      version: 1,
      modifiedByDeviceId: "test",
    },
    summary: {
      monthEndsOn: "2026-06-30",
      spentMinor: 84800,
      budgetMinor: 90000,
      unreviewedCount: 2,
      unreviewedMinor: 1000,
      attentionCount: 0,
      daily: calculateDiscretionaryPlan({
        month: "2026-06",
        today: "2026-06-11",
        budgetMinor: 90000,
        spentMinor: 84800,
        spentBeforeTodayMinor: 84000,
        spentTodayMinor: 800,
      }),
    },
    completeness: {
      trackedAccounts: 1,
      incompleteAccounts: 0,
      incompleteImports: 0,
      oldestSuccess: "2026-06-11T01:00:00Z",
      pendingCount: 1,
      futureMonth: false,
    },
  };
}

describe("Android discretionary widget", () => {
  beforeEach(() => jest.clearAllMocks());

  it("builds real native widget trees without hooks or fragments for both themes", () => {
    for (const dark of [false, true]) {
      const tree = buildWidgetTree(
        <DiscretionaryWidget data={fixtureData()} dark={dark} width={250} />,
      );
      const rendered = JSON.stringify(tree);
      expect(rendered).toContain("$8.00 / $10.00");
      expect(rendered).toContain("$848.00 / $900.00");
      expect(rendered).not.toContain("Projected overspend");
      expect(rendered).not.toContain("Pace balance");
      expect(rendered).not.toContain("Left today");
      expect(rendered).toContain(
        "2 to review · 1 pending; reviewed discretionary amounts included",
      );
      expect(rendered).toContain("Bank data:");
      expect(rendered).toContain("moneyworth:///month?fromWidget=1");
      const fixtureDirectory = process.env.MONEYWORTH_WIDGET_FIXTURE_DIR;
      if (fixtureDirectory) {
        // Optional fixtures for exercising the Android renderer on an emulator.
        const fs = jest.requireActual("node:fs");
        const path = jest.requireActual("node:path");
        fs.mkdirSync(fixtureDirectory, { recursive: true });
        fs.writeFileSync(
          path.join(fixtureDirectory, `widget-${dark ? "dark" : "light"}.json`),
          JSON.stringify(tree),
        );
      }
    }
    expect(() =>
      buildWidgetTree(
        <DiscretionaryWidget data={null} dark={false} width={300} />,
      ),
    ).not.toThrow();
  });

  it("uses the catch-up goal for today's bar and clamps refunds and overspending", () => {
    const data = fixtureData();
    expect(discretionaryWidgetModel(data).dailyProgress).toBe(0.8);
    for (const [spent, goal, expected] of [
      [1200, 1000, 1],
      [-100, 1000, 0],
      [100, 0, 1],
      [0, 0, 0],
    ]) {
      data.summary.daily = {
        ...data.summary.daily!,
        spentTodayMinor: spent,
        dailyGoalMinor: goal,
        leftTodayMinor: goal - spent,
      };
      const model = discretionaryWidgetModel(data);
      expect(model.dailyProgress).toBe(expected);
      expect(model.todayOver).toBe(spent > goal);
      expect(Number.isFinite(model.dailyProgress)).toBe(true);
    }
  });

  it.each([40, 50, 64, 80, 180])(
    "uses the launcher's %idp height on resize and exports native sizing fixtures",
    async (height) => {
      const db = {
        closeAsync: jest.fn(),
        withTransactionAsync: async (task: () => Promise<void>) => task(),
      };
      jest.mocked(openDatabaseAsync).mockResolvedValue(db as never);
      jest.mocked(getDiscretionaryWidgetData).mockResolvedValue(fixtureData());
      const renderWidget = jest.fn();
      await discretionaryWidgetTaskHandler({
        widgetInfo: { ...info, width: 250, height },
        widgetAction: "WIDGET_RESIZED",
        renderWidget,
      });
      for (const theme of ["light", "dark"] as const) {
        const element = renderWidget.mock.calls[0][0][theme];
        expect(element.props.height).toBe(height);
        const tree = buildWidgetTree(element);
        const fixtureDirectory = process.env.MONEYWORTH_WIDGET_FIXTURE_DIR;
        if (fixtureDirectory) {
          const fs = jest.requireActual("node:fs");
          const path = jest.requireActual("node:path");
          fs.mkdirSync(fixtureDirectory, { recursive: true });
          fs.writeFileSync(
            path.join(fixtureDirectory, `widget-${height}-${theme}.json`),
            JSON.stringify(tree),
          );
        }
      }
    },
  );

  it("shows a budget prompt with an empty daily bar when no budget exists", () => {
    const data = fixtureData();
    data.summary.daily = null;
    data.summary.budgetMinor = null;
    expect(discretionaryWidgetModel(data)).toMatchObject({
      today: "Set budget",
      dailyProgress: 0,
      progress: 0,
    });
  });

  it("reloads data in an independent connection for scheduled updates and closes it", async () => {
    const closeAsync = jest.fn();
    const db = {
      closeAsync,
      withTransactionAsync: async (task: () => Promise<void>) => task(),
    };
    jest.mocked(openDatabaseAsync).mockResolvedValue(db as never);
    jest.mocked(getDiscretionaryWidgetData).mockResolvedValue(fixtureData());
    const renderWidget = jest.fn();
    await discretionaryWidgetTaskHandler({
      widgetInfo: info,
      widgetAction: "WIDGET_UPDATE",
      renderWidget,
    });
    expect(openDatabaseAsync).toHaveBeenCalledWith("moneyworth.db", {
      useNewConnection: true,
    });
    expect(getDiscretionaryWidgetData).toHaveBeenCalledWith(db);
    expect(closeAsync).toHaveBeenCalledTimes(1);
    const representation = renderWidget.mock.calls[0][0];
    expect(buildWidgetTree(representation.light)).toBeDefined();
    expect(buildWidgetTree(representation.dark)).toBeDefined();
  });

  it("renders a recoverable state after a failed database read and closes the connection", async () => {
    const closeAsync = jest.fn();
    const db = {
      closeAsync,
      withTransactionAsync: async (task: () => Promise<void>) => task(),
    };
    jest.mocked(openDatabaseAsync).mockResolvedValue(db as never);
    jest
      .mocked(getDiscretionaryWidgetData)
      .mockRejectedValue(new Error("Database upgrading"));
    const renderWidget = jest.fn();
    await discretionaryWidgetTaskHandler({
      widgetInfo: info,
      widgetAction: "WIDGET_ADDED",
      renderWidget,
    });
    expect(
      JSON.stringify(buildWidgetTree(renderWidget.mock.calls[0][0].light)),
    ).toContain("Open MoneyWorth to refresh your budget");
    expect(closeAsync).toHaveBeenCalledTimes(1);
  });

  it("does no database work for deleted widgets or when none are placed", async () => {
    await discretionaryWidgetTaskHandler({
      widgetInfo: info,
      widgetAction: "WIDGET_DELETED",
      renderWidget: jest.fn(),
    });
    jest.mocked(getWidgetInfo).mockResolvedValue([]);
    await refreshDiscretionaryWidgets();
    expect(openDatabaseAsync).not.toHaveBeenCalled();
  });

  it("updates every placed instance from the same snapshot after foreground changes", async () => {
    const db = {
      closeAsync: jest.fn(),
      withTransactionAsync: async (task: () => Promise<void>) => task(),
    };
    jest.mocked(openDatabaseAsync).mockResolvedValue(db as never);
    jest.mocked(getDiscretionaryWidgetData).mockResolvedValue(fixtureData());
    jest
      .mocked(getWidgetInfo)
      .mockResolvedValue([info, { ...info, widgetId: 8, width: 360 }]);
    await refreshDiscretionaryWidgets();
    expect(getDiscretionaryWidgetData).toHaveBeenCalledTimes(1);
    expect(requestWidgetUpdateById).toHaveBeenCalledTimes(2);
    expect(
      jest
        .mocked(requestWidgetUpdateById)
        .mock.calls.map(([args]) => args.widgetId),
    ).toEqual([7, 8]);
    const args = jest.mocked(requestWidgetUpdateById).mock.calls[1][0];
    const rendered = await args.renderWidget(info);
    expect("light" in rendered).toBe(true);
  });
});
