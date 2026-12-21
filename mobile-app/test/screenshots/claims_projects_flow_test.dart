// PNGs of the claim form with projects and several receipts
// (features.claimProjects): the form filled, the receipts sheet, and a sent
// claim's detail. Drawn by Flutter's test renderer with the app's own fonts.
//
//   flutter test test/screenshots/claims_projects_flow_test.dart \
//     --tags screenshots --dart-define=SCREENS_OUT=<dir>
//
// Without SCREENS_OUT it is skipped, so the normal suite never runs it.
@Tags(['screenshots'])
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:image/image.dart' as img;
import 'package:image_picker/image_picker.dart';
import 'package:mobile_app/features/auth/data/auth_models.dart';
import 'package:mobile_app/features/manager/bloc/manager_bloc.dart';
import 'package:mobile_app/features/manager/data/manager_api_service.dart';
import 'package:mobile_app/features/quick_actions/presentation/quick_actions_screen.dart';
import 'package:mobile_app/features/shared/attachment_picker.dart';
import 'package:mobile_app/features/shared/image_source_sheet.dart';
import 'package:mobile_app/features/shared/org_branding.dart';
import 'package:mobile_app/main.dart' show sowakaTheme;

const _out = String.fromEnvironment('SCREENS_OUT');
const _skip = _out == '' ? 'Screenshots: pass --dart-define=SCREENS_OUT=<dir>' : null;
const _w = 393.0;
const _h = 852.0;
const _dpr = 2.0;
const _detail = bool.fromEnvironment('CLAIM_DETAIL');
final _key = GlobalKey();

Future<void> _fonts() async {
  Future<ByteData> file(String path) async => ByteData.sublistView(File(path).readAsBytesSync());
  for (final (family, path) in [
    ('Plus Jakarta Sans', 'assets/fonts/plus_jakarta_sans/PlusJakartaSans-Variable.ttf'),
    ('Sora', 'assets/fonts/sora/Sora-Variable.ttf'),
    ('Manrope', 'assets/fonts/manrope/Manrope-Variable.ttf'),
  ]) {
    await (FontLoader(family)..addFont(rootBundle.load(path))).load();
  }
  final root = Platform.environment['FLUTTER_ROOT'] ?? '/opt/homebrew/share/flutter';
  final material = '$root/bin/cache/artifacts/material_fonts';
  await (FontLoader('MaterialIcons')..addFont(file('$material/MaterialIcons-Regular.otf'))).load();
  for (final family in ['Roboto', 'FlutterTest']) {
    final roboto = FontLoader(family);
    for (final weight in ['Regular', 'Medium', 'Bold', 'Black']) {
      roboto.addFont(file('$material/Roboto-$weight.ttf'));
    }
    await roboto.load();
  }
}

final _session = AuthSession(
  token: 'token',
  user: const AuthUser(
    id: 'employee-a',
    email: 'employee.a@sowaka.test',
    name: 'Employee A',
    role: 'employee',
    company: 'Sowaka',
    org: 'sowaka',
  ),
);

