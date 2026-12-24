import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mobile_app/features/auth/data/auth_models.dart';
import 'package:mobile_app/features/grow/give/give_screens.dart';
import 'package:mobile_app/features/grow/grow_api.dart';
import 'package:mobile_app/features/grow/manage/pick_reviewers_screen.dart';
import 'package:mobile_app/features/grow/manage/team_screen.dart';

/// Grow › Give as the design draws it: the list between windows, a group's
/// list, a person's page, the self-review, what comes next after sending, a
/// manager's team with scores, and the reviewer picker.

Map<String, dynamic> _person(
  String id,
  String name, {
  String group = 'team',
  bool given = false,
  List<String> todo = const [],
}) => {
  'userId': id,
  'name': name,
  'initials': name.split(' ').map((w) => w[0]).join(),
  'photoUrl': null,
  'role': 'Designer',
  'group': group,
  'given': given,
  'last': null,
  'todo': todo,
};

const _window = {
  'period': '2026-12',
  'opensOn': '2026-12-20',
  'closesOn': '2026-12-31',
};

Map<String, dynamic> _give({
  Map<String, dynamic>? window = _window,
  Map<String, dynamic>? closed,
  String? nextOpensOn,
  String? nextClosesOn,
  Map<String, dynamic>? team,
  Map<String, dynamic>? self,
  int given = 0,
  int total = 0,
}) => {
  'enabled': true,
  'setUp': true,
  'window': window,
  'nextOpensOn': nextOpensOn,
  'nextClosesOn': nextClosesOn,
  'closed': closed,
  'voiceSeconds': 120,
  'minReplies': 3,
  'given': given,
  'total': total,
  'self': self,
  'manager': null,
  'team': team ?? {'kind': 'peers', 'named': false, 'people': <Object>[]},
  'stakeholders': {'named': true, 'people': <Object>[]},
  'collaborators': {'named': false, 'people': <Object>[]},
};

