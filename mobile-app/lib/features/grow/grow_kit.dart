import 'package:flutter/material.dart';

import '../../services/api_config.dart';
import 'grow_api.dart';

/// The look Grow's screens share (the same tokens as Received).
class GrowColors {
  GrowColors._();
  static const brand = Color(0xFF0571A6);
  static const brandSubtle = Color(0xFFE8F2F8);
  static const ink = Color(0xFF16181D);
  static const ink2 = Color(0xFF4A4E5A);
  static const ink3 = Color(0xFF6B7080);
  static const canvas = Color(0xFFF7F7F9);
  static const line = Color(0xFFE2E3E8);
  static const lineStrong = Color(0xFFCDD0D7);
  static const subtle = Color(0xFFEFEFF2);
  static const green = Color(0xFF15803D);
  static const greenTint = Color(0xFFE8F7EE);
  static const amber = Color(0xFFB45309);
  static const amberTint = Color(0xFFFEF4E2);
  static const clay = Color(0xFFA13A18);
  static const peach = Color(0xFFFDE7D9);
  static const star = Color(0xFFE8913A);
  static const red = Color(0xFFB42318);
}

const growSuwi = 'assets/icons/grow/suwi_octopus.webp';

TextStyle gt(double size, FontWeight weight, Color color, {double? height}) =>
    TextStyle(
      fontFamily: 'Sora',
      fontSize: size,
      fontWeight: weight,
      color: color,
      height: height,
    );

const _tints = [
  (Color(0xFFE6F2F8), Color(0xFF0571A6)),
  (Color(0xFFFDEEE6), Color(0xFFA13A18)),
  (Color(0xFFEAF6EE), Color(0xFF16794A)),
  (Color(0xFFF1ECFB), Color(0xFF6B46C1)),
];

const _months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const _monthsLong = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const _weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

DateTime? _date(String ymd) {
  // A full timestamp ('2026-11-26T06:30:00.000Z') is read in the phone's own time zone.
  if (ymd.length > 10 && ymd.contains('T')) {
    final t = DateTime.tryParse(ymd)?.toLocal();
    return t == null ? null : DateTime(t.year, t.month, t.day);
  }
  final p = ymd.split('-');
  if (p.length < 3) return null;
  final y = int.tryParse(p[0]), m = int.tryParse(p[1]), d = int.tryParse(p[2]);
  if (y == null || m == null || d == null) return null;
  return DateTime(y, m, d);
}

/// '2026-12-31' → '31 Dec'; with [year], '31 Dec 2026'; with [weekday], 'Thu, 31 Dec'.
String growDay(String ymd, {bool year = false, bool weekday = false}) {
  final d = _date(ymd);
  if (d == null) return ymd;
  final base = '${d.day} ${_months[d.month - 1]}${year ? ' ${d.year}' : ''}';
  return weekday ? '${_weekdays[d.weekday - 1]}, $base' : base;
}

/// '2026-12' → 'December' (or 'Dec' when [short]).
String growMonth(String period, {bool short = false}) {
  final m = int.tryParse(period.split('-').elementAtOrNull(1) ?? '');
  if (m == null || m < 1 || m > 12) return period;
  return short ? _months[m - 1] : _monthsLong[m - 1];
}

/// Whole days from [today] to [ymd] (negative once past).
int growDaysUntil(String ymd, {DateTime? today}) {
  final d = _date(ymd);
  if (d == null) return 0;
  final now = today ?? DateTime.now();
  return d.difference(DateTime(now.year, now.month, now.day)).inDays;
}

/// A round face: the photo when there is one, else initials on a soft tint.
class GrowAvatar extends StatelessWidget {
  const GrowAvatar({
    super.key,
    required this.initials,
    this.photoUrl,
    this.size = 40,
    this.seed = 0,
    this.ring = false,
  });

  GrowAvatar.of(GrowPerson p, {Key? key, double size = 40, int seed = 0})
    : this(
        key: key,
        initials: p.initials,
        photoUrl: p.photoUrl,
        size: size,
        seed: seed,
      );

  final String initials;
  final String? photoUrl;
  final double size;
  final int seed;
  final bool ring;

  @override
  Widget build(BuildContext context) {
    final (bg, fg) = _tints[seed.abs() % _tints.length];
    final fallback = Container(
      alignment: Alignment.center,
      color: bg,
      child: Text(initials, style: gt(size * .36, FontWeight.w600, fg)),
    );
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        border: ring ? Border.all(color: Colors.white, width: 2) : null,
      ),
      child: ClipOval(
        child: photoUrl == null
            ? fallback
            : Image(
                // Faces come as `/media/...` paths on our API: the shared loader adds the host and caches them.
                image: avatarImageProvider(photoUrl!),
                width: size,
                height: size,
                fit: BoxFit.cover,
                errorBuilder: (_, _, _) => fallback,
              ),
      ),
    );
  }
}

