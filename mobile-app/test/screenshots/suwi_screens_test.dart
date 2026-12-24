// PNGs of Suwi in the app, drawn by Flutter's test renderer from the app's own
// widgets, fonts and the mascot's shader: the mascot over the real shell, its
// shapes over time, and the chat in each of its states.
//
//   flutter test test/screenshots/suwi_screens_test.dart --tags screenshots \
//     --dart-define=SCREENS_OUT=<dir>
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
import 'package:mobile_app/features/manager_shell/presentation/tablet_shell.dart';
import 'package:mobile_app/features/shared/org_branding.dart';
import 'package:mobile_app/features/suwi/suwi_api.dart';
import 'package:mobile_app/features/suwi/suwi_controller.dart';
import 'package:mobile_app/features/suwi/suwi_globe.dart';
import 'package:mobile_app/features/suwi/suwi_launcher.dart';
import 'package:mobile_app/features/suwi/suwi_sheets.dart';
import 'package:mobile_app/main.dart' show sowakaTheme;
import 'package:shared_preferences/shared_preferences.dart';

const _out = String.fromEnvironment('SCREENS_OUT');
const _skip = _out == '' ? 'Screenshots: pass SCREENS_OUT' : null;
const _w = 393.0;
const _h = 852.0;
const _dpr = 3.0;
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

http.Response _json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

// Invented people of an invented company.
final _session = AuthSession(
  token: 't',
  user: AuthUser.fromJson({
    'id': 'u1',
    'email': 'asha@sowaka.test',
    'name': 'Asha Rao',
    'role': 'manager',
    'company': 'Sowaka Test',
    'org': 'sowaka',
    'designation': 'HR Lead',
    'features': {'suwiApp': true, 'sowakaLogo': true},
  }),
);

const _leaveAnswer = {
  'text':
      '**4 people** are on leave today, and 2 more start tomorrow.\n\nMost of it is casual leave in Design.',
  'checked': [
    'Approved leave covering today',
    'Leave starting tomorrow',
    'Each person\'s team',
  ],
  'tables': [
    {
      'title': 'On leave today',
      'columns': ['Name', 'Team', 'Type', 'Back on'],
      'rows': [
        ['Employee A', 'Design', 'Casual', '26 Dec'],
        ['Employee B', 'Design', 'Casual', '28 Dec'],
        ['Employee C', 'Sales', 'Sick', '25 Dec'],
        ['Employee D', 'Finance', 'Earned', '2 Jan'],
      ],
    },
  ],
  'links': [
    {'label': 'Open the leave policy', 'url': 'https://example.test/policy'},
  ],
  'followUps': ['Who is late today?', 'Who has leave pending approval?'],
};

const _cardAnswer = {
  'text': 'Here is the change, ready for you to confirm.',
  'proposals': [
    {
      'id': 'a1',
      'title': 'Approve 2 days of casual leave',
      'summary': 'Employee A · 29–30 Dec',
      'effectiveFrom': '29 Dec',
      'lines': [
        {
          'text': 'Casual leave balance goes from 6 to 4',
          'why': 'Two working days fall in 29–30 Dec; neither is a holiday.',
        },
        {'text': 'Employee A is told in the app'},
        {
          'text': 'Design has 2 others away on 29 Dec',
          'tone': 'warn',
          'why': 'Employee B and Employee E already have approved leave.',
        },
      ],
    },
  ],
};

const _doneCard = {
  'id': 'a1',
  'title': 'Approve 2 days of casual leave',
  'summary': 'Employee A · 29–30 Dec',
  'status': 'done',
  'message': 'Approved. Employee A has been told.',
  'undoable': true,
};

