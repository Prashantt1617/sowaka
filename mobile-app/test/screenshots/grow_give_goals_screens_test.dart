// PNGs of Grow › Give, Goals and a manager's view of a report, drawn from saved
// server answers (one JSON file per request, as the scratch dump names them).
//
//   flutter test test/screenshots/grow_give_goals_screens_test.dart --tags screenshots \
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
import 'package:mobile_app/features/grow/goals/goals_screens.dart';
import 'package:mobile_app/features/grow/grow_api.dart';
import 'package:mobile_app/features/grow/manage/person_screen.dart';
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
GrowApi _api(String viewer, {String? goalsOf}) {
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
      body = _read('$viewer.give');
    } else if (parts.first == 'give') {
      final id = parts[1] == 'me' ? viewer : parts[1];
      body = _read('$viewer.page.$id.${q['group']}');
    } else if (path == '/team') {
      body = _read('$viewer.team');
    } else if (path == '/goals') {
      body = _read('${goalsOf ?? viewer}.goals');
    } else if (path == '/people/search') {
      body = {'people': <Object>[]};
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

  testWidgets('Grow › Give, Goals and a report', skip: _skip != null, (tester) async {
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

    // The whole page, as tall as its content.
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
    Widget tab(Widget child) => Scaffold(backgroundColor: Colors.white, body: SafeArea(bottom: false, child: child));

    // ── Give (Aarav) ──
    await show(tab(GiveTab(api: aarav, viewerName: 'Aarav Sharma', viewerInitials: 'AS')));
    await save('01-give-list');

    await show(GiveGroupScreen(ctx: ctx, group: GiveGroup.team, people: give.team, named: give.teamNamed, minReplies: give.minReplies, period: give.window?.period));
    await save('02-give-your-team-peers');
    await show(GiveGroupScreen(ctx: ctx, group: GiveGroup.stakeholders, people: give.stakeholders, named: give.stakeholdersNamed, minReplies: give.minReplies, period: give.window?.period));
    await save('03-give-stakeholders');
    await show(GiveGroupScreen(ctx: ctx, group: GiveGroup.collaborators, people: give.collaborators, named: give.collaboratorsNamed, minReplies: give.minReplies, period: give.window?.period));
    await save('04-give-collaborators-one-given');

    final arjun = give.team.firstWhere((p) => p.userId == 'arjun');
    await show(GiveProfileScreen(ctx: ctx, person: arjun));
    await save('05-profile-pending-with-history');
    await tap(find.byType(PopupMenuButton<int>));
    await save('06-profile-month-dropdown');

    final riya = give.team.firstWhere((p) => p.userId == 'riya');
    await show(GiveProfileScreen(ctx: ctx, person: riya));
    await save('07-profile-first-time');

    final leela = give.collaborators.firstWhere((p) => p.userId == 'o3');
    await show(GiveProfileScreen(ctx: ctx, person: leela));
    await save('08-profile-already-given');

    await show(GiveFormScreen(ctx: ctx, subject: arjun, group: GiveGroup.team));
    await save('09-form-empty');
    await tap(find.bySemanticsLabel('4 of 5, Very good'));
    await tap(find.bySemanticsLabel('5 of 5, Excellent'));
    await save('10-form-two-rated');
    await whole('11-form-whole-page');

    await show(GiveFormScreen(ctx: ctx, subject: const GrowPerson(userId: '', name: 'Aarav Sharma', initials: 'AS'), group: GiveGroup.self));
    await save('12-self-review-form');

    await show(GrowCheckScreen(
      api: aarav,
      question: 'Gives clear direction',
      said: 'So, um, the design reviews were really useful this month, like really, but sometimes priorities change, like last Tuesday’s client review, and we only find out the same day…',
      anonymous: true,
      seconds: 120,
    ));
    await save('13-voice-check-suwis-version');
    await tap(find.text('What you said'));
    await save('14-voice-check-what-you-said');

    final page = GivePage.fromJson(_read('aarav.page.arjun.team'));
    await show(GiveSentScreen(ctx: ctx, page: page, closesOn: '2026-12-31', after: give));
    await save('15-feedback-sent');

    // ── Goals (the person) ──
    await show(tab(GoalsTab(api: aarav)));
    await save('16-goals-open-lookback-due-ideas');
    await whole('17-goals-whole-page');
    final goals = GoalsView.fromJson(_read('aarav.goals'));
    await show(GoalWriteScreen(api: aarav, view: goals, idea: goals.ideas.firstOrNull));
    await tester.enterText(find.byType(TextField).first, 'Share a short written update with stakeholders every Friday, in at least 11 of the 13 weeks.');
    await save('18-goal-write-from-idea');
    await show(LookBackScreen(api: aarav, quarter: goals.lookBackDue!, goal: goals.lookBackGoal!, managerFirst: goals.managerFirst));
    await tap(find.text('Met'));
    await save('19-goal-look-back');
    await show(tab(GoalsTab(api: _api('aarav', goalsOf: 't2'))));
    await save('20-goals-waiting-for-manager');
    await show(tab(GoalsTab(api: _api('aarav', goalsOf: 't4'))));
    await save('21-goals-manager-suggested-changes');

    // ── The manager (Meera) ──
    final meera = _api('meera');
    final mctx = GiveContext(api: meera, viewerName: 'Meera Iyer', viewerInitials: 'MI', onOpenReview: (_, _) {});
    await show(tab(GiveTab(api: meera, viewerName: 'Meera Iyer', viewerInitials: 'MI')));
    await save('22-manager-give-list');
    final mgive = GiveView.fromJson(_read('meera.give'));
    await show(TeamScreen(ctx: mctx, people: mgive.team, period: mgive.window?.period, named: mgive.teamNamed, minReplies: mgive.minReplies));
    await save('23-manager-your-team-todo');

    GrowPerson person(String id) => mgive.team.firstWhere((p) => p.userId == id);
    await show(PersonScreen(api: meera, person: person('aarav'), onOpenReview: (_, _) {}));
    await save('24-person-feedback-self-review-first');
    await whole('25-person-feedback-whole-page');

    await show(PersonScreen(api: meera, person: person('t2'), onOpenReview: (_, _) {}, startOnGoals: true));
    await save('26-person-goal-needs-review');
    await tap(find.text('Suggest changes'));
    await tester.enterText(find.byType(TextField).last, 'Good one. Add what “done” looks like for the 8 minutes: on CI, or on a laptop too?');
    await save('27-suggest-changes-sheet');

    await show(PersonScreen(api: meera, person: person('t4'), onOpenReview: (_, _) {}, startOnGoals: true));
    await save('28-person-goal-changes-suggested');
    await show(PersonScreen(api: meera, person: person('t3'), onOpenReview: (_, _) {}, startOnGoals: true));
    await tap(find.text('Partly met'));
    await save('29-person-goal-final-review-for-hr');
    await show(PersonScreen(api: meera, person: person('aarav'), onOpenReview: (_, _) {}, startOnGoals: true));
    await save('30-person-goal-approved-notes');

    await show(PickReviewersScreen(api: meera, person: person('aarav')));
    await save('31-pick-reviewers');
    await tap(find.text('Stakeholders'));
    await tap(find.text('Ananya Bisht'));
    await save('32-pick-sheet');
    await tap(find.textContaining('Done ·'));
    await save('33-pick-reviewers-changed');
  });
}
