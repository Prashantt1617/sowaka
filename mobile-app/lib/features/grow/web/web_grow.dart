import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:file_picker/file_picker.dart';
import 'package:http/http.dart' as http;
import 'package:image_picker/image_picker.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:speech_to_text/speech_to_text.dart' as stt;
import 'package:url_launcher/url_launcher.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';
import 'package:webview_flutter_wkwebview/webview_flutter_wkwebview.dart';

import '../../../services/api_client.dart';
import '../../../services/api_config.dart';
import '../../../services/notification_service.dart';
import '../../auth/data/auth_models.dart';
import '../../games/data/games_api_service.dart';
import '../../shared/app_toast.dart';
import '../grow_sounds.dart';
import 'grow_page_bridge.dart';

/// What a Grow screen needs of a WebView: load the page, run a script in it,
/// and be drawn. [WebViewGrowSurface] is the real one; tests give their own.
abstract class GrowSurface {
  Future<void> load(String html, {required String baseUrl});
  Future<void> run(String script);

  /// See-through, for a sheet over the screen below; solid otherwise.
  void setTransparent(bool on);
  Widget build(BuildContext context);
}

/// Makes one surface. [onMessage] hears the page's bridge channel; [onLoaded]
/// is called each time the page has finished loading, and [onGone] when it has
/// been thrown away under the screen (iOS ends a WebView's content process to
/// free memory) and must be loaded again.
typedef GrowSurfaceFactory =
    GrowSurface Function({
      required void Function(String message) onMessage,
      required VoidCallback onLoaded,
      required VoidCallback onGone,
    });

/// Opens one of the app's own screens for the page: 'review' {userId},
/// 'profile', 'notifications'.
typedef GrowOpenNative =
    void Function(BuildContext context, String name, Map<String, dynamic> data);

/// Everything Grow's web screens share: the page as the server last gave it,
/// the person's session for its calls, and a screen kept loaded ahead of time
/// so the next one opens at once.
class GrowWebHost {
  GrowWebHost({
    required this.session,
    GamesApiService? service,
    http.Client? client,
    String? baseUrl,
    this.surfaceFactory,
    this.onOpenNative,
    this.callTimeout = const Duration(seconds: 30),
  }) : service = service ?? GamesApiService(session: session),
       _client = client ?? ApiClient.shared,
       baseUrl = baseUrl ?? ApiConfig.baseUrl;

  final AuthSession session;
  final GamesApiService service;
  final http.Client _client;
  final String baseUrl;

  /// Supplied by tests; a WebView otherwise.
  final GrowSurfaceFactory? surfaceFactory;
  GrowOpenNative? onOpenNative;

  /// The page asks for the app's own Grow in its place.
  VoidCallback? onUseNative;
  final Duration callTimeout;

  /// The page every screen draws from: what the tab is showing.
  AppPage? page;

  GrowPageInstance? _spare;
  Timer? _spareTimer;
  bool _disposed = false;
  final _random = math.Random();
  int _loads = 0;

  String nextLoadId() =>
      '${++_loads}${_random.nextInt(1 << 30).toRadixString(36)}';

  /// More about the person for the page (whether they manage anyone, and
  /// the like): the tab says what it knows.
  Map<String, dynamic> about = const {};

  Map<String, dynamic> get user => {
    'feedback360': session.user.feedback360Enabled,
    ...about,
    'id': session.user.id,
    'name': session.user.name,
    'org': session.user.org ?? '',
    // An older account's inline photo stays out of the script.
    'photoUrl': (session.user.profilePhotoUrl ?? '').startsWith('data:')
        ? ''
        : service.absoluteUrl(session.user.profilePhotoUrl) ?? '',
  };

  /// The most the page may keep under one name, as JSON.
  static const storeLimit = 200000;

  String _storeKey(String key) => 'grow_page.${session.user.id}.$key';

