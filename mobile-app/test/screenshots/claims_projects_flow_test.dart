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
import 'package:mobile_app/features/shared/photo_viewer.dart';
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
    final body = latin1.decode(request.bodyBytes);
    final count = RegExp('filename="').allMatches(body).length;
    // Each bill photo carries its number ("BILL#7") in its bytes, so a read
    // answers for its own photo whatever order the requests arrive in.
    final numbers = [for (final m in RegExp(r'BILL#(\d+)#').allMatches(body)) int.parse(m.group(1)!)];
    final from = next;
    next += count;
    if (from > 0) await gate?.future;
    final picked = numbers.length == count ? numbers : [for (var i = from; i < from + count; i++) i];
    return _json({
      'success': true,
      'bills': [
        for (final i in picked)
          if (i < _bills.length)
            {'amount': _bills[i].$1, 'date': _iso(_today.subtract(Duration(days: _bills[i].$2))).substring(0, 10), 'vendor': _bills[i].$3, 'category': _bills[i].$4, 'ref': null},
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

/// Frames side by side, a caption over each, as one PNG.
Future<void> _strip(String path, List<ui.Image> list, List<String> captions) async {
  const gap = 40.0, top = 90.0;
  final width = (list.length * _w + (list.length + 1) * gap) * _dpr;
  final height = (_h + top + gap) * _dpr;
  final recorder = ui.PictureRecorder();
  final canvas = Canvas(recorder);
  canvas.drawRect(Rect.fromLTWH(0, 0, width, height), Paint()..color = const Color(0xFFF4F5F7));
  for (final (i, image) in list.indexed) {
    final x = (gap + i * (_w + gap)) * _dpr;
    final text = TextPainter(
      text: TextSpan(text: captions[i], style: const TextStyle(fontFamily: 'Sora', fontSize: 20 * _dpr, fontWeight: FontWeight.w700, color: Color(0xFF111827))),
      textDirection: TextDirection.ltr,
    )..layout(maxWidth: _w * _dpr);
    text.paint(canvas, Offset(x, 30 * _dpr));
    final dst = Rect.fromLTWH(x, top * _dpr, _w * _dpr, _h * _dpr);
    canvas.save();
    canvas.clipRRect(RRect.fromRectAndRadius(dst, const Radius.circular(28 * _dpr)));
    canvas.drawImage(image, dst.topLeft, Paint());
    canvas.restore();
  }
  final image = await recorder.endRecording().toImage(width.round(), height.round());
  final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
  File(path).writeAsBytesSync(bytes!.buffer.asUint8List());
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

/// A printed bill for [_bills] entry [i]: the shop, the date, items and the total.
Uint8List _billPhoto(int i) {
  final (amount, back, shop, _) = _bills[i];
  final day = _today.subtract(Duration(days: back));
  final image = img.Image(width: 480, height: 720);
  img.fill(image, color: img.ColorRgb8(250, 248, 242));
  final ink = img.ColorRgb8(40, 40, 48);
  final grey = img.ColorRgb8(120, 120, 128);
  img.drawString(image, shop.toUpperCase(), font: img.arial24, x: 30, y: 40, color: ink);
  img.drawString(image, 'GSTIN 27AAXXX1234X1Z5', font: img.arial14, x: 30, y: 80, color: grey);
  img.drawString(image, 'Date: ${day.day.toString().padLeft(2, '0')}/${day.month.toString().padLeft(2, '0')}/${day.year}', font: img.arial14, x: 30, y: 104, color: grey);
  img.fillRect(image, x1: 30, y1: 136, x2: 450, y2: 138, color: grey);
  final items = [(amount * .55).round(), (amount * .3).round()];
  for (final (j, v) in items.indexed) {
    img.drawString(image, 'Item ${j + 1}', font: img.arial14, x: 30, y: 160 + j * 30, color: ink);
    img.drawString(image, 'Rs $v.00', font: img.arial14, x: 360, y: 160 + j * 30, color: ink);
  }
  final tax = amount - items[0] - items[1];
  img.drawString(image, 'GST', font: img.arial14, x: 30, y: 230, color: grey);
  img.drawString(image, 'Rs $tax.00', font: img.arial14, x: 360, y: 230, color: grey);
  img.fillRect(image, x1: 30, y1: 270, x2: 450, y2: 272, color: grey);
  img.drawString(image, 'TOTAL', font: img.arial24, x: 30, y: 292, color: ink);
  img.drawString(image, 'Rs $amount.00', font: img.arial24, x: 300, y: 292, color: ink);
  img.drawString(image, 'Thank you! Visit again', font: img.arial14, x: 150, y: 640, color: grey);
  // The number rides after the image, where a viewer never reads it.
  return Uint8List.fromList([...img.encodeJpg(image, quality: 90), ...latin1.encode('BILL#$i#')]);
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

  testWidgets('bills first: the bills by week', skip: _skip != null, (tester) async {
    tester.view.physicalSize = const Size(_w * _dpr, _h * _dpr);
    tester.view.devicePixelRatio = _dpr;
    final inset = FakeViewPadding(top: 59 * _dpr, bottom: 34 * _dpr);
    tester.view.padding = inset;
    tester.view.viewPadding = inset;
    addTearDown(tester.view.reset);
    OrgBranding.current.value = OrgBranding.of('halcyon');
    addTearDown(() => OrgBranding.current.value = OrgBranding.sowaka);
    debugPickPhotos = () async => [
      for (var i = 0; i < _bills.length; i++) XFile.fromData(_billPhoto(i), name: 'IMG_$i.jpg'),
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
    final captions = <String>[];
    Future<void> frame(String caption) async {
      captions.add(caption);
      await shot();
    }

    // 1. Apply: the bills page, how to take them and the Upload button.
    await tapOn(find.text('Apply').first);
    await frame('1  Apply: the bills page');
    // 2. Upload: the three ways to pick.
    await tapOn(find.byKey(const ValueKey('bills-upload')));
    await frame('2  Upload: camera, gallery, files');
    // 3. Picked: read as they go.
    await tapOn(find.text('Choose from gallery'));
    await frame('3  Reading the bills');
    gate.complete();
    await settle();
    await settle();
    // 4. Read: a table for each week of the bills' dates.
    await frame('4  Bills by week, as a table');
    // 5. Add project on the week of 30 Nov: its name and its bills.
    final week2 = _today.subtract(Duration(days: _today.weekday - 1 + 21));
    final day2 = DateTime(week2.year, week2.month, week2.day);
    await tapOn(find.byKey(ValueKey('week-add-project-${day2.toIso8601String()}')));
    await tester.enterText(find.byKey(const ValueKey('project-name')), 'Mumbai client demo');
    final sheet = find.byType(BottomSheet);
    for (final shop in ['CityRide Cabs', 'SkyHop Airways', 'QuickAuto']) {
      await tapOn(find.descendant(of: sheet, matching: find.text(shop)).first);
    }
    FocusManager.instance.primaryFocus?.unfocus();
    await frame('5  Add project: name it, pick its bills');
    await tapOn(find.byKey(const ValueKey('project-save')));
    await tester.ensureVisible(find.byKey(const ValueKey('week-project-Mumbai client demo')));
    await tester.drag(find.byType(Scrollable).first, const Offset(0, 160));
    await frame('6  The week with its project');
    // 7. A bill tapped: the photo, whole.
    final skyRow = find.ancestor(
      of: find.text('SkyHop Airways'),
      matching: find.byWidgetPredicate((w) => w.key is ValueKey && '${(w.key as ValueKey).value}'.startsWith('bill-row-')),
    );
    final n = '${(tester.widget(skyRow.first).key as ValueKey).value}'.substring('bill-row-'.length);
    await tester.tap(find.byKey(ValueKey('bill-thumb-$n')));
    for (var i = 0; i < 6; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 200)));
      await tester.pump(const Duration(milliseconds: 100));
    }
    final photo = tester.widget<Image>(find.descendant(of: find.byType(PhotoViewer), matching: find.byType(Image)));
    await tester.runAsync(() => precacheImage(photo.image, tester.element(find.byType(PhotoViewer))));
    await tester.pump();
    await frame('7  Tap a bill to see it');
    await tester.tap(find.byTooltip('Close'));
    await settle();
    // 8. A later week, with the bill read as Other.
    await tester.scrollUntilVisible(find.text('Stationery Mart'), 300, scrollable: find.byType(Scrollable).first);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -200));
    await frame('8  Next week: one needs a type');
    // 9. Its sheet.
    await tapOn(find.text('Stationery Mart'));
    await frame('9  Pick its type');
    await tapOn(find.byKey(const ValueKey('bill-sheet-Other')));
    // 10. Ready.
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -3000));
    await frame('10  The note is theirs to write');
    // 11. The note written: Apply.
    await tester.enterText(find.byKey(const ValueKey('bills-note')), 'Mumbai client visit and office supplies');
    FocusManager.instance.primaryFocus?.unfocus();
    await settle();
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -3000));
    await frame('11  A note added: Apply');
    // 12. Sent.
    final apply = find.textContaining('Apply ·');
    await tapOn(apply);
    await frame('12  Sent');

    await tester.runAsync(() async {
      for (final (i, f) in frames.indexed) {
        final b = await f.toByteData(format: ui.ImageByteFormat.png);
        File('$_out/bills-${(i + 1).toString().padLeft(2, '0')}.png').writeAsBytesSync(b!.buffer.asUint8List());
      }
      await _strip('$_out/reimbursement-1-upload.png', frames.sublist(0, 4), captions.sublist(0, 4));
      await _strip('$_out/reimbursement-2-projects.png', frames.sublist(4, 7), captions.sublist(4, 7));
      await _strip('$_out/reimbursement-3-send.png', frames.sublist(7), captions.sublist(7));
    });
  });
  testWidgets('calendar: Apply Leave, and Back returns to the calendar', skip: _skip != null, (tester) async {
    tester.view.physicalSize = const Size(_w * _dpr, _h * _dpr);
    tester.view.devicePixelRatio = _dpr;
    final inset = FakeViewPadding(top: 59 * _dpr, bottom: 34 * _dpr);
    tester.view.padding = inset;
    tester.view.viewPadding = inset;
    addTearDown(tester.view.reset);
    OrgBranding.current.value = OrgBranding.of('halcyon');
    addTearDown(() => OrgBranding.current.value = OrgBranding.sowaka);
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

    final frames = <ui.Image>[];
    final captions = <String>[];
    Future<void> frame(String caption) async {
      await settle();
      captions.add(caption);
      await tester.runAsync(() async {
        final boundary = _key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
        frames.add(await boundary.toImage(pixelRatio: _dpr));
      });
    }

    await settle();
    controller.openCalendar();
    await settle();
    // A day ahead this month (or next month's first days, late in a month).
    final ahead = _today.add(const Duration(days: 3));
    if (ahead.month != _today.month) {
      await tester.tap(find.byIcon(Icons.chevron_right).first);
      await settle();
    }
    await tester.tap(find.text('${ahead.day}').last);
    await frame('1  Calendar: a day, Apply Leave');
    await tester.tap(find.text('Apply Leave').last);
    await frame('2  The leave form');
    controller.handleBack();
    await frame('3  Back: the calendar again');

    await tester.runAsync(() => _strip('$_out/leave-from-calendar.png', frames, captions));
  });
}
