// PNGs of every Grow › Goals state, for the person and for their manager,
// drawn from server answers shaped like goals.service.ts sends them.
//
//   flutter test test/screenshots/grow_goals_states_screens_test.dart --tags screenshots \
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
import 'package:mobile_app/features/grow/goals/goals_screens.dart';
import 'package:mobile_app/features/grow/grow_api.dart';
import 'package:mobile_app/features/grow/manage/person_screen.dart';
import 'package:mobile_app/main.dart' show sowakaTheme;

const _out = String.fromEnvironment('SCREENS_OUT');
const _skip = _out == '' ? 'Screenshots: pass SCREENS_OUT' : null;
const _w = 393.0;
const _h = 852.0;
const _dpr = 2.0;
final _key = GlobalKey();

const _riyaText =
    'Reply to design review requests within 1 working day, in at least 10 of the 12 weeks. I’ll block 30 minutes every morning for review requests and track replies in the design channel.';

Map<String, dynamic> _q(
  String q,
  String starts,
  String ends, {
  String opens = '2026-12-20',
  String setBy = '2027-01-10',
  String lookBack = '2027-03-25',
  bool lookBackOpen = false,
  bool ended = false,
}) {
  const m = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  String mon(String d) => m[int.parse(d.substring(5, 7)) - 1];
  return {
    'quarter': q,
    'label': '${mon(starts)} – ${mon(ends)} ${ends.substring(0, 4)}',
    'startsOn': starts,
    'endsOn': ends,
    'setBy': setBy,
    'lookBackOpensOn': lookBack,
    'lookBackOpen': lookBackOpen,
    'ended': ended,
  };
}

final _q1 = _q('2027-Q1', '2027-01-01', '2027-03-31');
Map<String, dynamic> _q1With({bool lookBackOpen = false}) => {
  ..._q1,
  'lookBackOpen': lookBackOpen,
};

Map<String, dynamic> _goal(
  String status, {
  String text = _riyaText,
  Map<String, dynamic>? suggestion,
  String? previous,
  List<Map<String, String>> myNotes = const [],
  Map<String, dynamic>? lookBack,
  Map<String, dynamic>? idea,
  String quarter = '2027-Q1',
}) => {
  'id': 'g-$quarter',
  'quarter': quarter,
  'text': text,
  'fromIdea': idea,
  'status': status,
  'sentAt': '2026-12-22',
  'suggestion': suggestion,
  'previousText': previous,
  'approvedAt': status == 'waiting' || status == 'changes'
      ? null
      : '2026-12-23',
  'myNotes': myNotes,
  'lookBack': lookBack,
};

final _past = [
  {
    ..._q(
      '2026-Q4',
      '2026-10-01',
      '2026-12-31',
      ended: true,
      lookBackOpen: true,
    ),
    'goal': _goal(
      'lookedBack',
      quarter: '2026-Q4',
      text:
          'Post one work-in-progress update in the design channel every week, at least 11 of 13 weeks.',
      lookBack: {
        'rating': 'met',
        'text':
            'Posted 12 of 13 weeks. People started commenting earlier, which cut a round of changes on checkout.',
        'sentAt': '2026-12-29',
      },
    ),
  },
  {
    ..._q(
      '2026-Q3',
      '2026-07-01',
      '2026-09-30',
      ended: true,
      lookBackOpen: true,
    ),
    'goal': _goal(
      'lookedBack',
      quarter: '2026-Q3',
      text:
          'Build 3 flows in the new prototyping tool and teach it in 1 team session by 30 Sep.',
      lookBack: {
        'rating': 'exceeded',
        'text': 'Built 4 flows and ran 2 sessions.',
        'sentAt': '2026-09-28',
      },
    ),
  },
  {
    ..._q(
      '2026-Q2',
      '2026-04-01',
      '2026-06-30',
      ended: true,
      lookBackOpen: true,
    ),
    'goal': _goal(
      'lookedBack',
      quarter: '2026-Q2',
      text:
          'Run at least 3 user sessions before design starts on each of the 3 Q2 features.',
      lookBack: {
        'rating': 'partly',
        'text': 'Did it for 2 of 3 features.',
        'sentAt': '2026-06-29',
      },
    ),
  },
];