  /// What the page kept on this phone for this person under [key].
  Future<Object?> storeGet(String key) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final kept = prefs.getString(_storeKey(key));
      return kept == null ? null : jsonDecode(kept);
    } catch (_) {
      return null;
    }
  }

  Future<void> storeSet(String key, Object? value) async {
    final prefs = await SharedPreferences.getInstance();
    if (value == null) {
      await prefs.remove(_storeKey(key));
      return;
    }
    final encoded = jsonEncode(value);
    if (encoded.length > storeLimit) {
      throw const GrowBridgeRefusal('Too much to keep on this phone');
    }
    await prefs.setString(_storeKey(key), encoded);
  }

  /// One of the app's own screens for the page. Two names are the same
  /// everywhere the page runs: 'destination' goes where a notification or a
  /// link with that data would, and 'url' opens an https link in the
  /// browser. Any other name is the tab's to open.
  void openNative(
    BuildContext context,
    String name,
    Map<String, dynamic> data,
  ) {
    switch (name) {
      case 'grow':
        onUseNative?.call();
      case 'destination':
        if ('${data['destination'] ?? ''}'.isEmpty) return;
        AppNotificationService.instance.openDestination(data);
      case 'url':
        final to = Uri.tryParse('${data['url'] ?? ''}');
        if (to != null && to.scheme == 'https' && to.host.isNotEmpty) {
          launchUrl(to, mode: LaunchMode.externalApplication);
        }
      default:
        onOpenNative?.call(context, name, data);
    }
  }

  /// The server, as the person, for the page: the decoded answer, or a
  /// [GrowBridgeRefusal] carrying what the server said.
  Future<Object?> api(String method, String path, Object? body) async {
    final uri = Uri.parse('$baseUrl$path');
    final headers = {
      'Authorization': 'Bearer ${session.token}',
      'Content-Type': 'application/json',
    };
    final encoded = jsonEncode(body ?? const <String, dynamic>{});
    http.Response response;
    try {
      response = await switch (method) {
        'POST' => _client.post(uri, headers: headers, body: encoded),
        'PUT' => _client.put(uri, headers: headers, body: encoded),
        'PATCH' => _client.patch(uri, headers: headers, body: encoded),
        'DELETE' => _client.delete(uri, headers: headers, body: encoded),
        _ => _client.get(uri, headers: headers),
      }.timeout(callTimeout);
    } on TimeoutException {
      throw const GrowBridgeRefusal(
        'Sowaka took too long to answer. Check your connection and try again.',
      );
    } catch (_) {
      throw const GrowBridgeRefusal('Could not reach Sowaka');
    }
    Object? decoded;
    try {
      decoded = response.body.isEmpty ? null : jsonDecode(response.body);
    } catch (_) {}
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final message = decoded is Map && decoded['error'] is String
          ? decoded['error'] as String
          : decoded is Map && decoded['message'] is String
          ? decoded['message'] as String
          : 'Something went wrong. Try again.';
      throw GrowBridgeRefusal(message, status: response.statusCode);
    }
    return decoded;
  }

  /// A screen with the page in it for [route]: the one kept ready when there
  /// is one (it only has to be told its route), else a fresh one.
  GrowPageInstance take({
    required String route,
    required Map<String, dynamic> params,
    required bool sheet,
    required GrowPageEnvironment environment,
  }) {
    final current = page;
    final spare = _spare;
    _spare = null;
    GrowPageInstance instance;
    if (spare != null && current != null && spare.holds(current)) {
      instance = spare;
      instance.surface.setTransparent(sheet);
      instance.start(route, params, sheet, environment);
    } else {
      spare?.dispose();
      instance = GrowPageInstance(this);
      instance.surface.setTransparent(sheet);
      if (current != null) {
        instance.load(
          current,
          route: route,
          params: params,
          sheet: sheet,
          environment: environment,
        );
      }
    }
    keepOneReady(environment);
    return instance;
  }

  /// Loads the page into a screen nobody is looking at yet, a moment from
  /// now, so opening the next screen does not wait for a WebView.
  void keepOneReady(GrowPageEnvironment environment) {
    if (_disposed || _spare != null || _spareTimer != null) return;
    _spareTimer = Timer(const Duration(milliseconds: 700), () {
      _spareTimer = null;
      final current = page;
      if (_disposed || _spare != null || current == null) return;
      try {
        _spare = GrowPageInstance(this)
          ..load(current, route: null, environment: environment);
      } catch (_) {
        // No WebView to be had (a test, an old phone): screens load as they open.
        _spare = null;
      }
    });
  }

  /// Opens [route] over what is on screen; what it closed with.
  Future<Object?> push(
    BuildContext context,
    String route,
    Map<String, dynamic> params, {
    String mode = 'push',
  }) {
    final navigator = Navigator.of(context, rootNavigator: true);
    if (mode == 'sheet') {
      return navigator.push<Object?>(
        PageRouteBuilder<Object?>(
          opaque: false,
          barrierColor: Colors.transparent,
          transitionDuration: Duration.zero,
          reverseTransitionDuration: Duration.zero,
          pageBuilder: (_, _, _) => GrowRouteScreen(
            host: this,
            route: route,
            params: params,
            sheet: true,
          ),
        ),
      );
    }
    return navigator.push<Object?>(
      MaterialPageRoute<Object?>(
        // A dialog rises from the foot of the screen, as the app's own do.
        fullscreenDialog: mode == 'dialog',
        builder: (_) =>
            GrowRouteScreen(host: this, route: route, params: params),
      ),
    );
  }

  void dispose() {
    _disposed = true;
    _spareTimer?.cancel();
    _spare?.dispose();
    _spare = null;
  }
}

/// What the page is told about the phone around it.
class GrowPageEnvironment {
  const GrowPageEnvironment({
    required this.platform,
    required this.reduceMotion,
    required this.textScale,
    required this.insetTop,
    required this.insetBottom,
  });

