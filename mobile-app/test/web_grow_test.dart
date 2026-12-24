// The Grow tab as the server's web page: which of the page and the native
// Grow is shown, what the page may ask the server for, a screen opened over
// the tab and what it closes with, the one kept ready ahead of time, and the
// system's back on a guarded screen.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mobile_app/features/auth/data/auth_models.dart';
import 'package:mobile_app/features/games/data/games_api_service.dart';
import 'package:mobile_app/features/grow/web/grow_page_bridge.dart';
import 'package:mobile_app/features/grow/web/web_grow.dart';
import 'package:mobile_app/services/notification_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

final _session = AuthSession(
  token: 'session-token',
  user: const AuthUser(
    id: 'me',
    email: 'tanvi@getsowaka.com',
    name: 'Tanvi Shah',
    role: 'employee',
    company: 'Sowaka',
    org: 'sowaka',
    enabledTabs: ['connect', 'grow'],
  ),
);

const _base = 'https://api.example.test';
const _pageHtml =
    '<!doctype html><html><head><title>Grow</title></head><body>GROW</body></html>';

/// A screen's WebView, as a test sees it: what was loaded, what was run.
class _FakeSurface implements GrowSurface {
  _FakeSurface(this.onMessage, this.onLoaded, this.onGone);

  final void Function(String message) onMessage;
  final VoidCallback onLoaded;
  final VoidCallback onGone;
  final loads = <String>[];
  final baseUrls = <String>[];
  final scripts = <String>[];
  bool transparent = false;

  @override
  Future<void> load(String html, {required String baseUrl}) async {
    loads.add(html);
    baseUrls.add(baseUrl);
  }

  @override
  Future<void> run(String script) async => scripts.add(script);

  @override
  void setTransparent(bool on) => transparent = on;

  @override
  Widget build(BuildContext context) =>
      const SizedBox.expand(key: Key('web-page'));

  /// The events the page was told, in order: 'visible', 'reset'...
  List<String> get events => [
    for (final script in scripts)
      if (script.startsWith('window.onSowakaGrow'))
        (jsonDecode(
                  script.substring(
                    script.indexOf('(', 30) + 1,
                    script.lastIndexOf(')'),
                  ),
                )
                as Map)['kind']
            as String,
  ];

  /// What the page's promise [id] was settled with: (ok, payload).
  (bool, Object?)? replyTo(String id) {
    for (final script in scripts.reversed) {
      final match = RegExp(
        r'__reply\("' + RegExp.escape(id) + r'", (true|false), (.*)\);$',
        dotAll: true,
      ).firstMatch(script);
      if (match != null) {
        return (match.group(1) == 'true', jsonDecode(match.group(2)!));
      }
    }
    return null;
  }
}

class _Harness {
  _Harness(FutureOr<http.Response> Function(http.Request request) answer) {
    client = MockClient((request) async {
      requests.add(request);
      return await answer(request);
    });
    service = GamesApiService(
      session: _session,
      baseUrl: _base,
      client: client,
    );
  }

  late final http.Client client;
  late final GamesApiService service;
  final requests = <http.Request>[];
  final surfaces = <_FakeSurface>[];
  final opened = <(String, Map<String, dynamic>)>[];

  List<String> get paths => [for (final r in requests) r.url.path];

  Widget build({
    bool visible = true,
    int resets = 0,
    Widget? header,
    Map<String, dynamic> about = const {},
  }) => MaterialApp(
    home: Scaffold(
      body: WebGrowHome(
        session: _session,
        service: service,
        client: client,
        baseUrl: _base,
        visible: visible,
        resets: resets,
        header: header,
        about: about,
        decideWithin: const Duration(seconds: 2),
        surfaceFactory:
            ({required onMessage, required onLoaded, required onGone}) {
              final surface = _FakeSurface(onMessage, onLoaded, onGone);
              surfaces.add(surface);
              return surface;
            },
        nativeHome: (_) => const SizedBox.expand(key: Key('native-grow')),
        onOpenNative: (context, name, data) => opened.add((name, data)),
      ),
    ),
  );
}

http.Response _json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json'},
);

http.Response _page(http.Request request) {
  if (request.url.path == '/app-pages/grow-home') {
    return _json({'success': true, 'version': '4', 'html': _pageHtml});
  }
  if (request.url.path == '/grow/give') {
    return _json({'enabled': true, 'given': 1, 'total': 3});
  }
  if (request.url.path == '/grow/goals' && request.method == 'POST') {
    return _json({'success': false, 'error': 'Goals are closed'}, 409);
  }
  return _json({'success': false, 'message': 'Not here'}, 404);
}

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 6; i++) {
    await tester.pump(const Duration(milliseconds: 20));
  }
}

