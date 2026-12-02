import 'dart:async';

import 'package:flutter/material.dart';

import '../../auth/data/auth_models.dart';
import '../../auth/data/auth_session_store.dart';
import '../../shared/app_toast.dart';
import '../data/hands_free_punch.dart';

/// Hands-free punch: what it does, what the phone shares, and the switch.
///
/// This screen is the consent: nothing is watched until the person turns it
/// on here, and turning it off stops it at once. Opened from Profile ›
/// Settings, and once from the offer sheet ([offerHandsFreePunch]).
class HandsFreePunchScreen extends StatefulWidget {
  const HandsFreePunchScreen({super.key, required this.session, this.onChanged});

  final AuthSession session;

  /// The session with the new choice, for whoever holds it on screen.
  final void Function(AuthSession session)? onChanged;

  @override
  State<HandsFreePunchScreen> createState() => _HandsFreePunchScreenState();
}

class _HandsFreePunchScreenState extends State<HandsFreePunchScreen> {
  late AuthSession _session = widget.session;
  String? _permission;
  bool _busy = false;
  AppLifecycleListener? _lifecycle;

  @override
  void initState() {
    super.initState();
    unawaited(_readPermission());
    // Back from Settings: what they chose there shows, and is saved.
    _lifecycle = AppLifecycleListener(onResume: () => unawaited(_afterSettings()));
  }

  @override
  void dispose() {
    _lifecycle?.dispose();
    super.dispose();
  }

  Future<void> _readPermission() async {
    final level = await HandsFreePunch.permissionLevel();
    if (mounted) setState(() => _permission = level);
  }

  Future<void> _afterSettings() async {
    final before = _permission;
    await _readPermission();
    if (_session.user.handsFreePunchOn && _permission != before && _permission != null) {
      await _save(on: true, permission: _permission);
    }
  }

