// PNGs of a company's logo in the app's own shell: the home header on each
// tab, drawn by Flutter's test renderer from the app's widgets and fonts.
//
//   flutter test test/screenshots/brand_logo_screens_test.dart \
//     --tags screenshots --dart-define=SCREENS_OUT=<dir> \
//     --dart-define=BRAND_ORG=purshotam
//
// BRAND_ASSET (+ BRAND_WIDTH) tries a logo file that is not the org's yet.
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
import 'package:mobile_app/features/lifecycle/offboarding/account_closed_screen.dart';
import 'package:mobile_app/features/lifecycle/offboarding/offboarding_models.dart';
import 'package:mobile_app/features/manager/bloc/manager_bloc.dart';
import 'package:mobile_app/features/manager/data/manager_api_service.dart';
import 'package:mobile_app/features/manager/presentation/manager_screen.dart';
import 'package:mobile_app/features/manager_shell/presentation/tablet_shell.dart';
import 'package:mobile_app/features/shared/org_branding.dart';
import 'package:mobile_app/main.dart' show sowakaTheme;
import 'package:shared_preferences/shared_preferences.dart';

const _out = String.fromEnvironment('SCREENS_OUT');
const _org = String.fromEnvironment('BRAND_ORG', defaultValue: 'purshotam');
const _asset = String.fromEnvironment('BRAND_ASSET');
const _width = String.fromEnvironment('BRAND_WIDTH');
const _name = String.fromEnvironment('BRAND_NAME', defaultValue: 'logo');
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

http.Response _json(Object body) => http.Response(
  jsonEncode(body),
  200,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

// An invented person of the company whose logo this is.
final _session = AuthSession(
  token: 't',
  user: AuthUser.fromJson({
    'id': 'u1',
    'email': 'employee.a@example.test',
    'name': 'Employee A',
    'role': 'manager',
    'company': _org,
    'org': _org,
    'designation': 'Manager',
    'features': <String, dynamic>{},
  }),
);

void main() {
  setUpAll(() async {
    if (_skip == null) await _fonts();
  });

  testWidgets('a company logo in the app', skip: _skip != null, (tester) async {
    SharedPreferences.setMockInitialValues({});
    final known = OrgBranding.of(_org);
    OrgBranding.current.value = _asset == ''
        ? known
        : OrgBranding(
            org: _org,
            wordmark: known.wordmark,
            tagline: known.tagline,
            homeLogoAsset: _asset,
            homeLogoWidth: double.tryParse(_width),
          );
    addTearDown(() => OrgBranding.current.value = OrgBranding.sowaka);
    tester.view.physicalSize = const Size(_w * _dpr, _h * _dpr);
    tester.view.devicePixelRatio = _dpr;
    const inset = FakeViewPadding(top: 59 * _dpr, bottom: 34 * _dpr);
    tester.view.padding = inset;
    tester.view.viewPadding = inset;
    addTearDown(tester.view.reset);

    Future<void> run(int ms, {int step = 16}) async {
      for (var at = 0; at < ms; at += step) {
        await tester.pump(Duration(milliseconds: step));
      }
    }

    Future<void> real(int ms) =>
        tester.runAsync(() => Future<void>.delayed(Duration(milliseconds: ms)));

    Future<void> save(String name) async {
      await tester.runAsync(() async {
        final boundary =
            _key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
        final image = await boundary.toImage(pixelRatio: _dpr);
        final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
        File('$_out/$name.png').writeAsBytesSync(bytes!.buffer.asUint8List());
      });
    }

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
          builder: (context, child) => TabletShell(child: child!),
          home: ManagerScreen(session: _session, bloc: bloc),
        ),
      ),
    );
    await real(300);
    await run(600);
    await precacheImage(
      AssetImage(OrgBranding.current.value.homeLogoAsset!),
      tester.element(find.byType(ManagerScreen)),
    );
    for (final tab in ['Actions', 'Teams']) {
      await tester.tap(find.text(tab).last);
      await real(200);
      await run(900);
      await save('$_name-${tab.toLowerCase()}');
    }

    // What someone who has left sees on opening the app.
    await tester.pumpWidget(
      RepaintBoundary(
        key: _key,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: sowakaTheme(),
          home: AccountClosedScreen(
            info: AccountClosedInfo(
              companyName: OrgBranding.current.value.wordmark,
              lastDay: DateTime(2026, 12, 18),
              hrEmail: 'hr@example.test',
            ),
            today: DateTime(2026, 12, 24),
            onBackToSignIn: () {},
          ),
        ),
      ),
    );
    await real(200);
    await run(400);
    await save('$_name-account-closed');

    await tester.pumpWidget(const SizedBox.shrink());
    bloc.dispose();
    await tester.pump(const Duration(seconds: 30));
  });
}
