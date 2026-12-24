import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mobile_app/features/auth/data/auth_models.dart';
import 'package:mobile_app/features/grow/give/give_screens.dart';
import 'package:mobile_app/features/grow/goals/goals_screens.dart';
import 'package:mobile_app/features/grow/grow_api.dart';

/// Grow › Give and Goals draw what the server sent and send what the person did.

Map<String, dynamic> _person(
  String id,
  String name, {
  String group = 'team',
  bool given = false,
  String? last,
}) => {
  'userId': id,
  'name': name,
  'initials': name.split(' ').map((w) => w[0]).join(),
  'photoUrl': null,
  'role': 'Designer',
  'group': group,
  'given': given,
  'last': last,
};

final _give = {
  'enabled': true,
  'setUp': true,
  'window': {
    'period': '2026-12',
    'opensOn': '2026-12-20',
    'closesOn': '2026-12-31',
  },
  'nextOpensOn': null,
  'voiceSeconds': 120,
  'minReplies': 3,
  'given': 1,
  'total': 5,
  'self': {'given': false, 'managerName': 'Meera Iyer'},
  'manager': _person('meera', 'Meera Iyer'),
  'team': {
    'kind': 'peers',
    'named': false,
    'people': [_person('arjun', 'Arjun Nair', last: 'Nov')],
  },
  'stakeholders': {
    'named': true,
    'people': [_person('rohan', 'Rohan Gupta', group: 'stakeholders')],
  },
  'collaborators': {
    'named': false,
    'people': [
      _person('leela', 'Leela Kumar', group: 'collaborators', given: true),
    ],
  },
};

final _page = {
  'subject': _person('arjun', 'Arjun Nair'),
  'group': 'team',
  'named': false,
  'minReplies': 3,
  'managerName': null,
  'questions': [
    {'id': 'q1', 'text': 'Gives clear direction'},
    {'id': 'q2', 'text': 'Is there when I need help'},
  ],
  'window': {
    'period': '2026-12',
    'opensOn': '2026-12-20',
    'closesOn': '2026-12-31',
  },
  'voiceSeconds': 120,
  'canGive': true,
  'sentAt': null,
  'history': <Object>[],
  'firstTime': true,
};

Map<String, dynamic> _quarter(String q, String label) => {
  'quarter': q,
  'label': label,
  'startsOn': '2027-01-01',
  'endsOn': '2027-03-31',
  'setBy': '2027-01-10',
  'lookBackOpensOn': '2027-03-25',
  'lookBackOpen': false,
  'ended': false,
};

Map<String, dynamic> _goals(Map<String, dynamic>? goal) => {
  'enabled': true,
  'setUp': true,
  'today': '2026-12-22',
  'managerName': 'Meera Iyer',
  'current': {
    ..._quarter('2027-Q1', 'Jan – Mar 2027'),
    'canWrite': true,
    'joiner': false,
    'goal': goal,
  },
  'lookBackDue': null,
  'next': null,
  'ideas': goal == null
      ? [
          {'title': 'Keeping stakeholders in the loop', 'from': 'stakeholders'},
        ]
      : <Object>[],
  'past': <Object>[],
};

class _Server {
  final requests = <http.Request>[];
  final answers = <String, Object>{};