  factory GrowPageEnvironment.of(BuildContext context, {bool insets = true}) {
    final media = MediaQuery.of(context);
    return GrowPageEnvironment(
      platform: defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android',
      reduceMotion: media.disableAnimations,
      textScale: media.textScaler.scale(100) / 100,
      insetTop: insets ? media.viewPadding.top : 0,
      insetBottom: insets ? media.viewPadding.bottom : 0,
    );
  }

  final String platform;
  final bool reduceMotion;
  final double textScale;
  final double insetTop;
  final double insetBottom;
}

/// What a screen does for the page in it; set by the screen showing it.
class GrowScreenHooks {
  const GrowScreenHooks({
    required this.context,
    required this.open,
    required this.close,
    required this.guardBack,
    required this.ready,
    required this.statusBar,
  });

  final BuildContext Function() context;
  final Future<Object?> Function(
    String route,
    Map<String, dynamic> params,
    String mode,
  )
  open;
  final void Function(Object? result) close;
  final void Function(bool on) guardBack;
  final VoidCallback ready;
  final void Function(String style) statusBar;
}

/// One WebView with the page in it, and the app's half of its bridge.
class GrowPageInstance {
  GrowPageInstance(this.host) {
    surface = (host.surfaceFactory ?? WebViewGrowSurface.new)(
      onMessage: _onMessage,
      onLoaded: _onLoaded,
      onGone: _onGone,
    );
    bridge = GrowPageBridge(_actions());
  }

  final GrowWebHost host;
  late final GrowSurface surface;
  late final GrowPageBridge bridge;

  /// The screen showing this page; null while it is only kept ready.
  GrowScreenHooks? hooks;

  AppPage? _page;
  String? _route;
  Map<String, dynamic> _params = const {};
  bool _sheet = false;
  GrowPageEnvironment? _environment;
  int _load = 0;
  bool _disposed = false;

  /// Whether the page said its first screen is drawn.
  bool ready = false;

  final _GrowListening _listening = _GrowListening();

  bool holds(AppPage page) =>
      _page != null &&
      _page!.version == page.version &&
      _page!.html == page.html;

  void load(
    AppPage page, {
    required String? route,
    Map<String, dynamic> params = const {},
    bool sheet = false,
    required GrowPageEnvironment environment,
  }) {
    _page = page;
    _route = route;
    _params = params;
    _sheet = sheet;
    _environment = environment;
    _load += 1;
    ready = false;
    _loaded = false;
    // A page loaded on a route starts by itself; one kept ready waits for [start].
    _started = true;
    unawaited(
      surface.load(
        injectGrowBridge(
          page.html,
          growPageBridgeScript(
            platform: environment.platform,
            reduceMotion: environment.reduceMotion,
            textScale: environment.textScale,
            user: host.user,
            apiBase: host.baseUrl,
            insetTop: environment.insetTop,
            insetBottom: environment.insetBottom,
            route: route,
            params: params,
            sheet: sheet,
            loadId: host.nextLoadId(),
          ),
        ),
        baseUrl: '${host.baseUrl}/app-pages/$growPageKey',
      ),
    );
  }

  /// Gives a page kept ready its route.
  void start(
    String route,
    Map<String, dynamic> params,
    bool sheet,
    GrowPageEnvironment environment,
  ) {
    _route = route;
    _params = params;
    _sheet = sheet;
    _environment = environment;
    _started = false;
    _startWhenLoaded();
  }

  bool _loaded = false;
  bool _started = true;

  void _startWhenLoaded() {
    final route = _route;
    final environment = _environment;
    if (_started || !_loaded || route == null || environment == null) return;
    _started = true;
    unawaited(
      _run(
        growStartScript(
          route: route,
          params: _params,
          sheet: _sheet,
          insetTop: environment.insetTop,
          insetBottom: environment.insetBottom,
        ),
      ),
    );
  }

  void send(Map<String, dynamic> event) {
    unawaited(_run(growEventScript(event)));
  }

  Future<void> _run(String script) async {
    if (_disposed) return;
    try {
      await surface.run(script);
    } catch (_) {
      // Not loaded yet, or gone: the page reads everything when it starts.
    }
  }

  void _onLoaded() {
    _loaded = true;
    _startWhenLoaded();
    onLoaded?.call();
  }

  /// Called each time the page has finished loading.
  VoidCallback? onLoaded;

  void _onGone() {
    final page = _page;
    final environment = _environment;
    if (_disposed || page == null || environment == null) return;
    _loaded = false;
    load(
      page,
      route: _route,
      params: _params,
      sheet: _sheet,
      environment: environment,
    );
  }

  Future<void> _onMessage(String raw) async {
    final load = _load;
    final reply = await bridge.handle(raw);
    // Asked by a page since replaced: nobody is waiting for it.
    if (reply == null || _disposed || load != _load) return;
    await _run(reply);
  }

