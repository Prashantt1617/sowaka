import 'dart:async';
import 'dart:io';
import 'dart:math' as math;
import 'dart:ui' show ImageFilter;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';

import '../manager/bloc/manager_bloc.dart';
import '../manager/data/manager_models.dart';
import '../manager_shell/presentation/tablet_shell.dart';
import '../profile/profile_launcher.dart';
import '../shared/app_toast.dart';
import 'suwi_api.dart';
import 'suwi_chat_screen.dart';
import 'suwi_controller.dart';
import 'suwi_globe.dart';
import 'suwi_look.dart';

/// Suwi over the app: the mascot that floats on every screen (the living
/// globe from getsowaka.com, taking its shapes), and what a tap on it opens.
///
/// Shown only to someone whose session says `features.suwiApp`
/// ([AuthUser.suwiEnabled]). It sits above the navigator, so it stays put
/// while screens are pushed, and steps aside for anything that is not an
/// ordinary page: a sheet, a dialog, a full-screen photo, a game, the camera,
/// the keyboard, and Suwi's own chat.

const suwiRouteName = 'suwi';

/// What opening Suwi feels like, as (milliseconds after the tap, a hard beat
/// or a softer one): a thud under the finger, a quickening run of beats while
/// the chat grows out of the mascot (460 ms), and a thud as it lands.
const suwiOpenBeats = <(int, bool)>[
  (0, true),
  (90, false),
  (170, false),
  (240, false),
  (300, true),
  (350, true),
  (395, true),
  (460, true),
];

/// Plays [suwiOpenBeats] with the phone's own impacts, the strongest each
/// platform gives a tap: iPhone's heavy impact, Android's long-press buzz.
void suwiOpenBuzz() {
  final android = defaultTargetPlatform == TargetPlatform.android;
  void beat(bool hard) {
    final play = hard
        ? (android ? HapticFeedback.vibrate : HapticFeedback.heavyImpact)
        : HapticFeedback.mediumImpact;
    unawaited(play().catchError((_) {}));
  }

  for (final (ms, hard) in suwiOpenBeats) {
    if (ms == 0) {
      beat(hard);
    } else {
      Timer(Duration(milliseconds: ms), () => beat(hard));
    }
  }
}

/// The dashboard's request pages a manager also has in the app, under
/// Teams › Requests.
const _requestViews = {'leave', 'overtime', 'attendance', 'oolcheckins'};

/// The app screen someone is on, as Suwi's help names it (backend
/// suwi/content/help.ts APP_SCREENS), sent with each question.
String suwiPageFor(ManagerTab tab, TeamSection section) => switch (tab) {
  ManagerTab.connect => 'app:connect',
  ManagerTab.manage => switch (section) {
    TeamSection.requests => 'app:team_requests',
    TeamSection.feedback => 'app:team_feedback',
    _ => 'app:team',
  },
  ManagerTab.grow => 'app:grow',
  ManagerTab.quick => 'app:actions',
  ManagerTab.games => 'app:games',
  ManagerTab.care => 'app:care',
  ManagerTab.talk => 'app:help',
};

/// Watches the navigator: [clear] is true while the screen on top is an
/// ordinary page the mascot may float over.
class SuwiRouteWatch extends NavigatorObserver {
  final ValueNotifier<bool> clear = ValueNotifier<bool>(true);
  final List<Route<dynamic>> _routes = [];
  NavigatorState? _of;

  /// A navigator built afresh starts with no screens of the last one's.
  void _sameNavigator() {
    if (identical(_of, navigator)) return;
    _of = navigator;
    _routes.clear();
  }

  void _update() {
    final top = _routes.isEmpty ? null : _routes.last;
    final next =
        top == null ||
        (top is PageRoute && top.opaque && top.settings.name != suwiRouteName);
    // Routes change mid-build as often as not: told after it.
    scheduleMicrotask(() => clear.value = next);
  }

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    _sameNavigator();
    _routes.add(route);
    _update();
  }

  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) {
    _routes.remove(route);
    _update();
  }

  @override
  void didRemove(Route<dynamic> route, Route<dynamic>? previousRoute) {
    _routes.remove(route);
    _update();
  }

  @override
  void didReplace({Route<dynamic>? newRoute, Route<dynamic>? oldRoute}) {
    final i = oldRoute == null ? -1 : _routes.indexOf(oldRoute);
    if (i >= 0 && newRoute != null) {
      _routes[i] = newRoute;
    } else if (newRoute != null) {
      _routes.add(newRoute);
    }
    _update();
  }
}