/// Up to [max] faces overlapping, then "+N".
class GrowAvatarStack extends StatelessWidget {
  const GrowAvatarStack({
    super.key,
    required this.people,
    this.size = 28,
    this.max = 3,
  });

  final List<GrowPerson> people;
  final double size;
  final int max;

  @override
  Widget build(BuildContext context) {
    final shown = people.take(max).toList();
    final more = people.length - shown.length;
    final count = shown.length + (more > 0 ? 1 : 0);
    if (count == 0) return SizedBox(height: size);
    final step = (size + 4) * .76;
    return SizedBox(
      height: size + 4,
      width: step * (count - 1) + size + 4,
      child: Stack(
        children: [
          for (var i = 0; i < shown.length; i++)
            Positioned(
              left: i * step,
              child: GrowAvatar(
                initials: shown[i].initials,
                photoUrl: shown[i].photoUrl,
                size: size + 4,
                seed: i,
                ring: true,
              ),
            ),
          if (more > 0)
            Positioned(
              left: shown.length * step,
              child: Container(
                width: size + 4,
                height: size + 4,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: GrowColors.subtle,
                  shape: BoxShape.circle,
                  border: Border.all(color: Colors.white, width: 2),
                ),
                child: Text(
                  '+$more',
                  style: gt(size * .36, FontWeight.w600, GrowColors.ink2),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// The self-review face: the person's own photo, else their initials on peach.
class GrowSelfFace extends StatelessWidget {
  const GrowSelfFace({
    super.key,
    required this.initials,
    this.photoUrl,
    this.size = 40,
  });
  final String initials;
  final String? photoUrl;
  final double size;

  @override
  Widget build(BuildContext context) {
    final fallback = Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: const BoxDecoration(
        color: GrowColors.peach,
        shape: BoxShape.circle,
      ),
      child: Text(
        initials,
        style: gt(size * .38, FontWeight.w700, GrowColors.clay),
      ),
    );
    final url = photoUrl;
    if (url == null || url.isEmpty) return fallback;
    return ClipOval(
      child: Image(
        image: avatarImageProvider(url),
        width: size,
        height: size,
        fit: BoxFit.cover,
        errorBuilder: (_, _, _) => fallback,
      ),
    );
  }
}

/// A white card with the soft line around it.
class GrowCard extends StatelessWidget {
  const GrowCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.onTap,
    this.color = Colors.white,
    this.border = GrowColors.line,
    this.semanticLabel,
  });

  final Widget child;
  final EdgeInsets padding;
  final VoidCallback? onTap;
  final Color color;
  final Color border;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final body = Ink(
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: border),
      ),
      child: Padding(padding: padding, child: child),
    );
    final card = Material(
      color: Colors.transparent,
      child: onTap == null
          ? body
          : InkWell(
              borderRadius: BorderRadius.circular(16),
              onTap: onTap,
              child: body,
            ),
    );
    return Semantics(
      button: onTap != null,
      label: semanticLabel,
      container: semanticLabel != null,
      child: card,
    );
  }
}

/// The full-width brand button at the foot of a screen.
class GrowButton extends StatelessWidget {
  const GrowButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.busy = false,
    this.secondary = false,
    this.icon,
  });

  final String label;
  final VoidCallback? onPressed;
  final bool busy;
  final bool secondary;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final enabled = onPressed != null && !busy;
    final fg = secondary ? GrowColors.brand : Colors.white;
    final child = busy
        ? SizedBox(
            width: 20,
            height: 20,
            child: CircularProgressIndicator(strokeWidth: 2.2, color: fg),
          )
        : Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (icon != null) ...[
                Icon(icon, size: 18, color: enabled ? fg : GrowColors.ink3),
                const SizedBox(width: 8),
              ],
              Flexible(
                child: Text(
                  label,
                  overflow: TextOverflow.ellipsis,
                  style: gt(
                    15,
                    FontWeight.w600,
                    enabled || busy ? fg : GrowColors.ink3,
                  ),
                ),
              ),
            ],
          );
    return SizedBox(
      height: 48,
      width: double.infinity,
      child: secondary
          ? OutlinedButton(
              onPressed: enabled ? onPressed : null,
              style: OutlinedButton.styleFrom(
                side: const BorderSide(color: GrowColors.lineStrong),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
                backgroundColor: Colors.white,
              ),
              child: child,
            )
          : FilledButton(
              onPressed: enabled ? onPressed : null,
              style: FilledButton.styleFrom(
                backgroundColor: GrowColors.brand,
                disabledBackgroundColor: busy
                    ? GrowColors.brand
                    : GrowColors.subtle,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
              child: child,
            ),
    );
  }
}

/// A pushed screen's frame: back arrow, title (and a line under it), the body,
/// and an optional footer pinned above the keyboard.
class GrowScaffold extends StatelessWidget {
  const GrowScaffold({
    super.key,
    required this.title,
    this.subtitle,
    required this.body,
    this.footer,
    this.leading,
    this.actions,
  });