Map<String, dynamic> _page({
  String group = 'team',
  bool named = false,
  String relation = 'team',
  String? joinedOn,
  String? managerName,
  String id = 'arjun',
  String name = 'Arjun Nair',
}) => {
  'subject': _person(id, name),
  'group': group,
  'named': named,
  'minReplies': 3,
  'managerName': managerName,
  'questions': [
    {'id': 'q1', 'text': 'Gives clear direction'},
  ],
  'window': _window,
  'voiceSeconds': null,
  'canGive': true,
  'sentAt': null,
  'history': <Object>[],
  'firstTime': true,
  'relation': relation,
  'joinedOn': joinedOn,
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

GiveContext _ctx(GrowApi api, {OpenReview? onOpenReview}) => GiveContext(
  api: api,
  viewerName: 'Aarav Sharma',
  viewerInitials: 'AS',
  onOpenReview: onOpenReview,
);

void main() {
  testWidgets('between windows: the last one closed with some ungiven', (
    tester,
  ) async {
    final s = _Server()
      ..answers['GET /grow/give'] = _give(
        window: null,
        nextOpensOn: '2027-01-20',
        nextClosesOn: '2027-01-31',
        closed: {
          'period': '2026-12',
          'closesOn': '2026-12-31',
          'given': 18,
          'total': 21,
          'missed': 3,
        },
      );
    await _show(
      tester,
      Scaffold(
        body: GiveTab(api: s.api(), viewerName: 'A', viewerInitials: 'A'),
      ),
    );
    expect(find.text('December feedback'), findsOneWidget);
    expect(find.text('Closed'), findsOneWidget);
    expect(
      find.text(
        'The window closed on 31 Dec 2026. You didn’t give 3 of your 21 reviews. If you need more time, ask HR to reopen it for you.',
      ),
      findsOneWidget,
    );
  });

  testWidgets('between windows: all caught up, with the next window’s dates', (
    tester,
  ) async {
    final s = _Server()
      ..answers['GET /grow/give'] = _give(
        window: null,
        nextOpensOn: '2027-03-01',
        nextClosesOn: '2027-03-31',
      );
    await _show(
      tester,
      Scaffold(
        body: GiveTab(api: s.api(), viewerName: 'A', viewerInitials: 'A'),
      ),
    );
    expect(find.text('You’re all caught up'), findsOneWidget);
    expect(
      find.text('The next feedback window runs from 1 Mar to 31 Mar 2027.'),
      findsOneWidget,
    );
  });

  testWidgets('a group: one list, who sees the name, given or pending', (
    tester,
  ) async {
    final s = _Server();
    await _show(
      tester,
      GiveGroupScreen(
        ctx: _ctx(s.api()),
        group: GiveGroup.stakeholders,
        people: [
          GivePerson.fromJson(
            _person('rohan', 'Rohan Gupta', group: 'stakeholders'),
          ),
          GivePerson.fromJson(
            _person('anita', 'Anita Das', group: 'stakeholders', given: true),
          ),
        ],
        named: true,
        minReplies: 3,
        period: '2026-12',
      ),
    );
    expect(find.text('2 people · Dec 2026'), findsOneWidget);
    expect(find.text('They’ll see your name'), findsOneWidget);
    expect(find.text('People you review'), findsOneWidget);
    expect(find.text('1 of 2 given'), findsOneWidget);
    expect(find.text('Your feedback pending'), findsOneWidget);
    expect(find.text('Your feedback given'), findsOneWidget);
  });

  testWidgets('a new joiner’s page: joined date and a first-time note', (
    tester,
  ) async {
    final s = _Server()
      ..answers['GET /grow/give/arjun'] = _page(joinedOn: '2026-12-01');
    await _show(
      tester,
      GiveProfileScreen(
        ctx: _ctx(s.api()),
        person: GivePerson.fromJson(_person('arjun', 'Arjun Nair')),
      ),
    );
    expect(find.text('Designer · joined Dec 2026'), findsOneWidget);
    expect(find.text('First feedback for Arjun'), findsOneWidget);
    expect(find.text('Your first feedback for Arjun'), findsOneWidget);
    expect(
      find.text(
        'Arjun joined in December. Once you give feedback, it shows up here, month by month.',
      ),
      findsOneWidget,
    );
    expect(find.text('Give Arjun feedback'), findsOneWidget);
  });

  testWidgets('your manager’s page says what they see', (tester) async {
    final s = _Server()
      ..answers['GET /grow/give/meera'] = _page(
        id: 'meera',
        name: 'Meera Iyer',
        relation: 'manager',
      );
    await _show(
      tester,
      GiveProfileScreen(
        ctx: _ctx(s.api()),
        person: GivePerson.fromJson(_person('meera', 'Meera Iyer')),
      ),
    );
    expect(find.text('Designer · Your manager'), findsOneWidget);
    expect(
      find.text(
        'Only you see this page. Meera never sees who said what, only an average once 3 people reply.',
      ),
      findsOneWidget,
    );
  });

  testWidgets('self-review: rate to send, then the self-review is sent', (
    tester,
  ) async {
    final s = _Server()
      ..answers['GET /grow/give/me'] = _page(
        group: 'self',
        named: true,
        relation: 'self',
        id: 'aarav',
        name: 'Aarav Sharma',
        managerName: 'Meera Iyer',
      );
    await _show(
      tester,
      GiveFormScreen(
        ctx: _ctx(s.api()),
        subject: const GrowPerson(
          userId: '',
          name: 'Aarav Sharma',
          initials: 'AS',
        ),
        group: GiveGroup.self,
      ),
    );
    expect(find.text('Self-review · Dec 2026'), findsOneWidget);
    expect(find.text('Meera will see this'), findsOneWidget);
    expect(find.text('Tap to rate'), findsOneWidget);
    expect(find.text('Rate 1 more to send'), findsOneWidget);
    await tester.tap(find.bySemanticsLabel('4 of 5, Very good'));
    await tester.pump();
    expect(find.text('Very good'), findsOneWidget);
    expect(find.text('Send self-review'), findsOneWidget);
  });

  testWidgets('after sending, a manager’s next is a monthly review', (
    tester,
  ) async {
    final s = _Server();
    String? opened;
    final after = GiveView.fromJson(
      _give(
        given: 1,
        total: 2,
        team: {
          'kind': 'reports',
          'named': false,
          'people': [
            _person('riya', 'Riya Menon', group: 'review', todo: ['feedback']),
          ],
        },
      ),
    );
    await _show(
      tester,
      GiveSentScreen(
        ctx: _ctx(s.api(), onOpenReview: (_, id) => opened = id),
        page: GivePage.fromJson(
          _page(id: 'meera', name: 'Meera Iyer', relation: 'manager'),
        ),
        closesOn: '2026-12-31',
        after: after,
      ),
    );
    expect(
      find.text(
        'Thanks, Aarav. Meera will see it in the team’s average after the window closes on 31 Dec 2026.',
      ),
      findsOneWidget,
    );
    expect(find.text('1 of 2 given'), findsOneWidget);
    await tester.tap(find.text('Next: Riya Menon’s monthly review'));
    await tester.pumpAndSettle();
    expect(opened, 'riya');
  });

  testWidgets('a manager’s team: scores, self-reviews and what’s next', (
    tester,
  ) async {
    final s = _Server()
      ..answers['GET /grow/team'] = {
        'window': _window,
        'people': [
          {
            ..._person(
              'riya',
              'Riya Menon',
              group: 'review',
              todo: ['feedback', 'reviewers'],
            ),
            'score': 3.9,
            'self': 3.6,
          },
          {
            ..._person('dev', 'Dev Rao', group: 'review', given: true),
            'score': null,
            'self': 3.8,
          },
        ],
        'months': [
          {'period': '2026-11', 'score': 3.6},
          {'period': '2026-12', 'score': 3.9},
        ],
      };
    await _show(
      tester,
      TeamScreen(
        ctx: _ctx(s.api()),
        people: [
          GivePerson.fromJson(_person('riya', 'Riya Menon', group: 'review')),
          GivePerson.fromJson(_person('dev', 'Dev Rao', group: 'review')),
          GivePerson.fromJson(_person('sam', 'Sam Paul')),
        ],
        period: '2026-12',
        named: false,
        minReplies: 3,
      ),
    );
    expect(find.text('2 people · Dec 2026'), findsOneWidget);
    expect(find.text('Team overall'), findsOneWidget);
    expect(find.text('Self 3.6'), findsOneWidget);
    expect(find.text('Not enough replies yet · Self 3.8'), findsOneWidget);
    expect(find.text('All done for now'), findsOneWidget);
    expect(
      find.textContaining('Next: Give feedback', findRichText: true),
      findsOneWidget,
    );
    // The peer the manager was picked to review, below their people.
    await tester.scrollUntilVisible(find.text('Sam Paul'), 200);
    expect(find.text('People you review'), findsOneWidget);
  });

  testWidgets('picker: every group needs enough before saving', (tester) async {
    final s = _Server()
      ..answers['GET /grow/people/riya/reviewers'] = {
        'subject': _person('riya', 'Riya Menon'),
        'window': {..._window, 'pickBy': '2026-12-19'},
        'groups': [
          {
            'key': 'stakeholders',
            'named': true,
            'needed': 1,
            'picked': [_person('rohan', 'Rohan Gupta')],
            'auto': false,
            'suggested': <Object>[],
          },
          {
            'key': 'collaborators',
            'named': false,
            'needed': 3,
            'picked': <Object>[],
            'auto': false,
            'suggested': <Object>[],
          },
        ],
      };
    await _show(
      tester,
      PickReviewersScreen(
        api: s.api(),
        person: const GrowPerson(
          userId: 'riya',
          name: 'Riya Menon',
          initials: 'RM',
        ),
      ),
    );
    expect(find.text('Who gives feedback to Riya?'), findsOneWidget);
    expect(find.text('Ready'), findsOneWidget);
    expect(find.text('Pick 3 more'), findsOneWidget);
    expect(find.text('1 picked · Named'), findsOneWidget);
    expect(find.text('0 picked · Anonymous'), findsOneWidget);
    expect(find.text('Pick 3 more to save'), findsOneWidget);
    await tester.tap(find.text('Collaborators'));
    await tester.pumpAndSettle();
    expect(find.text('Collaborators for Riya'), findsOneWidget);
    expect(find.text('Riya doesn’t see their names'), findsOneWidget);
    expect(find.text('Pick 3 more so no one can be traced'), findsOneWidget);
  });
}