  GrowPageActions _actions() => GrowPageActions(
    api: host.api,
    open: (route, params, mode) async => await hooks?.open(route, params, mode),
    close: (result) => hooks?.close(result),
    guardBack: (on) => hooks?.guardBack(on),
    listenStart: (seconds) => _listening.start(
      seconds: seconds,
      onEvent: (words, level, status) => send({
        'kind': 'speech',
        'words': words,
        'level': level,
        'status': status,
      }),
    ),
    listenStop: _listening.stop,
    listenCancel: _listening.cancel,
    ready: () {
      ready = true;
      hooks?.ready();
    },
    statusBar: (style) => hooks?.statusBar(style),
    sound: (name) {
      if (name == 'dial') unawaited(GrowSounds.tick());
    },
    haptic: (kind) => switch (kind) {
      'medium' => HapticFeedback.mediumImpact(),
      'heavy' || 'success' => HapticFeedback.heavyImpact(),
      'selection' => HapticFeedback.selectionClick(),
      _ => HapticFeedback.lightImpact(),
    },
    toast: (text) {
      final context = hooks?.context();
      if (context != null && context.mounted) showAppToast(context, text);
    },
    copy: (text) => Clipboard.setData(ClipboardData(text: text)),
    openNative: (name, data) {
      final context = hooks?.context();
      if (context != null && context.mounted) {
        host.openNative(context, name, data);
      }
    },
    storeGet: host.storeGet,
    storeSet: host.storeSet,
  );

  void dispose() {
    _disposed = true;
    hooks = null;
    _listening.cancel();
  }
}

/// Speech into words, on the phone, for the page: the recording is never
/// kept, only the words go anywhere.
class _GrowListening {
  stt.SpeechToText? _speech;
  bool _ready = false;
  String _words = '';
  void Function(String words, double level, String status)? _onEvent;

  Future<void> start({
    required int? seconds,
    required void Function(String words, double level, String status) onEvent,
  }) async {
    final speech = _speech ??= stt.SpeechToText();
    _onEvent = onEvent;
    _words = '';
    if (!_ready) {
      try {
        _ready = await speech.initialize(
          onError: (_) => _onEvent?.call(_words, 0, 'done'),
          onStatus: (status) {
            if (status == 'done' || status == 'notListening') {
              _onEvent?.call(_words, 0, 'done');
            }
          },
        );
      } catch (_) {
        _ready = false;
      }
    }
    if (!_ready) {
      throw const GrowBridgeRefusal(
        'Voice typing isn’t available, or the microphone is off for Sowaka.',
      );
    }
    await speech.listen(
      listenOptions: stt.SpeechListenOptions(
        partialResults: true,
        cancelOnError: false,
        listenFor: seconds == null ? null : Duration(seconds: seconds),
        pauseFor: const Duration(seconds: 30),
      ),
      onSoundLevelChange: (level) => _onEvent?.call(
        _words,
        ((level + 2) / 12).clamp(0, 1).toDouble(),
        'listening',
      ),
      onResult: (result) {
        _words = result.recognizedWords;
        _onEvent?.call(_words, 0, 'listening');
      },
    );
  }

  Future<String> stop() async {
    try {
      await _speech?.stop();
    } catch (_) {}
    return _words;
  }

  void cancel() {
    _onEvent = null;
    try {
      _speech?.cancel();
    } catch (_) {}
  }
}

/// The Grow tab as the server's web page (`backend/app-pages/grow-home.html`),
/// whenever the page is on for the person's company; the native tab
/// ([nativeHome]) whenever it is not, or cannot be had.
///
/// Which one: the page the phone last kept is shown at once, and the server
/// is asked again the first time the tab is looked at (and after a while); a
/// newer version, or the page being switched off (404), takes effect the
/// next time the tab is shown, never under the person's finger. Asked for
/// the first time, the tab waits for the answer, briefly; with no answer and
/// nothing kept, the native tab.
/// A screen of Grow's page the app has been asked to open from outside it: a
/// tapped notification or a link whose destination is `grow_page`. The tab
/// takes it once its page is up; where Grow is the native tab there is
/// nothing more to open than the tab itself.
class GrowPageRequests extends ChangeNotifier {
  GrowPageRequests._();
  static final instance = GrowPageRequests._();

  /// How long a request waits for the page before it is forgotten.
  static const keptFor = Duration(seconds: 20);

  Map<String, dynamic>? _pending;
  DateTime? _askedAt;

  /// What a notification's or a link's data asks for: `route` (a screen),
  /// `params` (an object, or one written as JSON) and `section` (a part of
  /// the tab). Null when it names nothing the page could open.
  static Map<String, dynamic>? read(Map<String, dynamic> data) {
    final route = '${data['route'] ?? ''}'.trim();
    final section = '${data['section'] ?? ''}'.trim();
    if (!growRouteAllowed(route) || !growRouteAllowed(section)) return null;
    if (route.isEmpty && section.isEmpty) return null;
    Object? params = data['params'];
    if (params is String && params.trim().isNotEmpty) {
      try {
        params = jsonDecode(params);
      } catch (_) {
        params = null;
      }
    }
    return {
      'route': route,
      'section': section,
      'params': params is Map
          ? Map<String, dynamic>.from(params)
          : <String, dynamic>{},
    };
  }