  final String title;
  final String? subtitle;
  final Widget body;
  final Widget? footer;
  final Widget? leading;
  final List<Widget>? actions;

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: GrowColors.canvas,
    appBar: AppBar(
      backgroundColor: Colors.white,
      surfaceTintColor: Colors.white,
      elevation: 0,
      scrolledUnderElevation: 0,
      titleSpacing: 0,
      leading: IconButton(
        tooltip: 'Back',
        icon: const Icon(Icons.arrow_back_rounded, color: GrowColors.ink),
        onPressed: () => Navigator.of(context).maybePop(),
      ),
      title: Row(
        children: [
          if (leading != null) ...[leading!, const SizedBox(width: 10)],
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: gt(
                    16,
                    FontWeight.w600,
                    GrowColors.ink,
                    height: 22 / 16,
                  ),
                ),
                if (subtitle != null)
                  Text(
                    subtitle!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: gt(
                      12,
                      FontWeight.w400,
                      GrowColors.ink3,
                      height: 16 / 12,
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
      actions: actions,
      bottom: const PreferredSize(
        preferredSize: Size.fromHeight(1),
        child: Divider(height: 1, thickness: 1, color: GrowColors.line),
      ),
    ),
    body: SafeArea(
      top: false,
      child: Column(
        children: [
          Expanded(child: body),
          if (footer != null)
            Container(
              decoration: const BoxDecoration(
                color: Colors.white,
                border: Border(top: BorderSide(color: GrowColors.line)),
              ),
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
              child: footer,
            ),
        ],
      ),
    ),
  );
}

/// A small line with an icon in a tint: the lock line, a note, a warning.
class GrowNote extends StatelessWidget {
  const GrowNote({
    super.key,
    required this.icon,
    required this.title,
    this.body,
    this.bg = GrowColors.brandSubtle,
    this.fg = GrowColors.brand,
  });

  final IconData icon;
  final String title;
  final String? body;
  final Color bg;
  final Color fg;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(
      color: bg,
      borderRadius: BorderRadius.circular(12),
    ),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 18, color: fg),
        const SizedBox(width: 10),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: gt(13, FontWeight.w600, GrowColors.ink, height: 18 / 13),
              ),
              if (body != null) ...[
                const SizedBox(height: 2),
                Text(
                  body!,
                  style: gt(
                    12,
                    FontWeight.w400,
                    GrowColors.ink2,
                    height: 17 / 12,
                  ),
                ),
              ],
            ],
          ),
        ),
      ],
    ),
  );
}

/// A centred message while a list loads, fails or is empty.
class GrowMessage extends StatelessWidget {
  const GrowMessage({super.key, required this.title, this.body, this.onRetry});
  final String title;
  final String? body;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(32),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            title,
            textAlign: TextAlign.center,
            style: gt(16, FontWeight.w600, GrowColors.ink, height: 22 / 16),
          ),
          if (body != null) ...[
            const SizedBox(height: 6),
            Text(
              body!,
              textAlign: TextAlign.center,
              style: gt(13, FontWeight.w400, GrowColors.ink2, height: 19 / 13),
            ),
          ],
          if (onRetry != null) ...[
            const SizedBox(height: 16),
            TextButton(
              onPressed: onRetry,
              child: Text(
                'Try again',
                style: gt(14, FontWeight.w600, GrowColors.brand),
              ),
            ),
          ],
        ],
      ),
    ),
  );
}

/// A section heading in small caps.
class GrowHeading extends StatelessWidget {
  const GrowHeading(this.text, {super.key, this.trailing});
  final String text;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 8),
    child: Row(
      children: [
        Expanded(
          child: Semantics(
            header: true,
            child: Text(
              text,
              style: gt(16, FontWeight.w600, GrowColors.ink, height: 22 / 16),
            ),
          ),
        ),
        ?trailing,
      ],
    ),
  );
}

/// A small pill: "Pending", "Given", "Named".
class GrowPill extends StatelessWidget {
  const GrowPill(
    this.text, {
    super.key,
    this.bg = GrowColors.subtle,
    this.fg = GrowColors.ink2,
    this.icon,
  });
  final String text;
  final Color bg;
  final Color fg;
  final IconData? icon;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
    decoration: BoxDecoration(
      color: bg,
      borderRadius: BorderRadius.circular(999),
    ),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (icon != null) ...[
          Icon(icon, size: 12, color: fg),
          const SizedBox(width: 4),
        ],
        Text(text, style: gt(11, FontWeight.w600, fg, height: 16 / 11)),
      ],
    ),
  );
}

/// The server's sentence, or a plain one, as a snack bar.
void growToast(BuildContext context, Object error) {
  final msg = error is GrowApiError
      ? error.message
      : 'Something went wrong. Try again.';
  ScaffoldMessenger.maybeOf(context)
    ?..hideCurrentSnackBar()
    ..showSnackBar(
      SnackBar(content: Text(msg), behavior: SnackBarBehavior.floating),
    );
}
