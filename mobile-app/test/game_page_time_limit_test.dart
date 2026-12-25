// A game's page is fetched whole before its screen shows it. On a weak line
// the answer can start and then stall; the fetch gives up after a while, so
// the screen's Try again comes up instead of a loading screen for ever.
import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:mobile_app/features/auth/data/auth_models.dart';
import 'package:mobile_app/features/games/data/games_api_service.dart';
import 'package:mobile_app/features/games/data/games_models.dart';

final _session = AuthSession(
  token: 'session-token',
  user: const AuthUser(
    id: 'page-limit-player',
    email: 'asha@example.test',
    name: 'Asha Rao',
    role: 'employee',
    company: 'Example Co',
    org: 'example',
    enabledTabs: ['connect', 'games'],
  ),
);

const _base = 'https://api.example.test';
const _game = GameCatalogEntry(
  key: 'odd-one-out',
  name: 'Odd One Out',
  kind: GameKind.web,
);
const _html = '<!doctype html><html><body>GAME</body></html>';

/// Answers at once with the page's headers; the body arrives only when
/// [stalled] is false.
class _PageClient extends http.BaseClient {
  bool stalled = false;
  final List<StreamController<List<int>>> _open = [];

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    final body = StreamController<List<int>>();
    _open.add(body);
    if (!stalled) {
      body.add(_html.codeUnits);
      unawaited(body.close());
    }
    return http.StreamedResponse(
      body.stream,
      200,
      headers: {'content-type': 'text/html; charset=utf-8'},
    );
  }

  @override
  void close() {
    for (final body in _open) {
      if (!body.isClosed) unawaited(body.close());
    }
  }
}

void main() {
  tearDown(forgetGames);

  test('a page that arrives is handed over', () async {
    final client = _PageClient();
    final service = GamesApiService(
      session: _session,
      baseUrl: _base,
      client: client,
    );
    expect(await service.page(_game), _html);
  });

  test('a page whose body stalls fails after the limit', () async {
    final client = _PageClient()..stalled = true;
    final service = GamesApiService(
      session: _session,
      baseUrl: _base,
      client: client,
      pageWithin: const Duration(milliseconds: 50),
    );
    await expectLater(service.page(_game), throwsA(isA<TimeoutException>()));
    client.close();
  });

  test('a stalled page falls back to the copy fetched before', () async {
    final client = _PageClient();
    final service = GamesApiService(
      session: _session,
      baseUrl: _base,
      client: client,
      pageWithin: const Duration(milliseconds: 50),
    );
    expect(await service.page(_game), _html);
    client.stalled = true;
    expect(await service.page(_game), _html);
    client.close();
  });
}