  void ask(Map<String, dynamic> data) {
    final request = read(data);
    if (request == null) return;
    _pending = request;
    _askedAt = DateTime.now();
    notifyListeners();
  }

  /// The request waiting, if it is still fresh.
  Map<String, dynamic>? get pending {
    final asked = _askedAt;
    if (asked == null || DateTime.now().difference(asked) > keptFor) {
      _pending = null;
    }
    return _pending;
  }

  void clear() {
    _pending = null;
    _askedAt = null;
  }
}

class WebGrowHome extends StatefulWidget {
  const WebGrowHome({
    super.key,
    required this.session,
    required this.nativeHome,
    required this.onOpenNative,
    this.header,
    this.about = const {},
    this.visible = true,
    this.resets = 0,
    this.service,
    this.client,
    this.baseUrl,
    this.surfaceFactory,
    this.decideWithin = const Duration(seconds: 5),
  });

  final AuthSession session;

  /// The native Grow tab, the fallback.
  final WidgetBuilder nativeHome;

  /// Drawn above the page (the app's own header), where [nativeHome] brings
  /// its own.
  final Widget? header;

  /// More about the person, for the page (`Sowaka.user`).
  final Map<String, dynamic> about;
  final GrowOpenNative onOpenNative;

  /// Whether this is the tab on screen.
  final bool visible;

  /// How many times the tab has been picked fresh from the bar; the page is
  /// told `{kind: 'reset'}` each time, and goes back to where it opens.
  final int resets;

  /// Supplied by tests; the tab makes its own otherwise.
  final GamesApiService? service;
  final http.Client? client;
  final String? baseUrl;
  final GrowSurfaceFactory? surfaceFactory;

  /// How long a first-ever look waits for the server before the native tab.
  final Duration decideWithin;

  @override
  State<WebGrowHome> createState() => _WebGrowHomeState();
}

enum _Mode { deciding, web, native }

class _WebGrowHomeState extends State<WebGrowHome> with WidgetsBindingObserver {
  /// How old the last answer may be before a show asks the server again.
  static const _recheckAfter = Duration(minutes: 10);

  late final GrowWebHost _host = GrowWebHost(
    session: widget.session,
    service: widget.service,
    client: widget.client,
    baseUrl: widget.baseUrl,
    surfaceFactory: widget.surfaceFactory,
    onOpenNative: widget.onOpenNative,
  );

  _Mode _mode = _Mode.deciding;

  /// What to change to the next time the tab comes into view: a page, or
  /// (with [_pendingNative]) the native tab.
  AppPage? _pendingPage;
  bool _pendingNative = false;

  /// The page itself asked for the app's own Grow: it stays for this run.
  bool _nativeAsked = false;

  AppPage? _target;
  GrowPageInstance? _instance;
  bool _everLooked = false;
  bool _checking = false;
  DateTime? _checkedAt;
  Timer? _decideTimer;

