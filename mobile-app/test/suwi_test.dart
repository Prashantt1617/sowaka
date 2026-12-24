// Suwi in the app: the switch, the client, files, the chat and the mascot.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mobile_app/features/auth/data/auth_models.dart';
import 'package:mobile_app/features/manager/bloc/manager_bloc.dart';
import 'package:mobile_app/features/manager/data/manager_models.dart';
import 'package:mobile_app/features/manager_shell/presentation/tablet_shell.dart';
import 'package:mobile_app/features/suwi/suwi_api.dart';
import 'package:mobile_app/features/suwi/suwi_attach.dart';
import 'package:mobile_app/features/suwi/suwi_chat_screen.dart';
import 'package:mobile_app/features/suwi/suwi_controller.dart';
import 'package:mobile_app/features/suwi/suwi_launcher.dart';
import 'package:mobile_app/features/suwi/suwi_markdown.dart';
import 'package:mobile_app/features/suwi/suwi_sheets.dart';
import 'package:shared_preferences/shared_preferences.dart';

AuthSession _session({bool suwi = true, bool team = false}) => AuthSession(
  token: 't-1',
  user: AuthUser.fromJson({
    'id': 'u1',
    'email': 'hr@sowaka.test',
    'name': 'Asha Rao',
    'role': 'manager',
    'company': 'Sowaka Test',
    'features': {'suwiApp': suwi},
    if (team) 'dashboardScope': 'team',
  }),
);

http.Response _json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

final _noLinks = SuwiChatActions(
  canOpen: (_) => false,
  open: (_, _) {},
  openPerson: (_, _) {},
  openWeb: (_) {},
  saveFile: (_, _, _) async {},
);

