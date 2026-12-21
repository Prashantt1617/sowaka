// A PNG of the correction flow with the times worked (features.correctionTimes):
// the day picked, the punch-out typed on the clock, and the sheet ready to send.
// Drawn by Flutter's test renderer with the app's own fonts and theme.
//
//   flutter test test/screenshots/correction_times_flow_test.dart \
//     --tags screenshots --dart-define=SCREENS_OUT=<dir>
//
// Without SCREENS_OUT it is skipped, so the normal suite never runs it.
@Tags(['screenshots'])
library;

import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile_app/features/manager/data/manager_models.dart';
import 'package:mobile_app/features/quick_actions/presentation/quick_actions_screen.dart';
import 'package:mobile_app/main.dart' show sowakaTheme;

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
  // Text with no family of its own is drawn in the phone's system font (Roboto
  // on Android); the test renderer's stand-in for it is 'FlutterTest'.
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

  testWidgets('correction with the times worked', skip: _skip != null, (tester) async {
    tester.view.physicalSize = const Size(_w * _dpr, _h * _dpr);
    tester.view.devicePixelRatio = _dpr;
    final inset = FakeViewPadding(top: 59 * _dpr, bottom: 34 * _dpr);
    tester.view.padding = inset;
    tester.view.viewPadding = inset;
    addTearDown(tester.view.reset);

    // Thursday 17 Dec: in at 7:20 PM from the app, no punch out (the night it ran past midnight).
    final day = DateTime(2026, 12, 17);
    final view = AttendanceDayView(
      date: day,
      kind: AttendanceKind.attention,
      title: 'Missed punch',
      cellLabel: '17',
      record: AttendanceRecord(workDate: day, punchIn: DateTime(2026, 12, 17, 19, 20)),
      needsCorrection: true,
    );
    const shift = ShiftPolicy(
      name: 'General',
      startTime: '11:00',
      endTime: '20:00',
      correction: CorrectionRules(absentOutcomes: ['Full day', 'Half day', 'Leave'], backdateDays: 10),
    );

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
          backgroundColor: const Color(0x66000000),
          body: Align(
            alignment: Alignment.bottomCenter,
            child: correctionSheetForTest(day: day, dayView: view, shift: shift),
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();

    final frames = <ui.Image>[];
    final buttons = <Rect>[];
    Future<void> shot() async {
      await tester.pumpAndSettle();
      buttons.add(tester.getRect(find.byType(FilledButton).first));
      await tester.runAsync(() async {
        final boundary = _key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
        frames.add(await boundary.toImage(pixelRatio: _dpr));
      });
    }

    // The button's label has no font of its own, so a phone draws it in its
    // system font; the test renderer has none and draws blocks. Redraw it in
    // Roboto (Android's) on the button's own colour as captured.
    Future<ui.Image> withLabel(ui.Image image, Rect button) async {
      final pixels = (await image.toByteData(format: ui.ImageByteFormat.rawRgba))!;
      final sx = ((button.left + 12) * _dpr).round(), sy = (button.center.dy * _dpr).round();
      final o = (sy * image.width + sx) * 4;
      final fill = Color.fromARGB(255, pixels.getUint8(o), pixels.getUint8(o + 1), pixels.getUint8(o + 2));
      // How far a scrim has dimmed the button's blue, to dim the white label alike.
      final dim = (pixels.getUint8(o + 2) / 0xA6).clamp(0.0, 1.0);
      final recorder = ui.PictureRecorder();
      final canvas = Canvas(recorder)..drawImage(image, Offset.zero, Paint());
      final r = Rect.fromLTRB(button.left + 30, button.top + 10, button.right - 30, button.bottom - 10);
      canvas.drawRect(Rect.fromLTRB(r.left * _dpr, r.top * _dpr, r.right * _dpr, r.bottom * _dpr), Paint()..color = fill);
      final v = (255 * dim).round();
      final text = TextPainter(
        text: TextSpan(text: 'Submit for review', style: TextStyle(fontFamily: 'Roboto', fontSize: 15 * _dpr, fontWeight: FontWeight.w800, color: Color.fromARGB(255, v, v, v))),
        textDirection: TextDirection.ltr,
      )..layout();
      text.paint(canvas, Offset(button.center.dx * _dpr - text.width / 2, button.center.dy * _dpr - text.height / 2));
      return recorder.endRecording().toImage(image.width, image.height);
    }

    // 1. The sheet as it opens: the times first, the punch-in the day has in grey.
    await shot();

    Future<void> punchOut(Finder field, String hour, String minute) async {
      await tester.tap(field);
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Switch to text input mode'));
      await tester.pumpAndSettle();
      final fields = find.descendant(of: find.byType(Dialog), matching: find.byType(TextField));
      await tester.enterText(fields.at(0), hour);
      await tester.enterText(fields.at(1), minute);
      await tester.tap(find.text('AM'));
      await tester.tap(find.text('OK'));
      await tester.pumpAndSettle();
    }

    // 2. Out at 1:00 AM: 5 h 40 min, under the shift's 8 h. Full Day can't be picked.
    await punchOut(find.text('—'), '1', '00');
    await shot();

    // 3. Out at 3:45 AM instead: 8 h 25 min, Full Day picked.
    await punchOut(find.textContaining('1:00').last, '3', '45');
    await tester.enterText(find.byType(TextField).last, 'Worked late on the month-end close');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    FocusManager.instance.primaryFocus?.unfocus();
    await shot();

    // One PNG, the three side by side with a caption over each.
    await tester.runAsync(() async {
      for (var i = 0; i < frames.length; i++) {
        frames[i] = await withLabel(frames[i], buttons[i]);
      }
      const gap = 40.0, top = 90.0;
      final width = (frames.length * _w + (frames.length + 1) * gap) * _dpr;
      final height = (_h + top + gap) * _dpr;
      final recorder = ui.PictureRecorder();
      final canvas = Canvas(recorder);
      canvas.drawRect(Rect.fromLTWH(0, 0, width, height), Paint()..color = const Color(0xFFF4F5F7));
      const captions = ['1  Enter the times', '2  Under full-day hours', '3  Full day reached'];
      for (final (i, image) in frames.indexed) {
        final x = (gap + i * (_w + gap)) * _dpr;
        final text = TextPainter(
          text: TextSpan(text: captions[i], style: const TextStyle(fontFamily: 'Sora', fontSize: 22 * _dpr, fontWeight: FontWeight.w700, color: Color(0xFF111827))),
          textDirection: TextDirection.ltr,
        )..layout();
        text.paint(canvas, Offset(x, 30 * _dpr));
        final dst = Rect.fromLTWH(x, top * _dpr, _w * _dpr, _h * _dpr);
        canvas.save();
        canvas.clipRRect(RRect.fromRectAndRadius(dst, const Radius.circular(28 * _dpr)));
        canvas.drawImage(image, dst.topLeft, Paint());
        canvas.restore();
      }
      final picture = recorder.endRecording();
      final image = await picture.toImage(width.round(), height.round());
      final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
      File('$_out/correction-times-flow.png').writeAsBytesSync(bytes!.buffer.asUint8List());
      for (final (i, f) in frames.indexed) {
        final b = await f.toByteData(format: ui.ImageByteFormat.png);
        File('$_out/correction-times-${i + 1}.png').writeAsBytesSync(b!.buffer.asUint8List());
      }
    });
  });
}
