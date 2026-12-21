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
import 'package:mobile_app/features/shared/photo_viewer.dart';
import 'package:mobile_app/features/shared/org_branding.dart';
import 'package:mobile_app/main.dart' show sowakaTheme;
import 'package:shared_preferences/shared_preferences.dart';

import '../lifecycle_offboarding_fake.dart';
import '../lifecycle_offboarding_shell_test.dart' show member, workspace;

const _out = String.fromEnvironment('SCREENS_OUT');
const _skip = _out == ''
    ? 'Screenshots: pass --dart-define=SCREENS_OUT=<dir>'
    : null;
const _w = 393.0;
const _h = 852.0;
const _dpr = 2.0;
final _key = GlobalKey();

Future<void> _fonts() async {
  Future<ByteData> file(String path) async =>
      ByteData.sublistView(File(path).readAsBytesSync());
  for (final (family, path) in [
    (
      'Plus Jakarta Sans',
      'assets/fonts/plus_jakarta_sans/PlusJakartaSans-Variable.ttf',
    ),
    ('Sora', 'assets/fonts/sora/Sora-Variable.ttf'),
    ('Manrope', 'assets/fonts/manrope/Manrope-Variable.ttf'),
  ]) {
    await (FontLoader(family)..addFont(rootBundle.load(path))).load();
  }
  final root =
      Platform.environment['FLUTTER_ROOT'] ?? '/opt/homebrew/share/flutter';
  final material = '$root/bin/cache/artifacts/material_fonts';
  await (FontLoader(
    'MaterialIcons',
  )..addFont(file('$material/MaterialIcons-Regular.otf'))).load();
  for (final family in ['Roboto', 'FlutterTest']) {
    final roboto = FontLoader(family);
    for (final weight in ['Regular', 'Medium', 'Bold', 'Black']) {
      roboto.addFont(file('$material/Roboto-$weight.ttf'));
    }
    await roboto.load();
  }
}

Map<String, dynamic> _view({bool asked = false, bool firstJob = false}) => {
  'enabled': true,
  'pending': (asked ? 3 : 5) + (firstJob ? 0 : 1),
  'sections': [
    {
      'key': 'personal',
      'title': 'Personal details',
      'status': 'approved',
      'summary': 'Employee A · 12 Mar 1994',
    },
    {
      'key': 'contact',
      'title': 'Contact and address',
      'status': asked ? 'in_review' : 'todo',
      'summary': asked ? 'Bengaluru 560034' : null,
    },
    {'key': 'emergency', 'title': 'Emergency contact', 'status': 'todo'},
    {
      'key': 'education',
      'title': 'Education and experience',
      'status': 'in_review',
      'summary': 'B.Tech · 2016',
    },
    {
      'key': 'ids',
      'title': 'Aadhaar and PAN',
      'status': asked ? 'sent_back' : 'todo',
      'hrNote': asked
          ? 'PAN does not match the card you uploaded. Please check it.'
          : null,
    },
    {
      'key': 'bank',
      'title': 'Bank and PF',
      'status': 'approved',
      'summary': 'HDFC Bank •••• 4821',
    },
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
      'hrNote': asked
          ? 'The photo is blurred. Please upload a clearer one.'
          : null,
      'files': asked
          ? [
              {'id': 'f2', 'name': 'pan.jpg'},
            ]
          : [],
    },
    {
      'key': 'education',
      'label': 'Degree certificate',
      'required': true,
      'status': asked ? 'in_review' : 'todo',
      'files': [],
    },
    {
      'key': 'relieving',
      'label': 'Relieving letter',
      'required': false,
      'status': 'todo',
      'files': [],
    },
    if (!firstJob)
      {
        'key': 'last_payslip',
        'label': "Last company's payslip",
        'required': true,
        'status': 'todo',
        'firstJobChoice': true,
        'files': [],
      },
  ],
  'values': {
    'personal': {
      'fullName': 'Employee A',
      'dob': '1994-03-12',
      'gender': 'Female',
      'maritalStatus': 'Single',
      'nationality': 'Indian',
    },
    'bank': {
      'holderName': 'Employee A',
      'bankName': 'HDFC Bank',
      'ifsc': 'HDFC0001234',
      'accountLast4': '4821',
      'uanLast4': '7730',
    },
    'ids': asked ? {'aadhaarLast4': '5512', 'panLast4': '123F'} : {},
  },
  'prefill': {'fullName': 'Employee A', 'mobile': '9876543210'},
  'options': {
    'genders': ['Female', 'Male', 'Other'],
    'marital': ['Single', 'Married', 'Other'],
    'relations': ['Parent', 'Spouse', 'Sibling', 'Friend', 'Other'],
  },
};