void main() {
  setUpAll(() async {
    if (_skip == null) await _fonts();
  });

  testWidgets('Suwi in the app', skip: _skip != null, (tester) async {
    SharedPreferences.setMockInitialValues({});
    // Sowaka's own header logo, as its test company has.
    OrgBranding.current.value = OrgBranding.sowakaWithLogo;
    addTearDown(() => OrgBranding.current.value = OrgBranding.sowaka);
    tester.view.physicalSize = const Size(_w * _dpr, _h * _dpr);
    tester.view.devicePixelRatio = _dpr;
    const inset = FakeViewPadding(top: 59 * _dpr, bottom: 34 * _dpr);
    tester.view.padding = inset;
    tester.view.viewPadding = inset;
    addTearDown(tester.view.reset);

    // The shader is read from the app's bundle on a real clock.
    final program = await tester.runAsync(() => SuwiGlobe.program);
    // ignore: avoid_print
    print(
      'mascot shader: ${program == null ? 'NOT loaded (still ball)' : 'loaded'}',
    );

    Future<void> run(int ms, {int step = 16}) async {
      for (var at = 0; at < ms; at += step) {
        await tester.pump(Duration(milliseconds: step));
      }
    }

    Future<void> real(int ms) =>
        tester.runAsync(() => Future<void>.delayed(Duration(milliseconds: ms)));

    Future<void> save(String name, {GlobalKey? of}) async {
      await tester.runAsync(() async {
        final boundary =
            (of ?? _key).currentContext!.findRenderObject()!
                as RenderRepaintBoundary;
        final image = await boundary.toImage(pixelRatio: _dpr);
        final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
        File('$_out/$name.png').writeAsBytesSync(bytes!.buffer.asUint8List());
      });
    }

    // —— 1. The mascot's shapes, big, one frame every 100 ms for a full round ——
    final globeKey = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        debugShowCheckedModeBanner: false,
        home: Scaffold(
          backgroundColor: const Color(0xFFF6F1EC),
          body: Center(
            child: RepaintBoundary(
              key: globeKey,
              child: const ColoredBox(
                color: Color(0xFFF6F1EC),
                child: SizedBox.square(
                  dimension: 240,
                  child: Center(child: SuwiGlobe(diameter: 132, shapes: true)),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump();
    Directory('$_out/mascot-frames').createSync(recursive: true);
    // 2.2 s as a ball, then six shapes of 2.3 s each.
    const frames = 160;
    for (var i = 0; i < frames; i++) {
      await run(100, step: 20);
      await save(
        'mascot-frames/f${i.toString().padLeft(3, '0')}',
        of: globeKey,
      );
    }

    // —— 2. The mascot over the app's own shell ——
    final workspace = MockClient((request) async {
      if (request.url.path.endsWith('/manager/workspace')) {
        return _json({
          'success': true,
          'team': <dynamic>[],
          'recognitionCandidates': <dynamic>[],
          'nominations': <dynamic>[],
          'myParameters': <dynamic>[],
          'growthHistory': <dynamic>[],
          'holidays': <dynamic>[],
          'myOrgChart': <dynamic>[],
          'weekoffDays': [0],
          'shift': <String, dynamic>{},
          'hasManager': true,
          'teamLevel': 2,
        });
      }
      return _json({
        'success': true,
        'leaves': <dynamic>[],
        'overtime': <dynamic>[],
        'regularizations': <dynamic>[],
        'claims': <dynamic>[],
        'types': <dynamic>[],
        'records': <dynamic>[],
        'balance': <String, dynamic>{},
      });
    });
    var asked = 0;
    final suwi = MockClient((request) async {
      if (request.url.path.endsWith('/confirm')) {
        return _json({'action': _doneCard});
      }
      if (request.url.path.endsWith('/suwi/ask')) {
        asked++;
        final q = (jsonDecode(request.body) as Map)['question'] as String;
        if (q.contains('sheet')) {
          return _json({
            'pending': 'tk',
            'checking': 'Reading this month\'s attendance',
          }, 202);
        }
        return _json({
          'answer': q.contains('Approve') ? _cardAnswer : _leaveAnswer,
        });
      }
      // The slow one never lands: the working state stays on screen.
      return _json({
        'pending': 'tk',
        'checking': 'Reading this month\'s attendance',
      }, 202);
    });
    SuwiApi.testOverride = (session) => SuwiApi(
      session: session,
      baseUrl: 'https://example.test',
      client: suwi,
    );
    addTearDown(() {
      SuwiApi.testOverride = null;
      SuwiController.forget();
    });

    final bloc = ManagerBloc(
      session: _session,
      service: ManagerApiService(
        session: _session,
        baseUrl: 'https://example.test',
        client: workspace,
      ),
    );
    await bloc.add(const LoadManagerDashboard());
    await tester.pumpWidget(
      RepaintBoundary(
        key: _key,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: sowakaTheme(),
          navigatorKey: appNavigatorKey,
          navigatorObservers: [suwiRouteWatch],
          builder: (context, child) =>
              SuwiLayer(child: TabletShell(child: child!)),
          home: ManagerScreen(session: _session, bloc: bloc),
        ),
      ),
    );
    await real(300);
    await run(600);
    // Actions first: a ball, then the next shape a few seconds on.
    await tester.tap(find.text('Actions').last);
    await real(200);
    await run(900);
    await save('1-mascot-on-actions');
    await run(2600);
    await save('2-mascot-next-shape');
    await tester.tap(find.text('Teams').last);
    await real(200);
    await run(2300);
    await save('3-mascot-on-teams');
    await tester.tap(find.text('Actions').last);
    await run(600);

    // —— 3. A tap: the mascot swells into the chat ——
    final mascot = find.byKey(const ValueKey('suwi-mascot'));
    await tester.tap(mascot);
    await tester.pump();
    await run(200);
    await save('4-opening-a');
    await run(260);
    await run(500);
    await save('4-opening-b');
    await run(900);
    await save('4-opening-c');
    await run(3000);
    await save('5-chat-hello');

    // —— 4. Asking ——
    Future<void> ask(String q) async {
      await tester.enterText(find.byKey(const ValueKey('suwi-field')), q);
      await tester.pump();
      await tester.tap(find.byKey(const ValueKey('suwi-send')));
      await tester.pump();
      await real(120);
      await run(900);
    }

    await ask('Who is on leave today?');
    await save('6-answer-with-list');
    final checked = find.text('What I checked');
    if (checked.evaluate().isNotEmpty) {
      await tester.ensureVisible(checked);
      await tester.tap(checked);
      await run(500);
      await save('7-what-i-checked');
    }

    await ask('Approve Employee A\'s leave for 29–30 Dec');
    await save('8-what-will-happen');
    final why = find.text('Why?');
    if (why.evaluate().isNotEmpty) {
      await tester.tap(why.first);
      await run(400);
      await save('9-why');
    }
    await tester.ensureVisible(find.byKey(const ValueKey('suwi-confirm-a1')));
    await tester.tap(find.byKey(const ValueKey('suwi-confirm-a1')));
    await tester.pump();
    await real(120);
    await run(700);
    await save('10-done-with-undo');

    // —— 5. A file waiting to go, and Suwi at work ——
    final controller = SuwiController.of(_session, page: () => 'app:connect');
    controller.attach(
      'December attendance.xlsx',
      tableWorkbook(
        title: 'Attendance',
        columns: ['Name', 'Present', 'Absent'],
        rows: [
          for (var i = 0; i < 40; i++) ['Employee ${i + 1}', 20 + i % 3, i % 3],
        ],
      ),
    );
    await run(400);
    await save('11-file-attached');
    await ask('What stands out in this sheet?');
    await run(1200);
    await save('12-suwi-working');
    expect(asked, greaterThan(2));
    // The slow question is still being looked for: Clear ends it.
    controller.clear();
    await tester.pump(const Duration(seconds: 1));

    await tester.pumpWidget(const SizedBox.shrink());
    bloc.dispose();
    await tester.pump(const Duration(seconds: 30));
  });
}
