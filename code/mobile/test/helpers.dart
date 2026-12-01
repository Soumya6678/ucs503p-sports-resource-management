import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sportshub/core/theme/app_theme.dart';

/// Wraps [child] in the app theme (without network fonts) and a Scaffold.
Widget wrap(Widget child, {double textScale = 1}) {
  AppTheme.useBrandFonts = false;
  return ProviderScope(
    child: MaterialApp(
      theme: AppTheme.light(),
      home: MediaQuery.withClampedTextScaling(
        minScaleFactor: textScale,
        maxScaleFactor: textScale,
        child: Scaffold(body: child),
      ),
    ),
  );
}

/// Sets the logical screen size for a test.
void setScreen(WidgetTester tester, Size size) {
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = size;
  addTearDown(tester.view.reset);
}