final SuwiRouteWatch suwiRouteWatch = SuwiRouteWatch();

/// Wraps a screen the mascot must not float over (a game, the camera): while
/// one is mounted, it is gone.
class SuwiQuiet extends StatefulWidget {
  const SuwiQuiet({super.key, required this.child});

  final Widget child;

  static final ValueNotifier<int> count = ValueNotifier<int>(0);

  @override
  State<SuwiQuiet> createState() => _SuwiQuietState();
}

class _SuwiQuietState extends State<SuwiQuiet> {
  @override
  void initState() {
    super.initState();
    scheduleMicrotask(() => SuwiQuiet.count.value++);
  }

  @override
  void dispose() {
    scheduleMicrotask(() => SuwiQuiet.count.value--);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

/// The same for a screen's own State: the mascot is gone while it is mounted.
mixin SuwiQuietWhileMounted<T extends StatefulWidget> on State<T> {
  @override
  void initState() {
    super.initState();
    scheduleMicrotask(() => SuwiQuiet.count.value++);
  }

  @override
  void dispose() {
    scheduleMicrotask(() => SuwiQuiet.count.value--);
    super.dispose();
  }
}

/// Opens Suwi's chat over whatever is on screen, growing out of [from] (the
/// mascot's centre) when given. Does nothing when nobody is signed in.
void openSuwi({Offset? from}) {
  final navigator = appNavigatorKey.currentState;
  final bloc = activeManagerBloc.value;
  if (navigator == null || bloc == null) return;
  final user = bloc.session.user;
  final controller = SuwiController.of(
    bloc.session,
    page: () {
      final now = activeManagerBloc.value ?? bloc;
      return suwiPageFor(now.state.tab, now.state.teamSection);
    },
  );
  final screen = navigator.context.size ?? const Size(390, 844);
  final at = from == null
      ? const Alignment(.8, .8)
      : Alignment(
          from.dx / screen.width * 2 - 1,
          from.dy / screen.height * 2 - 1,
        );
  final first = user.name.trim().split(RegExp(r'\s+')).first;
  navigator.push(
    PageRouteBuilder<void>(
      settings: const RouteSettings(name: suwiRouteName),
      transitionDuration: const Duration(milliseconds: 460),
      reverseTransitionDuration: const Duration(milliseconds: 320),
      pageBuilder: (_, _, _) => SuwiChatScreen(
        controller: controller,
        firstName: first.isEmpty ? 'there' : first,
        teamScope: user.suwiTeamScope,
        actions: _actionsFor(bloc),
      ),
      // The mascot swells into the screen, and the screen folds back into it.
      transitionsBuilder: (_, animation, _, child) => AnimatedBuilder(
        animation: animation,
        child: child,
        builder: (_, child) => ClipPath(
          clipper: _Reveal(
            at,
            Curves.easeInOutCubic.transform(animation.value),
          ),
          child: child,
        ),
      ),
    ),
  );
}

class _Reveal extends CustomClipper<Path> {
  const _Reveal(this.at, this.share);

  final Alignment at;
  final double share;

  @override
  Path getClip(Size size) {
    if (share >= 1) return Path()..addRect(Offset.zero & size);
    final c = at.alongSize(size);
    // Far enough to cover the corner furthest from the mascot.
    final reach = [
      c.distance,
      (c - Offset(size.width, 0)).distance,
      (c - Offset(0, size.height)).distance,
      (c - Offset(size.width, size.height)).distance,
    ].reduce(math.max);
    return Path()
      ..addOval(Rect.fromCircle(center: c, radius: 26 + (reach - 26) * share));
  }

  @override
  bool shouldReclip(_Reveal old) => old.share != share || old.at != at;
}

SuwiChatActions _actionsFor(ManagerBloc bloc) {
  final user = bloc.session.user;
  bool requests(SuwiLink l) =>
      l.userId == null &&
      _requestViews.contains(l.view) &&
      // A manager's dashboard list is their team's: the same list as Teams › Requests.
      // HR's is the whole company's, which the app has no screen for.
      user.suwiTeamScope &&
      visibleTabs(user.enabledTabs).contains(ManagerTab.manage);
  void openWeb(String url) {
    final uri = Uri.tryParse(url);
    if (uri == null || uri.scheme != 'https') return;
    unawaited(
      launchUrl(
        uri,
        mode: LaunchMode.externalApplication,
      ).catchError((_) => false),
    );
  }

  void openPerson(BuildContext context, String userId) {
    if (!openPersonProfile(userId)) {
      showAppToast(context, 'Could not open that profile.');
    }
  }

  return SuwiChatActions(
    canOpen: (l) {
      if (l.review) return false;
      if (l.file != null) return true;
      if (l.url != null) return l.url!.startsWith('https://');
      if (l.userId != null) return canOpenPersonProfile;
      return requests(l);
    },
    open: (context, l) {
      if (l.url != null) return openWeb(l.url!);
      if (l.userId != null) return openPerson(context, l.userId!);
      if (requests(l)) {
        Navigator.of(context).popUntil((route) => route.isFirst);
        (activeManagerBloc.value ?? bloc)
          ..add(const ChangeManagerTab(ManagerTab.manage))
          ..add(const ShowTeamSection(TeamSection.requests));
      }
    },
    openPerson: openPerson,
    openWeb: openWeb,
    saveFile: saveSuwiFile,
  );
}

/// Hands a file to the phone's share sheet (Save to Files, Drive, mail…).
Future<void> saveSuwiFile(
  BuildContext context,
  String name,
  List<int> bytes,
) async {
  final box = context.findRenderObject();
  final origin = box is RenderBox && box.hasSize
      ? box.localToGlobal(Offset.zero) & box.size
      : null;
  final dir = Directory('${(await getTemporaryDirectory()).path}/suwi');
  await dir.create(recursive: true);
  final safe = name.replaceAll(RegExp(r'[^\w.\- ]'), '_');
  final file = File('${dir.path}/${safe.isEmpty ? 'suwi-file' : safe}');
  await file.writeAsBytes(bytes, flush: true);
  await SharePlus.instance.share(
    ShareParams(files: [XFile(file.path)], sharePositionOrigin: origin),
  );
}

/// The app with Suwi floating over it. Goes in `MaterialApp.builder`, above
/// the navigator.
class SuwiLayer extends StatefulWidget {
  const SuwiLayer({super.key, required this.child});

  final Widget child;

  @override
  State<SuwiLayer> createState() => _SuwiLayerState();
}

class _SuwiLayerState extends State<SuwiLayer> {
  // The mascot with its name under it.
  static const _w = 100.0;
  static const _h = 82.0;
  static const _globe = 50.0;
  static const _plateTop = 4.0;
  static const _edge = 8.0;
  static const _leftKey = 'suwi_orb_left';
  static const _bottomKey = 'suwi_orb_bottom';

  late final Listenable _watch = Listenable.merge([
    activeManagerBloc,
    suwiRouteWatch.clear,
    SuwiQuiet.count,
  ]);

  // Where the person left it: which edge, and how far above the bottom (null: just above the tab bar).
  bool _left = false;
  double? _bottom;
  // While a finger moves it.
  Offset? _drag;
  bool _pressed = false;

  @override
  void initState() {
    super.initState();
    _watch.addListener(_changed);
    unawaited(_restore());
  }

  Future<void> _restore() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (!mounted) return;
      setState(() {
        _left = prefs.getBool(_leftKey) ?? false;
        _bottom = prefs.getDouble(_bottomKey);
      });
    } catch (_) {
      // Not kept on this phone: it starts in its usual corner.
    }
  }