http.Response _json(Object body) => http.Response.bytes(
  utf8.encode(jsonEncode(body)),
  200,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

final _today = DateTime.now();
String _iso(DateTime d) => DateTime.utc(d.year, d.month, d.day).toIso8601String();

/// The 13 bills of the bills-first flow, in the order picked: (amount, days back, shop, type).
const _bills = [
  (340, 22, "Haldiram's", 'Meals'),
  (1240, 19, 'CityRide Cabs', 'Travel'),
  (280, 18, 'Chaayos', 'Meals'),
  (4380, 17, 'SkyHop Airways', 'Travel'),
  (640, 16, 'QuickAuto', 'Travel'),
  (1850, 15, 'Barbeque Nation', 'Meals'),
  (1800, 14, 'The Boardroom Lounge', 'client meet'),
  (620, 11, 'Saravana Bhavan', 'Meals'),
  (450, 10, 'Stationery Mart', null),
  (410, 8, 'Starbucks', 'Meals'),
  (2250, 6, 'Saffron Fine Dine', 'client meet'),
  (600, 3, 'CityRide Cabs', 'Travel'),
  (710, 2, 'Punjab Grill', 'Meals'),
];

/// [gate] holds every bill read after the first five open until the test lets
/// it go (the "reading" frame).
MockClient _server({bool autofill = false, Completer<void>? gate}) {
  var next = 0;
  return MockClient((request) async {
  if (request.url.path.endsWith('/reimbursements/read-bills')) {
    final count = RegExp('filename="').allMatches(latin1.decode(request.bodyBytes)).length;
    final from = next;
    next += count;
    if (from > 0) await gate?.future;
    return _json({
      'success': true,
      'bills': [
        for (final (amount, back, shop, type) in _bills.skip(from).take(count))
          {'amount': amount, 'date': _iso(_today.subtract(Duration(days: back))).substring(0, 10), 'vendor': shop, 'category': type, 'ref': null},
      ],
    });
  }
  if (request.url.path.endsWith('/reimbursements/batch')) {
    return _json({'success': true, 'batchId': 'b1', 'claims': <dynamic>[]});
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
    'claims': [
      {
        'id': 'c1',
        'category': 'travel',
        'project': 'Mumbai client demo',
        'amount': 4860,
        'expenseDate': _iso(_today.subtract(const Duration(days: 2))),
        'createdAt': _today.subtract(const Duration(days: 1)).toUtc().toIso8601String(),
        'status': 'pending',
        'note': 'Cab to the airport, flight snacks and the hotel cab back',
        'receiptName': 'photo-cab-1.jpg',
        'receipts': [
          {'name': 'photo-cab-1.jpg'},
          {'name': 'photo-food-2.jpg'},
          {'name': 'hotel-invoice.pdf'},
        ],
        'employee': {'name': 'Employee A'},
      },
    ],
    'types': autofill
        ? [
            {'id': 't1', 'name': 'Meals', 'maxLimit': 2000, 'backdateDays': 30},
            {'id': 't2', 'name': 'Travel', 'maxLimit': 25000, 'backdateDays': 30},
            {'id': 't3', 'name': 'client meet', 'maxLimit': 5000, 'backdateDays': 30},
            {'id': 't4', 'name': 'Other', 'maxLimit': 0, 'backdateDays': 30},
          ]
        : [
            {'id': 't1', 'name': 'Travel', 'maxLimit': 10000, 'backdateDays': 30},
            {'id': 't2', 'name': 'Food', 'maxLimit': 2000, 'backdateDays': 7},
            {'id': 't3', 'name': 'Internet', 'maxLimit': 1500, 'backdateDays': 30},
          ],
    'claimProjects': true,
    'maxReceipts': autofill ? 50 : 10,
    'billAutofill': autofill,
    'records': <dynamic>[],
    'balance': <String, dynamic>{},
  });
});
}

/// A receipt-looking JPEG: paper, a header bar and printed lines.
Uint8List _receipt(int shade) {
  final image = img.Image(width: 240, height: 320);
  img.fill(image, color: img.ColorRgb8(250, 248, 242));
  img.fillRect(image, x1: 20, y1: 24, x2: 220, y2: 48, color: img.ColorRgb8(shade, 90, 160));
  for (var y = 76; y < 290; y += 22) {
    img.fillRect(image, x1: 20, y1: y, x2: y % 44 == 0 ? 200 : 150, y2: y + 8, color: img.ColorRgb8(190, 190, 196));
  }
  return Uint8List.fromList(img.encodeJpg(image));
}

