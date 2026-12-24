import 'dart:convert';

/// The key of the Grow tab's page on the server (`GET /app-pages/grow-home`).
const String growPageKey = 'grow-home';

/// The JavaScript channel Grow's web page talks to the app through. Its own,
/// apart from the Games tab's and a game's.
const String growPageChannel = 'SowakaGrow';

/// What Grow's web page sees as `window.Sowaka` (the contract, v2). One page
/// (`backend/app-pages/grow-home.html`) draws every Grow screen: the tab
/// itself and each screen opened over it, which is the same page loaded on a
/// [route]. The page changes on the server; this contract is what an app
/// release fixes, so it is kept general.
///
///   Sowaka.native                 true
///   Sowaka.growVersion            2
///   Sowaka.can                    what this app's shell can do, by name: a page
///                                 written for a newer shell checks here first
///   Sowaka.platform               'ios' | 'android'
///   Sowaka.reduceMotion           the phone's reduced-motion setting
///   Sowaka.textScale              the phone's text size, 1 = standard
///   Sowaka.user                   {id, name, photoUrl, org, feedback360,
///                                 canManage, hasManager}: which Grow the person
///                                 has, for a page that draws more than one
///   Sowaka.apiBase                the server's address, to make `/media/…` whole
///   Sowaka.route                  the screen to draw: '' is the tab itself
///   Sowaka.params                 what the screen was opened with, an object
///   Sowaka.sheet                  true when opened as a sheet over the screen below
///   Sowaka.insets                 {top, bottom}: the status bar and home indicator
///                                 the page must keep clear of (0 inside the tab)
///
///   Sowaka.api(method, path, body?)   the server, as the person: only `/grow…`
///   Sowaka.open(route, params?, {sheet | dialog})  a screen over this one
///                                     (dialog: it rises from the foot of the
///                                     screen, as a full-screen dialog); settles with
///                                     what it closed with (null when backed out)
///   Sowaka.close(result?)         closes this screen
///   Sowaka.guardBack(on)          on: back (the system's, the edge swipe) is
///                                 handed to the page as `{kind:'back'}` instead
///   Sowaka.listenStart({seconds}) speech into words, on the phone; settles
///                                 once listening, words arrive as events
///   Sowaka.listenStop()           settles with `{words}`
///   Sowaka.listenCancel()         fire and forget
///   Sowaka.ready()                fire and forget: the first screen is drawn
///   Sowaka.statusBar(style)       fire and forget: 'dark' | 'light' icons
///   Sowaka.sound(name)            fire and forget: 'dial'
///   Sowaka.haptic(kind)           fire and forget: light | medium | heavy |
///                                 selection | success
///   Sowaka.toast(text)            fire and forget: a native toast
///   Sowaka.copy(text)             fire and forget: to the clipboard
///   Sowaka.openNative(name, data) fire and forget: one of the app's own
///                                 screens: 'review' {userId}, 'profile',
///                                 'notifications'
///   Sowaka.openDestination(data)  fire and forget: anywhere a notification or
///                                 a link can take the app, said the same way
///                                 (`{destination: 'manage_leave', …}`)
///   Sowaka.openUrl(url)           fire and forget: an https link, in the browser
///   Sowaka.useNative()            fire and forget, from the tab: the app's own
///                                 Grow instead, for a person this page has no
///                                 Grow for
///   Sowaka.store.get(key)         what the page kept on this phone for this
///   Sowaka.store.set(key, value)  person (a draft, a choice); null removes it
///
/// A file input in the page opens the phone's own picker (photos, files, the
/// camera). The app can open the page somewhere itself: a notification or a
/// link with destination `grow_page` ({route?, params?, section?}) opens that
/// screen over the tab, or tells the tab `{kind: 'go', section}`.
///
/// Calls that answer go out over [growPageChannel] as `{id, type, data}` and
/// are settled by `Sowaka.__reply(id, ok, payload)`; a refusal rejects with
/// an Error carrying the server's `message` and its `status`. The app tells
/// the page what happens around it through `window.onSowakaGrow(event)`:
/// `{kind: 'visible' | 'hidden' | 'refresh' | 'back'}`,
/// `{kind: 'insets', insets, keyboard}`,
/// `{kind: 'speech', words, level, status: 'listening' | 'done'}`.
/// `sowaka-ready` fires on window once `window.Sowaka` exists and its route
/// is known (a screen kept ready ahead of time learns its route later).
String growPageBridgeScript({
  required String platform,
  required bool reduceMotion,
  required double textScale,
  required Map<String, dynamic> user,
  required String apiBase,
  required double insetTop,
  required double insetBottom,

  /// Null for a screen loaded ahead of time: its route comes with [growStartScript].
  required String? route,
  Map<String, dynamic> params = const {},
  bool sheet = false,
  String loadId = '',
}) =>
    '''
(function () {
  if (window.Sowaka && window.Sowaka.native) return;
  var pending = {}, seq = 0, load = ${_scriptJson(loadId)};
  function send(message) {
    $growPageChannel.postMessage(JSON.stringify(message));
  }
  function call(type, data) {
    return new Promise(function (resolve, reject) {
      var id = 'g' + load + '.' + (++seq);
      pending[id] = { resolve: resolve, reject: reject };
      try {
        send({ id: id, type: type, data: data || {} });
      } catch (e) {
        delete pending[id];
        reject(e);
      }
    });
  }
  function tell(type, data) {
    try { send({ id: null, type: type, data: data || {} }); } catch (e) {}
  }
  function text(value) { return value == null ? null : String(value); }
  var S = window.Sowaka || {};
  S.native = true;
  S.growVersion = 2;
  S.can = ['api', 'open', 'sheet', 'dialog', 'listen', 'sound', 'haptic', 'toast', 'copy', 'store', 'destination', 'url', 'files', 'go', 'native'];
  S.platform = ${_scriptJson(platform)};
  S.reduceMotion = ${reduceMotion ? 'true' : 'false'};
  S.textScale = ${_scriptJson(textScale)};
  S.user = ${_scriptJson(user)};
  S.apiBase = ${_scriptJson(apiBase)};
  S.insets = { top: ${_scriptJson(insetTop)}, bottom: ${_scriptJson(insetBottom)} };
  S.route = ${_scriptJson(route)};
  S.params = ${_scriptJson(params)};
  S.sheet = ${sheet ? 'true' : 'false'};
  S.api = function (method, path, body) {
    return call('api', { method: text(method) || 'GET', path: text(path), body: body == null ? null : body });
  };
  S.open = function (route, params, options) {
    return call('open', { route: text(route), params: params || {}, sheet: !!(options && options.sheet), dialog: !!(options && options.dialog) });
  };
  S.close = function (result) { tell('close', { result: result === undefined ? null : result }); };
  S.guardBack = function (on) { tell('guardBack', { on: !!on }); };
  S.listenStart = function (options) { return call('listenStart', options || {}); };
  S.listenStop = function () { return call('listenStop'); };
  S.listenCancel = function () { tell('listenCancel'); };
  S.ready = function () { tell('ready'); };
  S.statusBar = function (style) { tell('statusBar', { style: text(style) }); };
  S.sound = function (name) { tell('sound', { name: text(name) }); };
  S.haptic = function (kind) { tell('haptic', { kind: text(kind) }); };
  S.toast = function (value) { tell('toast', { text: text(value) }); };
  S.copy = function (value) { tell('copy', { text: text(value) }); };
  S.openNative = function (name, data) { tell('openNative', { name: text(name), data: data || {} }); };
  S.openDestination = function (data) { tell('openNative', { name: 'destination', data: data || {} }); };
  S.useNative = function () { tell('openNative', { name: 'grow', data: {} }); };
  S.openUrl = function (url) { tell('openNative', { name: 'url', data: { url: text(url) } }); };
  S.store = {
    get: function (key) { return call('storeGet', { key: text(key) }); },
    set: function (key, value) { return call('storeSet', { key: text(key), value: value === undefined ? null : value }); }
  };
  S.__reply = function (id, ok, payload) {
    var p = pending[id];
    if (!p) return;
    delete pending[id];
    if (ok) { p.resolve(payload); return; }
    var error = new Error((payload && payload.message) || 'Something went wrong');
    if (payload && payload.status) error.status = payload.status;
    p.reject(error);
  };
  S.__start = function (route, params, sheet, insets) {
    if (S.route != null) return;
    S.route = route == null ? '' : String(route);
    S.params = params || {};
    S.sheet = !!sheet;
    if (insets) S.insets = insets;
    try { window.dispatchEvent(new CustomEvent('sowaka-ready')); } catch (e) {}
  };
  window.Sowaka = S;
  if (S.route != null) {
    try { window.dispatchEvent(new CustomEvent('sowaka-ready')); } catch (e) {}
  }
})();
''';

