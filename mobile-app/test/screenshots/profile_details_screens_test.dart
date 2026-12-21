// PNGs of Documents and details (features.employeeDetails) under My Profile ›
// Work detail, drawn by Flutter's test renderer with the app's fonts. All
// people and numbers are made up.
//
//   flutter test test/screenshots/profile_details_screens_test.dart \
//     --tags screenshots --dart-define=SCREENS_OUT=<dir>
//
// Without SCREENS_OUT it is skipped, so the normal suite never runs it.
@Tags(['screenshots'])
library;

import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mobile_app/features/auth/data/auth_models.dart';
import 'package:mobile_app/features/manager/bloc/manager_bloc.dart';
import 'package:mobile_app/features/manager/data/manager_api_service.dart';
import 'package:mobile_app/features/manager/presentation/manager_screen.dart';
import 'package:mobile_app/features/profile_details/profile_details_api.dart';
import 'package:mobile_app/features/shared/image_source_sheet.dart';
import 'package:mobile_app/main.dart' show sowakaTheme;
import 'package:shared_preferences/shared_preferences.dart';

import '../lifecycle_offboarding_fake.dart';
import '../lifecycle_offboarding_shell_test.dart' show member, workspace;

const _out = String.fromEnvironment('SCREENS_OUT');
const _skip = _out == '' ? 'Screenshots: pass --dart-define=SCREENS_OUT=<dir>' : null;
const _w = 393.0;
const _h = 852.0;
const _dpr = 2.0;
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

Map<String, dynamic> _view({bool asked = false}) => {
  'enabled': true,
  'pending': asked ? 3 : 5,
  'sections': [
    {'key': 'personal', 'title': 'Personal details', 'status': 'approved', 'summary': 'Employee A · 12 Mar 1994'},
    {
      'key': 'contact',
      'title': 'Contact and address',
      'status': asked ? 'in_review' : 'todo',
      'summary': asked ? 'Bengaluru 560034' : null,
    },
    {'key': 'emergency', 'title': 'Emergency contact', 'status': 'todo'},
    {'key': 'education', 'title': 'Education and experience', 'status': 'in_review', 'summary': 'B.Tech · 2016'},
    {
      'key': 'ids',
      'title': 'Aadhaar and PAN',
      'status': asked ? 'sent_back' : 'todo',
      'hrNote': asked ? 'PAN does not match the card you uploaded. Please check it.' : null,
    },
    {'key': 'bank', 'title': 'Bank and PF', 'status': 'approved', 'summary': 'HDFC Bank •••• 4821'},
  ],
  'documents': [
    {
      'key': 'aadhaar',
      'label': 'Aadhaar card',
      'required': true,
      'status': 'approved',
      'files': [
        {'id': 'f1', 'name': 'aadhaar.pdf'},
      ],
    },
    {
      'key': 'pan',
      'label': 'PAN card',
      'required': true,
      'status': asked ? 'sent_back' : 'todo',
      'hrNote': asked ? 'The photo is blurred. Please upload a clearer one.' : null,
      'files': asked
          ? [
              {'id': 'f2', 'name': 'pan.jpg'},
            ]
          : [],
    },
    {'key': 'education', 'label': 'Degree certificate', 'required': true, 'status': asked ? 'in_review' : 'todo', 'files': []},
    {'key': 'relieving', 'label': 'Relieving letter', 'required': false, 'status': 'todo', 'files': []},
    {'key': 'payslips', 'label': 'Last 3 payslips', 'required': false, 'status': 'todo', 'files': []},
  ],
  'values': {
    'personal': {'fullName': 'Employee A', 'dob': '1994-03-12', 'gender': 'Female', 'maritalStatus': 'Single', 'nationality': 'Indian'},
    'bank': {'holderName': 'Employee A', 'bankName': 'HDFC Bank', 'ifsc': 'HDFC0001234', 'accountLast4': '4821', 'uanLast4': '7730'},
    'ids': asked ? {'aadhaarLast4': '5512', 'panLast4': '123F'} : {},
  },
  'prefill': {'fullName': 'Employee A', 'mobile': '9876543210'},
  'options': {
    'genders': ['Female', 'Male', 'Other'],
    'marital': ['Single', 'Married', 'Other'],
    'relations': ['Parent', 'Spouse', 'Sibling', 'Friend', 'Other'],
  },
};

