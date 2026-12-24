import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile_app/features/grow/grow_sounds.dart';
import 'package:mobile_app/features/grow/received/received_api.dart';
import 'package:mobile_app/features/grow/received/received_screen.dart';

/// Grow › Received draws only what the server sent (GET /grow/received).
class _Fake implements ReceivedApi {
  _Fake(this.json);
  final Map<String, dynamic> json;
  @override
  Future<ReceivedData> fetch() async => ReceivedData.fromJson(json);
  @override
  dynamic noSuchMethod(Invocation i) => super.noSuchMethod(i);
}

Map<String, dynamic> _group(
  String key, {
  String status = 'ready',
  double? score,
  int replies = 1,
  int needed = 1,
  List<Map<String, dynamic>> people = const [],
}) => {
  'key': key,
  'status': status,
  'replies': replies,
  'asked': null,
  'needed': needed,
  'score': score,
  'questions': [
    {
      'id': 'q1',
      'text': 'Clear direction',
      'score': score ?? 0,
      'tag': 'strength',
      'summary': null,
    },
    {
      'id': 'q2',
      'text': 'There to help',
      'score': (score ?? 0) - 1,
      'tag': 'grow',
      'summary': {'text': 'Busy weeks are hard.', 'fromComments': 2},
    },
  ],
  'people': people,
  'summary': status == 'ready'
      ? {
          'strengths': ['You call out good work'],
          'grow': ['Being there when someone is stuck'],
        }
      : null,
};

Map<String, dynamic> _anon(int i, int of) => {
  'name': null,
  'initials': null,
  'photoUrl': null,
  'role': null,
  'anonymous': true,
  'index': i,
  'of': of,
  'answers': [
    {'question': 'Clear direction', 'score': 5, 'comment': 'Always clear.'},
    {'question': 'There to help', 'score': 3, 'comment': null},
  ],
};

final _view = {
  'enabled': true,
  'setUp': true,
  'groups': [
    {'key': 'manager', 'named': true, 'weight': 35},
    {'key': 'team', 'named': false, 'weight': 35},
    {'key': 'collaborators', 'named': false, 'weight': 20},
  ],
  'off': ['stakeholders'],
  'firstClosesOn': null,
  'months': [
    for (final (period, team) in [('2026-10', 4.1), ('2026-11', 4.3)])
      {
        'period': period,
        'overall': 4.0,
        'shares': [
          {'key': 'manager', 'share': 50, 'score': 3.8},
          {'key': 'team', 'share': 50, 'score': team},
        ],
        'groups': [
          _group(
            'manager',
            score: 3.8,
            people: [
              {
                'name': 'Meera Iyer',
                'initials': 'MI',
                'photoUrl': null,
                'role': 'Your manager',
                'anonymous': false,
                'index': 1,
                'of': 1,
                'answers': [
                  {
                    'question': 'Learning',
                    'score': 5,
                    'comment': 'Quick to learn.',
                  },
                ],
              },
            ],
          ),
          _group(
            'team',
            score: team,
            replies: 3,
            needed: 3,
            people: [_anon(1, 3), _anon(2, 3), _anon(3, 3)],
          ),
          _group('collaborators', status: 'waiting', replies: 2, needed: 3),
        ],
      },
  ],
};

Future<void> _show(WidgetTester tester, Map<String, dynamic> json) async {
  tester.view.physicalSize = const Size(393 * 3, 2400 * 3);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(body: ReceivedTab(key: UniqueKey(), api: _Fake(json))),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets(
    'opens on the team for the newest month, with the overall from the server',
    (tester) async {
      await _show(tester, _view);
      expect(find.text('Nov 2026'), findsWidgets);
      expect(find.text('4.0'), findsOneWidget);
      expect(find.text('From your team'), findsOneWidget);
      expect(find.text('3 replied · names hidden'), findsOneWidget);
      // Up 0.2 on October, drawn as an icon and a number.
      expect(find.byIcon(Icons.arrow_upward_rounded), findsOneWidget);
      expect(find.text('0.2'), findsOneWidget);
      expect(find.text('You call out good work'), findsOneWidget);
      expect(find.text('Question by question'), findsOneWidget);
      expect(find.text('Busy weeks are hard.'), findsOneWidget);
      expect(find.text('No comments on this one yet'), findsOneWidget);
      expect(find.text('Anonymous'), findsNWidgets(3));
      expect(find.text('2 of 3 reviews'), findsOneWidget);
    },
  );

  testWidgets(
    'an anonymous group with single replies hidden still shows question by question',
    (tester) async {
      // HR keeps anonymous replies hidden: the server sends no people, only the summaries.
      final hidden = jsonDecode(jsonEncode(_view)) as Map<String, dynamic>;
      for (final m in hidden['months'] as List) {
        for (final g in (m as Map)['groups'] as List) {
          if ((g as Map)['key'] == 'team') g['people'] = <dynamic>[];
        }
      }
      await _show(tester, hidden);
      expect(find.text('From your team'), findsOneWidget);
      expect(find.text('Question by question'), findsOneWidget);
      expect(find.text('Busy weeks are hard.'), findsOneWidget);
      expect(find.text('Anonymous'), findsNothing);
    },
  );

  testWidgets('a group short of replies shows only the count', (tester) async {
    var ticks = 0;
    GrowSounds.play = () async => ticks++;
    addTearDown(() => GrowSounds.play = GrowSounds.defaultPlay);
    await _show(tester, _view);
    await tester.tap(find.text('Collaborators'));
    await tester.pumpAndSettle();
    // The dial ticks as it moves to the new group.
    expect(ticks, 1);
    expect(find.text('2 of 3 replied · names hidden'), findsOneWidget);
    expect(find.textContaining('shows once 3 people reply'), findsOneWidget);
    expect(find.text('Question by question'), findsNothing);
    expect(find.text('Suwi’s summary'), findsNothing);
  });

  testWidgets(
    'the adds-up sheet lists the shares and the groups that are off',
    (tester) async {
      await _show(tester, _view);
      await tester.tap(find.text('See how it adds up'));
      await tester.pumpAndSettle();
      expect(find.text('Counts 50%'), findsNWidgets(2));
      expect(
        find.textContaining('Collaborators join once 3 people reply'),
        findsOneWidget,
      );
      expect(
        find.textContaining('isn’t collecting feedback from stakeholders'),
        findsOneWidget,
      );
    },
  );

  testWidgets('not set up, and before the first feedback', (tester) async {
    await _show(tester, {'enabled': true, 'setUp': false});
    expect(find.text('Feedback isn’t set up yet'), findsOneWidget);
    await _show(tester, {
      'enabled': true,
      'setUp': true,
      'groups': [],
      'off': [],
      'months': [],
      'firstClosesOn': '2026-12-31',
    });
    expect(find.text('Your first feedback will show here'), findsOneWidget);
    expect(find.textContaining('31 Dec 2026'), findsOneWidget);
  });
}