/// Gives a screen loaded ahead of time its route: the page starts drawing.
String growStartScript({
  required String route,
  required Map<String, dynamic> params,
  required bool sheet,
  required double insetTop,
  required double insetBottom,
}) =>
    'window.Sowaka && window.Sowaka.__start(${_scriptJson(route)}, ${_scriptJson(params)}, '
    '${sheet ? 'true' : 'false'}, {top: ${_scriptJson(insetTop)}, bottom: ${_scriptJson(insetBottom)}});';

/// The JavaScript that hands [event] to the page. Dropped when the page has
/// not set its handler yet.
String growEventScript(Map<String, dynamic> event) =>
    'window.onSowakaGrow && window.onSowakaGrow(${_scriptJson(event)});';

/// [value] as a JavaScript literal that is safe inside a `<script>` element.
String _scriptJson(Object? value) => jsonEncode(
  value,
).replaceAll('<', r'<').replaceAll(' ', r' ').replaceAll(' ', r' ');

/// What the page may load: the Games tab's policy. No frames, no requests of
/// its own: everything comes through the bridge.
const growPagePolicy =
    "default-src 'none'; script-src 'unsafe-inline'; "
    "style-src 'unsafe-inline' https://fonts.googleapis.com; "
    "font-src https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; "
    "media-src 'self' data: blob: https:; connect-src 'none'; frame-src 'none'; "
    "base-uri 'none'; form-action 'none'";