  Future<void> _save({required bool on, String? permission}) async {
    setState(() => _busy = true);
    try {
      await HandsFreePunch.saveConsent(_session, on: on, permission: permission);
      final updated = _session.withHandsFree(on: on, permission: permission);
      await AuthSessionStore().save(updated);
      HandsFreePunch.changed.value = updated;
      widget.onChanged?.call(updated);
      if (!mounted) return;
      setState(() => _session = updated);
    } catch (_) {
      if (mounted) showAppToast(context, 'Could not save. Check your connection and try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _turnOn() async {
    setState(() => _busy = true);
    final level = await HandsFreePunch.requestAlways();
    if (!mounted) return;
    setState(() {
      _busy = false;
      _permission = level;
    });
    if (level == null) {
      showAppToast(context, 'Location is off for Sowaka. Allow it in Settings to use hands-free punch.');
      return;
    }
    await _save(on: true, permission: level);
    if (!mounted) return;
    if (level == 'always') {
      showAppToast(context, 'Hands-free punch is on');
    } else {
      await _askForAlways();
    }
  }

  Future<void> _askForAlways() => showDialog<void>(
    context: context,
    builder: (context) => AlertDialog(
      title: const Text('One more step'),
      content: const Text(
        'For punches with the app closed, open Settings › Location and choose “Allow all the time” '
        '(“Always” on iPhone).\n\nUntil then, opening Sowaka at the office punches you in.',
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Later')),
        FilledButton(
          onPressed: () {
            Navigator.of(context).pop();
            unawaited(HandsFreePunch.openSettings());
          },
          child: const Text('Open Settings'),
        ),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) {
    final on = _session.user.handsFreePunchOn;
    final faces = _session.user.faceIdAtPunch;
    final full = _permission == 'always';
    return Scaffold(
      backgroundColor: const Color(0xFFF7F7F9),
      appBar: AppBar(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.white,
        elevation: 0,
        title: const Text(
          'Hands-free punch',
          style: TextStyle(color: Color(0xFF1A1C1E), fontSize: 17, fontWeight: FontWeight.w700),
        ),
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 20, 16, 32),
          children: [
            const Text(
              'Sowaka punches you in when you reach the office, and out when you leave. No slide, no reminders.',
              style: TextStyle(color: Color(0xFF1A1C1E), fontSize: 16, height: 1.45, fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 18),
            _Card(children: [
              _Point(
                icon: Icons.login_rounded,
                text: faces
                    ? 'Arrive at the office: you get a “tap to punch in” notification. Your company checks your face at punch-in.'
                    : 'Arrive at the office: you are punched in, and a notification tells you the time.',
              ),
              const _Point(icon: Icons.lunch_dining_outlined, text: 'Step out during your shift: nothing changes if you are back before it ends.'),
              const _Point(icon: Icons.logout_rounded, text: 'Leave for the day: you are punched out at the time you left.'),
              const _Point(icon: Icons.event_available_outlined, text: 'Only on working days, within your shift’s hours. Leave, holidays and week-offs are left alone.'),
            ]),
            const SizedBox(height: 14),
            const _Card(children: [
              Text('Your location', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: Color(0xFF1A1C1E))),
              SizedBox(height: 6),
              Text(
                'Your phone tells Sowaka only when it crosses the edge of an office, and when. Sowaka never sees '
                'where you are anywhere else, and HR sees only your punches. You can turn this off here at any time, '
                'and your company can switch it off.',
                style: TextStyle(fontSize: 13.5, height: 1.5, color: Color(0xFF484C52)),
              ),
            ]),
            if (on) ...[
              const SizedBox(height: 14),
              _Card(children: [
                Row(children: [
                  Icon(full ? Icons.check_circle_rounded : Icons.info_outline_rounded,
                      color: full ? const Color(0xFF2E9D63) : const Color(0xFFB7791F), size: 20),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      full
                          ? 'Fully hands-free: works with the app closed.'
                          : 'Works when you open Sowaka at the office. For the app closed, allow location “all the time”.',
                      style: const TextStyle(fontSize: 13.5, height: 1.45, color: Color(0xFF484C52)),
                    ),
                  ),
                ]),
                if (!full) ...[
                  const SizedBox(height: 10),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: OutlinedButton(onPressed: () => unawaited(HandsFreePunch.openSettings()), child: const Text('Open Settings')),
                  ),
                ],
              ]),
            ],
            const SizedBox(height: 24),
            SizedBox(
              height: 50,
              child: on
                  ? OutlinedButton(
                      onPressed: _busy ? null : () => unawaited(_save(on: false)),
                      child: Text(_busy ? 'Saving…' : 'Turn off hands-free punch'),
                    )
                  : FilledButton(
                      onPressed: _busy ? null : () => unawaited(_turnOn()),
                      child: Text(_busy ? 'One moment…' : 'Turn on hands-free punch'),
                    ),
            ),
            if (!on) ...[
              const SizedBox(height: 10),
              const Text(
                'Your phone will ask for location access. Choose “Allow all the time” so it works with the app closed.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12.5, height: 1.45, color: Color(0xFF6C727A)),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// Once per phone, when the company offers it and the person has not turned
/// it on: a short sheet that leads to [HandsFreePunchScreen].
Future<void> offerHandsFreePunch(
  BuildContext context,
  AuthSession session, {
  void Function(AuthSession session)? onChanged,
}) async {
  if (!await HandsFreePunch.shouldOffer(session.user) || !context.mounted) return;
  await HandsFreePunch.markOffered();
  if (!context.mounted) return;
  final open = await showModalBottomSheet<bool>(
    context: context,
    backgroundColor: Colors.white,
    shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
    builder: (context) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 22, 20, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text('New: hands-free punch', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: Color(0xFF1A1C1E))),
            const SizedBox(height: 8),
            const Text(
              'Get punched in when you reach the office and out when you leave, without opening the app.',
              style: TextStyle(fontSize: 14, height: 1.5, color: Color(0xFF484C52)),
            ),
            const SizedBox(height: 18),
            FilledButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('See how it works')),
            TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Not now')),
          ],
        ),
      ),
    ),
  );
  if (open != true || !context.mounted) return;
  await Navigator.of(context).push(
    MaterialPageRoute<void>(builder: (_) => HandsFreePunchScreen(session: session, onChanged: onChanged)),
  );
}

class _Card extends StatelessWidget {
  const _Card({required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(16),
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(16),
      border: Border.all(color: const Color(0xFFE8E8F0)),
    ),
    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: children),
  );
}

class _Point extends StatelessWidget {
  const _Point({required this.icon, required this.text});
  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 6),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 20, color: const Color(0xFF3B6FD8)),
        const SizedBox(width: 12),
        Expanded(child: Text(text, style: const TextStyle(fontSize: 13.5, height: 1.5, color: Color(0xFF2B2F35)))),
      ],
    ),
  );
}