void main() {
  setUpAll(() async {
    if (_skip == null) await _fonts();
  });
  setUp(() => debugHasNativeGallery = true);
  tearDown(() {
    debugHasNativeGallery = null;
    debugPickPhotos = null;
  });

  testWidgets('claim with a project and several receipts', skip: _skip != null, (tester) async {
    tester.view.physicalSize = const Size(_w * _dpr, _h * _dpr);
    tester.view.devicePixelRatio = _dpr;
    final inset = FakeViewPadding(top: 59 * _dpr, bottom: 34 * _dpr);
    tester.view.padding = inset;
    tester.view.viewPadding = inset;
    addTearDown(tester.view.reset);

    // The Sowaka header, as the sowaka company sees it.
    OrgBranding.current.value = OrgBranding.of('halcyon');
    addTearDown(() => OrgBranding.current.value = OrgBranding.sowaka);
    debugPickPhotos = () async => [
      XFile.fromData(_receipt(60), name: 'IMG_1.jpg'),
      XFile.fromData(_receipt(200), name: 'IMG_2.jpg'),
      XFile.fromData(_receipt(120), name: 'IMG_3.jpg'),
    ];

    final bloc = ManagerBloc(
      session: _session,
      service: ManagerApiService(session: _session, baseUrl: 'https://example.test', client: _server()),
    );
    await tester.runAsync(() => bloc.add(const LoadManagerDashboard()));
    final controller = QuickActionsController();
    addTearDown(() async {
      bloc.dispose();
      controller.dispose();
    });
    await tester.pumpWidget(RepaintBoundary(
      key: _key,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: sowakaTheme(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(disableAnimations: true),
          child: child!,
        ),
        home: Scaffold(
          body: QuickActionsScreen(
            bloc: bloc,
            dashboard: bloc.state.dashboard!,
            controller: controller,
            profileAction: const CircleAvatar(radius: 15, backgroundColor: Color(0xFFE0E7FF), child: Text('A', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700))),
            onNotifications: () {},
            onOpenComposer: () {},
          ),
        ),
      ),
    ));

    Future<void> settle() async {
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 150)));
      await tester.pump(const Duration(milliseconds: 400));
    }

    Future<void> tapOn(Finder finder) async {
      await tester.ensureVisible(finder);
      await tester.pump();
      await tester.tap(finder);
      await settle();
    }

    final frames = <ui.Image>[];
    Future<void> shot() async {
      await settle();
      // Image.memory decodes off the test clock.
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 300)));
      await tester.pump();
      await tester.runAsync(() async {
        final boundary = _key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
        frames.add(await boundary.toImage(pixelRatio: _dpr));
      });
    }

    await settle();
    if (_detail) {
      await tapOn(find.text('Reimbursement').first);
      await tapOn(find.text('Travel').first);
      await shot();
      await tester.runAsync(() async {
        final b = await frames.last.toByteData(format: ui.ImageByteFormat.png);
        File('$_out/claims-5.png').writeAsBytesSync(b!.buffer.asUint8List());
      });
      return;
    }
    await tapOn(find.text('Reimbursement').first);
    // 1. The claims list, with the claim already sent.
    await shot();

    await tapOn(find.text('Apply').first);
    // 2. The form as it opens: project (optional), total amount, up to 10 receipts.
    await shot();

    await tapOn(find.text('Select category'));
    await tapOn(find.text('Travel').last);
    await tester.enterText(find.byKey(const ValueKey('reimbursement-project')), 'Mumbai client demo');
    await tester.enterText(find.widgetWithText(TextField, 'Enter amount'), '4860');
    await tapOn(find.text('Select date'));
    await tapOn(find.text('OK'));
    await tester.enterText(find.widgetWithText(TextField, 'Brief description...'), 'Cab to the airport, flight snacks and the hotel cab back');
    FocusManager.instance.primaryFocus?.unfocus();
    await settle();

    final add = find.byKey(const ValueKey('reimbursement-receipts-add'));
    await tapOn(add);
    // 3. Adding receipts: camera, several photos at once, or files.
    await shot();

    await tapOn(find.text('Choose from gallery'));
    await tester.ensureVisible(add);
    await settle();
    // 4. Filled, three receipts added, ready to apply.
    await shot();

    await tester.runAsync(() async {
      for (final (i, f) in frames.indexed) {
        final b = await f.toByteData(format: ui.ImageByteFormat.png);
        File('$_out/claims-${i + 1}.png').writeAsBytesSync(b!.buffer.asUint8List());
      }
    });
  });

  testWidgets('bills first: the bills by type', skip: _skip != null, (tester) async {
    tester.view.physicalSize = const Size(_w * _dpr, _h * _dpr);
    tester.view.devicePixelRatio = _dpr;
    final inset = FakeViewPadding(top: 59 * _dpr, bottom: 34 * _dpr);
    tester.view.padding = inset;
    tester.view.viewPadding = inset;
    addTearDown(tester.view.reset);
    OrgBranding.current.value = OrgBranding.of('halcyon');
    addTearDown(() => OrgBranding.current.value = OrgBranding.sowaka);
    debugPickPhotos = () async => [
      for (var i = 0; i < _bills.length; i++) XFile.fromData(_receipt(40 + i * 15), name: 'IMG_$i.jpg'),
    ];
    final gate = Completer<void>();
    final bloc = ManagerBloc(
      session: _session,
      service: ManagerApiService(session: _session, baseUrl: 'https://example.test', client: _server(autofill: true, gate: gate)),
    );
    await tester.runAsync(() => bloc.add(const LoadManagerDashboard()));
    final controller = QuickActionsController();
    addTearDown(() async {
      bloc.dispose();
      controller.dispose();
    });
    await tester.pumpWidget(RepaintBoundary(
      key: _key,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: sowakaTheme(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(disableAnimations: true),
          child: child!,
        ),
        home: Scaffold(
          body: QuickActionsScreen(
            bloc: bloc,
            dashboard: bloc.state.dashboard!,
            controller: controller,
            profileAction: const CircleAvatar(radius: 15, backgroundColor: Color(0xFFE0E7FF), child: Text('A', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700))),
            onNotifications: () {},
            onOpenComposer: () {},
          ),
        ),
      ),
    ));

    Future<void> settle() async {
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 150)));
      await tester.pump(const Duration(milliseconds: 400));
    }

    Future<void> tapOn(Finder finder) async {
      await tester.ensureVisible(finder);
      await tester.pump();
      await tester.tap(finder);
      await settle();
    }

    final frames = <ui.Image>[];
    Future<void> shot() async {
      await settle();
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 300)));
      await tester.pump();
      await tester.runAsync(() async {
        final boundary = _key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
        frames.add(await boundary.toImage(pixelRatio: _dpr));
      });
    }

    await settle();
    await tapOn(find.text('Reimbursement').first);
    // 1. Apply: the bills come first (up to 50).
    await tapOn(find.text('Apply').first);
    await shot();
    // 2. Picked: each row fills in as its bill is read.
    await tapOn(find.text('Choose from gallery'));
    await shot();
    // 3. Read: the bills by type, each with its total, cap and dates.
    gate.complete();
    await settle();
    await settle();
    await shot();
    // 4. Further down: the other types, and the bill read as Other.
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -640));
    await shot();
    // 5. Its sheet: the person picks the type.
    await tapOn(find.text('Stationery Mart'));
    await shot();
    await tapOn(find.byKey(const ValueKey('bill-sheet-Other')));
    // 6. The project typed, ready to apply as one claim per type.
    await tester.enterText(find.byKey(const ValueKey('reimbursement-project')), 'Mumbai client demo');
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -2000));
    await shot();
    // 7. Sent.
    await tapOn(find.text('Apply · 4 claims'));
    await shot();

    await tester.runAsync(() async {
      for (final (i, f) in frames.indexed) {
        final b = await f.toByteData(format: ui.ImageByteFormat.png);
        File('$_out/bills-${i + 1}.png').writeAsBytesSync(b!.buffer.asUint8List());
      }
    });
  });
}
