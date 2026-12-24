import 'dart:async';

import 'package:flutter/material.dart';

import 'features/manager_shell/presentation/tablet_shell.dart';
import 'features/auth/presentation/auth_gate.dart';
import 'features/shared/app_update.dart';
import 'features/suwi/suwi_launcher.dart';
import 'routes/app_routes.dart';
import 'services/app_link_service.dart';
import 'services/notification_service.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Not waited for: Firebase, the local notification channel and the push
  // that opened the app took their turns before the first frame, a few
  // hundred milliseconds of blank screen on every launch. Whatever needs them
  // (the permission prompt, the opened push) waits on [ready] instead.
  unawaited(AppNotificationService.instance.initialize());
  // The link the app was opened from (an email's "Review Request"), and the
  // next ones: they go where a push would.
  unawaited(AppLinkService.instance.start());
  runApp(const HrmsMobileApp());
}

/// The app's light theme, as [HrmsMobileApp] uses it (the screenshot capture
/// in test/screenshots renders with it too).
ThemeData sowakaTheme() {
  // Brand primary. The old terracotta seed tinted every Material default
  // (switches, checkboxes, progress, selection) a dirty peach.
  const seedColor = Color(0xFF0571A6);
  return ThemeData(
    fontFamily: 'Plus Jakarta Sans',
    colorScheme: ColorScheme.fromSeed(
      seedColor: seedColor,
      brightness: Brightness.light,
    ),
    scaffoldBackgroundColor: const Color(0xFFF7F7F9),
    // Inputs follow the design system's neutral borders with the brand
    // blue on focus. The terracotta seed used to bleed through here, which
    // put a peach outline on every text field in the app.
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Colors.white,
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(16),
        borderSide: const BorderSide(color: Color(0xFFE8E8F0)),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(16),
        borderSide: const BorderSide(color: Color(0xFFE8E8F0)),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(16),
        borderSide: const BorderSide(color: Color(0xFF0571A6), width: 1.5),
      ),
    ),
    // OutlinedButton takes its words' style from here. Without it, a
    // call site that set only a size and weight dropped the family and
    // drew in the system font beside every other button.
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        textStyle: const TextStyle(
          fontFamily: 'Plus Jakarta Sans',
          fontSize: 14,
          height: 20 / 14,
          fontWeight: FontWeight.w600,
        ),
      ),
    ),
    textSelectionTheme: const TextSelectionThemeData(
      cursorColor: Color(0xFF0571A6),
      selectionHandleColor: Color(0xFF0571A6),
      selectionColor: Color(0x330571A6),
    ),
    // Material 3's seed-derived tertiary color lands on purple for this
    // terracotta seed, which shows up as the selected AM/PM segment in
    // the system time picker — override it to the blue used everywhere
    // else in the app for a selected/interactive state.
    timePickerTheme: TimePickerThemeData(
      dayPeriodColor: WidgetStateColor.resolveWith(
        (states) => states.contains(WidgetState.selected)
            ? const Color(0xFF0571A6)
            : const Color(0xFFF7F7F9),
      ),
      dayPeriodTextColor: WidgetStateColor.resolveWith(
        (states) => states.contains(WidgetState.selected)
            ? Colors.white
            : const Color(0xFF717171),
      ),
    ),
    useMaterial3: true,
  );
}

class HrmsMobileApp extends StatelessWidget {
  const HrmsMobileApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Sowaka',
      navigatorKey: appNavigatorKey,
      // So the mascot knows when a sheet, a dialog or its own chat is on top.
      navigatorObservers: [suwiRouteWatch],
      debugShowCheckedModeBanner: false,
      theme: sowakaTheme(),
      // App-wide tap-to-dismiss: touching anywhere outside the focused field
      // drops focus and closes the keyboard.
      //
      // This is a Listener rather than a GestureDetector on purpose. A
      // GestureDetector has to win the gesture arena, so any card, InkWell or
      // scrollable that claims the tap first leaves the keyboard up — which is
      // most of this app. A Listener sees the pointer during hit-testing
      // regardless of who ultimately handles it.
      builder: (context, child) => Listener(
        onPointerDown: _dismissKeyboardUnlessOnField,
        // Tablets get a rail and a readable content column; phones get exactly
        // what they had. Wrapped here, above the navigator, so both hold for
        // screens pushed over the shell too.
        // Above everything, so the update screens cover any screen at all.
        child: AppUpdateGate(
          // Suwi's mascot floats over every screen, for whoever has Suwi in the app.
          child: SuwiLayer(
            child: TabletShell(child: child ?? const SizedBox()),
          ),
        ),
      ),
      home: const AuthGate(),
      routes: AppRoutes.routes,
    );
  }
}

/// Closes the keyboard on any touch that lands outside the field currently
/// being edited.
///
/// Touches on the field itself are ignored so tapping to reposition the caret
/// doesn't dismiss what you're typing into. Tapping a *different* field still
/// unfocuses here, then that field takes focus a moment later as its own tap
/// resolves — which is the behaviour you want anyway.
void _dismissKeyboardUnlessOnField(PointerDownEvent event) {
  final focus = FocusManager.instance.primaryFocus;
  final context = focus?.context;
  if (focus == null || context == null) return;

  // Only text entry raises a keyboard; leave any other focus alone so buttons
  // and other focusable widgets keep behaving normally.
  final isTextField =
      context.widget is EditableText ||
      context.findAncestorWidgetOfExactType<EditableText>() != null;
  if (!isTextField) return;

  // A touch on the field being edited is a caret placement, not a dismissal.
  final renderObject = context.findRenderObject();
  if (renderObject is RenderBox && renderObject.hasSize) {
    final bounds = renderObject.localToGlobal(Offset.zero) & renderObject.size;
    if (bounds.contains(event.position)) return;
  }

  focus.unfocus();
}