  bool _foreground = true;
  bool _covered = false;
  bool _wasCovered = false;
  bool _looked = false;
  bool _shown = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final lifecycle = WidgetsBinding.instance.lifecycleState;
    _foreground = lifecycle == null || lifecycle == AppLifecycleState.resumed;
    _host.about = widget.about;
    _host.onUseNative = () {
      if (!mounted || _mode == _Mode.native) return;
      _nativeAsked = true;
      _pendingPage = null;
      _pendingNative = false;
      setState(_useNative);
    };
    GrowPageRequests.instance.addListener(_takeRequest);
    unawaited(_start());
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // A route pushed over the shell stops its tickers: the tab is not looked
    // at while it is there.
    _covered = !TickerMode.valuesOf(context).enabled;
    if (_covered) _wasCovered = true;
    _sync();
  }

  @override
  void didUpdateWidget(covariant WebGrowHome oldWidget) {
    super.didUpdateWidget(oldWidget);
    _host.onOpenNative = widget.onOpenNative;
    _host.about = widget.about;
    _sync();
    if (widget.resets != oldWidget.resets && _mode == _Mode.web) {
      _instance?.send({'kind': 'reset'});
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    _sync();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    GrowPageRequests.instance.removeListener(_takeRequest);
    _decideTimer?.cancel();
    _instance?.dispose();
    _host.dispose();
    super.dispose();
  }

  /// What the phone kept decides at once; else the tab waits for the server
  /// when it is first looked at.
  Future<void> _start() async {
    KeptAppPage? kept;
    try {
      kept = await _host.service.appPageFromCache(growPageKey);
    } catch (_) {}
    if (!mounted || _mode != _Mode.deciding) return;
    if (kept != null) {
      final page = kept.page;
      setState(() {
        if (page == null) {
          _useNative();
        } else {
          _useWeb(page);
        }
      });
    }
    _sync();
  }

  bool get _lookedAt => widget.visible && _foreground && !_covered;

  void _sync() {
    if (!mounted) return;
    final looked = _lookedAt;
    final cameIntoView = looked && !_looked;
    _looked = looked;
    if (looked) {
      _everLooked = true;
      _loadTarget();
    }
    if (cameIntoView) {
      _applyPending();
      final checked = _checkedAt;
      // A page served from disk on a developer's machine is asked for on
      // every show, so an edit to it is picked up without a relaunch.
      if (checked == null ||
          _target?.version == 'dev' ||
          DateTime.now().difference(checked) > _recheckAfter) {
        unawaited(_check());
      }
    }
    if (_mode != _Mode.web) {
      _shown = false;
      if (_mode == _Mode.deciding && looked) _waitForAnswer();
      _takeRequest();
      return;
    }
    if (looked != _shown) {
      _shown = looked;
      _instance?.send({'kind': looked ? 'visible' : 'hidden'});
      // Back from a screen opened over the tab: the page reads its data again.
      if (looked && _wasCovered) {
        _wasCovered = false;
        _instance?.send({'kind': 'refresh'});
      }
    }
    _takeRequest();
  }

  /// Opens what a notification or a link asked for, once the page is up and
  /// the tab is the one on screen.
  void _takeRequest() {
    if (!mounted) return;
    final request = GrowPageRequests.instance.pending;
    if (request == null) return;
    if (_mode == _Mode.native) {
      GrowPageRequests.instance.clear();
      return;
    }
    final instance = _instance;
    if (_mode != _Mode.web || instance == null || !instance.ready) return;
    if (!_lookedAt) return;
    GrowPageRequests.instance.clear();
    final section = request['section'] as String;
    if (section.isNotEmpty) instance.send({'kind': 'go', 'section': section});
    final route = request['route'] as String;
    if (route.isNotEmpty) {
      unawaited(
        _host.push(
          context,
          route,
          request['params'] as Map<String, dynamic>,
          mode: 'push',
        ),
      );
    }
  }

  void _waitForAnswer() {
    if (_decideTimer != null) return;
    _decideTimer = Timer(widget.decideWithin, () {
      if (mounted && _mode == _Mode.deciding) setState(_useNative);
    });
  }

  void _useNative() {
    _decideTimer?.cancel();
    _decideTimer = null;
    _mode = _Mode.native;
    _target = null;
    _host.page = null;
    _instance?.dispose();
    _instance = null;
  }

  void _useWeb(AppPage page) {
    _decideTimer?.cancel();
    _decideTimer = null;
    _mode = _Mode.web;
    _target = page;
    _host.page = page;
    if (_everLooked) _loadTarget();
  }

  void _applyPending() {
    final page = _pendingPage;
    final native = _pendingNative;
    _pendingPage = null;
    _pendingNative = false;
    if (page != null) {
      setState(() => _useWeb(page));
    } else if (native) {
      setState(_useNative);
    }
  }

  /// Asks the server for the page; what it says is used now when nothing is
  /// on screen, else on the next show.
  Future<void> _check() async {
    if (_checking || _nativeAsked) return;
    _checking = true;
    try {
      final page = await _host.service.appPage(growPageKey);
      _checkedAt = DateTime.now();
      if (!mounted) return;
      if (page == null) {
        _pendingPage = null;
        _pendingNative = _mode != _Mode.native;
      } else if (_mode != _Mode.web ||
          _target?.version != page.version ||
          _target?.html != page.html) {
        _pendingPage = page;
        _pendingNative = false;
      } else {
        _pendingPage = null;
        _pendingNative = false;
      }
      if (_mode == _Mode.deciding || !_lookedAt) {
        _applyPending();
        _sync();
      }
    } catch (_) {
      // Nothing kept and no answer: the native tab. Something kept stays.
      if (mounted && _mode == _Mode.deciding) setState(_useNative);
    } finally {
      _checking = false;
    }
  }

  /// The page in the tab's own surface, made once the tab is first looked
  /// at: nothing is asked of the server for a tab never opened.
  void _loadTarget() {
    final page = _target;
    if (page == null || _mode != _Mode.web) return;
    final environment = GrowPageEnvironment.of(context, insets: false);
    var instance = _instance;
    if (instance == null) {
      instance = _instance = GrowPageInstance(_host)
        ..hooks = GrowScreenHooks(
          context: () => context,
          open: (route, params, mode) =>
              _host.push(context, route, params, mode: mode),
          close: (_) {},
          guardBack: (_) {},
          ready: () {
            if (!mounted) return;
            setState(() {});
            _takeRequest();
          },
          statusBar: (_) {},
        )
        ..onLoaded = _onLoaded;
      if (mounted) setState(() {});
    }
    if (instance.holds(page)) return;
    _shown = false;
    instance.load(page, route: '', environment: environment);
  }

  void _onLoaded() {
    if (!mounted || _mode != _Mode.web) return;
    _shown = _lookedAt;
    _instance?.send({'kind': _shown ? 'visible' : 'hidden'});
    _host.keepOneReady(GrowPageEnvironment.of(context));
  }

  @override
  Widget build(BuildContext context) {
    if (_mode == _Mode.native) return widget.nativeHome(context);
    final header = widget.header;
    final page = _page(context);
    return header == null
        ? page
        : Column(
            children: [
              header,
              Expanded(child: page),
            ],
          );
  }

  Widget _page(BuildContext context) {
    return switch (_mode) {
      _Mode.native => const SizedBox.shrink(),
      _Mode.deciding => ColoredBox(
        color: Colors.white,
        child: widget.visible
            ? const Center(
                child: SizedBox(
                  width: 26,
                  height: 26,
                  child: CircularProgressIndicator(strokeWidth: 2.4),
                ),
              )
            : const SizedBox.expand(),
      ),
      _Mode.web => ColoredBox(
        color: Colors.white,
        child: _instance == null
            ? const SizedBox.expand()
            : KeyedSubtree(
                key: const ValueKey('grow-web-home'),
                child: _instance!.surface.build(context),
              ),
      ),
    };
  }
}

