// Bills fill the claim form (features.billAutofill): Apply opens the bill
// picker first, the bills are read on the server, and the form opens filled.
// A field the person changed is never written over.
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
        {'id': 't2', 'name': 'Food', 'backdateDays': 30},
      ],
      'claimProjects': true,
      'maxReceipts': 10,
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

  testWidgets('Apply opens the bills first; the form opens filled', (
    tester,
  ) async {
    gallery(['IMG_0.jpg', 'IMG_1.jpg']);
    final server = await openList(tester);

    await tapOn(tester, find.text('Apply').first);
    // The picker, before any form.
    expect(find.text('Choose from gallery'), findsOneWidget);
    expect(find.text('Select category'), findsNothing);
    await tapOn(tester, find.text('Choose from gallery'));

    expect(server.reads, 1);
    expect(find.text('2 ADDED'), findsOneWidget);
    // More money on Travel (₹1,200) than Food (₹340.50).
    expect(find.text('Travel'), findsOneWidget);
    expect(fieldText(tester, 'Enter amount'), '1540.50');
    // Each bill its own row; the Date field shows their span.
    expect(find.text('Uber'), findsOneWidget);
    expect(find.text("Haldiram's"), findsOneWidget);
    expect(find.text(_short(_day(2))), findsOneWidget);
    expect(find.text(_short(_day(1))), findsOneWidget);
    expect(
      find.text('${_short(_day(2))} – ${_short(_day(1))}'),
      findsOneWidget,
    );
    expect(rowAmount(tester, 1), '1200');
    expect(rowAmount(tester, 2), '340.50');
    expect(fieldText(tester, 'Brief description...'), "Uber, Haldiram's");
    // The project is theirs to type.
    expect(fieldText(tester, 'e.g. Mumbai client demo'), '');
    expect(find.byKey(const ValueKey('reading-bills')), findsNothing);
  });

  testWidgets('a row changed moves the total; Apply sends every row', (
    tester,
  ) async {
    gallery(['IMG_0.jpg', 'IMG_1.jpg']);
    final server = await openList(tester);
    await tapOn(tester, find.text('Apply').first);
    await tapOn(tester, find.text('Choose from gallery'));

    await tester.enterText(find.byKey(const ValueKey('bill-amount-2')), '300');
    await settle(tester);
    expect(fieldText(tester, 'Enter amount'), '1500');

    await tapOn(tester, find.text('Apply Reimbursement').last);
    final sent = server.sent ?? '';
    expect(sent, contains('"date":"${_iso(_day(2))}","amount":1200.0,"vendor":"Uber"'));
    expect(sent, contains('"date":"${_iso(_day(1))}","amount":300.0,"vendor":"Haldiram\'s"'));
    // Dated by the oldest bill.
    expect(sent, contains(_iso(_day(2))));
    // The bill the server kept goes as its ref; only the other one goes up again.
    expect(
      sent,
      contains('["11111111-1111-4111-8111-111111111111",null]'),
    );
    expect('filename='.allMatches(sent).length, 1);
  });

  testWidgets('a bill with no type read: the person picks the type', (
    tester,
  ) async {
    gallery(['IMG_3.jpg']);
    await openList(tester);
    await tapOn(tester, find.text('Apply').first);
    await tapOn(tester, find.text('Choose from gallery'));
    expect(find.text('Stationery Mart'), findsWidgets);
    expect(fieldText(tester, 'Enter amount'), '450');
    expect(find.text('Select category'), findsOneWidget);
  });

  testWidgets('a bill that was not read needs its date and amount', (
    tester,
  ) async {
    gallery(['IMG_0.jpg', 'unknown.jpg']);
    final server = await openList(tester);
    await tapOn(tester, find.text('Apply').first);
    await tapOn(tester, find.text('Choose from gallery'));
    expect(find.text('Bill 2'), findsOneWidget);
    expect(
      find.descendant(
        of: find.byKey(const ValueKey('bill-date-2')),
        matching: find.text('Date'),
      ),
      findsOneWidget,
    );

    await tapOn(tester, find.text('Apply Reimbursement').last);
    expect(server.sent, isNull);

    await tapOn(tester, find.byKey(const ValueKey('bill-date-2')));
    await tapOn(tester, find.text('OK'));
    await tester.enterText(find.byKey(const ValueKey('bill-amount-2')), '99');
    await settle(tester);
    expect(fieldText(tester, 'Enter amount'), '1299');
    await tapOn(tester, find.text('Apply Reimbursement').last);
    expect(server.sent, isNotNull);
  });

  testWidgets('backing out of the picker stays on the list', (tester) async {
    debugPickPhotos = () async => [];
    final server = await openList(tester);
    await tapOn(tester, find.text('Apply').first);
    await tapOn(tester, find.text('Choose from gallery'));
    expect(find.text('Select category'), findsNothing);
    expect(find.text('Choose from gallery'), findsNothing);
    expect(server.reads, 0);
  });

  testWidgets('an amount the person typed stays; a bill added still counts '
      'where they left the form alone', (tester) async {
    gallery(['IMG_0.jpg']);
    final server = await openList(tester);
    await tapOn(tester, find.text('Apply').first);
    await tapOn(tester, find.text('Choose from gallery'));
    expect(fieldText(tester, 'Enter amount'), '1200');

    await tester.enterText(
      find.widgetWithText(TextField, 'Enter amount'),
      '1100',
    );
    gallery(['IMG_2.jpg']);
    await tapOn(
      tester,
      find.byKey(const ValueKey('reimbursement-receipts-add')),
    );
    await tapOn(tester, find.text('Choose from gallery'));

    expect(server.reads, 2);
    expect(find.text('2 ADDED'), findsOneWidget);
    expect(fieldText(tester, 'Enter amount'), '1100');
    expect(
      fieldText(tester, 'Brief description...'),
      'Uber, Hotel Sea View',
    );
  });

  testWidgets('bills that cannot be read: the form is filled by hand', (
    tester,
  ) async {
    gallery(['IMG_0.jpg']);
    final server = await openList(tester, stubbed: _Server()..fail = true);
    await tapOn(tester, find.text('Apply').first);
    await tapOn(tester, find.text('Choose from gallery'));
    expect(server.reads, 1);
    expect(find.text('1 ADDED'), findsOneWidget);
    expect(find.text('Select category'), findsOneWidget);
    expect(fieldText(tester, 'Enter amount'), '');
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
