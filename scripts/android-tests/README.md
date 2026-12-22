# Widget sizing regression check

`WidgetSizingTest.java` exercises the actual Android widget renderer in both themes at 250 dp wide and 40, 50, 64, 80 and 180 dp high. It checks text bounds, row separation, label readability, the visible card's maximum height and the installed provider's 4 × 1 sizing metadata. It saves each rendered PNG in the test app's cache directory.

Use an emulator and an isolated application ID, such as `com.example.moneyworth.widgetqa`, to protect existing app data. This test needs no Metro server or bank connection.

1. Run `npx expo prebuild --platform android --no-install --no-clean`.
2. Set `MONEYWORTH_WIDGET_FIXTURE_DIR` to `android/app/src/androidTest/assets` and run `npx jest src/features/banking/widget-runtime.test.tsx --runInBand`. Unset the environment variable afterwards.
3. Copy the Java file into `android/app/src/androidTest/java/com/example/moneyworth/`.
4. Temporarily configure the generated `android/app/build.gradle`: add `testInstrumentationRunner 'androidx.test.runner.AndroidJUnitRunner'` to `defaultConfig`, `applicationIdSuffix '.widgetqa'` to the debug build type, and `androidTestImplementation 'androidx.test.ext:junit:1.2.1'` plus `androidTestImplementation 'androidx.test:runner:1.6.2'` to dependencies.
5. Build `:app:assembleDebug :app:assembleDebugAndroidTest` with Gradle, selecting the emulator's architecture. Install both resulting APKs on the emulator.
6. Run `adb shell am instrument -w -e class com.example.moneyworth.WidgetSizingTest com.example.moneyworth.widgetqa.test/androidx.test.runner.AndroidJUnitRunner`.
7. Inspect the rendered images, including the shortest and tallest cases. Restore the original Gradle file, remove the temporary Android test sources/assets and uninstall the two QA packages when finished.

The harness checks native layout; placing and resizing on a particular phone's launcher still needs device acceptance.