  GrowApi api() => GrowApi(
    session: AuthSession(
      token: 't',
      user: AuthUser.fromJson({'name': 'Aarav Sharma'}),
    ),
    baseUrl: 'http://test',
    client: MockClient((req) async {
      requests.add(req);
      final key = '${req.method} ${req.url.path}';
      final body = answers[key];
      if (body == null) {
        return http.Response('{"error":"no answer for $key"}', 404);
      }
      return http.Response.bytes(
        utf8.encode(jsonEncode(body)),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
    }),
  );
}

Future<void> _show(WidgetTester tester, Widget page) async {
  await tester.pumpWidget(MaterialApp(home: page));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('Give: who is on the list, from the server', (tester) async {
    final s = _Server()..answers['GET /grow/give'] = _give;
    var badge = -1;
    await _show(
      tester,
      Scaffold(
        body: GiveTab(
          api: s.api(),
          viewerName: 'Aarav Sharma',
          viewerInitials: 'AS',
          onBadge: (n) => badge = n,
        ),
      ),
    );
    expect(find.text('1 of 5 given · by 31 Dec'), findsOneWidget);
    expect(find.text('Yourself'), findsOneWidget);
    expect(find.text('Your manager'), findsOneWidget);
    expect(find.text('Meera Iyer'), findsOneWidget);
    expect(find.text('1 of 1'), findsOneWidget); // collaborators: Leela given
    expect(badge, 4);
  });

  testWidgets('Give: nothing set up says so, and assumes nothing', (
    tester,
  ) async {
    final s = _Server()
      ..answers['GET /grow/give'] = {'enabled': true, 'setUp': false};
    await _show(
      tester,
      Scaffold(
        body: GiveTab(api: s.api(), viewerName: 'A', viewerInitials: 'A'),
      ),
    );
    expect(find.text('Feedback isn’t set up yet'), findsOneWidget);
  });

  testWidgets('the form sends only once every question is rated', (
    tester,
  ) async {
    final s = _Server()
      ..answers['GET /grow/give/arjun'] = _page
      ..answers['POST /grow/give/arjun'] = {
        'sent': true,
        'period': '2026-12',
        'closesOn': '2026-12-31',
      }
      ..answers['GET /grow/give'] = _give;
    final api = s.api();
    await _show(
      tester,
      GiveFormScreen(
        ctx: GiveContext(
          api: api,
          viewerName: 'Aarav Sharma',
          viewerInitials: 'AS',
        ),
        subject: const GrowPerson(
          userId: 'arjun',
          name: 'Arjun Nair',
          initials: 'AN',
        ),
        group: GiveGroup.team,
      ),
    );
    expect(find.text('Your name stays hidden'), findsOneWidget);
    expect(find.text('Rate 2 more to send'), findsOneWidget);
    await tester.tap(find.bySemanticsLabel('4 of 5, Very good').first);
    await tester.pump();
    expect(find.text('Rate 1 more to send'), findsOneWidget);
    await tester.tap(find.bySemanticsLabel('5 of 5, Excellent').last);
    await tester.pump();
    await tester.enterText(
      find.byType(TextField).first,
      'Clear priorities every Monday.',
    );
    await tester.tap(find.text('Send feedback'));
    await tester.pumpAndSettle();
    final sent = s.requests.firstWhere((r) => r.method == 'POST');
    final body = jsonDecode(sent.body) as Map<String, dynamic>;
    expect(body['group'], 'team');
    expect(body['answers'], [
      {
        'questionId': 'q1',
        'score': 4,
        'comment': 'Clear priorities every Monday.',
      },
      {'questionId': 'q2', 'score': 5},
    ]);
    expect(find.text('Feedback sent'), findsOneWidget);
    expect(find.text('1 of 5 given'), findsOneWidget);
  });

  testWidgets('Goals: open quarter with Suwi’s ideas', (tester) async {
    final s = _Server()..answers['GET /grow/goals'] = _goals(null);
    await _show(tester, Scaffold(body: GoalsTab(api: s.api())));
    expect(
      find.text('Goals for Jan – Mar 2027 are open. Set yours by Sun, 10 Jan.'),
      findsOneWidget,
    );
    expect(find.text('Keeping stakeholders in the loop'), findsOneWidget);
    expect(find.text('Write your own goal'), findsOneWidget);
  });

  testWidgets(
    'Goals: the manager’s suggestion shows, and the goal goes back to them',
    (tester) async {
      final changes = {
        'id': 'g1',
        'quarter': '2027-Q1',
        'text': 'Improve the onboarding docs this quarter.',
        'fromIdea': null,
        'status': 'changes',
        'sentAt': '2026-12-21',
        'suggestion': {
          'note': 'Add a number so we both know when it’s done.',
          'at': '2026-12-22',
        },
        'previousText': null,
        'approvedAt': null,
        'myNotes': <Object>[],
        'lookBack': null,
      };
      final s = _Server()
        ..answers['GET /grow/goals'] = _goals(changes)
        ..answers['POST /grow/goals'] = _goals({
          ...changes,
          'status': 'waiting',
          'suggestion': null,
          'text': 'Rewrite 6 onboarding docs by 31 Mar.',
        });
      await _show(tester, Scaffold(body: GoalsTab(api: s.api())));
      expect(find.text('Meera suggested changes'), findsOneWidget);
      expect(
        find.text('“Add a number so we both know when it’s done.”'),
        findsOneWidget,
      );
      await tester.tap(find.text('Edit and send again'));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byType(TextField).first,
        'Rewrite 6 onboarding docs by 31 Mar.',
      );
      await tester.pump();
      expect(
        find.text('Suwi: it has a number, so it can be measured'),
        findsOneWidget,
      );
      await tester.tap(find.text('Send to Meera'));
      await tester.pumpAndSettle();
      final sent = s.requests.lastWhere((r) => r.method == 'POST');
      expect(jsonDecode(sent.body), {
        'text': 'Rewrite 6 onboarding docs by 31 Mar.',
      });
      expect(find.text('Waiting for Meera'), findsOneWidget);
    },
  );

