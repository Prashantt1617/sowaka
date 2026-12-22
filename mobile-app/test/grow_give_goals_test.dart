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
      await tester.tap(find.text('Rewrite and send again'));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byType(TextField).first,
        'Rewrite 6 onboarding docs by 31 Mar.',
      );
      await tester.pump();
      expect(
        find.text('It has a number, so you’ll both know when it’s done'),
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
}