Map<String, dynamic> _complete() => {
  'enabled': true,
  'pending': 0,
  'sections': [
    for (final (k, t) in [
      ('personal', 'Personal details'),
      ('contact', 'Contact and address'),
      ('emergency', 'Emergency contact'),
      ('education', 'Education and experience'),
      ('ids', 'Aadhaar and PAN'),
      ('bank', 'Bank and PF'),
    ])
      {'key': k, 'title': t, 'status': 'approved'},
  ],
  'documents': [
    for (final (k, l, f, type, size, req) in [
      (
        'aadhaar',
        'Aadhaar card',
        'aadhaar.pdf',
        'application/pdf',
        412000,
        true,
      ),
      ('pan', 'PAN card', 'pan.jpg', 'image/jpeg', 202752, true),
      (
        'education',
        'Degree certificate',
        'degree.pdf',
        'application/pdf',
        1468000,
        true,
      ),
      (
        'address',
        'Address proof',
        'address-proof.pdf',
        'application/pdf',
        356000,
        true,
      ),
      (
        'relieving',
        'Relieving letter',
        'relieving-letter.pdf',
        'application/pdf',
        188000,
        false,
      ),
      (
        'payslips',
        'Last 3 payslips',
        'payslips.pdf',
        'application/pdf',
        540000,
        false,
      ),
    ])
      {
        'key': k,
        'label': l,
        'required': req,
        'status': 'approved',
        'reviewedAt': '2026-12-18T06:30:00.000Z',
        'files': [
          {'id': k, 'name': f, 'contentType': type, 'size': size},
        ],
      },
  ],
  'values': {
    'personal': {
      'fullName': 'Employee A',
      'dob': '1994-03-12',
      'gender': 'Female',
      'maritalStatus': 'Single',
      'nationality': 'Indian',
    },
    'contact': {
      'mobile': '98765 43210',
      'current': {
        'line': '14, 5th Cross, Koramangala',
        'city': 'Bengaluru',
        'state': 'Karnataka',
        'pin': '560034',
      },
      'permanentSame': true,
    },
    'emergencyContact': {
      'name': 'Employee C',
      'relation': 'Parent',
      'phone': '98450 12345',
    },
    'education': {
      'qualification': 'Graduate',
      'institution': 'RV College of Engineering',
      'year': '2016',
    },
    'experience': {
      'firstJob': false,
      'jobs': [
        {
          'company': 'Company X',
          'role': 'Product Designer',
          'from': '2016-07',
          'to': '2021-05',
        },
      ],
    },
    'ids': {'aadhaarLast4': '5512', 'panLast4': '123F'},
    'bank': {
      'holderName': 'Employee A',
      'bankName': 'HDFC Bank',
      'ifsc': 'HDFC0001234',
      'accountLast4': '4821',
      'uanLast4': '7730',
      'nominees': [
        {'name': 'Employee C', 'relation': 'Parent', 'share': 100},
      ],
    },
  },
  'prefill': {'fullName': 'Employee A'},
  'options': {},
};

