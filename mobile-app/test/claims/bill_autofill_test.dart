// Bills fill the claim form (features.billAutofill): Apply opens the bills
// page (how to take them, and Upload), the bills are read on the server, and
// the form shows them by week of the bill's date. A week can carry projects,
// each with the week's bills under it. Apply sends one claim per week, project
// and type, each cut to its type's cap.
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:image_picker/image_picker.dart';
import 'package:mobile_app/features/auth/data/auth_models.dart';
import 'package:mobile_app/features/manager/bloc/manager_bloc.dart';
import 'package:mobile_app/features/manager/data/manager_api_service.dart';
import 'package:mobile_app/features/manager/data/manager_models.dart';
import 'package:mobile_app/features/quick_actions/presentation/quick_actions_screen.dart';
import 'package:mobile_app/features/shared/attachment_picker.dart';
import 'package:mobile_app/features/shared/image_source_sheet.dart';
import 'package:mobile_app/features/shared/photo_viewer.dart';

final _session = AuthSession(
  token: 'token',
  user: const AuthUser(
    id: 'employee-a',
    email: 'employee.a@example.test',
    name: 'Employee A',
    role: 'employee',
    company: 'Sowaka',
    org: 'sowaka',
  ),
);

http.Response _json(Object body, [int status = 200]) => http.Response.bytes(
  utf8.encode(jsonEncode(body)),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

final _jpeg = Uint8List.fromList([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
DateTime _day(int back) {
  final now = DateTime.now();
  return DateTime(now.year, now.month, now.day).subtract(Duration(days: back));
}

/// Monday of last week.
DateTime get _lastMonday {
  final today = _day(0);
  return today.subtract(Duration(days: today.weekday - 1 + 7));
}

/// A day of last week: 0 Monday … 6 Sunday.
DateTime _lastWeek(int day) => _lastMonday.add(Duration(days: day));

String _weekOf(DateTime monday) {
  final end = monday.add(const Duration(days: 6));
  return monday.month == end.month
      ? '${monday.day} – ${_short(end)}'
      : '${_short(monday)} – ${_short(end)}';
}

String _short(DateTime d) =>
    '${d.day} ${const ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.month - 1]}';

String _iso(DateTime d) =>
    '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// What the stub server reads on each bill, by file name.
final _reads = <String, Map<String, Object?>>{
  'IMG_0.jpg': {
    'amount': 1200,
    'date': _iso(_lastWeek(0)),
    'vendor': 'Uber',
    'category': 'Travel',
    'ref': '11111111-1111-4111-8111-111111111111',
  },
  'IMG_1.jpg': {
    'amount': 340.5,
    'date': _iso(_lastWeek(1)),
    'vendor': "Haldiram's",
    'category': 'Food',
  },
  'IMG_2.jpg': {
    'amount': 2000,
    'date': _iso(_lastWeek(1)),
    'vendor': 'Hotel Sea View',
    'category': 'Travel',
  },
  // A bill of a catch-all type: the server reads it with no type.
  'IMG_3.jpg': {
    'amount': 450,
    'date': _iso(_lastWeek(2)),
    'vendor': 'Stationery Mart',
    'category': null,
  },
  // The week before last.
  'IMG_4.jpg': {
    'amount': 800,
    'date': _iso(_lastWeek(-4)),
    'vendor': 'Indigo',
    'category': 'Travel',
  },
};

class _Server {
  int reads = 0;
  bool fail = false;
  bool autofill = true;
  double foodCap = 0;

  /// The bills the person will pick, in order: the picker renames photos, so
  /// the stub answers by order, not by name.
  final List<String> queue = [];

  /// The claim as sent (multipart body), once Apply is tapped.
  String? sent;

  MockClient get client => MockClient((request) async {
    if (request.url.path.endsWith('/reimbursements/read-bills')) {
      reads += 1;
      if (fail) return _json({'success': false, 'message': 'no'}, 503);
      final count = RegExp(
        r'filename="',
      ).allMatches(latin1.decode(request.bodyBytes)).length;
      return _json({
        'success': true,
        'bills': [
          for (var i = 0; i < count; i++)
            queue.isEmpty
                ? <String, Object?>{}
                : _reads[queue.removeAt(0)] ?? <String, Object?>{},
        ],
      });
    }
    if (request.url.path.endsWith('/reimbursements/batch')) {
      sent = latin1.decode(request.bodyBytes);
      return _json({
        'success': true,
        'batchId': 'b1',
        'claims': <dynamic>[],
      }, 201);
    }
    if (request.method == 'POST' &&
        request.url.path.endsWith('/reimbursements')) {
      sent = latin1.decode(request.bodyBytes);
      return _json({
        'success': true,
        'claim': {
          'id': 'new',
          'category': 'travel',
          'amount': 1540.5,
          'expenseDate': _iso(_day(2)),
          'status': 'pending',
        },
      }, 201);
    }
    if (request.url.path.endsWith('/manager/workspace')) {
      return _json({
        'success': true,
        'team': <dynamic>[],
        'holidays': <dynamic>[],
        'weekoffDays': [6],
        'shift': {
          'name': 'Default',
          'startTime': '09:30',
          'endTime': '18:30',
          'minHalfDayHours': 4,
          'minFullDayHours': 8,
          'weeklyOff': <String, dynamic>{},
          'leaveTypes': <dynamic>[],
          'leaveBalanceTracked': false,
        },
        'overtimeEnabled': true,
        'hasManager': true,
      });
    }
    return _json({
      'success': true,
      'leaves': <dynamic>[],
      'overtime': <dynamic>[],
      'regularizations': <dynamic>[],
      'claims': <dynamic>[],
      'types': [
        {'id': 't1', 'name': 'Travel', 'backdateDays': 30},
        {'id': 't2', 'name': 'Food', 'backdateDays': 30, 'maxLimit': foodCap},
      ],
      'claimProjects': true,
      'maxReceipts': 50,
      'billAutofill': autofill,
      'records': <dynamic>[],
      'balance': <String, dynamic>{},
    });
  });
}

void main() {
  setUp(() => debugHasNativeGallery = true);
  tearDown(() {
    debugHasNativeGallery = null;
    debugPickPhotos = null;
  });

  late _Server server;

  void gallery(List<String> names) {
    debugPickPhotos = () async {
      server.queue.addAll(names);
      return [for (final name in names) XFile.fromData(_jpeg, name: name)];
    };
  }

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 3; i++) {
      await tester.pump();
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 80)),
      );
      await tester.pump(const Duration(milliseconds: 300));
    }
  }

  Future<void> tapOn(WidgetTester tester, Finder finder) async {
    await tester.ensureVisible(finder);
    await tester.pump();
    await tester.tap(finder);
    await settle(tester);
  }

  Future<_Server> openList(WidgetTester tester, {_Server? stubbed}) async {
    final stub = server = stubbed ?? _Server();
    tester.view.physicalSize = const Size(393 * 2, 852 * 2);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final bloc = ManagerBloc(
      session: _session,
      service: ManagerApiService(
        session: _session,
        baseUrl: 'https://example.test',
        client: stub.client,
      ),
    );
    await tester.runAsync(() => bloc.add(const LoadManagerDashboard()));
    final controller = QuickActionsController();
    addTearDown(() async {
      bloc.dispose();
      controller.dispose();
    });
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: QuickActionsScreen(
            bloc: bloc,
            dashboard: bloc.state.dashboard!,
            controller: controller,
            profileAction: const SizedBox(width: 30, height: 30),
            onNotifications: () {},
            onOpenComposer: () {},
          ),
        ),
      ),
    );
    await settle(tester);
    await tapOn(tester, find.text('Reimbursement').first);
    return stub;
  }

  String rowAmount(WidgetTester tester, int number) => tester
      .widget<TextField>(find.byKey(ValueKey('bill-amount-$number')))
      .controller!
      .text;

  String fieldText(WidgetTester tester, String hint) => tester
      .widget<TextField>(find.widgetWithText(TextField, hint))
      .controller!
      .text;

  /// The person's own note, which nothing fills in for them.
  Future<void> note(WidgetTester tester) async {
    await tester.enterText(find.byKey(const ValueKey('bills-note')), 'Trip');
    await settle(tester);
  }

  /// Apply, then the bills page's Upload, then the gallery; then a note.
  Future<void> upload(WidgetTester tester) async {
    await tapOn(tester, find.text('Apply').first);
    await tapOn(tester, find.byKey(const ValueKey('bills-upload')));
    await tapOn(tester, find.text('Choose from gallery'));
    if (find.byKey(const ValueKey('bills-note')).evaluate().isNotEmpty) {
      await note(tester);
    }
  }

  String applyLabel(WidgetTester tester) {
    final bar = find.byKey(const ValueKey('apply-reimbursement'));
    for (final label in [
      'Apply Reimbursement',
      'Apply · 2 claims',
      'Apply · 3 claims',
      'Pick a type for 1 bill',
      'Add a note to apply',
      'Reading bills…',
    ]) {
      if (find
          .descendant(of: bar, matching: find.text(label))
          .evaluate()
          .isNotEmpty) {
        return label;
      }
    }
    return '';
  }

  testWidgets('Apply opens the bills page; Upload picks; bills show by week', (
    tester,
  ) async {
    gallery(['IMG_0.jpg', 'IMG_1.jpg', 'IMG_2.jpg']);
    final server = await openList(tester);

    await tapOn(tester, find.text('Apply').first);
    // The bills page, before any picker.
    expect(find.text('Upload your bills'), findsOneWidget);
    expect(
      find.text(
        'Take a clear photo of each bill. You can upload up to 50 bills',
      ),
      findsOneWidget,
    );
    expect(find.text('Choose from gallery'), findsNothing);
    await tapOn(tester, find.byKey(const ValueKey('bills-upload')));
    expect(find.text('Choose from gallery'), findsOneWidget);
    await tapOn(tester, find.text('Choose from gallery'));

    expect(server.reads, 1);
    expect(find.text(_weekOf(_lastMonday)), findsOneWidget);
    expect(find.text('₹3,541'), findsWidgets);
    expect(find.text('3 bills'), findsOneWidget);
    // Each bill its picture, shop, type, date and amount.
    expect(find.byKey(const ValueKey('bill-thumb-0')), findsOneWidget);
    expect(find.text('Uber'), findsOneWidget);
    expect(find.text('Hotel Sea View'), findsOneWidget);
    expect(find.text('Travel'), findsNWidgets(2));
    expect(find.text('Food'), findsOneWidget);
    expect(rowAmount(tester, 1), '1200');
    expect(rowAmount(tester, 2), '340.50');
    // The note is the person's own: nothing fills it.
    expect(fieldText(tester, 'What were these bills for?'), '');
    expect(applyLabel(tester), 'Add a note to apply');
    await note(tester);
    expect(applyLabel(tester), 'Apply · 2 claims');
  });

  testWidgets('a bill opens whole from its picture', (tester) async {
    gallery(['IMG_0.jpg']);
    await openList(tester);
    await upload(tester);
    await tapOn(tester, find.byKey(const ValueKey('bill-thumb-0')));
    expect(find.byType(PhotoViewer), findsOneWidget);
  });

  testWidgets('bills of two weeks: a card each, oldest first', (tester) async {
    gallery(['IMG_0.jpg', 'IMG_4.jpg']);
    await openList(tester);
    await upload(tester);
    final older = _lastMonday.subtract(const Duration(days: 7));
    expect(find.text(_weekOf(older)), findsOneWidget);
    expect(find.text(_weekOf(_lastMonday)), findsOneWidget);
    expect(
      tester.getTopLeft(find.text(_weekOf(older))).dy,
      lessThan(tester.getTopLeft(find.text(_weekOf(_lastMonday))).dy),
    );
    expect(applyLabel(tester), 'Apply · 2 claims');
  });

  testWidgets('a project on a week takes the bills picked; a claim each', (
    tester,
  ) async {
    gallery(['IMG_0.jpg', 'IMG_1.jpg', 'IMG_2.jpg']);
    final server = await openList(tester);
    await upload(tester);

    await tapOn(
      tester,
      find.byKey(ValueKey('week-add-project-${_lastMonday.toIso8601String()}')),
    );
    expect(find.text('Add project'), findsWidgets);
    await tester.enterText(
      find.byKey(const ValueKey('project-name')),
      'Mumbai demo',
    );
    await tapOn(tester, find.byKey(const ValueKey('project-bill-0')));
    await tapOn(tester, find.byKey(const ValueKey('project-bill-2')));
    await tapOn(tester, find.byKey(const ValueKey('project-save')));

    expect(
      find.byKey(const ValueKey('week-project-Mumbai demo')),
      findsOneWidget,
    );
    expect(find.text('Travel · Mumbai demo'), findsNWidgets(2));
    // Travel under the project, Food without one.
    expect(applyLabel(tester), 'Apply · 2 claims');

    // Hotel Sea View taken out again: a third claim, Travel with no project.
    await tapOn(tester, find.byKey(const ValueKey('week-project-Mumbai demo')));
    await tapOn(tester, find.byKey(const ValueKey('project-bill-2')));
    await tapOn(tester, find.byKey(const ValueKey('project-save')));
    expect(applyLabel(tester), 'Apply · 3 claims');

    await tapOn(tester, find.text('Apply · 3 claims'));
    final sent = server.sent ?? '';
    expect(
      sent,
      contains('"category":"travel","amount":1200.0,"project":"Mumbai demo"'),
    );
    expect(sent, contains('"category":"travel","amount":2000.0,"bills"'));
    expect(sent, contains('"category":"food","amount":340.5,"bills"'));
    expect(find.text('Sent for approval'), findsOneWidget);
  });

  testWidgets('a project removed puts its bills back', (tester) async {
    gallery(['IMG_0.jpg', 'IMG_2.jpg']);
    await openList(tester);
    await upload(tester);
    await tapOn(
      tester,
      find.byKey(ValueKey('week-add-project-${_lastMonday.toIso8601String()}')),
    );
    await tester.enterText(find.byKey(const ValueKey('project-name')), 'Pune');
    await tapOn(tester, find.byKey(const ValueKey('project-bill-0')));
    await tapOn(tester, find.byKey(const ValueKey('project-save')));
    expect(applyLabel(tester), 'Apply · 2 claims');
    await tapOn(tester, find.byKey(const ValueKey('week-project-Pune')));
    await tapOn(tester, find.byKey(const ValueKey('project-remove')));
    expect(find.byKey(const ValueKey('week-project-Pune')), findsNothing);
    expect(applyLabel(tester), 'Apply Reimbursement');
  });

  testWidgets('over its cap: the claim is cut to the cap and says so', (
    tester,
  ) async {
    gallery(['IMG_0.jpg', 'IMG_1.jpg']);
    await openList(tester, stubbed: _Server()..foodCap = 300);
    await upload(tester);
    expect(find.text('Food: ₹341, cut to the ₹300 cap'), findsOneWidget);
    expect(find.text('₹1,500'), findsOneWidget);
  });

  testWidgets('a bill with no type is placed from its sheet; Apply sends a '
      'claim per type, kept bills as refs', (tester) async {
    gallery(['IMG_0.jpg', 'IMG_3.jpg']);
    final server = await openList(tester);
    await upload(tester);

    expect(find.text('Pick type'), findsOneWidget);
    expect(applyLabel(tester), 'Pick a type for 1 bill');
    await tapOn(tester, find.byKey(const ValueKey('bill-name-2')));
    await tapOn(tester, find.byKey(const ValueKey('bill-sheet-Food')));
    expect(find.text('Pick type'), findsNothing);

    await tapOn(tester, find.text('Apply · 2 claims'));
    final sent = server.sent ?? '';
    expect(sent, contains('"category":"travel","amount":1200.0'));
    expect(sent, contains('"category":"food","amount":450.0'));
    expect(
      sent,
      contains('"receiptRefs":["11111111-1111-4111-8111-111111111111"]'),
    );
    expect(sent, contains('"receiptRefs":[null]'));
    // Only the bill the server didn't keep goes up again.
    expect('filename='.allMatches(sent).length, 1);
    expect(find.text('Sent for approval'), findsOneWidget);
  });

  testWidgets(
    'a row changed moves the week total; shop renamed; bill removed',
    (tester) async {
      gallery(['IMG_0.jpg', 'IMG_1.jpg', 'IMG_2.jpg']);
      await openList(tester);
      await upload(tester);

      await tester.enterText(
        find.byKey(const ValueKey('bill-amount-1')),
        '1500',
      );
      await settle(tester);
      expect(find.text('₹3,841'), findsWidgets);

      await tapOn(tester, find.byKey(const ValueKey('bill-name-1')));
      await tapOn(
        tester,
        find.byKey(const ValueKey('bill-sheet-Edit shop name')),
      );
      await tester.enterText(
        find.byKey(const ValueKey('bill-shop-name')),
        'Uber Go',
      );
      await tapOn(tester, find.text('Save'));
      expect(find.text('Uber Go'), findsOneWidget);

      await tapOn(tester, find.byKey(const ValueKey('bill-name-3')));
      await tapOn(
        tester,
        find.byKey(const ValueKey('bill-sheet-Remove this bill')),
      );
      expect(find.text('2 bills'), findsOneWidget);
      expect(find.text('Hotel Sea View'), findsNothing);
    },
  );

  testWidgets('many bills are read five at a time', (tester) async {
    gallery([for (var i = 0; i < 12; i++) 'BILL_$i.jpg']);
    final server = await openList(tester);
    await upload(tester);
    await settle(tester);
    expect(server.reads, 3);
    expect(find.textContaining('12 BILLS'), findsOneWidget);
    expect(find.text('NO DATE YET'), findsOneWidget);
    // The first four, the rest behind "more".
    expect(find.text('+ 8 more bills'), findsOneWidget);
  });

  testWidgets('bills that cannot be read: each is filled in by hand', (
    tester,
  ) async {
    gallery(['IMG_0.jpg']);
    await openList(tester, stubbed: _Server()..fail = true);
    await upload(tester);
    expect(find.text('Bill 1'), findsOneWidget);
    expect(applyLabel(tester), 'Pick a type for 1 bill');
    await tapOn(tester, find.byKey(const ValueKey('bill-name-1')));
    await tapOn(tester, find.byKey(const ValueKey('bill-sheet-Travel')));
    await tapOn(tester, find.byKey(const ValueKey('bill-date-1')));
    await tapOn(tester, find.text('OK'));
    await tester.enterText(find.byKey(const ValueKey('bill-amount-1')), '99');
    await tester.enterText(
      find.widgetWithText(TextField, 'What were these bills for?'),
      'Cab',
    );
    await settle(tester);
    expect(find.text('₹99'), findsWidgets);
    expect(applyLabel(tester), 'Apply Reimbursement');
  });

  testWidgets('backing out of the picker stays on the bills page', (
    tester,
  ) async {
    debugPickPhotos = () async => [];
    final server = await openList(tester);
    await upload(tester);
    expect(find.byKey(const ValueKey('bills-summary')), findsNothing);
    expect(find.text('Upload your bills'), findsOneWidget);
    expect(server.reads, 0);
  });

  testWidgets('switched off: Apply opens the form as before', (tester) async {
    final server = await openList(tester, stubbed: _Server()..autofill = false);
    await tapOn(tester, find.text('Apply').first);
    expect(find.text('Select category'), findsOneWidget);
    expect(find.text('Upload your bills'), findsNothing);
    expect(server.reads, 0);
  });

  test(
    'combineClaimBills: total, latest date not after today, type by money',
    () {
      final today = DateTime(2026, 12, 20);
      final c = combineClaimBills([
        ClaimBillRead(
          amount: 100,
          date: DateTime(2026, 12, 1),
          vendor: 'A',
          category: 'Food',
        ),
        ClaimBillRead(
          amount: 50,
          date: DateTime(2026, 12, 25),
          vendor: 'B',
          category: 'Travel',
        ),
        ClaimBillRead(
          amount: 60.255,
          date: DateTime(2026, 12, 2),
          vendor: 'a',
          category: 'Travel',
        ),
      ], today);
      expect(c.total, 210.26);
      expect(c.date, DateTime(2026, 12, 2));
      expect(c.category, 'Travel');
      expect(c.vendors, ['A', 'B']);
    },
  );
}
