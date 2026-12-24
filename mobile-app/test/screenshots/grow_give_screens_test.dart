// PNGs of Grow › Give in each state (the list, between windows, a group, a
// person's page, the form, the voice check, sent, a manager's team and the
// reviewer picker), drawn from saved server answers.
//
//   flutter test test/screenshots/grow_give_screens_test.dart --tags screenshots \
//     --dart-define=SCREENS_OUT=<dir> --dart-define=GROW_JSON=<dir>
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
import 'package:mobile_app/features/grow/give/give_screens.dart';
import 'package:mobile_app/features/grow/give/grow_voice.dart';
import 'package:mobile_app/features/grow/grow_api.dart';
import 'package:mobile_app/features/grow/manage/pick_reviewers_screen.dart';
import 'package:mobile_app/features/grow/manage/team_screen.dart';
import 'package:mobile_app/main.dart' show sowakaTheme;

const _out = String.fromEnvironment('SCREENS_OUT');
const _dir = String.fromEnvironment('GROW_JSON');
const _skip = _out == '' || _dir == '' ? 'Screenshots: pass SCREENS_OUT and GROW_JSON' : null;
const _w = 393.0;
const _h = 852.0;
const _dpr = 2.0;
final _key = GlobalKey();

/// What Suwi's refine step answers, for the check screen.
const _refined = {
  'text': 'The design reviews were really useful this month. Sometimes priorities change late and we only hear the same day; a short note when they do would help.',
  'changes': ['Took out filler words', 'Removed “last Tuesday’s client review”: it could identify you'],
  'refined': true,
};

Map<String, dynamic> _read(String name) => jsonDecode(File('$_dir/$name.json').readAsStringSync()) as Map<String, dynamic>;