/// The page's promise [id] was settled [ok] with [payload].
void _expectReply(_FakeSurface surface, String id, bool ok, Object? payload) {
  final reply = surface.replyTo(id);
  expect(reply, isNotNull, reason: 'no reply to $id');
  expect(reply!.$1, ok);
  expect(reply.$2, payload);
}

String _call(String id, String type, Map<String, dynamic> data) =>
    jsonEncode({'id': id, 'type': type, 'data': data});

String _tell(String type, Map<String, dynamic> data) =>
    jsonEncode({'id': null, 'type': type, 'data': data});

void main() {
  setUp(forgetGames);

  group('what the page may ask the server for', () {
    test('Grow’s own paths, and nothing else of the account', () {
      expect(growPathAllowed('/grow'), isTrue);
      expect(growPathAllowed('/grow/give'), isTrue);
      expect(growPathAllowed('/grow/give/u-1?group=team'), isTrue);
      expect(growPathAllowed('/grow/people/a%20b/goals/g1/approve'), isTrue);
      expect(growPathAllowed('/grower'), isFalse);
      expect(growPathAllowed('/users/me'), isFalse);
      expect(growPathAllowed('/grow/../payroll'), isFalse);
      expect(growPathAllowed('/grow//payroll'), isFalse);
      expect(growPathAllowed('//evil.test/grow'), isFalse);
      expect(growPathAllowed('https://evil.test/grow'), isFalse);
      expect(growPathAllowed('/grow/x#y'), isFalse);
    });
  });

  group('web or native', () {
    testWidgets('a page from the server is shown, with the bridge in it', (
      tester,
    ) async {
      final harness = _Harness(_page);
      await tester.pumpWidget(harness.build());
      await _settle(tester);

      expect(find.byKey(const Key('web-page')), findsOneWidget);
      expect(find.byKey(const Key('native-grow')), findsNothing);
      expect(harness.paths, contains('/app-pages/grow-home'));
      final loaded = harness.surfaces.single.loads.single;
      expect(loaded, contains('GROW'));
      expect(loaded, contains('$growPageChannel.postMessage'));
      expect(loaded, contains('S.route = "";'));
      expect(loaded, contains('"id":"me"'));
      expect(loaded, contains('S.apiBase = "$_base";'));
      expect(
        loaded.indexOf('Content-Security-Policy'),
        lessThan(loaded.indexOf('<title>')),
      );
      expect(
        harness.surfaces.single.baseUrls.single,
        '$_base/app-pages/grow-home',
      );
      // Kept for the next launch.
      expect(
        (await harness.service.appPageFromCache('grow-home'))?.page?.version,
        '4',
      );
    });

    testWidgets('no page for the company: the native Grow', (tester) async {
      final harness = _Harness((_) => _json({'success': false}, 404));
      await tester.pumpWidget(harness.build());
      await _settle(tester);

      expect(find.byKey(const Key('native-grow')), findsOneWidget);
      expect(harness.surfaces, isEmpty);
    });

    testWidgets('no answer and nothing kept: the native Grow', (tester) async {
      final harness = _Harness((_) => throw Exception('offline'));
      await tester.pumpWidget(harness.build());
      await _settle(tester);

      expect(find.byKey(const Key('native-grow')), findsOneWidget);
    });

    testWidgets('a tab never looked at asks for nothing', (tester) async {
      final harness = _Harness(_page);
      await tester.pumpWidget(harness.build(visible: false));
      await _settle(tester);

      expect(harness.requests, isEmpty);
      expect(harness.surfaces, isEmpty);
    });

    testWidgets('a fresh pick from the bar resets the page in place', (
      tester,
    ) async {
      final harness = _Harness(_page);
      await tester.pumpWidget(harness.build());
      await _settle(tester);
      harness.surfaces.single.onLoaded();
      await tester.pumpWidget(harness.build(resets: 1));
      await _settle(tester);

      expect(harness.surfaces.single.loads, hasLength(1));
      expect(
        harness.surfaces.single.events,
        containsAllInOrder(['visible', 'reset']),
      );
    });
  });

  group('the page’s calls', () {
    testWidgets(
      'the server is asked as the person, and the answer handed back',
      (tester) async {
        final harness = _Harness(_page);
        await tester.pumpWidget(harness.build());
        await _settle(tester);
        final surface = harness.surfaces.single;

        surface.onMessage(
          _call('g1', 'api', {'method': 'GET', 'path': '/grow/give'}),
        );
        await _settle(tester);

        final asked = harness.requests.lastWhere(
          (r) => r.url.path == '/grow/give',
        );
        expect(asked.headers['Authorization'], 'Bearer session-token');
        _expectReply(surface, 'g1', true, {
          'enabled': true,
          'given': 1,
          'total': 3,
        });
      },
    );

    testWidgets('a refusal carries the server’s sentence and status', (
      tester,
    ) async {
      final harness = _Harness(_page);
      await tester.pumpWidget(harness.build());
      await _settle(tester);
      final surface = harness.surfaces.single;

      surface.onMessage(
        _call('g2', 'api', {
          'method': 'POST',
          'path': '/grow/goals',
          'body': {'text': 'Ship it'},
        }),
      );
      await _settle(tester);

      final sent = harness.requests.lastWhere(
        (r) => r.url.path == '/grow/goals',
      );
      expect(jsonDecode(sent.body), {'text': 'Ship it'});
      _expectReply(surface, 'g2', false, {
        'message': 'Goals are closed',
        'status': 409,
      });
    });

    testWidgets('a path outside Grow is refused without asking the server', (
      tester,
    ) async {
      final harness = _Harness(_page);
      await tester.pumpWidget(harness.build());
      await _settle(tester);
      final surface = harness.surfaces.single;
      final before = harness.requests.length;

      surface.onMessage(
        _call('g3', 'api', {'method': 'GET', 'path': '/payroll/me'}),
      );
      await _settle(tester);

      expect(harness.requests.length, before);
      _expectReply(surface, 'g3', false, {
        'message': 'Not allowed',
        'status': 403,
      });
    });

    testWidgets('one of the app’s own screens is opened by name', (
      tester,
    ) async {
      final harness = _Harness(_page);
      await tester.pumpWidget(harness.build());
      await _settle(tester);

      harness.surfaces.single.onMessage(
        _tell('openNative', {
          'name': 'review',
          'data': {'userId': 'u7'},
        }),
      );
      await _settle(tester);

      expect(harness.opened.single.$1, 'review');
      expect(harness.opened.single.$2, {'userId': 'u7'});
    });
  });

  group('a screen opened over the tab', () {
    testWidgets(
      'is the page on its route, and hands back what it closed with',
      (tester) async {
        final harness = _Harness(_page);
        await tester.pumpWidget(harness.build());
        await _settle(tester);
        final tab = harness.surfaces.single;

        tab.onMessage(
          _call('g4', 'open', {
            'route': 'give/person',
            'params': {'userId': 'u7', 'group': 'team'},
          }),
        );
        await _settle(tester);
        await tester.pump(const Duration(milliseconds: 400));

        expect(find.byType(GrowRouteScreen), findsOneWidget);
        final screen = harness.surfaces[1];
        expect(screen.loads.single, contains('S.route = "give/person";'));
        expect(screen.loads.single, contains('"userId":"u7"'));
        // The tab under it is told it is no longer looked at.
        expect(tab.events.last, 'hidden');

        screen.onMessage(
          _tell('close', {
            'result': {'sent': true},
          }),
        );
        await _settle(tester);
        await tester.pump(const Duration(milliseconds: 400));

        expect(find.byType(GrowRouteScreen), findsNothing);
        _expectReply(tab, 'g4', true, {'sent': true});
        // Back in view: the page reads its data again.
        expect(
          tab.events,
          containsAllInOrder(['hidden', 'visible', 'refresh']),
        );
      },
    );

    testWidgets('the screen kept ready is used: it is only told its route', (
      tester,
    ) async {
      final harness = _Harness(_page);
      await tester.pumpWidget(harness.build());
      await _settle(tester);
      final tab = harness.surfaces.single;
      tab.onLoaded();
      // A moment after the tab's page is in, one more is loaded with no route.
      await tester.pump(const Duration(milliseconds: 800));
      expect(harness.surfaces, hasLength(2));
      final spare = harness.surfaces[1];
      expect(spare.loads.single, contains('S.route = null;'));
      spare.onLoaded();

      tab.onMessage(
        _call('g5', 'open', {'route': 'team', 'params': <String, dynamic>{}}),
      );
      await _settle(tester);
      await tester.pump(const Duration(milliseconds: 400));

      expect(find.byType(GrowRouteScreen), findsOneWidget);
      expect(spare.loads, hasLength(1));
      expect(spare.scripts.any((s) => s.contains('__start("team"')), isTrue);
    });

    testWidgets('a sheet is see-through over the screen below', (tester) async {
      final harness = _Harness(_page);
      await tester.pumpWidget(harness.build());
      await _settle(tester);
      final tab = harness.surfaces.single;

      tab.onMessage(
        _call('g6', 'open', {
          'route': 'sheet/received/months',
          'params': {'selected': 2},
          'sheet': true,
        }),
      );
      await _settle(tester);

      final sheet = harness.surfaces[1];
      expect(sheet.transparent, isTrue);
      expect(sheet.loads.single, contains('S.sheet = true;'));
      sheet.onMessage(_tell('close', {'result': 3}));
      await _settle(tester);
      _expectReply(tab, 'g6', true, 3);
      // The tab stayed in view under the sheet: it is not told to read again.
      await tester.pump(const Duration(milliseconds: 400));
      expect(tab.events, isNot(contains('refresh')));
      expect(tab.events, isNot(contains('hidden')));
    });

    testWidgets(
      'a guarded screen is asked before the system’s back closes it',
      (tester) async {
        final harness = _Harness(_page);
        await tester.pumpWidget(harness.build());
        await _settle(tester);
        final tab = harness.surfaces.single;
        tab.onMessage(
          _call('g7', 'open', {
            'route': 'give/form',
            'params': <String, dynamic>{},
          }),
        );
        await _settle(tester);
        await tester.pump(const Duration(milliseconds: 400));
        final screen = harness.surfaces[1];

        screen.onMessage(_tell('guardBack', {'on': true}));
        await _settle(tester);
        await tester.binding.handlePopRoute();
        await _settle(tester);

        expect(find.byType(GrowRouteScreen), findsOneWidget);
        expect(screen.events, contains('back'));

        screen.onMessage(_tell('guardBack', {'on': false}));
        await _settle(tester);
        await tester.binding.handlePopRoute();
        await _settle(tester);
        await tester.pump(const Duration(milliseconds: 400));

        expect(find.byType(GrowRouteScreen), findsNothing);
        _expectReply(tab, 'g7', true, null);
      },
    );
  });
  group('what a release fixes is kept general', () {
    setUp(() {
      SharedPreferences.setMockInitialValues({});
      GrowPageRequests.instance.clear();
    });

    testWidgets('the page is told which Grow the person has', (tester) async {
      final harness = _Harness(_page);
      await tester.pumpWidget(
        harness.build(about: {'canManage': true, 'hasManager': false}),
      );
      await _settle(tester);

      final html = harness.surfaces.first.loads.single;
      expect(html, contains('S.growVersion = 2;'));
      expect(html, contains('"feedback360":false'));
      expect(html, contains('"canManage":true'));
      expect(html, contains('"hasManager":false'));
    });

    testWidgets('the app’s header sits over the page, not over native Grow', (
      tester,
    ) async {
      const header = SizedBox(height: 50, key: Key('app-header'));
      final harness = _Harness(_page);
      await tester.pumpWidget(harness.build(header: header));
      await _settle(tester);
      expect(find.byKey(const Key('app-header')), findsOneWidget);
      expect(find.byKey(const Key('web-page')), findsOneWidget);

      forgetGames();
      final none = _Harness((_) => _json({'success': false}, 404));
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(none.build(header: header));
      await _settle(tester);
      expect(find.byKey(const Key('native-grow')), findsOneWidget);
      expect(find.byKey(const Key('app-header')), findsNothing);
    });

    testWidgets('the page keeps something on the phone and reads it back', (
      tester,
    ) async {
      final harness = _Harness(_page);
      await tester.pumpWidget(harness.build());
      await _settle(tester);
      final tab = harness.surfaces.first;

      await tester.runAsync(() async {
        tab.onMessage(
          _call('s1', 'storeSet', {
            'key': 'draft.u7',
            'value': {'text': 'Clear in reviews', 'stars': 4},
          }),
        );
        await Future<void>.delayed(const Duration(milliseconds: 50));
        tab.onMessage(_call('s2', 'storeGet', {'key': 'draft.u7'}));
        tab.onMessage(_call('s3', 'storeGet', {'key': 'nothing-here'}));
        tab.onMessage(_call('s4', 'storeGet', {'key': 'not a name!'}));
        await Future<void>.delayed(const Duration(milliseconds: 50));
        tab.onMessage(
          _call('s5', 'storeSet', {'key': 'draft.u7', 'value': null}),
        );
        await Future<void>.delayed(const Duration(milliseconds: 50));
        tab.onMessage(_call('s6', 'storeGet', {'key': 'draft.u7'}));
        await Future<void>.delayed(const Duration(milliseconds: 50));
      });
      await _settle(tester);

      _expectReply(tab, 's1', true, {'ok': true});
      _expectReply(tab, 's2', true, {'text': 'Clear in reviews', 'stars': 4});
      _expectReply(tab, 's3', true, null);
      expect(tab.replyTo('s4')!.$1, isFalse);
      _expectReply(tab, 's6', true, null);
      // Null removes it from the phone.
      final prefs = await SharedPreferences.getInstance();
      expect(
        prefs.getKeys().where((k) => k.startsWith('grow_page.me.')),
        isEmpty,
      );
    });

    testWidgets('anywhere a notification can take the app, the page can too', (
      tester,
    ) async {
      final harness = _Harness(_page);
      await tester.pumpWidget(harness.build());
      await _settle(tester);
      AppNotificationService.instance.pendingDestination = null;

      harness.surfaces.first.onMessage(
        _tell('openNative', {
          'name': 'destination',
          'data': {'destination': 'manage_leave', 'leaveId': 'l9'},
        }),
      );
      await _settle(tester);

      expect(AppNotificationService.instance.pendingDestination, {
        'destination': 'manage_leave',
        'leaveId': 'l9',
      });
      // It is the app's to open, not the tab's.
      expect(harness.opened, isEmpty);
      AppNotificationService.instance.pendingDestination = null;
    });

    testWidgets('a notification opens a screen of the page over the tab', (
      tester,
    ) async {
      final harness = _Harness(_page);
      await tester.pumpWidget(harness.build());
      await _settle(tester);
      final tab = harness.surfaces.first;
      tab.onMessage(_tell('ready', {}));
      await _settle(tester);

      // As a push carries it: every value a string.
      GrowPageRequests.instance.ask({
        'destination': 'grow_page',
        'route': 'give/person',
        'params': '{"userId":"u7","group":"team"}',
        'section': 'give',
      });
      await _settle(tester);
      await tester.pump(const Duration(milliseconds: 400));

      expect(
        tab.scripts.where((s) => s.contains('"kind":"go"')).single,
        contains('"section":"give"'),
      );
      expect(find.byType(GrowRouteScreen), findsOneWidget);
      // The screen is the page on that route: loaded on it, or the one kept
      // ready and told it.
      expect(
        harness.surfaces.any(
          (s) =>
              s != tab &&
              (s.loads.any((l) => l.contains('S.route = "give/person"')) ||
                  s.scripts.any((x) => x.contains('give/person'))),
        ),
        isTrue,
      );
      expect(GrowPageRequests.instance.pending, isNull);
    });

    test('a request that names no screen of the page is not one', () {
      expect(GrowPageRequests.read({'destination': 'grow_page'}), isNull);
      expect(GrowPageRequests.read({'route': 'give person'}), isNull);
      expect(GrowPageRequests.read({'route': 'a<b'}), isNull);
      expect(GrowPageRequests.read({'section': 'goals'}), {
        'route': '',
        'section': 'goals',
        'params': <String, dynamic>{},
      });
      expect(
        GrowPageRequests.read({
          'route': 'person',
          'params': 'not json',
        })!['params'],
        <String, dynamic>{},
      );
    });

    testWidgets('the page hands the tab back to the app’s own Grow', (
      tester,
    ) async {
      final harness = _Harness(_page);
      await tester.pumpWidget(harness.build());
      await _settle(tester);
      expect(find.byKey(const Key('web-page')), findsOneWidget);

      harness.surfaces.first.onMessage(
        _tell('openNative', {'name': 'grow', 'data': <String, dynamic>{}}),
      );
      await _settle(tester);

      expect(find.byKey(const Key('native-grow')), findsOneWidget);
      expect(find.byKey(const Key('web-page')), findsNothing);
      expect(harness.opened, isEmpty);
    });
  });
}
