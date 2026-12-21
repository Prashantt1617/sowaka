// The correction sheet asks the times worked from the start, and the hours
// pick Full Day / Half Day until the person picks a day type themselves.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile_app/features/manager/data/manager_models.dart';
import 'package:mobile_app/features/quick_actions/presentation/quick_actions_screen.dart';

void main() {
  final day = DateTime(2026, 12, 17);
  final view = AttendanceDayView(
    date: day,
    kind: AttendanceKind.attention,
    title: 'Missed punch',
    cellLabel: '17',
    record: AttendanceRecord(
      workDate: day,
      punchIn: DateTime(2026, 12, 17, 19, 20),
    ),
    needsCorrection: true,
  );

  Future<List<Object?>> Function() open(
    WidgetTester tester, {
    List<String> outcomes = const ['Full day', 'Leave'],
    bool takesTimes = true,
  }) {
    final sent = <Object?>[];
    final shift = ShiftPolicy(
      name: 'General',
      startTime: '11:00',
      endTime: '20:00',
      correction: CorrectionRules(absentOutcomes: outcomes, backdateDays: 10),
    );
    tester.view.physicalSize = const Size(1179, 2556);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final ready = tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: correctionSheetForTest(
              day: day,
              dayView: view,
              shift: shift,
              takesTimes: takesTimes,
              onSubmit: (type, note, inAt, outAt) async {
                sent.addAll([type, inAt, outAt]);
                return true;
              },
            ),
          ),
        ),
      ),
    );
    return () async {
      await ready;
      await tester.pumpAndSettle();
      return sent;
    };
  }

  Future<void> punchOut(WidgetTester tester, String hour, String minute) async {
    await tester.tap(find.text('—'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Switch to text input mode'));
    await tester.pumpAndSettle();
    final fields = find.descendant(
      of: find.byType(Dialog),
      matching: find.byType(TextField),
    );
    await tester.enterText(fields.at(0), hour);
    await tester.enterText(fields.at(1), minute);
    await tester.tap(find.text('AM'));
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
  }

  Future<void> submit(WidgetTester tester) async {
    await tester.ensureVisible(find.text('Submit for review'));
    await tester.tap(find.text('Submit for review'));
    await tester.pumpAndSettle();
  }

  testWidgets('the times are there before any day type is picked', (
    tester,
  ) async {
    final sent = await open(tester)();
    expect(find.text('Punch in'), findsOneWidget);
    expect(find.text('Punch out'), findsOneWidget);
    await submit(tester);
    expect(sent, isEmpty, reason: 'nothing to send without a day type');
  });

  testWidgets('a full day of hours picks Full Day', (tester) async {
    final sent = open(tester);
    final read = await sent();
    // In 7:20 PM (recorded), out 3:45 AM the next morning: 8 h 25 min.
    await punchOut(tester, '3', '45');
    await submit(tester);
    expect(read, ['full_day', null, DateTime(2026, 12, 18, 3, 45)]);
  });

  testWidgets('half-day hours pick Half Day where HR allows it', (
    tester,
  ) async {
    final read = await open(
      tester,
      outcomes: const ['Full day', 'Half day', 'Leave'],
    )();
    // 7:20 PM to 1:00 AM: 5 h 40 min.
    await punchOut(tester, '1', '00');
    await submit(tester);
    expect(read.first, 'half_day');
  });

  testWidgets('hours that reach neither leave the day type to the person', (
    tester,
  ) async {
    final read = await open(tester)();
    await punchOut(tester, '1', '00');
    await submit(tester);
    expect(read, isEmpty);
  });

  testWidgets("the person's own pick is kept", (tester) async {
    final read = await open(
      tester,
      outcomes: const ['Full day', 'Half day', 'Leave'],
    )();
    await tester.tap(find.text('Half Day'));
    await tester.pumpAndSettle();
    await punchOut(tester, '3', '45');
    await submit(tester);
    expect(read.first, 'half_day');
  });

  testWidgets("times under the shift's full day: Full Day can't be picked", (
    tester,
  ) async {
    final read = await open(
      tester,
      outcomes: const ['Full day', 'Half day', 'Leave'],
    )();
    // Full Day picked first, then 7:20 PM to 1:00 AM: 5 h 40 min of 8 h.
    await tester.tap(find.text('Full Day'));
    await tester.pumpAndSettle();
    await punchOut(tester, '1', '00');
    expect(find.text('Your times are under 8 hours'), findsOneWidget);
    await tester.tap(find.text('Full Day'));
    await tester.pumpAndSettle();
    await submit(tester);
    expect(read.first, 'half_day', reason: 'the hours pick Half Day instead');
  });

  testWidgets('a company without times: no time fields', (tester) async {
    await open(tester, takesTimes: false)();
    expect(find.text('Punch in'), findsNothing);
  });
}