const _ideas = [
  {
    'title': 'Reply to design review requests within 1 working day',
    'from': 'your team',
  },
  {
    'title': 'Run 3 research sessions before each big feature',
    'from': 'collaborators',
  },
  {'title': 'Lead 2 design crits for the wider team', 'from': 'your team'},
];

Map<String, dynamic> _mine({
  required String today,
  Map<String, dynamic>? goal,
  Map<String, dynamic>? quarter,
  bool joiner = false,
  String? joinedOn,
  String? manager = 'Meera Iyer',
  List<Object> past = const [],
  Map<String, dynamic>? next,
  Map<String, dynamic>? lookBackDue,
}) => {
  'enabled': true,
  'setUp': true,
  'today': today,
  'managerName': manager,
  'current': {
    ...(quarter ?? _q1),
    'canWrite':
        goal == null ||
        goal['status'] == 'waiting' ||
        goal['status'] == 'changes',
    'joiner': joiner,
    'joinedOn': joinedOn,
    'goal': goal,
  },
  'lookBackDue': lookBackDue,
  'next': next,
  'ideas': goal == null && !joiner ? _ideas : <Object>[],
  'past': past,
};

Map<String, dynamic> _theirs(
  Map<String, dynamic>? goal, {
  required String today,
  bool canAct = true,
  bool joiner = false,
  List<Object> others = const [],
  Map<String, dynamic>? quarter,
}) => {
  'person': {
    'userId': 'riya',
    'name': 'Riya Kapoor',
    'initials': 'RK',
    'photoUrl': null,
    'role': 'Product designer',
  },
  'canAct': canAct,
  'today': today,
  'current': {
    ...(quarter ?? _q1),
    'joiner': joiner,
    'joinedOn': joiner ? '2027-02-03' : null,
  },
  'goal': goal,
  'others': others,
};

Map<String, dynamic> _mgrGoal(
  String status, {
  String text = _riyaText,
  Map<String, dynamic>? suggestion,
  String? previous,
  List<Map<String, String>> notes = const [],
  Map<String, dynamic>? lookBack,
  Map<String, dynamic>? review,
  bool lookBackOpen = false,
}) => {
  ..._goal(status, text: text, previous: previous, lookBack: lookBack),
  'quarter': _q1With(lookBackOpen: lookBackOpen),
  'suggestion': suggestion,
  'managerNotes': notes,
  'managerReview': review,
  'check': {
    'hasNumber': true,
    'fromFeedback':
        'Matches Riya’s feedback: “Is there when I need help” is room to grow',
  },
};

/// One fake server: answers for the person's tab and for the manager's view.
GrowApi _api({
  Map<String, dynamic>? mine,
  Map<String, dynamic>? theirs,
  String viewer = 'Riya Kapoor',
}) {
  final client = MockClient((req) async {
    final path = req.url.path.replaceFirst('/grow', '');
    Object? body;
    if (path == '/goals') {
      body = mine;
    } else if (path == '/people/riya/goals') {
      body = theirs;
    } else if (path == '/people/riya') {
      final st = ((theirs?['goal'] as Map?)?['status']) as String?;
      body = {
        'person': {
          'userId': 'riya',
          'name': 'Riya Kapoor',
          'initials': 'RK',
          'photoUrl': null,
          'role': 'Product designer',
          'reportsToViewer': true,
        },
        'todo': {
          'goal': st == 'waiting'
              ? {'quarter': '2027-Q1', 'kind': 'review'}
              : st == 'lookedBack'
              ? {'quarter': '2027-Q1', 'kind': 'final'}
              : null,
          'reviewers': null,
        },
        'received': {'enabled': false},
      };
    }
    if (body == null) {
      return http.Response(
        '{"error":"no answer for ${req.method} $path"}',
        404,
      );
    }
    return http.Response.bytes(
      utf8.encode(jsonEncode(body)),
      200,
      headers: {'content-type': 'application/json; charset=utf-8'},
    );
  });
  return GrowApi(
    session: AuthSession(token: 't', user: AuthUser.fromJson({'name': viewer})),
    baseUrl: 'http://fake',
    client: client,
  );
}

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

