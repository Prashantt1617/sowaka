// Bills fill the claim form (features.billAutofill): Apply opens the bill
// picker first, the bills are read on the server, and the form shows them by
// claim type, each type with its total (cut to its cap), its dates and its
// bills. Apply sends one claim per type.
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

String _short(DateTime d) =>
    '${d.day} ${const ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.month - 1]}';

String _iso(DateTime d) =>
    '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// What the stub server reads on each bill, by file name.
final _reads = <String, Map<String, Object?>>{
  'IMG_0.jpg': {
    'amount': 1200,
    'date': _iso(_day(2)),
    'vendor': 'Uber',
    'category': 'Travel',
    'ref': '11111111-1111-4111-8111-111111111111',
  },
  'IMG_1.jpg': {
    'amount': 340.5,
    'date': _iso(_day(1)),
    'vendor': "Haldiram's",
    'category': 'Food',
  },
  'IMG_2.jpg': {
    'amount': 2000,
    'date': _iso(_day(1)),
    'vendor': 'Hotel Sea View',
    'category': 'Travel',
  },
  // A bill of a catch-all type: the server reads it with no type.
  'IMG_3.jpg': {
    'amount': 450,
    'date': _iso(_day(1)),
    'vendor': 'Stationery Mart',
    'category': null,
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

  String sectionTotal(WidgetTester tester, String type) => tester
      .widget<Text>(find.byKey(ValueKey('bill-section-total-$type')))
      .data!;

  String applyLabel(WidgetTester tester) {
    final bar = find.byKey(const ValueKey('apply-reimbursement'));
    for (final label in [
      'Apply Reimbursement',
      'Apply · 2 claims',
      'Apply · 3 claims',
      'Pick a type for 1 bill',
      'Reading bills…',
    ]) {
      if (find.descendant(of: bar, matching: find.text(label)).evaluate().isNotEmpty) {
        return label;
      }
    }
    return '';
  }

  testWidgets('Apply opens the bills first; they show by type', (
    tester,
  ) async {
    gallery(['IMG_0.jpg', 'IMG_1.jpg', 'IMG_2.jpg']);
    final server = await openList(tester);

    await tapOn(tester, find.text('Apply').first);
    // The picker, before any form.
    expect(find.text('Choose from gallery'), findsOneWidget);
    await tapOn(tester, find.text('Choose from gallery'));

    expect(server.reads, 1);
    expect(find.text('Travel · 2 bills'), findsOneWidget);
    expect(find.text('Food · 1 bill'), findsOneWidget);
    expect(sectionTotal(tester, 'Travel'), '₹3,200');
    expect(sectionTotal(tester, 'Food'), '₹341');
    // Each type its own dates.
    expect(find.text('${_short(_day(2))} – ${_short(_day(1))}'), findsOneWidget);
    expect(find.text(_short(_day(1))), findsWidgets);
    // Each bill its shop, date and amount.
    expect(find.text('Uber'), findsOneWidget);
    expect(find.text('Hotel Sea View'), findsOneWidget);
    expect(rowAmount(tester, 1), '1200');
    expect(rowAmount(tester, 2), '340.50');
    expect(
      fieldText(tester, 'Brief description...'),
      "Uber, Haldiram's, Hotel Sea View",
    );
    expect(applyLabel(tester), 'Apply · 2 claims');
  });

  testWidgets('over its cap: the type claims the cap and says by how much', (
    tester,
  ) async {
    gallery(['IMG_0.jpg', 'IMG_1.jpg']);
    await openList(tester, stubbed: _Server()..foodCap = 300);
    await tapOn(tester, find.text('Apply').first);
    await tapOn(tester, find.text('Choose from gallery'));
    expect(sectionTotal(tester, 'Food'), '₹300');
    expect(find.text('₹341 · ₹41 over the ₹300 cap'), findsOneWidget);
    expect(find.text('within the ₹300 cap'), findsNothing);
  });

  testWidgets('a bill with no type is placed from its sheet; Apply sends a '
      'claim per type, kept bills as refs', (tester) async {
    gallery(['IMG_0.jpg', 'IMG_3.jpg']);
    final server = await openList(tester);
    await tapOn(tester, find.text('Apply').first);
    await tapOn(tester, find.text('Choose from gallery'));

    expect(find.text('Needs a type · 1 bill'), findsOneWidget);
    expect(applyLabel(tester), 'Pick a type for 1 bill');
    await tapOn(tester, find.byKey(const ValueKey('bill-name-2')));
    await tapOn(tester, find.byKey(const ValueKey('bill-sheet-Food')));
    expect(find.text('Needs a type · 1 bill'), findsNothing);
    expect(find.text('Food · 1 bill'), findsOneWidget);

    await tapOn(tester, find.text('Apply · 2 claims'));
    final sent = server.sent ?? '';
    expect(sent, contains('"category":"travel","amount":1200.0'));
    expect(sent, contains('"category":"food","amount":450.0'));
    expect(sent, contains('"receiptRefs":["11111111-1111-4111-8111-111111111111"]'));
    expect(sent, contains('"receiptRefs":[null]'));
    // Only the bill the server didn't keep goes up again.
    expect('filename='.allMatches(sent).length, 1);
    expect(find.text('Sent for approval'), findsOneWidget);
  });

  testWidgets('a row changed moves its type total; shop renamed; bill removed', (
    tester,
  ) async {
    gallery(['IMG_0.jpg', 'IMG_1.jpg', 'IMG_2.jpg']);
    await openList(tester);
    await tapOn(tester, find.text('Apply').first);
    await tapOn(tester, find.text('Choose from gallery'));

    await tester.enterText(find.byKey(const ValueKey('bill-amount-1')), '1500');
    await settle(tester);
    expect(sectionTotal(tester, 'Travel'), '₹3,500');

    await tapOn(tester, find.byKey(const ValueKey('bill-name-1')));
    await tapOn(tester, find.byKey(const ValueKey('bill-sheet-Edit shop name')));
    await tester.enterText(find.byKey(const ValueKey('bill-shop-name')), 'Uber Go');
    await tapOn(tester, find.text('Save'));
    expect(find.text('Uber Go'), findsOneWidget);

    await tapOn(tester, find.byKey(const ValueKey('bill-name-3')));
    await tapOn(tester, find.byKey(const ValueKey('bill-sheet-Remove this bill')));
    expect(find.text('Travel · 1 bill'), findsOneWidget);
    expect(find.text('Hotel Sea View'), findsNothing);
  });

  testWidgets('many bills are read five at a time', (tester) async {
    gallery([for (var i = 0; i < 12; i++) 'BILL_$i.jpg']);
    final server = await openList(tester);
    await tapOn(tester, find.text('Apply').first);
    await tapOn(tester, find.text('Choose from gallery'));
    await settle(tester);
    expect(server.reads, 3);
    expect(find.textContaining('12 BILLS'), findsOneWidget);
    expect(find.text('Needs a type · 12 bills'), findsOneWidget);
    // The first four, the rest behind "more".
    expect(find.text('+ 8 more bills'), findsOneWidget);
  });

  testWidgets('bills that cannot be read: each is filled in by hand', (
    tester,
  ) async {
    gallery(['IMG_0.jpg']);
    await openList(tester, stubbed: _Server()..fail = true);
    await tapOn(tester, find.text('Apply').first);
    await tapOn(tester, find.text('Choose from gallery'));
    expect(find.text('Bill 1'), findsOneWidget);
    expect(applyLabel(tester), 'Pick a type for 1 bill');
    await tapOn(tester, find.byKey(const ValueKey('bill-name-1')));
    await tapOn(tester, find.byKey(const ValueKey('bill-sheet-Travel')));
    await tapOn(tester, find.byKey(const ValueKey('bill-date-1')));
    await tapOn(tester, find.text('OK'));
    await tester.enterText(find.byKey(const ValueKey('bill-amount-1')), '99');
    await tester.enterText(
      find.widgetWithText(TextField, 'Brief description...'),
      'Cab',
    );
    await settle(tester);
    expect(sectionTotal(tester, 'Travel'), '₹99');
    expect(applyLabel(tester), 'Apply Reimbursement');
  });

  testWidgets('backing out of the picker stays on the list', (tester) async {
    debugPickPhotos = () async => [];
    final server = await openList(tester);
    await tapOn(tester, find.text('Apply').first);
    await tapOn(tester, find.text('Choose from gallery'));
    expect(find.byKey(const ValueKey('bills-summary')), findsNothing);
    expect(find.text('Choose from gallery'), findsNothing);
    expect(server.reads, 0);
  });

  testWidgets('switched off: Apply opens the form as before', (tester) async {
    final server = await openList(tester, stubbed: _Server()..autofill = false);
    await tapOn(tester, find.text('Apply').first);
    expect(find.text('Select category'), findsOneWidget);
    expect(find.text('Choose from gallery'), findsNothing);
    expect(server.reads, 0);
  });

  test('combineClaimBills: total, latest date not after today, type by money',
      () {
    final today = DateTime(2026, 12, 20);
    final c = combineClaimBills([
      ClaimBillRead(amount: 100, date: DateTime(2026, 12, 1), vendor: 'A', category: 'Food'),
      ClaimBillRead(amount: 50, date: DateTime(2026, 12, 25), vendor: 'B', category: 'Travel'),
      ClaimBillRead(amount: 60.255, date: DateTime(2026, 12, 2), vendor: 'a', category: 'Travel'),
    ], today);
    expect(c.total, 210.26);
    expect(c.date, DateTime(2026, 12, 2));
    expect(c.category, 'Travel');
    expect(c.vendors, ['A', 'B']);
  });
}