/// A fake server: each request answered from the dump, as [viewer] would see it.
GrowApi _api(String viewer, {String? goalsOf, String give = 'give', Map<String, dynamic>? giveBody}) {
  final client = MockClient((req) async {
    final path = req.url.path.replaceFirst('/grow', '');
    final q = req.url.queryParameters;
    Map<String, dynamic>? body;
    final parts = path.split('/').where((p) => p.isNotEmpty).toList();
    if (req.method == 'POST' && path == '/refine') {
      body = _refined;
    } else if (req.method == 'POST' && parts.first == 'give') {
      body = {'sent': true, 'period': '2026-12', 'closesOn': '2026-12-31'};
    } else if (path == '/give') {
      body = giveBody ?? _read('$viewer.$give');
    } else if (parts.first == 'give') {
      final id = parts[1] == 'me' ? viewer : parts[1];
      body = _read('$viewer.page.$id.${q['group']}');
    } else if (path == '/team') {
      body = _read('$viewer.team');
    } else if (path == '/goals') {
      body = _read('${goalsOf ?? viewer}.goals');
    } else if (path == '/people/search') {
      final q0 = (q['q'] ?? '').toLowerCase();
      body = {
        'people': [
          for (final p in _read('meera.give')['team']['people'] as List)
            if ((p['name'] as String).toLowerCase().contains(q0)) {...p as Map<String, dynamic>, 'role': p['role']},
        ],
      };
    } else if (parts.first == 'people' && parts.length == 2) {
      body = _read('$viewer.person.${parts[1]}');
    } else if (parts.first == 'people' && parts[2] == 'goals') {
      body = _read('$viewer.goals.${parts[1]}');
    } else if (parts.first == 'people' && parts[2] == 'reviewers') {
      body = _read('$viewer.reviewers.${parts[1]}');
    }
    if (body == null) return http.Response('{"error":"not in the dump: ${req.method} $path"}', 404);
    return http.Response.bytes(utf8.encode(jsonEncode(body)), 200, headers: {'content-type': 'application/json; charset=utf-8'});
  });
  return GrowApi(
    session: AuthSession(token: 't', user: AuthUser.fromJson({'name': viewer == 'meera' ? 'Meera Iyer' : 'Aarav Sharma'})),
    baseUrl: 'http://dump',
    client: client,
  );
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

  testWidgets('Grow › Give', skip: _skip != null, (tester) async {
    void size(double h) {
      tester.view.physicalSize = Size(_w * _dpr, h * _dpr);
      tester.view.devicePixelRatio = _dpr;
      final inset = FakeViewPadding(top: 59 * _dpr, bottom: 34 * _dpr);
      tester.view.padding = inset;
      tester.view.viewPadding = inset;
    }

    addTearDown(tester.view.reset);
    size(_h);

    Future<void> settle() async {
      for (var i = 0; i < 3; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 250)));
        await tester.pumpAndSettle();
      }
    }

    Future<void> show(Widget page) async {
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(RepaintBoundary(
        key: _key,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: sowakaTheme(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context).copyWith(disableAnimations: true),
            child: child!,
          ),
          home: page,
        ),
      ));
      await settle();
    }

    Future<void> save(String name) async {
      await settle();
      await tester.runAsync(() async {
        final boundary = _key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
        final image = await boundary.toImage(pixelRatio: _dpr);
        final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
        File('$_out/$name.png').writeAsBytesSync(bytes!.buffer.asUint8List());
      });
    }

    Future<void> whole(String name) async {
      final position = tester.state<ScrollableState>(find.byType(Scrollable).first).position;
      size(position.maxScrollExtent + _h);
      await settle();
      await save(name);
      size(_h);
      await settle();
    }

    Future<void> tap(Finder f) async {
      await tester.ensureVisible(f.first);
      await tester.pumpAndSettle();
      await tester.tap(f.hitTestable().first);
      await settle();
    }

    final aarav = _api('aarav');
    final ctx = GiveContext(api: aarav, viewerName: 'Aarav Sharma', viewerInitials: 'AS');
    final give = GiveView.fromJson(_read('aarav.give'));
    Widget tab(GrowApi api, String name, String initials) => Scaffold(
      backgroundColor: Colors.white,
      body: SafeArea(bottom: false, child: GiveTab(api: api, viewerName: name, viewerInitials: initials)),
    );

    // ── The list ──
    await show(tab(aarav, 'Aarav Sharma', 'AS'));
    await save('01-give-list-open');
    await show(tab(_api('aarav', give: 'give.closed'), 'Aarav Sharma', 'AS'));
    await save('02-give-list-closed-some-missed');
    final caughtUp = {..._read('aarav.give.closed'), 'closed': null};
    await show(tab(_api('aarav', giveBody: caughtUp), 'Aarav Sharma', 'AS'));
    await save('03-give-list-all-caught-up');

    // ── A group ──
    await show(GiveGroupScreen(ctx: ctx, group: GiveGroup.team, people: give.team, named: give.teamNamed, minReplies: give.minReplies, period: give.window?.period));
    await save('04-group-your-team');
    await show(GiveGroupScreen(ctx: ctx, group: GiveGroup.stakeholders, people: give.stakeholders, named: give.stakeholdersNamed, minReplies: give.minReplies, period: give.window?.period));
    await save('05-group-stakeholders-named');
    await show(GiveGroupScreen(ctx: ctx, group: GiveGroup.collaborators, people: give.collaborators, named: give.collaboratorsNamed, minReplies: give.minReplies, period: give.window?.period));
    await save('06-group-collaborators-one-given');

    // ── A person's page ──
    final arjun = give.team.firstWhere((p) => p.userId == 'arjun');
    await show(GiveProfileScreen(ctx: ctx, person: arjun));
    await save('07-profile-pending-with-history');
    await tap(find.byType(PopupMenuButton<int>));
    await save('08-profile-month-picker');
    await show(GiveProfileScreen(ctx: ctx, person: give.team.firstWhere((p) => p.userId == 'riya')));
    await save('09-profile-new-joiner');
    await show(GiveProfileScreen(ctx: ctx, person: give.collaborators.firstWhere((p) => p.userId == 'o3')));
    await save('10-profile-already-given');
    if (give.manager != null) {
      await show(GiveProfileScreen(ctx: ctx, person: give.manager!));
      await save('11-profile-your-manager');
    }

    // ── The form ──
    await show(GiveFormScreen(ctx: ctx, subject: arjun, group: GiveGroup.team));
    await save('12-form-empty');
    await tap(find.bySemanticsLabel('4 of 5, Very good'));
    await tap(find.bySemanticsLabel('5 of 5, Excellent'));
    await save('13-form-two-rated');
    await whole('14-form-whole-page');
    await show(GiveFormScreen(ctx: ctx, subject: const GrowPerson(userId: '', name: 'Aarav Sharma', initials: 'AS'), group: GiveGroup.self));
    await save('15-self-review-form');

    // ── Voice and words ──
    await show(GrowCheckScreen(
      api: aarav,
      question: 'Gives clear direction',
      said: 'So, um, the design reviews were really useful this month, like really, but sometimes priorities change, like last Tuesday’s client review, and we only find out the same day…',
      anonymous: true,
      seconds: 120,
    ));
    await save('16-voice-check-suwis-version');
    await tap(find.text('What you said'));
    await save('17-voice-check-what-you-said');
    await tap(find.text('Edit'));
    await save('18-voice-check-editing');

    // ── Sent ──
    await show(GiveSentScreen(ctx: ctx, page: GivePage.fromJson(_read('aarav.page.arjun.team')), closesOn: '2026-12-31', after: give));
    await save('19-sent-next-person');
    await show(GiveSentScreen(ctx: ctx, page: GivePage.fromJson(_read('aarav.page.meera.team')), closesOn: '2026-12-31', after: give));
    await save('20-sent-to-manager');

    // ── The manager (Meera) ──
    final meera = _api('meera');
    final mctx = GiveContext(api: meera, viewerName: 'Meera Iyer', viewerInitials: 'MI', onOpenReview: (_, _) {});
    await show(tab(meera, 'Meera Iyer', 'MI'));
    await save('21-manager-give-list');
    final mgive = GiveView.fromJson(_read('meera.give'));
    await show(TeamScreen(ctx: mctx, people: mgive.team, period: mgive.window?.period, named: mgive.teamNamed, minReplies: mgive.minReplies));
    await save('22-manager-team-scores');
    await whole('23-manager-team-whole-page');
    await show(GiveSentScreen(ctx: mctx, page: GivePage.fromJson(_read('aarav.page.arjun.team')), closesOn: '2026-12-31', after: mgive));
    await save('24-manager-sent-next-monthly-review');

    // ── The reviewer picker ──
    final person = mgive.team.firstWhere((p) => p.userId == 'aarav');
    await show(PickReviewersScreen(api: meera, person: person));
    await save('25-pick-reviewers');
    await tap(find.text('Stakeholders'));
    await save('26-pick-sheet');
    await tester.enterText(find.byType(TextField).first, 'ri');
    await settle();
    await save('27-pick-sheet-search');
  });
}