/// [html] with the policy and [script] in it, ahead of the page's own
/// scripts: right after `<head>`, else after the doctype, else at the start.
String injectGrowBridge(String html, String script) {
  final tag =
      '<meta http-equiv="Content-Security-Policy" content="$growPagePolicy">\n'
      '<script>\n$script</script>\n';
  final head = RegExp(
    r'<head(\s[^>]*)?>',
    caseSensitive: false,
  ).firstMatch(html);
  if (head != null) return html.replaceRange(head.end, head.end, '\n$tag');
  final doctype = RegExp(
    r'<!doctype[^>]*>',
    caseSensitive: false,
  ).firstMatch(html);
  if (doctype != null) {
    return html.replaceRange(doctype.end, doctype.end, '\n$tag');
  }
  return '$tag$html';
}

/// What the server said when it refused, as the page gets it.
class GrowBridgeRefusal implements Exception {
  const GrowBridgeRefusal(this.message, {this.status});
  final String message;
  final int? status;
}

/// What the page's calls do in the app. A screen supplies them; tests give
/// their own.
class GrowPageActions {
  const GrowPageActions({
    required this.api,
    required this.open,
    required this.close,
    required this.guardBack,
    required this.listenStart,
    required this.listenStop,
    required this.listenCancel,
    required this.ready,
    required this.statusBar,
    required this.sound,
    required this.haptic,
    required this.toast,
    required this.copy,
    required this.openNative,
    required this.storeGet,
    required this.storeSet,
  });

  /// The server's answer, decoded; throws [GrowBridgeRefusal].
  final Future<Object?> Function(String method, String path, Object? body) api;

  /// What the opened screen closed with. [mode]: 'push', 'sheet' or 'dialog'.
  final Future<Object?> Function(
    String route,
    Map<String, dynamic> params,
    String mode,
  )
  open;
  final void Function(Object? result) close;
  final void Function(bool on) guardBack;
  final Future<void> Function(int? seconds) listenStart;
  final Future<String> Function() listenStop;
  final void Function() listenCancel;
  final void Function() ready;
  final void Function(String style) statusBar;
  final void Function(String name) sound;
  final void Function(String kind) haptic;
  final void Function(String text) toast;
  final void Function(String text) copy;
  final void Function(String name, Map<String, dynamic> data) openNative;

  /// What the page kept on this phone under [key], or null.
  final Future<Object?> Function(String key) storeGet;

  /// Keeps [value] (anything JSON holds) under [key]; null removes it.
  /// Throws [GrowBridgeRefusal] for one too big to keep.
  final Future<void> Function(String key, Object? value) storeSet;
}

/// The paths the page may ask the server for: Grow's own, nothing else of
/// the person's account. A new need is met by a new `/grow/…` route on the
/// server, not by widening this.
final RegExp _growPath = RegExp(
  r'^/grow(/[A-Za-z0-9._~%!$&()*+,;=:@/-]*)?(\?[^#\s]*)?$',
);

/// A name the page keeps something under.
final RegExp _storeKey = RegExp(r'^[A-Za-z0-9._:-]{1,80}$');

/// A screen of the page: letters, digits and a few separators.
final RegExp _route = RegExp(r'^[A-Za-z0-9._/-]{0,120}$');

const _methods = {'GET', 'POST', 'PUT', 'PATCH', 'DELETE'};

/// Whether [route] can name a screen of the page.
bool growRouteAllowed(String route) => _route.hasMatch(route);

/// Whether the page may call [path]: under `/grow`, and never out of it.
bool growPathAllowed(String path) =>
    path.length <= 2000 &&
    _growPath.hasMatch(path) &&
    !path.contains('..') &&
    !path.contains('//');