void main() {
  setUpAll(() async {
    if (_skip == null) await _fonts();
  });
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(() {
    FakeLifecycle.uninstall();
    ProfileDetailsApi.testOverride = null;
    debugHasNativeGallery = null;
  });

  testWidgets('documents and details', skip: _skip != null, (tester) async {
    tester.view.physicalSize = const Size(_w * _dpr, _h * _dpr);
    tester.view.devicePixelRatio = _dpr;
    final inset = FakeViewPadding(top: 59 * _dpr, bottom: 34 * _dpr);
    tester.view.padding = inset;
    tester.view.viewPadding = inset;
    addTearDown(tester.view.reset);
    (FakeLifecycle()..enabled = false).install();
    debugHasNativeGallery = true;

    var asked = false;
    ProfileDetailsApi.testOverride = (s) => ProfileDetailsApi(
      session: s,
      baseUrl: 'https://example.test',
      client: MockClient(
        (_) async => http.Response.bytes(
          utf8.encode(jsonEncode(_view(asked: asked))),
          200,
          headers: {'content-type': 'application/json; charset=utf-8'},
        ),
      ),
    );

    const session = AuthSession(
      token: 't',
      user: AuthUser(
        id: 'ravi',
        email: 'employee.a@sowaka.test',
        name: 'Employee A',
        role: 'employee',
        company: 'Sowaka',
        org: 'sowaka',
        designation: 'Design Lead',
        department: 'Design',
        managerName: 'Employee B',
        joiningDate: '2021-06-14T00:00:00.000Z',
        employmentType: 'full_time',
      ),
    );
    final team = [
      member(userId: 'meera', name: 'Employee B', isManager: true),
      member(userId: 'ravi', name: 'Employee A', isSelf: true),
    ];

    final frames = <(String, ui.Image)>[];
    Future<void> shot(String caption) async {
      await tester.pumpAndSettle();
      await tester.runAsync(() async {
        final boundary = _key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
        frames.add((caption, await boundary.toImage(pixelRatio: _dpr)));
      });
    }

    Future<ManagerBloc> shell() async {
      final bloc = ManagerBloc(
        session: session,
        service: ManagerApiService(session: session, baseUrl: 'https://example.test', client: workspace(team)),
      );
      await bloc.add(const LoadManagerDashboard());
      await tester.pumpWidget(
        RepaintBoundary(
          key: _key,
          child: MaterialApp(
            debugShowCheckedModeBanner: false,
            theme: sowakaTheme(),
            builder: (context, child) => MediaQuery(data: MediaQuery.of(context).copyWith(disableAnimations: true), child: child!),
            home: ManagerScreen(session: session, bloc: bloc),
          ),
        ),
      );
      await tester.pumpAndSettle(const Duration(seconds: 1));
      await tester.tap(find.byWidgetPredicate((w) => w.runtimeType.toString() == '_ProfileAvatarAction').first);
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
      await tester.pumpAndSettle();
      return bloc;
    }

    Future<void> scrollTo(Finder f, {double alignment = 0.0}) async {
      await tester.ensureVisible(f);
      await tester.pumpAndSettle();
      if (alignment != 0) {
        await tester.drag(find.byKey(const ValueKey('profile-screen')), Offset(0, alignment));
        await tester.pumpAndSettle();
      }
    }

    // 1. My Profile › Work detail: the red count on the tab.
    final bloc = await shell();
    await shot('1  Work detail, 5 pending');

    // 2. Scrolled to the section: pending first.
    await scrollTo(find.byKey(const ValueKey('profile-details')));
    await shot('2  Pending first');

    // 3. Further down: sent, and if you have them.
    await scrollTo(find.text('IF YOU HAVE THEM'));
    await tester.drag(find.text('IF YOU HAVE THEM'), const Offset(0, -260));
    await shot('3  Sent, and if you have them');

    // 4. Upload: the sheet.
    final upload = find.widgetWithText(OutlinedButton, 'Upload').last;
    await tester.ensureVisible(upload);
    await tester.pumpAndSettle();
    await tester.tap(upload);
    await shot('4  Upload: photo or file');
    await tester.tapAt(const Offset(_w / 2, 120));
    await tester.pumpAndSettle();

    // 5. HR asked again, with their note.
    await tester.pumpWidget(const SizedBox.shrink());
    bloc.dispose();
    await tester.pump(const Duration(seconds: 30));
    asked = true;
    final bloc2 = await shell();
    await scrollTo(find.byKey(const ValueKey('profile-details')));
    await shot('5  HR asked again');

    // 6. Filling a section.
    await tester.tap(find.byKey(const ValueKey('details-asked-ids')).evaluate().isEmpty
        ? find.text('Fill in').first
        : find.descendant(of: find.byKey(const ValueKey('details-asked-ids')), matching: find.byType(FilledButton)));
    await tester.pumpAndSettle();
    await shot('6  Fill in again');
    await tester.pageBack();
    await tester.pumpAndSettle();

    // 7. Emergency contact form.
    final fill = find.widgetWithText(OutlinedButton, 'Fill in').last;
    await tester.ensureVisible(fill);
    await tester.pumpAndSettle();
    await tester.tap(fill);
    await tester.pumpAndSettle();
    await shot('7  A section to fill');
    await tester.pageBack();
    await tester.pumpAndSettle();

    // 8. An approved section: read only.
    final bank = find.byKey(const ValueKey('details-section-bank'));
    await tester.ensureVisible(bank);
    await tester.pumpAndSettle();
    await tester.tap(bank);
    await tester.pumpAndSettle();
    await shot('8  Approved: read only');

    await tester.pumpWidget(const SizedBox.shrink());
    bloc2.dispose();
    await tester.pump(const Duration(seconds: 30));

    await tester.runAsync(() async {
      Future<void> write(String name, List<(String, ui.Image)> list) async {
        const gap = 40.0, top = 90.0;
        final width = (list.length * _w + (list.length + 1) * gap) * _dpr;
        final height = (_h + top + gap) * _dpr;
        final recorder = ui.PictureRecorder();
        final canvas = Canvas(recorder);
        canvas.drawRect(Rect.fromLTWH(0, 0, width, height), Paint()..color = const Color(0xFFF4F5F7));
        for (final (i, (caption, image)) in list.indexed) {
          final x = (gap + i * (_w + gap)) * _dpr;
          final text = TextPainter(
            text: TextSpan(text: caption, style: const TextStyle(fontFamily: 'Sora', fontSize: 20 * _dpr, fontWeight: FontWeight.w700, color: Color(0xFF111827))),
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
        File('$_out/$name').writeAsBytesSync(bytes!.buffer.asUint8List());
      }

      await write('documents-and-details-1-employee.png', frames.sublist(0, 4));
      await write('documents-and-details-2-asked-again.png', frames.sublist(4));
      for (final (i, (_, f)) in frames.indexed) {
        final b = await f.toByteData(format: ui.ImageByteFormat.png);
        File('$_out/documents-and-details-screen-${i + 1}.png').writeAsBytesSync(b!.buffer.asUint8List());
      }
    });
  });
}
