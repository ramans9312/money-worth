package com.example.moneyworth;

import static org.junit.Assert.*;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.WritableMap;
import com.reactnativeandroidwidget.RNWidget;
import com.reactnativeandroidwidget.builder.WidgetFactory;
import com.reactnativeandroidwidget.builder.WidgetWithViews;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public class WidgetSizingTest {
  private Object convert(Object value) throws Exception {
    if (value == JSONObject.NULL) return null;
    if (value instanceof JSONObject) {
      JSONObject json = (JSONObject) value;
      Map<String,Object> map = new HashMap<>();
      Iterator<String> keys = json.keys();
      while (keys.hasNext()) { String key = keys.next(); map.put(key, convert(json.get(key))); }
      return map;
    }
    if (value instanceof JSONArray) {
      ArrayList<Object> list = new ArrayList<>();
      JSONArray array = (JSONArray) value;
      for (int i=0; i<array.length(); i++) list.add(convert(array.get(i)));
      return list;
    }
    return value;
  }

  private void collectRowPositions(View root, View view, java.util.List<Integer> positions) {
    if (view instanceof TextView) {
      String text = ((TextView)view).getText().toString();
      if (text.equals("Month") || text.equals("Today")) {
        android.graphics.Rect bounds = new android.graphics.Rect();
        view.getDrawingRect(bounds);
        ((ViewGroup)root).offsetDescendantRectToMyCoords(view, bounds);
        positions.add(bounds.top);
        assertTrue("Legible labels", ((TextView)view).getTextSize() / view.getResources().getDisplayMetrics().scaledDensity >= 9);
      }
    }
    if (view instanceof ViewGroup) {
      ViewGroup group = (ViewGroup)view;
      for (int i=0; i<group.getChildCount(); i++) collectRowPositions(root, group.getChildAt(i), positions);
    }
  }

  private void checkTextBounds(View root, View view) {
    if (view instanceof TextView && ((TextView)view).getText().length() > 0) {
      android.graphics.Rect bounds = new android.graphics.Rect();
      view.getDrawingRect(bounds);
      ((ViewGroup)root).offsetDescendantRectToMyCoords(view, bounds);
      assertTrue("Text below canvas: " + ((TextView)view).getText() + " " + bounds, bounds.bottom <= root.getMeasuredHeight());
      assertTrue("Text wider than canvas: " + ((TextView)view).getText() + " " + bounds, bounds.right <= root.getMeasuredWidth());
      assertTrue("Text left of canvas: " + ((TextView)view).getText() + " " + bounds, bounds.left >= 0);
    }
    if (view instanceof ViewGroup) {
      ViewGroup group = (ViewGroup)view;
      for (int i=0; i<group.getChildCount(); i++) checkTextBounds(root, group.getChildAt(i));
    }
  }

  @Test public void rendersShortAndOversizedSlots() throws Exception {
    Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
    Context test = InstrumentationRegistry.getInstrumentation().getContext();
    ReactApplicationContext react = new com.facebook.react.runtime.BridgelessReactContext(target,
      (com.facebook.react.runtime.ReactHostImpl)((com.facebook.react.ReactApplication)target.getApplicationContext()).getReactHost());
    com.facebook.react.uimanager.DisplayMetricsHolder.initDisplayMetrics(target);
    for (int height: new int[]{40, 50, 64, 80, 180}) for (String theme: new String[]{"light", "dark"}) {
      String name = "widget-" + height + "-" + theme;
      String json = new String(test.getAssets().open(name + ".json").readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
      WritableMap tree = Arguments.makeNativeMap((Map<String,Object>)convert(new JSONObject(json)));
      AtomicReference<Throwable> failure = new AtomicReference<>();
      InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
        try {
          WidgetWithViews widget = WidgetFactory.buildWidgetFromRoot(react, tree, 250, height);
          View root = widget.getRootView();

          assertTrue(widget.getRootAccessibilityLabel().contains("daily goal"));
          Bitmap bitmap = Bitmap.createBitmap(root.getMeasuredWidth(), root.getMeasuredHeight(), Bitmap.Config.ARGB_8888);
          root.draw(new Canvas(bitmap));
          try (FileOutputStream out = new FileOutputStream(new File(target.getCacheDir(), name + ".png"))) {
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, out);
          }
                    checkTextBounds(root, root);
          float density = target.getResources().getDisplayMetrics().density;
          int first = bitmap.getHeight(), last = -1;
          for (int y = 0; y < bitmap.getHeight(); y++) {
            if (android.graphics.Color.alpha(bitmap.getPixel(bitmap.getWidth()/2, y)) > 0) {
              first = Math.min(first, y); last = y;
            }
          }
          assertTrue("Card must be painted", last >= first);
          assertTrue("Card remains compact in tall slots", last-first+1 <= Math.ceil(80*density));
          java.util.List<Integer> rows = new ArrayList<>();
          collectRowPositions(root, root, rows);
          assertEquals("Both budget rows visible", 2, rows.size());
          assertTrue("Rows must not stretch apart", rows.get(1)-rows.get(0) <= Math.ceil(40*density));
          assertTrue("Rows must not overlap", rows.get(1)-rows.get(0) >= Math.floor(16*density));
        } catch (Throwable error) { failure.set(error); }
      });
      if (failure.get() != null) throw new AssertionError(failure.get());
    }
    boolean registered = false;
    for (AppWidgetProviderInfo info: AppWidgetManager.getInstance(target).getInstalledProviders()) {
      if (info.provider.getPackageName().equals(target.getPackageName()) && info.provider.getClassName().endsWith("DiscretionaryBudget")) {
        registered = true;
        assertEquals(4, info.targetCellWidth);
        assertEquals(1, info.targetCellHeight);
        assertEquals(1800000, info.updatePeriodMillis);
        int oneRowHeight = Math.round(40 * target.getResources().getDisplayMetrics().density);
        assertEquals(oneRowHeight, info.minHeight);
        assertEquals(oneRowHeight, info.maxResizeHeight);
      }
    }
    assertTrue("Widget registered in Android picker", registered);
  }
}