/// A stand-in ID card photo for the viewer.
Future<List<int>> _cardPhoto() async {
  const w = 860.0, h = 540.0;
  final recorder = ui.PictureRecorder();
  final c = Canvas(recorder);
  c.drawRRect(
    RRect.fromRectAndRadius(
      const Rect.fromLTWH(0, 0, w, h),
      const Radius.circular(28),
    ),
    Paint()..color = const Color(0xFFDCEBF7),
  );
  c.drawRect(
    const Rect.fromLTWH(0, 0, w, 90),
    Paint()..color = const Color(0xFF1F4E79),
  );
  void text(
    String t,
    double x,
    double y,
    double size, {
    Color color = const Color(0xFF1F2937),
    FontWeight weight = FontWeight.w600,
  }) {
    (TextPainter(
      text: TextSpan(
        text: t,
        style: TextStyle(
          fontFamily: 'Sora',
          fontSize: size,
          fontWeight: weight,
          color: color,
        ),
      ),
      textDirection: TextDirection.ltr,
    )..layout()).paint(c, Offset(x, y));
  }

  text(
    'SAMPLE ID CARD',
    40,
    24,
    34,
    color: Colors.white,
    weight: FontWeight.w700,
  );
  c.drawRRect(
    RRect.fromRectAndRadius(
      const Rect.fromLTWH(40, 130, 180, 220),
      const Radius.circular(12),
    ),
    Paint()..color = const Color(0xFF9DB8CF),
  );
  text(
    'Name',
    260,
    140,
    24,
    color: const Color(0xFF4B5563),
    weight: FontWeight.w500,
  );
  text('EMPLOYEE A', 260, 172, 36);
  text(
    'Number',
    260,
    240,
    24,
    color: const Color(0xFF4B5563),
    weight: FontWeight.w500,
  );
  text('XXXXX0000X', 260, 272, 36);
  text(
    'Not a real document',
    40,
    470,
    24,
    color: const Color(0xFF6B7280),
    weight: FontWeight.w500,
  );
  final image = await recorder.endRecording().toImage(w.toInt(), h.toInt());
  return (await image.toByteData(
    format: ui.ImageByteFormat.png,
  ))!.buffer.asUint8List();
}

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
    OrgBranding.current.value = OrgBranding.of('halcyon');
    addTearDown(() => OrgBranding.current.value = OrgBranding.sowaka);

    final card = (await tester.runAsync(_cardPhoto))!;
    var mode = 'start';
    ProfileDetailsApi.testOverride = (s) => ProfileDetailsApi(
      session: s,
      baseUrl: 'https://example.test',
      client: MockClient((req) async {
        if (req.url.path.contains('/files/')) {
          return http.Response.bytes(
            card,
            200,
            headers: {'content-type': 'image/png'},
          );
        }
        if (req.url.path.endsWith('/first-job')) mode = 'firstjob';
        final body = switch (mode) {
          'asked' => _view(asked: true),
          'firstjob' => _view(firstJob: true),
          'complete' => _complete(),
          _ => _view(),
        };
        return http.Response.bytes(
          utf8.encode(jsonEncode(body)),
          200,
          headers: {'content-type': 'application/json; charset=utf-8'},
        );
      }),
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
    Future<ui.Image> grab() async {
      await tester.pumpAndSettle();
      return (await tester.runAsync(() async {
        final boundary =
            _key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
        return boundary.toImage(pixelRatio: _dpr);
      }))!;
    }

    Future<void> shot(String caption) async =>
        frames.add((caption, await grab()));

    ManagerBloc? bloc;
    Future<void> shell() async {
      if (bloc != null) {
        await tester.pumpWidget(const SizedBox.shrink());
        bloc!.dispose();
        await tester.pump(const Duration(seconds: 30));
      }
      final b = bloc = ManagerBloc(
        session: session,
        service: ManagerApiService(
          session: session,
          baseUrl: 'https://example.test',
          client: workspace(team),
        ),
      );
      await b.add(const LoadManagerDashboard());
      await tester.pumpWidget(
        RepaintBoundary(
          key: _key,
          child: MaterialApp(
            debugShowCheckedModeBanner: false,
            theme: sowakaTheme(),
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(context).copyWith(disableAnimations: true),
              child: child!,
            ),
            home: ManagerScreen(session: session, bloc: b),
          ),
        ),
      );
      await tester.pumpAndSettle(const Duration(seconds: 1));
      await tester.tap(
        find
            .byWidgetPredicate(
              (w) => w.runtimeType.toString() == '_ProfileAvatarAction',
            )
            .first,
      );
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 100)),
      );
      await tester.pumpAndSettle();
    }

    // ── While things are pending ──
    await shell();
    await shot('1  Work detail, 6 pending');
    await tester.ensureVisible(find.byKey(const ValueKey('profile-details')));
    await tester.drag(
      find.byKey(const ValueKey('details-toggle')),
      const Offset(0, -120),
    );
    await shot('2  Closed: count and chevron');
    await tester.tap(find.byKey(const ValueKey('details-toggle')));
    await tester.pumpAndSettle();
    await tester.drag(
      find.byKey(const ValueKey('details-toggle')),
      const Offset(0, -260),
    );
    await shot('3  Opened: no status words');
    await tester.ensureVisible(find.text('IF YOU HAVE THEM'));
    await tester.drag(find.text('IF YOU HAVE THEM'), const Offset(0, -200));
    await shot('4  With HR, and if you have them');

    // ── Last company's payslip ──
    await tester.ensureVisible(find.text("Last company's payslip"));
    await tester.tap(find.text("Last company's payslip"));
    await tester.pumpAndSettle();
    await shot("5  Payslip: first company or upload");
    await tester.tap(find.byKey(const ValueKey('details-first-job')));
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 100)),
    );
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 1));
    await shot('6  First company: off the list');
    await tester.pump(const Duration(seconds: 5));

    // ── Asked again: plain rows; HR's note on top once opened ──
    mode = 'asked';
    await shell();
    await tester.ensureVisible(find.byKey(const ValueKey('details-toggle')));
    await tester.drag(
      find.byKey(const ValueKey('details-toggle')),
      const Offset(0, -300),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('details-toggle')));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const ValueKey('details-doc-pan')));
    await tester.pumpAndSettle();
    // The list in the middle of the screen.
    await tester.dragFrom(
      const Offset(196, 600),
      Offset(
        0,
        330 - tester.getTopLeft(find.byKey(const ValueKey('details-doc-pan'))).dy,
      ),
    );
    await tester.pumpAndSettle();
    await shot('7  Asked again: with the others');
    await tester.tap(find.byKey(const ValueKey('details-doc-pan')));
    await tester.pumpAndSettle();
    await shot("8  Opened: HR's note on top");
    Navigator.of(
      tester.element(find.byKey(const ValueKey('details-sheet-upload'))),
    ).pop();
    await tester.pumpAndSettle();
    await tester.ensureVisible(
      find.byKey(const ValueKey('details-section-ids')),
    );
    await tester.pumpAndSettle();
    await tester.tap(
      find.descendant(
        of: find.byKey(const ValueKey('details-section-ids')),
        matching: find.text('Fill in'),
      ),
    );
    await tester.pumpAndSettle();
    await shot("9  A section: HR's note on top");

    // ── Complete ──
    mode = 'complete';
    await shell();
    await shot('7  Complete: no count');
    await tester.ensureVisible(find.text('Gender'));
    await tester.drag(find.text('Gender'), const Offset(0, -150));
    await shot('8  Their details, as Work detail');
    final docsTab = find.text('Documentation');
    await tester.ensureVisible(docsTab);
    await tester.pumpAndSettle();
    await tester.tap(docsTab);
    await shot('9  Documentation tab');
    await tester.tap(find.text('PAN card'));
    for (var i = 0; i < 6; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 250)),
      );
      await tester.pump(const Duration(milliseconds: 100));
    }
    final photo = tester.widget<Image>(
      find.descendant(
        of: find.byType(PhotoViewer),
        matching: find.byType(Image),
      ),
    );
    await tester.runAsync(
      () =>
          precacheImage(photo.image, tester.element(find.byType(PhotoViewer))),
    );
    await tester.pump();
    await shot('10  A tap opens it');
    await tester.tap(find.byTooltip('Close'));

    // The whole Work detail tab, top to bottom.
    await shell();
    tester.view.physicalSize = const Size(_w * _dpr, 2300 * _dpr);
    await tester.pumpAndSettle();
    final tall = await grab();
    tester.view.physicalSize = const Size(_w * _dpr, _h * _dpr);

    await tester.pumpWidget(const SizedBox.shrink());
    bloc!.dispose();
    await tester.pump(const Duration(minutes: 5));

    await tester.runAsync(() async {
      Future<void> write(String name, List<(String, ui.Image)> list) async {
        const gap = 40.0, top = 90.0;
        final width = (list.length * _w + (list.length + 1) * gap) * _dpr;
        final height = (_h + top + gap) * _dpr;
        final recorder = ui.PictureRecorder();
        final canvas = Canvas(recorder);
        canvas.drawRect(
          Rect.fromLTWH(0, 0, width, height),
          Paint()..color = const Color(0xFFF4F5F7),
        );
        for (final (i, (caption, image)) in list.indexed) {
          final x = (gap + i * (_w + gap)) * _dpr;
          final text = TextPainter(
            text: TextSpan(
              text: caption,
              style: const TextStyle(
                fontFamily: 'Sora',
                fontSize: 20 * _dpr,
                fontWeight: FontWeight.w700,
                color: Color(0xFF111827),
              ),
            ),
            textDirection: TextDirection.ltr,
          )..layout(maxWidth: _w * _dpr);
          text.paint(canvas, Offset(x, 30 * _dpr));
          final dst = Rect.fromLTWH(x, top * _dpr, _w * _dpr, _h * _dpr);
          canvas.save();
          canvas.clipRRect(
            RRect.fromRectAndRadius(dst, const Radius.circular(28 * _dpr)),
          );
          canvas.drawImage(image, dst.topLeft, Paint());
          canvas.restore();
        }
        final image = await recorder.endRecording().toImage(
          width.round(),
          height.round(),
        );
        final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
        File('$_out/$name').writeAsBytesSync(bytes!.buffer.asUint8List());
      }

      await write('profile-1-pending.png', frames.sublist(0, 4));
      await write('profile-2-last-payslip.png', frames.sublist(4, 6));
      await write('profile-3-asked-again.png', frames.sublist(6, 9));
      await write('profile-4-complete.png', frames.sublist(9));
      final b = await tall.toByteData(format: ui.ImageByteFormat.png);
      File(
        '$_out/profile-5-whole-work-detail.png',
      ).writeAsBytesSync(b!.buffer.asUint8List());
    });
    await tester.pump(const Duration(minutes: 5));
  });
}