  testWidgets('a manager suggests changes instead of editing the goal', (
    tester,
  ) async {
    Map<String, dynamic> view(String status) => {
      'person': _person('dev', 'Dev Rao'),
      'current': _quarter('2027-Q1', 'Jan – Mar 2027'),
      'goal': {
        'id': 'g2',
        'quarter': _quarter('2027-Q1', 'Jan – Mar 2027'),
        'text': 'Cut the build time from 12 to 8 minutes by 31 Mar.',
        'fromIdea': null,
        'status': status,
        'sentAt': '2026-12-21',
        'suggestion': status == 'changes'
            ? {'note': 'Say where it’s measured.', 'at': '2026-12-22'}
            : null,
        'previousText': null,
        'approvedAt': null,
        'lookBack': null,
        'managerNotes': <Object>[],
        'managerReview': null,
        'check': {'hasNumber': true, 'fromFeedback': null},
      },
      'others': <Object>[],
    };
    final s = _Server()
      ..answers['GET /grow/people/dev/goals'] = view('waiting')
      ..answers['POST /grow/people/dev/goals/g2/suggest'] = view('changes');
    await _show(
      tester,
      Scaffold(
        body: ManagerGoalsView(
          api: s.api(),
          person: const GrowPerson(
            userId: 'dev',
            name: 'Dev Rao',
            initials: 'DR',
          ),
        ),
      ),
    );
    expect(find.text('Needs your review'), findsOneWidget);
    expect(
      find.text('Has a number, so you’ll both know when it’s done'),
      findsOneWidget,
    );
    expect(find.text('Approve'), findsOneWidget);
    await tester.tap(find.text('Suggest changes'));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byType(TextField).last,
      'Say where it’s measured.',
    );
    await tester.pump();
    await tester.tap(find.text('Send to Dev'));
    await tester.pumpAndSettle();
    final sent = s.requests.lastWhere((r) => r.method == 'POST');
    expect(sent.url.path, '/grow/people/dev/goals/g2/suggest');
    expect(jsonDecode(sent.body), {'note': 'Say where it’s measured.'});
    expect(find.text('Waiting for Dev'), findsOneWidget);
  });

  testWidgets('Goals: picking a Suwi idea starts the box with it', (
    tester,
  ) async {
    final s = _Server()..answers['GET /grow/goals'] = _goals(null);
    await _show(tester, Scaffold(body: GoalsTab(api: s.api())));
    await tester.tap(find.text('Keeping stakeholders in the loop'));
    await tester.pumpAndSettle();
    expect(find.text('What will you achieve by 31 Mar?'), findsOneWidget);
    final box = tester.widget<TextField>(find.byType(TextField).first);
    expect(box.controller!.text, 'Keeping stakeholders in the loop');
    expect(
      find.text('Suwi: add a number, like how many or how often'),
      findsOneWidget,
    );
    expect(find.text('1 Jan – 31 Mar 2027'), findsWidgets);
  });

  testWidgets(
    'Goals: a joiner is told when their first goal is, with no button',
    (tester) async {
      final v = _goals(null);
      (v['current'] as Map)['joiner'] = true;
      (v['current'] as Map)['joinedOn'] = '2027-02-03';
      (v['current'] as Map)['canWrite'] = false;
      v['ideas'] = <Object>[];
      v['next'] = {'label': 'Apr – Jun 2027', 'opensOn': '2027-04-01'};
      var badge = -1;
      final s = _Server()..answers['GET /grow/goals'] = v;
      await _show(
        tester,
        Scaffold(
          body: GoalsTab(api: s.api(), onBadge: (n) => badge = n),
        ),
      );
      expect(
        find.text('Your first goal is for Apr – Jun 2027'),
        findsOneWidget,
      );
      expect(
        find.text(
          'You joined on 3 Feb, partway through Jan – Mar 2027, so there’s no goal this quarter. Goals for Apr – Jun 2027 open on 1 Apr.',
        ),
        findsOneWidget,
      );
      expect(find.text('Write your own goal'), findsNothing);
      expect(badge, 0);
    },
  );

  testWidgets('Goals: approved, before it starts: banner, bar and notes', (
    tester,
  ) async {
    final s = _Server()
      ..answers['GET /grow/goals'] = _goals({
        'id': 'g1',
        'quarter': '2027-Q1',
        'text': 'Reply to design reviews within 1 working day.',
        'status': 'approved',
        'sentAt': '2026-12-21',
        'approvedAt': '2026-12-22',
        'myNotes': [
          {'text': 'Ask about launch weeks.', 'at': '2026-12-22'},
        ],
        'lookBack': null,
      });
    await _show(tester, Scaffold(body: GoalsTab(api: s.api())));
    expect(find.text('Meera approved your goal'), findsOneWidget);
    expect(find.text('22 Dec · it starts on 1 Jan'), findsOneWidget);
    expect(find.text('In progress'), findsOneWidget);
    expect(find.text('Starts 1 Jan'), findsOneWidget);
    expect(find.text('Opens 25 Mar'), findsOneWidget);
    expect(find.text('My notes for the 1:1'), findsOneWidget);
    expect(find.text('Ask about launch weeks.'), findsOneWidget);
    expect(find.text('Edit goal'), findsNothing);
  });

  testWidgets(
    'Goals: look-back sent shows their own review, never the manager’s',
    (tester) async {
      final v = _goals({
        'id': 'g1',
        'quarter': '2027-Q1',
        'text': 'Reply to design reviews within 1 working day.',
        'status': 'lookedBack',
        'approvedAt': '2026-12-22',
        'myNotes': <Object>[],
        'lookBack': {
          'rating': 'partly',
          'text': 'On time 9 of 12 weeks.',
          'sentAt': '2027-03-30',
        },
      });
      v['next'] = {'label': 'Apr – Jun 2027', 'opensOn': '2027-04-01'};
      v['past'] = [
        {
          ..._quarter('2026-Q4', 'Oct – Dec 2026'),
          'goal': {
            'id': 'g0',
            'quarter': '2026-Q4',
            'text': 'Post one update every week, 11 of 13 weeks.',
            'status': 'lookedBack',
            'myNotes': <Object>[],
            'lookBack': {
              'rating': 'met',
              'text': 'Posted 12 of 13 weeks.',
              'sentAt': '2026-12-29',
            },
          },
        },
      ];
      final s = _Server()..answers['GET /grow/goals'] = v;
      await _show(tester, Scaffold(body: GoalsTab(api: s.api())));
      expect(find.text('Your look-back is with Meera and HR'), findsOneWidget);
      expect(
        find.text('30 Mar · your goal for Apr – Jun 2027 opens on 1 Apr'),
        findsOneWidget,
      );
      expect(find.text('Review sent'), findsOneWidget);
      expect(find.text('Your review'), findsOneWidget);
      expect(find.text('Partly met'), findsOneWidget);
      expect(find.text('Sent to Meera and HR · 30 Mar'), findsOneWidget);
      // Past quarters fold open to the goal and the look-back.
      expect(find.text('Past quarters'), findsOneWidget);
      expect(find.text('Posted 12 of 13 weeks.'), findsNothing);
      await tester.ensureVisible(find.text('Oct – Dec 2026'));
      await tester.tap(find.text('Oct – Dec 2026'));
      await tester.pumpAndSettle();
      expect(find.text('Posted 12 of 13 weeks.'), findsOneWidget);
      expect(find.text('Your look-back · 29 Dec'), findsOneWidget);
    },
  );

  testWidgets('Look-back: sends only with a rating and a few lines', (
    tester,
  ) async {
    final q = GoalQuarter.fromJson({
      ..._quarter('2027-Q1', 'Jan – Mar 2027'),
      'lookBackOpen': true,
    })!;
    final g = Goal.fromJson({
      'id': 'g1',
      'quarter': '2027-Q1',
      'text': 'Reply within 1 day.',
      'status': 'approved',
    })!;
    final s = _Server()
      ..answers['POST /grow/goals/g1/look-back'] = _goals(null);
    await _show(
      tester,
      LookBackScreen(
        api: s.api(),
        quarter: q,
        goal: g,
        managerFirst: 'Meera',
        today: '2027-03-26',
      ),
    );
    expect(find.text('Needed by 31 Mar'), findsOneWidget);
    expect(find.text('How did you do against your goal?'), findsOneWidget);
    FilledButton send() => tester.widget<FilledButton>(
      find.ancestor(
        of: find.text('Send review'),
        matching: find.byType(FilledButton),
      ),
    );
    expect(send().onPressed, isNull);
    expect(find.text('Write or speak a few lines to send'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'On time in 9 of 12 weeks.');
    await tester.pump();
    expect(send().onPressed, isNull);
    await tester.tap(find.text('Partly met'));
    await tester.pump();
    expect(send().onPressed, isNotNull);
    expect(find.text('Meera and HR get it right away'), findsOneWidget);
    await tester.tap(find.text('Send review'));
    await tester.pumpAndSettle();
    final sent = s.requests.lastWhere((r) => r.method == 'POST');
    expect(jsonDecode(sent.body), {
      'rating': 'partly',
      'text': 'On time in 9 of 12 weeks.',
    });
  });

  Map<String, dynamic> managerView(
    String status, {
    bool canAct = true,
    Map<String, dynamic>? lookBack,
  }) => {
    'person': _person('dev', 'Dev Rao'),
    'canAct': canAct,
    'today': '2027-03-26',
    'current': {
      ..._quarter('2027-Q1', 'Jan – Mar 2027'),
      'joiner': false,
      'joinedOn': null,
    },
    'goal': {
      'id': 'g2',
      'quarter': _quarter('2027-Q1', 'Jan – Mar 2027'),
      'text': 'Cut the build time from 12 to 8 minutes by 31 Mar.',
      'status': status,
      'sentAt': '2026-12-21',
      'approvedAt': '2026-12-23',
      'lookBack': lookBack,
      'managerNotes': <Object>[],
      'managerReview': null,
      'check': {'hasNumber': true, 'fromFeedback': null},
    },
    'others': <Object>[],
  };

  Widget managerPage(GrowApi api, {String name = 'Dev Rao'}) => Scaffold(
    body: ManagerGoalsView(
      api: api,
      person: GrowPerson(userId: 'dev', name: name, initials: 'DR'),
    ),
  );

  testWidgets('HR can look at a goal but gets no Approve or Suggest', (
    tester,
  ) async {
    final s = _Server()
      ..answers['GET /grow/people/dev/goals'] = managerView(
        'waiting',
        canAct: false,
      );
    await _show(tester, managerPage(s.api()));
    expect(find.text('Needs your review'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Suggest changes'), findsNothing);
  });

  testWidgets('a manager sees a joiner has no goal this quarter', (
    tester,
  ) async {
    final v = managerView('waiting');
    v['goal'] = null;
    (v['current'] as Map)['joiner'] = true;
    (v['current'] as Map)['joinedOn'] = '2027-02-03';
    final s = _Server()..answers['GET /grow/people/dev/goals'] = v;
    await _show(tester, managerPage(s.api()));
    expect(find.text('No goal this quarter'), findsOneWidget);
    expect(
      find.text(
        'Dev joined on 3 Feb, partway through Jan – Mar 2027, so there’s no goal this quarter.',
      ),
      findsOneWidget,
    );
  });

  testWidgets('a manager sees a report who hasn’t sent a goal yet', (
    tester,
  ) async {
    final v = managerView('waiting');
    v['goal'] = null;
    v['today'] = '2026-12-22';
    final s = _Server()..answers['GET /grow/people/dev/goals'] = v;
    await _show(tester, managerPage(s.api()));
    expect(find.text('Not sent yet'), findsOneWidget);
    expect(find.text('Dev’s goal is due by Sun, 10 Jan.'), findsOneWidget);
  });

  testWidgets('the manager’s end review: their pick marked, sent to HR', (
    tester,
  ) async {
    final look = {
      'rating': 'partly',
      'text': 'Got to 9 minutes.',
      'sentAt': '2027-03-26',
    };
    final s = _Server()
      ..answers['GET /grow/people/dev/goals'] = managerView(
        'lookedBack',
        lookBack: look,
      )
      ..answers['POST /grow/people/dev/goals/g2/review'] = managerView(
        'reviewed',
        lookBack: look,
      );
    await _show(tester, managerPage(s.api()));
    expect(find.text('Dev’s look-back'), findsOneWidget);
    expect(find.text('Dev’s pick'), findsOneWidget);
    expect(find.text('How did Dev do?'), findsOneWidget);
    FilledButton send() => tester.widget<FilledButton>(
      find.ancestor(
        of: find.text('Send to HR'),
        matching: find.byType(FilledButton),
      ),
    );
    expect(send().onPressed, isNull);
    await tester.tap(find.text('Met'));
    await tester.pump();
    expect(send().onPressed, isNull);
    await tester.enterText(
      find.byType(TextField),
      'Close: CI is at 9 minutes.',
    );
    await tester.pump();
    expect(send().onPressed, isNotNull);
    await tester.tap(find.text('Send to HR'));
    await tester.pumpAndSettle();
    final sent = s.requests.lastWhere((r) => r.method == 'POST');
    expect(jsonDecode(sent.body), {
      'rating': 'met',
      'comment': 'Close: CI is at 9 minutes.',
    });
    expect(find.text('Send to HR'), findsNothing);
  });
}
