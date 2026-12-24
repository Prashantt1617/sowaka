// PNGs of Grow › Received drawn from a saved GET /grow/received answer.
// Drawn by Flutter's test renderer with the app's own fonts and theme.
//
//   flutter test test/screenshots/grow_received_screens_test.dart --tags screenshots \
//     --dart-define=SCREENS_OUT=<dir> --dart-define=RECEIVED_JSON=<file>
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
import 'package:mobile_app/features/grow/grow_sounds.dart';
import 'package:mobile_app/features/grow/received/received_api.dart';
import 'package:mobile_app/features/grow/received/received_screen.dart';
import 'package:mobile_app/main.dart' show sowakaTheme;

const _out = String.fromEnvironment('SCREENS_OUT');
const _json = String.fromEnvironment('RECEIVED_JSON');
const _skip = _out == '' || _json == '' ? 'Screenshots: pass SCREENS_OUT and RECEIVED_JSON' : null;
const _w = 393.0;
const _h = 852.0;
const _dpr = 2.0;
final _key = GlobalKey();

class _Saved implements ReceivedApi {
  _Saved(this.json);
  final Map<String, dynamic> json;
  @override
  Future<ReceivedData> fetch() async => ReceivedData.fromJson(json);
  @override
  dynamic noSuchMethod(Invocation i) => super.noSuchMethod(i);
}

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

void main() {
  setUpAll(() async {
    if (_skip == null) await _fonts();
  });

  testWidgets('Grow › Received screens', skip: _skip != null, (tester) async {
    // No audio player in the test renderer.
    GrowSounds.play = () async {};
    addTearDown(() => GrowSounds.play = GrowSounds.defaultPlay);
    final json = jsonDecode(File(_json).readAsStringSync()) as Map<String, dynamic>;
    void size(double h) {
      tester.view.physicalSize = Size(_w * _dpr, h * _dpr);
      tester.view.devicePixelRatio = _dpr;
      final inset = FakeViewPadding(top: 59 * _dpr, bottom: 34 * _dpr);
      tester.view.padding = inset;
      tester.view.viewPadding = inset;
    }

    addTearDown(tester.view.reset);
    size(_h);

    await tester.pumpWidget(RepaintBoundary(
      key: _key,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: sowakaTheme(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(disableAnimations: true),
          child: child!,
        ),
        home: Scaffold(backgroundColor: Colors.white, body: SafeArea(bottom: false, child: ReceivedTab(api: _Saved(json)))),
      ),
    ));
    Future<void> settle() async {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 400)));
      await tester.pumpAndSettle();
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 200)));
      await tester.pumpAndSettle();
    }

    await settle();

    Future<void> save(String name) async {
      await settle();
      await tester.runAsync(() async {
        final boundary = _key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
        final image = await boundary.toImage(pixelRatio: _dpr);
        final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
        File('$_out/$name.png').writeAsBytesSync(bytes!.buffer.asUint8List());
      });
    }

    // The whole page for one group, as tall as its content.
    Future<void> whole(String name) async {
      final position = tester.state<ScrollableState>(find.byType(Scrollable).first).position;
      final full = position.maxScrollExtent + position.viewportDimension + 59;
      size(full);
      await settle();
      await save(name);
      size(_h);
      await settle();
    }

    Future<void> pick(String group) async {
      await tester.tap(find.text(group).hitTestable().first);
      await settle();
    }

    if (const String.fromEnvironment('ONLY_SHEETS') == '') {
      await save('1-team-top');
      await whole('2-team-whole-page');
      await pick('Stakeholders');
      await save('3-stakeholders-top');
      await whole('4-stakeholders-whole-page');
      await pick('Collaborators');
      await save('5-collaborators-waiting');
    } else {
      await pick('Stakeholders');
      await pick('Collaborators');
    }
    await pick('Stakeholders');

    await tester.tap(find.text('See how it adds up').first);
    await save('6-how-it-adds-up');
    await tester.tapAt(const Offset(_w / 2, 80));
    await settle();

    await tester.tap(find.bySemanticsLabel(RegExp('^Month:')).first);
    await save('7-month-picker');
  });
}
