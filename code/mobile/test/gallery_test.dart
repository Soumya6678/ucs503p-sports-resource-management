import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sportshub/core/theme/app_theme.dart';
import 'package:sportshub/features/gallery/component_gallery_screen.dart';

import 'helpers.dart';

/// Renders every gallery tab on small and large phones, with large text, and
/// fails on any layout overflow.
void main() {
  const tabs = ['Home', 'Cards', 'Forms', 'Charts', 'States'];
  const screens = {
    'small phone 320x640': Size(320, 640),
    'phone 375x812': Size(375, 812),
    'large phone 430x932': Size(430, 932),
  };

  for (final s in screens.entries) {
    for (final scale in [1.0, 1.3]) {
      testWidgets('gallery has no overflow on ${s.key} at text x$scale', (tester) async {
        AppTheme.useBrandFonts = false;
        setScreen(tester, s.value);
        await tester.pumpWidget(
          MaterialApp(
            theme: AppTheme.light(),
            home: MediaQuery.withClampedTextScaling(
              minScaleFactor: scale,
              maxScaleFactor: scale,
              child: const ComponentGalleryScreen(),
            ),
          ),
        );
        for (final t in tabs) {
          await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text(t)));
          await tester.pump(const Duration(seconds: 2));
          // Scroll through the whole tab so every component gets laid out.
          final visible = find
              .descendant(
                of: find.byType(IndexedStack),
                matching: find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down),
              )
              .hitTestable();
          for (var i = 0; i < 12; i++) {
            await tester.drag(visible.first, const Offset(0, -500), warnIfMissed: false);
            await tester.pump(const Duration(milliseconds: 300));
          }
          expect(tester.takeException(), isNull, reason: 'tab $t');
        }
        await tester.pump(const Duration(seconds: 3));
      });
    }
  }
}