/// The app's half of the bridge: reads one message, does what it asks, and
/// returns the JavaScript that answers it. Null for a message that needs no
/// answer (fire and forget) or cannot be answered.
class GrowPageBridge {
  GrowPageBridge(this.actions);

  final GrowPageActions actions;

  Future<String?> handle(String raw) async {
    Map<String, dynamic> message;
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! Map<String, dynamic>) return null;
      message = decoded;
    } catch (_) {
      return null;
    }
    final data = message['data'] is Map
        ? Map<String, dynamic>.from(message['data'] as Map)
        : const <String, dynamic>{};

    final id = message['id'];
    if (id == null) {
      _tell('${message['type']}', data);
      return null;
    }
    if (id is! String || id.isEmpty || id.length > 60) return null;
    try {
      switch (message['type']) {
        case 'api':
          final method = '${data['method'] ?? 'GET'}'.toUpperCase();
          final path = data['path'];
          if (!_methods.contains(method) ||
              path is! String ||
              !growPathAllowed(path)) {
            return reply(id, false, {'message': 'Not allowed', 'status': 403});
          }
          return reply(id, true, await actions.api(method, path, data['body']));
        case 'open':
          final route = data['route'];
          if (route is! String || !_route.hasMatch(route)) {
            return reply(id, false, {'message': 'Unknown screen'});
          }
          final params = data['params'] is Map
              ? Map<String, dynamic>.from(data['params'] as Map)
              : <String, dynamic>{};
          return reply(
            id,
            true,
            await actions.open(
              route,
              params,
              data['sheet'] == true
                  ? 'sheet'
                  : data['dialog'] == true
                  ? 'dialog'
                  : 'push',
            ),
          );
        case 'listenStart':
          final seconds = data['seconds'];
          await actions.listenStart(
            seconds is num && seconds > 0 ? seconds.round() : null,
          );
          return reply(id, true, {'ok': true});
        case 'listenStop':
          return reply(id, true, {'words': await actions.listenStop()});
        case 'storeGet':
        case 'storeSet':
          final key = data['key'];
          if (key is! String || !_storeKey.hasMatch(key)) {
            return reply(id, false, {'message': 'Not a name to keep under'});
          }
          if (message['type'] == 'storeGet') {
            return reply(id, true, await actions.storeGet(key));
          }
          await actions.storeSet(key, data['value']);
          return reply(id, true, {'ok': true});
        default:
          return reply(id, false, {'message': 'Unknown request'});
      }
    } on GrowBridgeRefusal catch (error) {
      return reply(id, false, {
        'message': error.message,
        'status': ?error.status,
      });
    } catch (_) {
      return reply(id, false, {'message': 'Could not reach Sowaka'});
    }
  }

  void _tell(String type, Map<String, dynamic> data) {
    String? textOf(String field, {int max = 400}) {
      final value = data[field];
      if (value is! String || value.trim().isEmpty) return null;
      final trimmed = value.trim();
      return trimmed.length > max ? '${trimmed.substring(0, max)}…' : trimmed;
    }

    switch (type) {
      case 'close':
        actions.close(data['result']);
      case 'guardBack':
        actions.guardBack(data['on'] == true);
      case 'listenCancel':
        actions.listenCancel();
      case 'ready':
        actions.ready();
      case 'statusBar':
        actions.statusBar(data['style'] == 'light' ? 'light' : 'dark');
      case 'sound':
        final name = textOf('name', max: 40);
        if (name != null) actions.sound(name);
      case 'haptic':
        final kind = data['kind'];
        actions.haptic(
          kind is String &&
                  const {
                    'light',
                    'medium',
                    'heavy',
                    'selection',
                    'success',
                  }.contains(kind)
              ? kind
              : 'light',
        );
      case 'toast':
        final text = textOf('text', max: 200);
        if (text != null) actions.toast(text);
      case 'copy':
        final text = textOf('text', max: 20000);
        if (text != null) actions.copy(text);
      case 'openNative':
        final name = textOf('name', max: 40);
        if (name != null) {
          actions.openNative(
            name,
            data['data'] is Map
                ? Map<String, dynamic>.from(data['data'] as Map)
                : const {},
          );
        }
    }
  }

  /// The call that settles the page's promise [id]. [payload] is whatever
  /// the server or the closed screen answered: an object, a list, a value.
  static String reply(String id, bool ok, Object? payload) =>
      'window.Sowaka && window.Sowaka.__reply(${jsonEncode(id)}, $ok, ${_scriptJson(payload)});';
}
