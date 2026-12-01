import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sportshub/core/api/api_exception.dart';
import 'package:sportshub/core/api/paged.dart';
import 'package:sportshub/shared/widgets/widgets.dart';

import 'helpers.dart';

void main() {
  group('AsyncButton', () {
    testWidgets('ignores taps while busy and shows a spinner', (tester) async {
      var calls = 0;
      final done = Completer<void>();
      await tester.pumpWidget(
        wrap(
          Center(
            child: AsyncButton(
              label: 'Submit',
              onPressed: () {
                calls++;
                return done.future;
              },
            ),
          ),
        ),
      );
      await tester.tap(find.text('Submit'));
      await tester.pump();
      await tester.tap(find.text('Submit'), warnIfMissed: false);
      await tester.tap(find.text('Submit'), warnIfMissed: false);
      await tester.pump();
      expect(calls, 1);
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      done.complete();
      await tester.pumpAndSettle();
      expect(find.byType(CircularProgressIndicator), findsNothing);
    });

    testWidgets('shows the success message', (tester) async {
      await tester.pumpWidget(
        wrap(
          Center(
            child: AsyncButton(label: 'Save', successMessage: 'Saved', onPressed: () async {}),
          ),
        ),
      );
      await tester.tap(find.text('Save'));
      await tester.pumpAndSettle();
      expect(find.text('Saved'), findsOneWidget);
    });

    testWidgets('shows the backend error message and re-enables', (tester) async {
      var calls = 0;
      await tester.pumpWidget(
        wrap(
          Center(
            child: AsyncButton(
              label: 'Book',
              onPressed: () async {
                calls++;
                throw const ApiException(code: 'SLOT_TAKEN', message: 'That slot is already booked');
              },
            ),
          ),
        ),
      );
      await tester.tap(find.text('Book'));
      await tester.pumpAndSettle();
      expect(find.text('That slot is already booked'), findsOneWidget);
      await tester.tap(find.text('Book'));
      await tester.pumpAndSettle();
      expect(calls, 2);
    });

    testWidgets('null action disables the button', (tester) async {
      await tester.pumpWidget(wrap(const Center(child: AsyncButton(label: 'Go', onPressed: null))));
      final b = tester.widget<FilledButton>(find.byType(FilledButton));
      expect(b.onPressed, isNull);
    });
  });

  testWidgets('confirmAction returns true only on confirm', (tester) async {
    bool? result;
    await tester.pumpWidget(
      wrap(
        Builder(
          builder: (context) => Center(
            child: TextButton(
              onPressed: () async =>
                  result = await confirmAction(context, title: 'Delete?', message: 'Sure?', confirmLabel: 'Delete'),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(result, isFalse);

    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Delete'));
    await tester.pumpAndSettle();
    expect(result, isTrue);
  });

  testWidgets('confirmAction stacks its buttons instead of breaking a long label', (tester) async {
    // The test font draws every glyph a full em wide, so a wider screen stands in for a phone.
    setScreen(tester, const Size(600, 900));
    await tester.pumpWidget(
      wrap(
        Builder(
          builder: (context) => Center(
            child: TextButton(
              onPressed: () =>
                  confirmAction(context, title: 'Close?', message: 'Sure?', confirmLabel: 'Close registration'),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    final confirm = tester.getRect(find.widgetWithText(FilledButton, 'Close registration'));
    final cancel = tester.getRect(find.widgetWithText(OutlinedButton, 'Cancel'));
    expect(confirm.bottom, lessThanOrEqualTo(cancel.top)); // stacked: confirm above cancel
    // One line of text: the label is not wrapped.
    expect(tester.getSize(find.text('Close registration')).height, lessThan(30));
  });

  testWidgets('a plain tag is not announced as a status', (tester) async {
    await tester.pumpWidget(
      wrap(
        const Row(
          children: [
            StatusChip(null, label: 'Cricket'),
            StatusChip('OPEN'),
          ],
        ),
      ),
    );
    expect(find.bySemanticsLabel('Cricket'), findsOneWidget);
    expect(find.bySemanticsLabel('Status: Open'), findsOneWidget);
  });

  testWidgets('QuantityStepper stays within bounds', (tester) async {
    var value = 1;
    await tester.pumpWidget(
      wrap(
        StatefulBuilder(
          builder: (context, set) => QuantityStepper(value: value, max: 2, onChanged: (v) => set(() => value = v)),
        ),
      ),
    );
    await tester.tap(find.byTooltip('Decrease'));
    expect(value, 1);
    await tester.tap(find.byTooltip('Increase'));
    await tester.pump();
    await tester.tap(find.byTooltip('Increase'));
    await tester.pump();
    expect(value, 2);
  });

  testWidgets('StockBar describes its numbers to screen readers', (tester) async {
    await tester.pumpWidget(wrap(const StockBar(available: 9, issued: 4, maintenance: 2)));
    expect(find.bySemanticsLabel('9 available, 4 issued, 2 in maintenance, of 15'), findsOneWidget);
  });

  testWidgets('StatCard counts up to its value', (tester) async {
    await tester.pumpWidget(wrap(const StatCard(label: 'Open requests', value: 42, icon: Icons.assignment)));
    await tester.pumpAndSettle();
    expect(find.text('42'), findsOneWidget);
    expect(find.bySemanticsLabel('Open requests: 42'), findsOneWidget);
  });

  testWidgets('ErrorState distinguishes network errors', (tester) async {
    await tester.pumpWidget(
      wrap(
        const ErrorState(
          error: ApiException(code: ApiException.network, message: ''),
        ),
      ),
    );
    expect(find.text("You're offline"), findsOneWidget);
  });

  group('Paged', () {
    test('parses data and meta', () {
      final p = Paged.fromJson<int>({
        'success': true,
        'data': [
          {'id': 1},
          {'id': 2},
        ],
        'meta': {'page': 1, 'limit': 2, 'total': 5, 'pages': 3},
      }, (m) => m['id'] as int);
      expect(p.items, [1, 2]);
      expect(p.hasMore, isTrue);
      expect(p.total, 5);
    });

    testWidgets('PagedListView loads more pages on scroll', (tester) async {
      final requested = <int>[];
      await tester.pumpWidget(
        wrap(
          PagedListView<int>(
            fetch: (page) async {
              requested.add(page);
              return Paged(items: List.generate(10, (i) => (page - 1) * 10 + i), page: page, pages: 2, total: 20);
            },
            empty: const Text('empty'),
            itemBuilder: (_, n) => SizedBox(height: 80, child: Text('row $n')),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('row 0'), findsOneWidget);
      await tester.drag(find.byType(ListView), const Offset(0, -1200));
      await tester.pumpAndSettle();
      expect(requested, [1, 2]);
    });

    testWidgets('PagedListView shows the empty state', (tester) async {
      await tester.pumpWidget(
        wrap(
          PagedListView<int>(
            fetch: (page) async => const Paged(items: [], page: 1, pages: 0, total: 0),
            empty: const Text('empty'),
            itemBuilder: (_, n) => Text('$n'),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('empty'), findsOneWidget);
    });
  });

  test('validators match backend rules', () {
    expect(Validators.email('a@thapar.edu'), isNull);
    expect(Validators.email('nope'), isNotNull);
    expect(Validators.newPassword('abcdefg1'), isNull);
    expect(Validators.newPassword('abcdefgh'), isNotNull);
    expect(Validators.newPassword('12345678'), isNotNull);
    expect(Validators.newPassword('a1'), isNotNull);
    expect(Validators.required('  '), isNotNull);
  });

  test('ApiException finds field messages', () {
    const e = ApiException(
      code: 'VALIDATION_ERROR',
      message: 'Invalid',
      details: [FieldError('body.email', 'Bad email')],
    );
    expect(e.fieldMessage('email'), 'Bad email');
    expect(describeError(e), 'Bad email');
    expect(describeError(StateError('x')), contains('Something went wrong'));
  });

  test('chart axes use round steps', () {
    expect(niceAxis(18), (step: 5.0, top: 20.0));
    expect(niceAxis(20), (step: 5.0, top: 25.0));
    expect(niceAxis(412), (step: 200.0, top: 600.0));
    expect(niceAxis(3), (step: 1.0, top: 4.0));
    expect(niceAxis(0), (step: 1.0, top: 4.0));
  });
}