/// A Grow screen opened over the tab: the same page, on [route], filling the
/// screen (the page keeps clear of the status bar and the home indicator
/// itself, from `Sowaka.insets`). As a [sheet] it is see-through and draws
/// its own dimming over the screen below.
class GrowRouteScreen extends StatefulWidget {
  const GrowRouteScreen({
    super.key,
    required this.host,
    required this.route,
    this.params = const {},
    this.sheet = false,
  });

  final GrowWebHost host;
  final String route;
  final Map<String, dynamic> params;
  final bool sheet;

  @override
  State<GrowRouteScreen> createState() => _GrowRouteScreenState();
}

class _GrowRouteScreenState extends State<GrowRouteScreen> {
  GrowPageInstance? _instance;
  bool _guard = false;
  bool _lightIcons = false;
  bool _revealed = false;
  Timer? _revealTimer;
  double _top = -1, _bottom = -1, _keyboard = -1;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final media = MediaQuery.of(context);
    if (_instance == null) {
      final instance = _instance = widget.host.take(
        route: widget.route,
        params: widget.params,
        sheet: widget.sheet,
        environment: GrowPageEnvironment.of(context),
      );
      instance.hooks = GrowScreenHooks(
        context: () => context,
        open: (route, params, mode) =>
            widget.host.push(context, route, params, mode: mode),
        close: _close,
        guardBack: (on) {
          if (mounted && on != _guard) setState(() => _guard = on);
        },
        ready: _reveal,
        statusBar: (style) {
          final light = style == 'light';
          if (mounted && light != _lightIcons) {
            setState(() => _lightIcons = light);
          }
        },
      );
      _top = media.viewPadding.top;
      _bottom = media.viewPadding.bottom;
      _keyboard = media.viewInsets.bottom;
      // A page that never says it is drawn is shown anyway.
      _revealTimer = Timer(const Duration(milliseconds: 1200), _reveal);
      return;
    }
    final top = media.viewPadding.top;
    final bottom = media.viewPadding.bottom;
    final keyboard = media.viewInsets.bottom;
    if (top != _top || bottom != _bottom || keyboard != _keyboard) {
      _top = top;
      _bottom = bottom;
      _keyboard = keyboard;
      _instance?.send({
        'kind': 'insets',
        'insets': {'top': top, 'bottom': bottom},
        'keyboard': keyboard,
      });
    }
  }

  void _reveal() {
    if (mounted && !_revealed) setState(() => _revealed = true);
  }

  bool _closed = false;

  void _close(Object? result) {
    if (_closed || !mounted) return;
    _closed = true;
    Navigator.of(context).pop(result);
  }

  @override
  void dispose() {
    _revealTimer?.cancel();
    _instance?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final instance = _instance;
    final ios = defaultTargetPlatform == TargetPlatform.iOS;
    return PopScope(
      // A guarded screen (something unsaved) is asked first.
      canPop: !_guard,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _instance?.send({'kind': 'back'});
      },
      child: AnnotatedRegion<SystemUiOverlayStyle>(
        value: _lightIcons
            ? SystemUiOverlayStyle.light
            : SystemUiOverlayStyle.dark,
        child: Scaffold(
          backgroundColor: widget.sheet ? Colors.transparent : Colors.white,
          body: Stack(
            children: [
              if (instance != null)
                Positioned.fill(child: instance.surface.build(context)),
              // The page's ground until its first screen is drawn.
              if (!widget.sheet && !_revealed)
                const Positioned.fill(child: ColoredBox(color: Colors.white)),
              // The web view takes every touch at once, so the edge the
              // back swipe starts from is kept from it.
              if (ios && !widget.sheet && !_guard)
                const Positioned(
                  left: 0,
                  top: 0,
                  bottom: 0,
                  width: 16,
                  child: _EdgeForBackSwipe(),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _EdgeForBackSwipe extends StatelessWidget {
  const _EdgeForBackSwipe();

  @override
  Widget build(BuildContext context) => Listener(
    behavior: HitTestBehavior.opaque,
    child: const SizedBox.expand(),
  );
}

/// A Grow screen's WebView, set up as the Games tab's: JavaScript on, sound
/// without a tap first, no zoom, and the page kept to itself: a link
/// elsewhere opens in the phone's browser, and nothing else is navigated to.
class WebViewGrowSurface implements GrowSurface {
  WebViewGrowSurface({
    required void Function(String message) onMessage,
    required VoidCallback onLoaded,
    required VoidCallback onGone,
  }) {
    final PlatformWebViewControllerCreationParams params;
    if (WebViewPlatform.instance is WebKitWebViewPlatform) {
      params = WebKitWebViewControllerCreationParams(
        allowsInlineMediaPlayback: true,
        mediaTypesRequiringUserAction: const <PlaybackMediaTypes>{},
      );
    } else {
      params = const PlatformWebViewControllerCreationParams();
    }
    controller = WebViewController.fromPlatformCreationParams(params)
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(Colors.white)
      ..enableZoom(false)
      ..addJavaScriptChannel(
        growPageChannel,
        onMessageReceived: (message) => onMessage(message.message),
      )
      ..setNavigationDelegate(
        NavigationDelegate(
          onNavigationRequest: _onNavigationRequest,
          onPageFinished: (_) => onLoaded(),
          onWebResourceError: (error) {
            if (error.errorType ==
                WebResourceErrorType.webContentProcessTerminated) {
              onGone();
            }
          },
        ),
      );
    final platform = controller.platform;
    if (platform is AndroidWebViewController) {
      platform.setMediaPlaybackRequiresUserGesture(false);
      // A file input in the page: Android asks the app to pick (iOS shows
      // its own picker).
      platform.setOnShowFileSelector(_pickFiles);
    }
  }

  /// The files for a file input in the page, as Android wants them: the
  /// camera where the input asks for a capture, the phone's picker otherwise
  /// (images only where the input takes nothing else).
  static Future<List<String>> _pickFiles(FileSelectorParams params) async {
    try {
      final types = params.acceptTypes.where((t) => t.trim().isNotEmpty);
      final imagesOnly =
          types.isNotEmpty && types.every((t) => t.trim().startsWith('image/'));
      if (params.isCaptureEnabled && imagesOnly) {
        final shot = await ImagePicker().pickImage(
          source: ImageSource.camera,
          maxWidth: 2400,
          imageQuality: 85,
        );
        return shot == null ? const [] : [Uri.file(shot.path).toString()];
      }
      final picked = await FilePicker.pickFiles(
        type: imagesOnly ? FileType.image : FileType.any,
        allowMultiple: params.mode == FileSelectorMode.openMultiple,
      );
      return [
        for (final file in picked?.files ?? const <PlatformFile>[])
          if (file.path != null) Uri.file(file.path!).toString(),
      ];
    } catch (_) {
      return const [];
    }
  }

  late final WebViewController controller;
  Uri? _home;

  @override
  Future<void> load(String html, {required String baseUrl}) {
    _home = Uri.parse(baseUrl);
    return controller.loadHtmlString(html, baseUrl: baseUrl);
  }

  @override
  Future<void> run(String script) => controller.runJavaScript(script);

  @override
  void setTransparent(bool on) {
    controller.setBackgroundColor(on ? Colors.transparent : Colors.white);
  }

  @override
  // The page takes every touch at once, ahead of the tab shell's swipe.
  Widget build(BuildContext context) => WebViewWidget(
    controller: controller,
    gestureRecognizers: const {
      Factory<OneSequenceGestureRecognizer>(EagerGestureRecognizer.new),
    },
  );

  NavigationDecision _onNavigationRequest(NavigationRequest request) {
    final to = Uri.tryParse(request.url);
    if (to == null) return NavigationDecision.prevent;
    if (to.scheme == 'about' || to.scheme == 'data' || to.scheme == 'blob') {
      return NavigationDecision.navigate;
    }
    final home = _home;
    if (home != null &&
        to.scheme == home.scheme &&
        to.host == home.host &&
        to.path == home.path) {
      return NavigationDecision.navigate;
    }
    if (request.isMainFrame &&
        const {'https', 'http', 'mailto', 'tel'}.contains(to.scheme)) {
      launchUrl(to, mode: LaunchMode.externalApplication);
    }
    return NavigationDecision.prevent;
  }
}