  @override
  void dispose() {
    _watch.removeListener(_changed);
    super.dispose();
  }

  void _changed() {
    // Signed out: the thread goes with the account.
    if (activeManagerBloc.value == null) SuwiController.forget();
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final bloc = activeManagerBloc.value;
    final on =
        bloc != null &&
        bloc.session.user.suwiEnabled &&
        suwiRouteWatch.clear.value &&
        SuwiQuiet.count.value == 0 &&
        MediaQuery.viewInsetsOf(context).bottom == 0;
    // Always a Stack with the app first, so showing and hiding the mascot
    // never moves the app in the tree (which would rebuild all of it).
    if (!on) {
      return Stack(fit: StackFit.passthrough, children: [widget.child]);
    }
    final size = MediaQuery.sizeOf(context);
    final pad = MediaQuery.paddingOf(context);
    // Just above the bottom bar unless moved; never under the status bar or the home bar.
    final lowest = pad.bottom + 12, highest = size.height - pad.top - _h - 56;
    final bottom = (_bottom ?? pad.bottom + 82).clamp(
      lowest,
      math.max(lowest, highest),
    );
    final drag = _drag;
    final left = drag?.dx ?? (_left ? _edge : size.width - _w - _edge);
    final top = drag?.dy ?? size.height - bottom - _h;
    return Stack(
      fit: StackFit.passthrough,
      children: [
        widget.child,
        AnimatedPositioned(
          duration: drag == null
              ? const Duration(milliseconds: 220)
              : Duration.zero,
          curve: Curves.easeOutCubic,
          left: left,
          top: top,
          width: _w,
          height: _h,
          child: Semantics(
            button: true,
            label: 'Chat with Suwi',
            child: GestureDetector(
              key: const ValueKey('suwi-mascot'),
              behavior: HitTestBehavior.opaque,
              onTapDown: (_) => setState(() => _pressed = true),
              onTapCancel: () => setState(() => _pressed = false),
              onTapUp: (_) => setState(() => _pressed = false),
              onTap: () {
                // A tap you can feel all the way in, as the chat grows out
                // of the mascot.
                suwiOpenBuzz();
                openSuwi(
                  from: Offset(left + _w / 2, top + _plateTop + _globe / 2),
                );
              },
              onPanStart: (_) => setState(() => _drag = Offset(left, top)),
              onPanUpdate: (d) => setState(() {
                final at = (_drag ?? Offset(left, top)) + d.delta;
                _drag = Offset(
                  at.dx.clamp(0, size.width - _w),
                  at.dy.clamp(pad.top, size.height - _h - pad.bottom),
                );
              }),
              onPanEnd: (_) => _drop(size),
              onPanCancel: () => setState(() => _drag = null),
              child: AnimatedScale(
                scale: _pressed ? .94 : 1,
                duration: const Duration(milliseconds: 120),
                child: const _SuwiPlate(globe: _globe, top: _plateTop),
              ),
            ),
          ),
        ),
      ],
    );
  }