void main() {
  setUpAll(() async {
    if (_skip == null) await _fonts();
  });

  testWidgets('Grow › Goals, every state', skip: _skip != null, (tester) async {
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
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 200)),
        );
        await tester.pumpAndSettle();
      }
    }

    Future<void> show(Widget page) async {
      await tester.pumpWidget(const SizedBox());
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
            home: page,
          ),
        ),
      );
      await settle();
    }

    Future<void> save(String name) async {
      await settle();
      await tester.runAsync(() async {
        final boundary =
            _key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
        final image = await boundary.toImage(pixelRatio: _dpr);
        final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
        File('$_out/$name.png').writeAsBytesSync(bytes!.buffer.asUint8List());
      });
    }

    Future<void> tap(Finder f) async {
      await tester.ensureVisible(f.first);
      await tester.pumpAndSettle();
      await tester.tap(f.hitTestable().first);
      await settle();
    }

    Widget tab(GrowApi api) => Scaffold(
      backgroundColor: Colors.white,
      body: SafeArea(bottom: false, child: GoalsTab(api: api)),
    );
    const riyaPerson = GrowPerson(
      userId: 'riya',
      name: 'Riya Kapoor',
      initials: 'RK',
      role: 'Product designer',
    );
    Widget profile(GrowApi api) => PersonScreen(
      api: api,
      person: riyaPerson,
      onOpenReview: (_, _) {},
      startOnGoals: true,
    );

    // ── The person (Riya) ──
    final empty = _mine(today: '2026-12-22', past: _past);
    await show(tab(_api(mine: empty)));
    await save('p01-empty-window-open');

    final emptyView = GoalsView.fromJson(empty);
    await show(
      GoalWriteScreen(
        api: _api(mine: empty),
        view: emptyView,
      ),
    );
    await save('p02-write-your-own-empty');
    await tester.enterText(
      find.byType(TextField).first,
      'Reply to design review requests within a working day.',
    );
    await save('p03-write-your-own-no-number');

    await show(
      GoalWriteScreen(
        api: _api(mine: empty),
        view: emptyView,
        idea: emptyView.ideas.first,
      ),
    );
    await tester.enterText(find.byType(TextField).first, _riyaText);
    await save('p04-write-from-suwi-idea');

    await show(
      tab(
        _api(
          mine: _mine(today: '2026-12-22', goal: _goal('waiting'), past: _past),
        ),
      ),
    );
    await save('p05-waiting-for-manager');

    final changes = _mine(
      today: '2026-12-23',
      goal: _goal(
        'changes',
        suggestion: {
          'note':
              'Good one. Add when people can find you for reviews, so the team knows.',
          'at': '2026-12-23',
        },
      ),
      past: _past,
    );
    await show(tab(_api(mine: changes)));
    await save('p06-manager-suggested-changes');
    await show(
      GoalWriteScreen(
        api: _api(mine: changes),
        view: GoalsView.fromJson(changes),
      ),
    );
    await save('p07-edit-after-suggestion');

    await show(
      tab(
        _api(
          mine: _mine(
            today: '2026-12-23',
            goal: _goal('approved'),
            past: _past,
          ),
        ),
      ),
    );
    await save('p08-approved-before-it-starts');

    final notes = [
      {
        'text': '6 of 7 weeks on time so far. Launch week was the hard one.',
        'at': '2027-02-14',
      },
      {
        'text': 'Ask Meera if the Thursday hour can move when launches clash.',
        'at': '2027-02-02',
      },
    ];
    await show(
      tab(
        _api(
          mine: _mine(
            today: '2027-02-09',
            goal: _goal('approved', myNotes: notes),
            past: _past,
          ),
        ),
      ),
    );
    await save('p09-in-progress-with-notes');
    await tap(find.text('Add a note'));
    await save('p10-add-a-note-sheet');

    final lookOpen = _mine(
      today: '2027-03-26',
      quarter: _q1With(lookBackOpen: true),
      goal: _goal('approved', myNotes: notes),
      past: _past,
    );
    await show(tab(_api(mine: lookOpen)));
    await save('p11-look-back-open');
    final lv = GoalsView.fromJson(lookOpen);
    await show(
      LookBackScreen(
        api: _api(mine: lookOpen),
        quarter: lv.current!,
        goal: lv.goal!,
        managerFirst: 'Meera',
        today: '2027-03-26',
      ),
    );
    await save('p12-look-back-empty');
    await tap(find.text('Partly met'));
    await tester.enterText(
      find.byType(TextField),
      'I cut first-reply time from 2 days to same day for 9 of 12 weeks. The two launch weeks slipped because I was on the checkout sprint.',
    );
    await save('p13-look-back-filled');

    final sent = _mine(
      today: '2027-03-30',
      quarter: _q1With(lookBackOpen: true),
      goal: _goal(
        'lookedBack',
        lookBack: {
          'rating': 'partly',
          'text':
              'I cut first-reply time from 2 days to same day for 9 of 12 weeks. The two launch weeks slipped because I was on the checkout sprint.',
          'sentAt': '2027-03-30',
        },
      ),
      past: _past,
      next: {'label': 'Apr – Jun 2027', 'opensOn': '2027-04-01'},
    );
    await show(tab(_api(mine: sent)));
    await save('p14-look-back-sent');
    await tap(find.text('Oct – Dec 2026'));
    final pos = tester
        .state<ScrollableState>(find.byType(Scrollable).first)
        .position;
    size(pos.maxScrollExtent + _h);
    await save('p15-look-back-sent-past-quarter-open-whole-page');
    size(_h);

    await show(
      tab(
        _api(
          mine: _mine(
            today: '2027-02-09',
            joiner: true,
            joinedOn: '2027-02-03',
            next: {'label': 'Apr – Jun 2027', 'opensOn': '2027-04-01'},
          ),
        ),
      ),
    );
    await save('p16-joined-mid-quarter');

    await show(tab(_api(mine: _mine(today: '2026-12-22', manager: null))));
    await save('p17-no-manager-yet');

    // A new quarter opened while last quarter's look-back is still owed.
    final q2 = _q(
      '2027-Q2',
      '2027-04-01',
      '2027-06-30',
      opens: '2027-03-28',
      setBy: '2027-04-10',
      lookBack: '2027-06-24',
    );
    await show(
      tab(
        _api(
          mine: _mine(
            today: '2027-03-29',
            quarter: q2,
            past: _past,
            lookBackDue: {
              ..._q1With(lookBackOpen: true),
              'goal': _goal('approved'),
            },
          ),
        ),
      ),
    );
    await save('p18-next-quarter-open-look-back-owed');

    // ── The manager (Meera), on Riya's profile › Goals ──
    await show(
      profile(
        _api(
          viewer: 'Meera Iyer',
          theirs: _theirs(_mgrGoal('waiting'), today: '2026-12-23'),
        ),
      ),
    );
    await save('m01-goal-needs-review');

    await show(
      SuggestChangesScreen(
        api: _api(viewer: 'Meera Iyer'),
        person: riyaPerson,
        goal: Goal.fromJson(_mgrGoal('waiting'))!,
      ),
    );
    await tester.enterText(
      find.byType(TextField),
      'Good one. Add when people can find you for reviews, so the team knows.',
    );
    await save('m02-suggest-changes');

    await show(
      profile(
        _api(
          viewer: 'Meera Iyer',
          theirs: _theirs(
            _mgrGoal(
              'changes',
              suggestion: {
                'note':
                    'Good one. Add when people can find you for reviews, so the team knows.',
                'at': '2026-12-23',
              },
            ),
            today: '2026-12-23',
          ),
        ),
      ),
    );
    await save('m03-waiting-for-riya-to-resend');

    await show(
      profile(
        _api(
          viewer: 'Meera Iyer',
          theirs: _theirs(
            _mgrGoal(
              'waiting',
              text:
                  '$_riyaText I’ll also hold a 30-minute open review hour every Thursday.',
              previous: _riyaText,
              suggestion: {
                'note':
                    'Good one. Add when people can find you for reviews, so the team knows.',
                'at': '2026-12-23',
              },
            ),
            today: '2026-12-24',
          ),
        ),
      ),
    );
    await tap(find.text('See the earlier version'));
    await save('m04-resent-after-suggestion');

    final mNotes = [
      {
        'text': 'Riya is mostly on time. Ask how launch weeks felt.',
        'at': '2027-02-15',
      },
      {
        'text': 'Check the Thursday hour isn’t clashing with sprint reviews.',
        'at': '2027-01-20',
      },
    ];
    await show(
      profile(
        _api(
          viewer: 'Meera Iyer',
          theirs: _theirs(
            _mgrGoal('approved', notes: mNotes),
            today: '2027-02-09',
          ),
        ),
      ),
    );
    await save('m05-in-progress-with-notes');

    final look = {
      'rating': 'partly',
      'text':
          'I cut first-reply time from 2 days to same day for 9 of 12 weeks. The two launch weeks slipped because I was on the checkout sprint.',
      'sentAt': '2027-03-30',
    };
    await show(
      profile(
        _api(
          viewer: 'Meera Iyer',
          theirs: _theirs(
            _mgrGoal('lookedBack', lookBack: look, lookBackOpen: true),
            today: '2027-03-30',
          ),
        ),
      ),
    );
    await save('m06-final-review-empty');
    await tap(find.text('Met'));
    await tester.enterText(
      find.byType(TextField),
      'Same-day replies in 9 of 12 weeks; the two misses were launch weeks I moved her onto.',
    );
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await save('m07-final-review-filled');

    await show(
      profile(
        _api(
          viewer: 'Meera Iyer',
          theirs: _theirs(
            _mgrGoal(
              'reviewed',
              lookBack: look,
              lookBackOpen: true,
              review: {
                'rating': 'met',
                'comment':
                    'Same-day replies in 9 of 12 weeks; the two misses were launch weeks I moved her onto.',
                'sentAt': '2027-03-31',
              },
            ),
            today: '2027-03-31',
            others: [
              {
                ..._mgrGoal(
                  'lookedBack',
                  text:
                      'Post one work-in-progress update every week, at least 11 of 13 weeks.',
                  lookBack: {
                    'rating': 'met',
                    'text': 'Posted 12 of 13 weeks.',
                    'sentAt': '2026-12-29',
                  },
                ),
                'quarter': _q(
                  '2026-Q4',
                  '2026-10-01',
                  '2026-12-31',
                  ended: true,
                ),
              },
            ],
          ),
        ),
      ),
    );
    await save('m08-review-sent-to-hr');

    await show(
      profile(
        _api(
          viewer: 'Meera Iyer',
          theirs: _theirs(null, today: '2026-12-22'),
        ),
      ),
    );
    await save('m09-no-goal-yet');
    await show(
      profile(
        _api(
          viewer: 'Meera Iyer',
          theirs: _theirs(null, today: '2027-02-09', joiner: true),
        ),
      ),
    );
    await save('m10-joined-mid-quarter');

    await show(
      Scaffold(
        body: SafeArea(
          child: ManagerGoalsView(
            api: _api(
              viewer: 'Hari HR',
              theirs: _theirs(
                _mgrGoal('waiting'),
                today: '2026-12-23',
                canAct: false,
              ),
            ),
            person: riyaPerson,
          ),
        ),
      ),
    );
    await save('m11-hr-looks-only');
  });
}