void main() {
  group('the switch', () {
    test('is read from features.suwiApp, and is off when missing', () {
      expect(_session().user.suwiEnabled, isTrue);
      expect(_session(suwi: false).user.suwiEnabled, isFalse);
      expect(AuthUser.fromJson(const {'id': 'u'}).suwiEnabled, isFalse);
    });

    test('survives being saved on the phone, with the manager scope', () {
      final saved = AuthUser.fromJson(_session(team: true).user.toJson());
      expect(saved.suwiEnabled, isTrue);
      expect(saved.suwiTeamScope, isTrue);
      expect(
        AuthUser.fromJson(_session().user.toJson()).suwiTeamScope,
        isFalse,
      );
    });
  });

  group('the client', () {
    test('asks as the app, with the screen, and reads the answer', () async {
      late Map<String, dynamic> sent;
      final api = SuwiApi(
        session: _session(),
        baseUrl: 'https://x.test',
        client: MockClient((request) async {
          expect(request.url.path, '/suwi/ask');
          expect(request.headers['Authorization'], 'Bearer t-1');
          sent = jsonDecode(request.body) as Map<String, dynamic>;
          return _json({
            'success': true,
            'answer': {
              'text': '3 people are on leave today.',
              'checked': ['Leave requests for today'],
              'followUps': ['Who is late?'],
              'tables': [
                {
                  'title': 'On leave today',
                  'columns': ['Name', 'Days'],
                  'rows': [
                    ['Employee A', 2],
                  ],
                },
              ],
            },
          });
        }),
      );
      final answer = await api.ask(
        question: 'Who is on leave?',
        page: 'app:connect',
        history: [(true, 'hello'), (false, 'Hi')],
      );
      expect(sent['client'], 'app');
      expect(sent['page'], 'app:connect');
      expect(sent['screen'], {'view': 'app:connect'});
      expect(sent['history'], [
        {'role': 'user', 'text': 'hello'},
        {'role': 'assistant', 'text': 'Hi'},
      ]);
      expect(answer.text, '3 people are on leave today.');
      expect(answer.followUps, ['Who is late?']);
      expect(answer.tables.single.rows.single, ['Employee A', 2]);
    });

    test('waits for a slow answer, passing on what Suwi is doing', () async {
      var polls = 0;
      final heard = <String>[];
      final api = SuwiApi(
        session: _session(),
        baseUrl: 'https://x.test',
        client: MockClient((request) async {
          if (request.method == 'POST') {
            return _json({
              'pending': 'tk 1',
              'checking': 'Reading attendance',
            }, 202);
          }
          expect(request.url.path, '/suwi/ask/tk%201');
          polls++;
          if (polls < 3) {
            return _json({'pending': 'tk 1', 'partial': 'So far $polls'}, 202);
          }
          return _json({
            'answer': {'text': 'Done'},
          });
        }),
      )..pollEvery = Duration.zero;
      final answer = await api.ask(
        question: 'q',
        page: 'app:team',
        history: const [],
        onChecking: heard.add,
        onPartial: heard.add,
      );
      expect(answer.text, 'Done');
      expect(polls, 3);
      expect(heard, ['Reading attendance', 'So far 1', 'So far 2']);
    });

    test("says the server's own sentence when it refuses", () async {
      final api = SuwiApi(
        session: _session(),
        baseUrl: 'https://x.test',
        client: MockClient(
          (_) async => _json({
            'success': false,
            'message': 'Suwi is not switched on in the app for you yet.',
          }, 403),
        ),
      );
      await expectLater(
        api.ask(question: 'q', page: 'app:connect', history: const []),
        throwsA(
          isA<SuwiApiError>()
              .having((e) => e.status, 'status', 403)
              .having((e) => e.message, 'message', contains('not switched on')),
        ),
      );
    });

    test('confirms a card with what was typed', () async {
      final api = SuwiApi(
        session: _session(),
        baseUrl: 'https://x.test',
        client: MockClient((request) async {
          expect(request.url.path, '/suwi/actions/a1/confirm');
          expect(jsonDecode(request.body), {'typed': 'APPROVE'});
          return _json({
            'action': {
              'id': 'a1',
              'title': 'Approve leave',
              'summary': 's',
              'status': 'done',
              'undoable': true,
            },
          });
        }),
      );
      final done = await api.confirm('a1', 'APPROVE');
      expect(done.status, 'done');
      expect(done.undoable, isTrue);
    });
  });

  group('files', () {
    test('a table goes out as a real Excel file and reads back', () {
      final bytes = tableWorkbook(
        title: 'On leave today',
        columns: ['Name', 'Days', 'Note'],
        rows: [
          ['Employee A', 2, 'Sick, fever'],
          ['Employee "B"', 1.5, ''],
        ],
      );
      // A zip (PK) holding a workbook.
      expect(bytes.sublist(0, 2), [0x50, 0x4B]);
      final csv = workbookCsv(bytes);
      expect(csv, contains('Name,Days,Note'));
      expect(csv, contains('Employee A,2,"Sick, fever"'));
      expect(csv, contains('"Employee ""B""",1.5'));
      expect(tableFileName('On leave: today/now'), endsWith('.xlsx'));
    });

    test('a spreadsheet is sent as its text, a picture as itself', () {
      final sheet = readSuwiAttachment(
        'people.xlsx',
        tableWorkbook(
          title: 'People',
          columns: ['Name'],
          rows: [
            ['Employee A'],
          ],
        ),
      );
      expect(sheet.image, isNull);
      expect(sheet.send.toJson()['kind'], 'table');
      expect(sheet.send.toJson()['text'], contains('Employee A'));

      final csv = readSuwiAttachment(
        'a.csv',
        Uint8List.fromList(utf8.encode('Name\nEmployee A\n')),
      );
      expect(csv.send.toJson()['text'], contains('Employee A'));

      final png = readSuwiAttachment('shot.PNG', Uint8List.fromList([1, 2, 3]));
      expect(png.image, isNotNull);
      expect(png.send.toJson(), containsPair('kind', 'image'));
      expect(png.send.toJson(), containsPair('mimeType', 'image/png'));
    });

    test('what cannot be read is refused in plain words', () {
      expect(
        () => readSuwiAttachment('notes.pdf', Uint8List(4)),
        throwsA(
          isA<SuwiAttachError>().having(
            (e) => e.message,
            'message',
            suwiWrongType,
          ),
        ),
      );
      expect(
        () => readSuwiAttachment('old.xls', Uint8List(4)),
        throwsA(
          isA<SuwiAttachError>().having(
            (e) => e.message,
            'message',
            contains('XLSX or CSV'),
          ),
        ),
      );
      expect(
        () => readSuwiAttachment('big.png', Uint8List(suwiAttachMaxBytes + 1)),
        throwsA(isA<SuwiAttachError>()),
      );
    });
  });

  group('what Suwi writes', () {
    test('headings, lists and tables are told apart', () {
      final blocks = parseSuwiMarkdown(
        '## Today\n\nTwo things:\n- **Leave**: 3\n- Late: 1\n\n| Name | Days |\n|---|---|\n| Employee A | 2 |',
      );
      expect(blocks.map((b) => b.runtimeType), [
        MdHeading,
        MdParagraph,
        MdList,
        MdTable,
      ]);
      final table = blocks.last as MdTable;
      expect(table.rows.single.length, 2);
    });

    test('bold, a person and a link are found inside a line', () {
      final spans = parseSuwiInline(
        '**Asha** is in [the policy](https://x.test/p) today',
      );
      expect(spans.first.text, 'Asha');
      expect(spans.first.kind, MdSpanKind.bold);
      expect(
        spans.any(
          (s) =>
              s.kind == MdSpanKind.link &&
              s.href == 'https://x.test/p' &&
              s.text == 'the policy',
        ),
        isTrue,
      );
    });
  });

  group('the conversation', () {
    SuwiController controller(
      Future<http.Response> Function(http.Request) server,
    ) => SuwiController(
      api: SuwiApi(
        session: _session(),
        baseUrl: 'https://x.test',
        client: MockClient(server),
      )..pollEvery = Duration.zero,
      page: () => 'app:connect',
    );

    test('keeps the thread and sends it with the next question', () async {
      final bodies = <Map<String, dynamic>>[];
      final c = controller((request) async {
        bodies.add(jsonDecode(request.body) as Map<String, dynamic>);
        return _json({
          'answer': {'text': 'Answer ${bodies.length}'},
        });
      });
      await c.ask('First');
      await c.ask('Second');
      expect(c.msgs.length, 4);
      expect((c.msgs.last as SuwiAnswerMsg).answer.text, 'Answer 2');
      expect(bodies.last['history'], [
        {'role': 'user', 'text': 'First'},
        {'role': 'assistant', 'text': 'Answer 1'},
      ]);
      expect(c.busy, isFalse);
    });

    test(
      'a failure is an answer in the thread, and is not sent as history',
      () async {
        var calls = 0;
        late Map<String, dynamic> second;
        final c = controller((request) async {
          calls++;
          if (calls == 1) {
            return _json({
              'message': 'Too many questions. Try in a minute.',
            }, 429);
          }
          second = jsonDecode(request.body) as Map<String, dynamic>;
          return _json({
            'answer': {'text': 'ok'},
          });
        });
        await c.ask('First');
        final failed = c.msgs.last as SuwiAnswerMsg;
        expect(failed.error, isTrue);
        expect(failed.answer.text, 'Too many questions. Try in a minute.');
        await c.ask('Again');
        expect(second['history'], [
          {'role': 'user', 'text': 'First'},
        ]);
      },
    );

    test('Clear while Suwi is working drops the late answer', () async {
      final c = controller((_) async {
        await Future<void>.delayed(const Duration(milliseconds: 20));
        return _json({
          'answer': {'text': 'late'},
        });
      });
      final asking = c.ask('First');
      c.clear();
      await asking;
      expect(c.msgs, isEmpty);
      expect(c.busy, isFalse);
    });
  });

  group('the chat', () {
    Future<SuwiController> open(
      WidgetTester tester,
      Future<http.Response> Function(http.Request) server, {
      bool teamScope = false,
    }) async {
      final c = SuwiController(
        api: SuwiApi(
          session: _session(),
          baseUrl: 'https://x.test',
          client: MockClient(server),
        )..pollEvery = Duration.zero,
        page: () => 'app:connect',
      );
      addTearDown(c.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: SuwiChatScreen(
            controller: c,
            firstName: 'Asha',
            actions: _noLinks,
            teamScope: teamScope,
            intro: false,
          ),
        ),
      );
      await tester.pump();
      return c;
    }

    testWidgets('greets, offers starters, and a tap asks one', (tester) async {
      final asked = <String>[];
      await open(tester, (request) async {
        asked.add((jsonDecode(request.body) as Map)['question'] as String);
        return _json({
          'answer': {
            'text': 'Nobody is on leave today.',
            'followUps': ['Who is late today?'],
          },
        });
      });
      expect(find.text("Hi Asha, I'm Suwi."), findsOneWidget);
      expect(find.text(suwiPrompts.first), findsOneWidget);
      await tester.tap(find.text(suwiPrompts.first));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
      await tester.pump(const Duration(milliseconds: 400));
      expect(asked, [suwiPrompts.first]);
      expect(find.text('Nobody is on leave today.'), findsOneWidget);
      expect(find.text('Who is late today?'), findsOneWidget);
      expect(find.text("Hi Asha, I'm Suwi."), findsNothing);
    });

    testWidgets('a manager gets a manager\'s starters', (tester) async {
      await open(tester, (_) async => _json({}), teamScope: true);
      expect(find.text(suwiManagerPrompts.first), findsOneWidget);
    });

    testWidgets('a typed question is sent, and a card is confirmed in place', (
      tester,
    ) async {
      final paths = <String>[];
      await open(tester, (request) async {
        paths.add(request.url.path);
        if (request.url.path.endsWith('/confirm')) {
          return _json({
            'action': {
              'id': 'a1',
              'title': 'Approve 2 days of leave',
              'summary': 'Employee A, 26–27 Dec',
              'status': 'done',
              'message': 'Approved.',
              'undoable': true,
            },
          });
        }
        return _json({
          'answer': {
            'text': 'Here is what I will do.',
            'proposals': [
              {
                'id': 'a1',
                'title': 'Approve 2 days of leave',
                'summary': 'Employee A, 26–27 Dec',
                'lines': [
                  {
                    'text': 'Casual leave balance goes from 6 to 4',
                    'why': 'Two working days.',
                  },
                ],
              },
            ],
          },
        });
      });
      await tester.enterText(
        find.byKey(const ValueKey('suwi-field')),
        'Approve the leave',
      );
      await tester.pump();
      await tester.tap(find.byKey(const ValueKey('suwi-send')));
      await tester.pump();
      // In the thread at once, and out of the field.
      expect(find.text('Approve the leave'), findsOneWidget);
      await tester.pump(const Duration(milliseconds: 50));
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.text('WHAT WILL HAPPEN'), findsOneWidget);
      expect(
        find.textContaining(
          'Casual leave balance goes from 6 to 4',
          findRichText: true,
        ),
        findsOneWidget,
      );

      await tester.ensureVisible(find.byKey(const ValueKey('suwi-confirm-a1')));
      await tester.tap(find.byKey(const ValueKey('suwi-confirm-a1')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
      expect(paths.last, '/suwi/actions/a1/confirm');
      expect(find.text('DONE'), findsOneWidget);
      expect(find.text('Approved.'), findsOneWidget);
      expect(find.text('Undo'), findsOneWidget);
    });
  });

  group('the mascot', () {
    late ManagerBloc bloc;

    Future<void> app(WidgetTester tester, {required bool suwi}) async {
      SharedPreferences.setMockInitialValues({});
      SuwiApi.testOverride = (session) => SuwiApi(
        session: session,
        baseUrl: 'https://x.test',
        client: MockClient(
          (_) async => _json({
            'answer': {'text': 'ok'},
          }),
        ),
      );
      bloc = ManagerBloc(session: _session(suwi: suwi));
      activeManagerBloc.value = bloc;
      addTearDown(() {
        activeManagerBloc.value = null;
        SuwiApi.testOverride = null;
        SuwiController.forget();
      });
      await tester.pumpWidget(
        MaterialApp(
          navigatorKey: appNavigatorKey,
          navigatorObservers: [suwiRouteWatch],
          builder: (context, child) => SuwiLayer(child: child!),
          home: const Scaffold(body: Center(child: Text('Home'))),
        ),
      );
      await tester.pump();
      await tester.pump();
    }

    final mascot = find.byKey(const ValueKey('suwi-mascot'));

    testWidgets('is not there for someone without the switch', (tester) async {
      await app(tester, suwi: false);
      expect(mascot, findsNothing);
    });

    testWidgets(
      'floats over a page, steps aside for a dialog, and opens the chat',
      (tester) async {
        await app(tester, suwi: true);
        expect(mascot, findsOneWidget);

        showDialog<void>(
          context: appNavigatorKey.currentContext!,
          builder: (_) => const AlertDialog(title: Text('Sure?')),
        );
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 300));
        expect(mascot, findsNothing);
        appNavigatorKey.currentState!.pop();
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 300));
        expect(mascot, findsOneWidget);

        // On its frosted plate, named.
        expect(
          find.descendant(of: mascot, matching: find.text('Chat with Suwi')),
          findsOneWidget,
        );
        expect(
          find.descendant(of: mascot, matching: find.byType(BackdropFilter)),
          findsOneWidget,
        );

        // A tap is felt, all the way in.
        final felt = <Object?>[];
        tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
          SystemChannels.platform,
          (call) async {
            if (call.method == 'HapticFeedback.vibrate') {
              felt.add(call.arguments);
            }
            return null;
          },
        );
        addTearDown(
          () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
            SystemChannels.platform,
            null,
          ),
        );
        await tester.tap(mascot);
        await tester.pump();
        // The first beat at once, the rest as the chat opens.
        expect(felt, hasLength(1));
        await tester.pump(const Duration(milliseconds: 600));
        expect(felt, hasLength(suwiOpenBeats.length));
        expect(find.byType(SuwiChatScreen), findsOneWidget);
        // Its own chat is on top: the mascot is inside it now.
        expect(mascot, findsNothing);
      },
    );

    testWidgets('signing out takes it away', (tester) async {
      await app(tester, suwi: true);
      expect(mascot, findsOneWidget);
      activeManagerBloc.value = null;
      await tester.pump();
      expect(mascot, findsNothing);
    });

    test('tells Suwi which screen the person is on', () {
      expect(
        suwiPageFor(ManagerTab.connect, TeamSection.values.first),
        'app:connect',
      );
      expect(
        suwiPageFor(ManagerTab.manage, TeamSection.requests),
        'app:team_requests',
      );
      expect(
        suwiPageFor(ManagerTab.games, TeamSection.values.first),
        'app:games',
      );
    });
  });
}