  /// Let go: it settles on the nearer edge, where it was left.
  void _drop(Size size) {
    final at = _drag;
    if (at == null) return;
    setState(() {
      _left = at.dx + _w / 2 < size.width / 2;
      _bottom = size.height - at.dy - _h;
      _drag = null;
      _pressed = false;
    });
    unawaited(() async {
      try {
        final prefs = await SharedPreferences.getInstance();
        await prefs.setBool(_leftKey, _left);
        await prefs.setDouble(_bottomKey, _bottom!);
      } catch (_) {}
    }());
  }
}

/// What floats over the app: the mascot, bare, with its name under it on a
/// small strip of frosted glass (so the words read over any screen).
class _SuwiPlate extends StatelessWidget {
  const _SuwiPlate({required this.globe, required this.top});

  final double globe;
  final double top;

  static const _radius = BorderRadius.all(Radius.circular(999));

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(top: top),
      child: Column(
        children: [
          SuwiGlobe(diameter: globe, shapes: true),
          const SizedBox(height: 5),
          ClipRRect(
            borderRadius: _radius,
            child: BackdropFilter(
              filter: ImageFilter.blur(sigmaX: 9, sigmaY: 9),
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: const Color(0x80FFFFFF),
                  borderRadius: _radius,
                  border: Border.all(color: const Color(0x1A141416)),
                ),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(8, 3, 8, 4),
                  child: Text(
                    'Chat with Suwi',
                    maxLines: 1,
                    softWrap: false,
                    textScaler: TextScaler.noScaling,
                    style: SuwiLook.text(
                      10,
                      weight: FontWeight.w600,
                      color: SuwiLook.suwiInk,
                      height: 1.3,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
