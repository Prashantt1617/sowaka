import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../services/api_config.dart';
import '../grow_sounds.dart';
import 'received_api.dart';

/// Grow › Received (design "Grow tab · wireframe v3", boards 2–4, 8, 26):
/// the overall feedback score for a month, a wheel to pick who the feedback
/// came from, that group's card, Suwi's summary, the month-by-month graph,
/// question by question, then each person's feedback.
///
/// Every number and word comes from GET /grow/received. Nothing about the
/// company (groups, shares, minimum replies) is assumed here.

const _brand = Color(0xFF0571A6);
const _brandSubtle = Color(0xFFE8F2F8);
const _ink = Color(0xFF16181D);
const _ink2 = Color(0xFF4A4E5A);
const _ink3 = Color(0xFF6B7080);
const _canvas = Color(0xFFF7F7F9);
const _line = Color(0xFFE2E3E8);
const _lineStrong = Color(0xFFCDD0D7);
const _subtle = Color(0xFFEFEFF2);
const _green = Color(0xFF15803D);
const _greenTint = Color(0xFFE8F7EE);
const _amber = Color(0xFFB45309);
const _amberTint = Color(0xFFFEF4E2);
const _clay = Color(0xFFA13A18);
const _orange = Color(0xFFE8913A);
const _font = 'Sora';
const _suwi = 'assets/icons/grow/suwi_octopus.webp';

TextStyle _t(double size, FontWeight weight, Color color, {double? height}) =>
    TextStyle(
      fontFamily: _font,
      fontSize: size,
      fontWeight: weight,
      color: color,
      height: height,
    );

/// Whose feedback this is: null for the person's own; the person's name in their manager's view.
class _Subject extends InheritedWidget {
  const _Subject({required this.name, required super.child});
  final String? name;
  static String? of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<_Subject>()?.name;
  @override
  bool updateShouldNotify(_Subject oldWidget) => oldWidget.name != name;
}

/// The person's first name in their manager's view; null for the person's own.
String? _subjectFirst(BuildContext context) {
  final name = _Subject.of(context);
  if (name == null || name.trim().isEmpty) return null;
  return name.trim().split(RegExp(r'\s+')).first;
}

/// "your" for the person's own view, "Riya’s" in their manager's.
String _whose(BuildContext context) {
  final first = _subjectFirst(context);
  return first == null ? 'your' : '$first’s';
}

/// A group's picture: the design's icon, or for a self-review the person's initials.
Widget _groupIcon(BuildContext context, ReceivedGroupKey key, double size) {
  if (key == ReceivedGroupKey.self) {
    final name = _Subject.of(context) ?? '';
    final initials = name
        .trim()
        .split(RegExp(r'\s+'))
        .where((w) => w.isNotEmpty)
        .take(2)
        .map((w) => w[0].toUpperCase())
        .join();
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: const BoxDecoration(
        color: Color(0xFFFDE7D9),
        shape: BoxShape.circle,
      ),
      child: Text(
        initials.isEmpty ? '·' : initials,
        style: _t(size * .38, FontWeight.w700, _clay),
      ),
    );
  }
  return Image.asset(key.icon, width: size, height: size, fit: BoxFit.contain);
}

const _months = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July', //
  'August', 'September', 'October', 'November', 'December',
];

/// 'December 2026' from '2026-12'.
String _monthLong(String period) {
  final parts = period.split('-');
  final m = int.tryParse(parts.length > 1 ? parts[1] : '') ?? 1;
  return '${_months[(m - 1).clamp(0, 11)]} ${parts.first}';
}

/// 'Dec 2026' from '2026-12'.
String _monthShort(String period) {
  final long = _monthLong(period);
  return '${long.substring(0, 3)} ${period.split('-').first}';
}

/// 'Dec' from '2026-12'.
String _monthName(String period) => _monthLong(period).substring(0, 3);

/// '31 Dec 2026' from '2026-12-31'.
String _day(String date) {
  final parts = date.split('-');
  if (parts.length != 3) return date;
  final m = int.tryParse(parts[1]) ?? 1;
  return '${int.tryParse(parts[2]) ?? parts[2]} ${_months[(m - 1).clamp(0, 11)].substring(0, 3)} ${parts[0]}';
}

String _score(double v) => v.toStringAsFixed(1);

String _firstName(String? name) =>
    (name ?? '').trim().split(RegExp(r'\s+')).first;

String _joinNames(List<String> names) => switch (names.length) {
  0 => '',
  1 => names.first,
  2 => '${names[0]} and ${names[1]}',
  _ => '${names.sublist(0, names.length - 1).join(', ')} and ${names.last}',
};

ImageProvider? _photo(String? url) {
  if (url == null || url.isEmpty) return null;
  if (url.startsWith('data:')) {
    final comma = url.indexOf(',');
    if (comma < 0) return null;
    try {
      return MemoryImage(base64Decode(url.substring(comma + 1)));
    } catch (_) {
      return null;
    }
  }
  // Faces come as `/media/...` paths on our API: the shared loader adds the host and caches them.
  return avatarImageProvider(url);
}

// ─── Loading the screen ──────────────────────────────────────────────────────

class ReceivedTab extends StatefulWidget {
  const ReceivedTab({super.key, required this.api, this.subjectName});

  final ReceivedApi api;

  /// Someone else's feedback, for their manager: the wording follows ("Riya’s team"). Null: the person's own.
  final String? subjectName;

  @override
  State<ReceivedTab> createState() => _ReceivedTabState();
}

class _ReceivedTabState extends State<ReceivedTab> {
  ReceivedData? _data;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final data = await widget.api.fetch();
      if (!mounted) return;
      setState(() {
        _data = data;
        _failed = false;
      });
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    final Widget body;
    if (data == null && _failed) {
      body = _StateList(
        onRefresh: _load,
        child: _StateCard(
          icon: Icons.wifi_off_rounded,
          title: 'Couldn’t load your feedback',
          text: 'Check your connection and try again.',
          action: (
            'Try again',
            () {
              setState(() => _failed = false);
              _load();
            },
          ),
        ),
      );
    } else if (data == null) {
      body = const _Skeleton();
    } else if (!data.enabled || !data.setUp) {
      body = _StateList(
        onRefresh: _load,
        child: const _StateCard(
          image: _suwi,
          title: 'Feedback isn’t set up yet',
          text:
              'Once your HR team sets up feedback for your company, what your manager and the people you work with say will show here.',
        ),
      );
    } else if (data.months.isEmpty || data.groups.isEmpty) {
      final closes = data.firstClosesOn;
      body = _StateList(
        onRefresh: _load,
        child: _StateCard(
          image: ReceivedGroupKey.team.icon,
          title: 'Your first feedback will show here',
          text: closes == null
              ? 'You’ll see what your manager and the people you work with think once your first feedback comes in.'
              : 'After the window closes on ${_day(closes)}, you’ll see what your manager and the people you work with think.',
        ),
      );
    } else {
      body = RefreshIndicator(
        color: _brand,
        onRefresh: _load,
        child: _ReceivedBody(data: data),
      );
    }
    return _Subject(
      name: widget.subjectName,
      child: ColoredBox(color: _canvas, child: body),
    );
  }
}

class _StateList extends StatelessWidget {
  const _StateList({required this.onRefresh, required this.child});

  final Future<void> Function() onRefresh;
  final Widget child;

  @override
  Widget build(BuildContext context) => RefreshIndicator(
    color: _brand,
    onRefresh: onRefresh,
    child: ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(16, 24, 16, 24),
      children: [child],
    ),
  );
}

class _StateCard extends StatelessWidget {
  const _StateCard({
    required this.title,
    required this.text,
    this.icon,
    this.image,
    this.action,
  });

  final String title;
  final String text;
  final IconData? icon;
  final String? image;
  final (String, VoidCallback)? action;

  @override
  Widget build(BuildContext context) => _Card(
    padding: const EdgeInsets.all(20),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (image != null)
          Image.asset(image!, width: 48, height: 48, fit: BoxFit.contain)
        else if (icon != null)
          Icon(icon, size: 32, color: _ink3),
        const SizedBox(height: 12),
        Text(title, style: _t(16, FontWeight.w600, _ink, height: 22 / 16)),
        const SizedBox(height: 4),
        Text(text, style: _t(14, FontWeight.w400, _ink2, height: 20 / 14)),
        if (action case (final label, final onTap)) ...[
          const SizedBox(height: 16),
          SizedBox(
            height: 40,
            child: OutlinedButton(
              onPressed: onTap,
              style: OutlinedButton.styleFrom(
                foregroundColor: _brand,
                side: const BorderSide(color: _brand),
                shape: const StadiumBorder(),
                padding: const EdgeInsets.symmetric(horizontal: 20),
              ),
              child: Text(label, style: _t(15, FontWeight.w600, _brand)),
            ),
          ),
        ],
      ],
    ),
  );
}

/// The shape of the real screen, never a spinner on a blank page.
class _Skeleton extends StatelessWidget {
  const _Skeleton();

  @override
  Widget build(BuildContext context) {
    Widget bar(double w, double h, {double r = 8}) => Container(
      width: w,
      height: h,
      decoration: BoxDecoration(
        color: _subtle,
        borderRadius: BorderRadius.circular(r),
      ),
    );
    return ListView(
      physics: const NeverScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(16, 20, 16, 16),
      children: [
        Center(child: bar(96, 32, r: 16)),
        const SizedBox(height: 16),
        Center(child: bar(110, 56)),
        const SizedBox(height: 10),
        Center(child: bar(160, 14)),
        const SizedBox(height: 28),
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceEvenly,
          children: [
            bar(42, 42, r: 21),
            bar(60, 60, r: 30),
            bar(42, 42, r: 21),
          ],
        ),
        const SizedBox(height: 28),
        bar(double.infinity, 72, r: 16),
        const SizedBox(height: 16),
        bar(double.infinity, 140, r: 16),
      ],
    );
  }
}

class _Card extends StatelessWidget {
  const _Card({
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.border,
    this.shadow,
  });

  final Widget child;
  final EdgeInsets padding;
  final BoxBorder? border;
  final List<BoxShadow>? shadow;

  @override
  Widget build(BuildContext context) => Container(
    width: double.infinity,
    padding: padding,
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(16),
      border: border ?? Border.all(color: _line),
      boxShadow: shadow,
    ),
    child: child,
  );
}

// ─── The screen ──────────────────────────────────────────────────────────────

class _ReceivedBody extends StatefulWidget {
  const _ReceivedBody({required this.data});

  final ReceivedData data;

  @override
  State<_ReceivedBody> createState() => _ReceivedBodyState();
}

class _ReceivedBodyState extends State<_ReceivedBody> {
  /// The month on show, an index into data.months (newest by default).
  late int _month = widget.data.months.length - 1;

  /// The wheel's position. It keeps counting past the last group so the wheel
  /// turns endlessly; the group is this modulo the number of groups.
  late int _sel = _firstReady();

  /// The team when it has something to show (as the design opens), else the
  /// first group that does.
  int _firstReady() {
    final month = widget.data.months.last;
    bool ready(ReceivedGroupInfo g) =>
        month.group(g.key)?.status == ReceivedStatus.ready;
    final team = widget.data.groups.indexWhere(
      (g) => g.key == ReceivedGroupKey.team && ready(g),
    );
    if (team >= 0) return team;
    final i = widget.data.groups.indexWhere(ready);
    return i < 0 ? 0 : i;
  }

  @override
  void didUpdateWidget(covariant _ReceivedBody old) {
    super.didUpdateWidget(old);
    if (_month >= widget.data.months.length) {
      _month = widget.data.months.length - 1;
    }
  }

  int get _n => widget.data.groups.length;
  ReceivedGroupInfo get _group => widget.data.groups[((_sel % _n) + _n) % _n];

  void _select(int sel) {
    if (_n < 3) sel = sel.clamp(0, _n - 1);
    if (sel == _sel) return;
    GrowSounds.tick();
    setState(() => _sel = sel);
  }

  Future<void> _pickMonth() async {
    final months = widget.data.months;
    final picked = await showModalBottomSheet<int>(
      context: context,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const _Grip(),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 8),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Text(
                  'Pick a month',
                  style: _t(18, FontWeight.w600, _ink),
                ),
              ),
            ),
            for (final i in List.generate(months.length, (i) => i).reversed)
              ListTile(
                selected: i == _month,
                selectedTileColor: _brandSubtle,
                title: Text(
                  _monthLong(months[i].period),
                  style: _t(14, FontWeight.w400, _ink),
                ),
                trailing: Text(
                  months[i].overall == null ? '—' : _score(months[i].overall!),
                  style: _t(14, FontWeight.w400, _ink3),
                ),
                onTap: () => Navigator.of(context).pop(i),
              ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
    if (picked != null && mounted) setState(() => _month = picked);
  }

  void _openAddsUp() {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (_) => _AddsUpSheet(
        data: widget.data,
        month: widget.data.months[_month],
        subjectFirst: _subjectFirst(context),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final data = widget.data;
    final month = data.months[_month];
    final info = _group;
    final current = month.group(info.key);
    final previous = _month > 0
        ? data.months[_month - 1].group(info.key)
        : null;
    final ready = current?.status == ReceivedStatus.ready;

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.only(bottom: 24),
      children: [
        _Hero(
          month: month,
          groups: data.groups,
          onPickMonth: _pickMonth,
          onAddsUp: _openAddsUp,
        ),
        _Wheel(groups: data.groups, month: month, sel: _sel, onSelect: _select),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _SourceCard(
                info: info,
                month: current,
                previousScore: previous?.status == ReceivedStatus.ready
                    ? previous?.score
                    : null,
                previousPeriod: _month > 0
                    ? data.months[_month - 1].period
                    : null,
              ),
              if (ready && current!.hasSummary) ...[
                const SizedBox(height: 16),
                _SuwiCard(group: current),
              ],
              if (ready) ...[
                const SizedBox(height: 16),
                _MonthGraph(
                  months: data.months,
                  groupKey: info.key,
                  selected: _month,
                  onPick: (i) => setState(() => _month = i),
                  onOpenPicker: _pickMonth,
                ),
              ],
              // Anonymous groups (team, collaborators) send no single replies,
              // only averages and Suwi's summaries: count the replies, not people.
              if (ready &&
                  current!.replies > 1 &&
                  current.questions.isNotEmpty) ...[
                const _SectionHead(
                  title: 'Question by question',
                  sub: 'What everyone said about each one, summed up by Suwi',
                ),
                SizedBox(
                  height: 248,
                  child: ListView.separated(
                    scrollDirection: Axis.horizontal,
                    clipBehavior: Clip.none,
                    itemCount: current.questions.length,
                    separatorBuilder: (_, _) => const SizedBox(width: 10),
                    itemBuilder: (_, i) =>
                        _QuestionCard(question: current.questions[i]),
                  ),
                ),
              ],
              if (ready && current!.people.isNotEmpty) ...[
                _SectionHead(
                  title: info.key == ReceivedGroupKey.manager
                      ? '${_firstName(current.people.first.name)}’s review'
                      : 'Each person’s feedback',
                  trailing: current.people.length > 1
                      ? '${current.people.length} people'
                      : null,
                ),
                _PeopleCards(group: current, period: month.period),
              ],
            ],
          ),
        ),
      ],
    );
  }
}

class _SectionHead extends StatelessWidget {
  const _SectionHead({required this.title, this.sub, this.trailing});

  final String title;
  final String? sub;
  final String? trailing;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 20, bottom: 6),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Expanded(
              child: Semantics(
                header: true,
                child: Text(title, style: _t(12, FontWeight.w600, _ink3)),
              ),
            ),
            if (trailing != null)
              Text(trailing!, style: _t(11, FontWeight.w400, _ink3)),
          ],
        ),
        if (sub != null) ...[
          const SizedBox(height: 2),
          Text(sub!, style: _t(11, FontWeight.w400, _ink3)),
        ],
      ],
    ),
  );
}

class _Grip extends StatelessWidget {
  const _Grip();

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 10, bottom: 4),
    child: Container(
      width: 36,
      height: 4,
      decoration: BoxDecoration(
        color: _lineStrong,
        borderRadius: BorderRadius.circular(2),
      ),
    ),
  );
}

class _MonthPill extends StatelessWidget {
  const _MonthPill({
    required this.label,
    required this.semantic,
    required this.onTap,
  });

  final String label;
  final String semantic;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: semantic,
    excludeSemantics: true,
    child: Material(
      color: Colors.white,
      shape: const StadiumBorder(side: BorderSide(color: _lineStrong)),
      child: InkWell(
        customBorder: const StadiumBorder(),
        onTap: onTap,
        child: Container(
          height: 32,
          padding: const EdgeInsets.symmetric(horizontal: 12),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(label, style: _t(12, FontWeight.w600, _ink)),
              const SizedBox(width: 4),
              const Icon(
                Icons.keyboard_arrow_down_rounded,
                size: 16,
                color: _ink,
              ),
            ],
          ),
        ),
      ),
    ),
  );
}

// ─── Top: the overall score ──────────────────────────────────────────────────

class _Hero extends StatelessWidget {
  const _Hero({
    required this.month,
    required this.groups,
    required this.onPickMonth,
    required this.onAddsUp,
  });

  final ReceivedMonth month;
  final List<ReceivedGroupInfo> groups;
  final VoidCallback onPickMonth;
  final VoidCallback onAddsUp;

  @override
  Widget build(BuildContext context) {
    final overall = month.overall;
    // Only the groups that counted this month, in wheel order.
    final counted = [
      for (final g in groups)
        if (month.shares.any((s) => s.key == g.key)) g.key,
    ];
    final names = [
      for (final k in counted)
        switch (k) {
          ReceivedGroupKey.manager =>
            _subjectFirst(context) == null ? 'Your manager' : 'Your reviews',
          ReceivedGroupKey.team => 'team',
          ReceivedGroupKey.stakeholders => 'stakeholders',
          ReceivedGroupKey.collaborators => 'collaborators',
          ReceivedGroupKey.self => 'self-review',
        },
    ];
    if (names.isNotEmpty && !names.first.startsWith('Your')) {
      names[0] = names[0][0].toUpperCase() + names[0].substring(1);
    }
    final blend = names.length > 1
        ? '${_joinNames(names)}, blended. '
        : names.length == 1
        ? 'From ${names.first.toLowerCase()} alone this month. '
        : 'Not enough feedback this month for an overall score. ';

    return Semantics(
      container: true,
      label: overall == null
          ? 'No overall feedback score for ${_monthLong(month.period)}'
          : 'Overall feedback score ${_score(overall)} out of 5, ${_monthLong(month.period)}',
      child: Stack(
        alignment: Alignment.topCenter,
        children: [
          Positioned(
            top: 6,
            child: IgnorePointer(
              child: Container(
                width: 240,
                height: 140,
                decoration: BoxDecoration(
                  borderRadius: const BorderRadius.all(
                    Radius.elliptical(120, 70),
                  ),
                  gradient: RadialGradient(
                    colors: [
                      _brand.withValues(alpha: .14),
                      _brand.withValues(alpha: 0),
                    ],
                  ),
                ),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 14, 20, 0),
            child: Column(
              children: [
                _MonthPill(
                  label: _monthShort(month.period),
                  semantic: 'Month: ${_monthLong(month.period)}. Change',
                  onTap: onPickMonth,
                ),
                const SizedBox(height: 12),
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.baseline,
                  textBaseline: TextBaseline.alphabetic,
                  children: [
                    Text(
                      overall == null ? '—' : _score(overall),
                      style: _t(
                        56,
                        FontWeight.w700,
                        _ink,
                        height: 64 / 56,
                      ).copyWith(letterSpacing: -2.5),
                    ),
                    const SizedBox(width: 4),
                    Text('/5', style: _t(18, FontWeight.w400, _ink3)),
                  ],
                ),
                Text(
                  _subjectFirst(context) == null
                      ? 'Overall feedback score'
                      : '${_subjectFirst(context)}’s overall feedback score',
                  style: _t(14, FontWeight.w600, _ink2, height: 20 / 14),
                ),
                const SizedBox(height: 8),
                ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 320),
                  child: Text.rich(
                    TextSpan(
                      children: [
                        TextSpan(text: blend),
                        if (month.shares.isNotEmpty)
                          WidgetSpan(
                            alignment: PlaceholderAlignment.baseline,
                            baseline: TextBaseline.alphabetic,
                            child: Semantics(
                              button: true,
                              child: GestureDetector(
                                onTap: onAddsUp,
                                child: Text(
                                  'See how it adds up',
                                  style: _t(12, FontWeight.w600, _brand)
                                      .copyWith(
                                        decoration: TextDecoration.underline,
                                        decorationColor: _brand,
                                      ),
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                    textAlign: TextAlign.center,
                    style: _t(12, FontWeight.w400, _ink2, height: 16 / 12),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

// ─── The wheel: who it came from ─────────────────────────────────────────────

String _countLabel(ReceivedGroupInfo info, ReceivedGroupMonth? m) {
  if (m == null || m.status == ReceivedStatus.none) return 'No feedback yet';
  if (info.key == ReceivedGroupKey.manager) return 'Monthly review';
  if (m.status == ReceivedStatus.waiting) {
    return '${m.replies} of ${m.needed} · not yet';
  }
  return m.replies == 1 ? '1 reply' : '${m.replies} replies';
}

class _Wheel extends StatefulWidget {
  const _Wheel({
    required this.groups,
    required this.month,
    required this.sel,
    required this.onSelect,
  });

  final List<ReceivedGroupInfo> groups;
  final ReceivedMonth month;
  final int sel;
  final ValueChanged<int> onSelect;

  @override
  State<_Wheel> createState() => _WheelState();
}

class _WheelState extends State<_Wheel> {
  double _drag = 0;

  static const _step = 30.0; // degrees between faces
  static const _radius = 288.0;
  static const _top = 30.0; // where the big circle starts
  static const _height = 146.0;

  @override
  Widget build(BuildContext context) {
    final n = widget.groups.length;
    final loops = n >= 3;
    return Semantics(
      label: 'Pick who the feedback came from',
      container: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onHorizontalDragStart: (_) => _drag = 0,
        onHorizontalDragUpdate: (d) => _drag += d.delta.dx,
        onHorizontalDragEnd: (_) {
          if (_drag.abs() > 30) {
            widget.onSelect(widget.sel + (_drag < 0 ? 1 : -1));
          }
          _drag = 0;
        },
        // The dial is far bigger than the strip it shows through.
        child: ClipRect(
          child: SizedBox(
            height: _height,
            child: TweenAnimationBuilder<double>(
              tween: Tween(end: widget.sel.toDouble()),
              duration: const Duration(milliseconds: 450),
              curve: const Cubic(.2, .85, .22, 1),
              builder: (context, rot, _) => LayoutBuilder(
                builder: (context, box) {
                  final cx = box.maxWidth / 2;
                  const cy = _top + 300;
                  final faces = <Widget>[];
                  final from = loops ? widget.sel - 4 : 0;
                  final to = loops ? widget.sel + 4 : n - 1;
                  // Far faces first, so the chosen one is drawn on top.
                  final order = [
                    for (var i = from; i <= to; i++) i,
                  ]..sort((a, b) => (b - rot).abs().compareTo((a - rot).abs()));
                  for (final i in order) {
                    final info = widget.groups[((i % n) + n) % n];
                    final m = widget.month.group(info.key);
                    final on = i == widget.sel;
                    final a = (i - rot) * _step * math.pi / 180;
                    if (a.abs() > math.pi / 2) continue;
                    final size = on ? 60.0 : 42.0;
                    final x = cx + _radius * math.sin(a);
                    final y = cy - _radius * math.cos(a);
                    // Below the wheel's box: neither drawn nor tappable.
                    if (y - size / 2 > _height) continue;
                    final waiting = m?.status != ReceivedStatus.ready;
                    faces.add(
                      Positioned(
                        left: x - _Face.width / 2,
                        top: y - size / 2,
                        child: _Face(
                          info: info,
                          count: _countLabel(info, m),
                          on: on,
                          size: size,
                          opacity: waiting && !on ? .6 : (on ? 1 : .85),
                          score: m?.status == ReceivedStatus.ready
                              ? m?.score
                              : null,
                          focusable: (i - widget.sel).abs() <= 2,
                          onTap: () => widget.onSelect(i),
                        ),
                      ),
                    );
                  }
                  return Stack(
                    clipBehavior: Clip.hardEdge,
                    children: [
                      Positioned.fill(
                        child: CustomPaint(
                          painter: _DialPainter(cy: cy, rotation: rot * _step),
                        ),
                      ),
                      ...faces,
                      Positioned(
                        left: 0,
                        right: 0,
                        bottom: 0,
                        height: 12,
                        child: IgnorePointer(
                          child: DecoratedBox(
                            decoration: BoxDecoration(
                              gradient: LinearGradient(
                                begin: Alignment.topCenter,
                                end: Alignment.bottomCenter,
                                colors: [
                                  Colors.white.withValues(alpha: 0),
                                  _canvas,
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  );
                },
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _Face extends StatelessWidget {
  const _Face({
    required this.info,
    required this.count,
    required this.on,
    required this.size,
    required this.opacity,
    required this.score,
    required this.focusable,
    required this.onTap,
  });

  final ReceivedGroupInfo info;
  final String count;
  final bool on;
  final double size;
  final double opacity;
  final double? score;
  final bool focusable;
  final VoidCallback onTap;

  /// Wide enough for "Collaborators" under the face.
  static const width = 96.0;

  @override
  Widget build(BuildContext context) {
    final label =
        '${info.key.title}, $count'
        '${score == null ? '' : ', ${_score(score!)} out of 5'}'
        '${on ? ', selected' : ''}';
    return Semantics(
      button: true,
      selected: on,
      label: label,
      excludeSemantics: true,
      child: ExcludeFocus(
        excluding: !focusable,
        child: Opacity(
          opacity: opacity,
          // One tap target for the face and its words under it.
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: onTap,
            child: SizedBox(
              width: _Face.width,
              height: size + 36,
              child: Stack(
                clipBehavior: Clip.none,
                alignment: Alignment.topCenter,
                children: [
                  AnimatedContainer(
                    duration: const Duration(milliseconds: 300),
                    width: size,
                    height: size,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: on ? _brandSubtle : Colors.white,
                      border: Border.all(
                        color: on ? _brand : Colors.white,
                        width: on ? 3 : 1.5,
                      ),
                      boxShadow: on
                          ? [
                              BoxShadow(
                                color: _brand.withValues(alpha: .15),
                                spreadRadius: 4,
                              ),
                              BoxShadow(
                                color: _brand.withValues(alpha: .25),
                                blurRadius: 14,
                                offset: const Offset(0, 6),
                              ),
                            ]
                          : [
                              BoxShadow(
                                color: const Color(
                                  0xFF10283C,
                                ).withValues(alpha: .10),
                                blurRadius: 6,
                                offset: const Offset(0, 2),
                              ),
                            ],
                    ),
                    alignment: Alignment.center,
                    child: info.key == ReceivedGroupKey.self
                        ? _groupIcon(context, info.key, size * .8)
                        : _groupIcon(context, info.key, size * .6),
                  ),
                  Positioned(
                    top: size + 5,
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          info.key.short,
                          style: _t(
                            on ? 13 : 11,
                            FontWeight.w700,
                            on ? _brand : _ink2,
                            height: on ? 16 / 13 : 14 / 11,
                          ),
                        ),
                        Text(
                          count,
                          style: _t(
                            10,
                            FontWeight.w500,
                            (on ? _brand : _ink2).withValues(alpha: .85),
                            height: 12 / 10,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The big soft dial the faces sit on, with tick marks that turn with it.
class _DialPainter extends CustomPainter {
  _DialPainter({required this.cy, required this.rotation});

  final double cy;
  final double rotation;

  @override
  void paint(Canvas canvas, Size size) {
    final c = Offset(size.width / 2, cy);
    canvas.drawCircle(c, 300, Paint()..color = const Color(0xFFEEF6FB));
    canvas.drawCircle(c, 290, Paint()..color = const Color(0xFFD9EBF5));
    canvas.drawCircle(c, 280, Paint()..color = const Color(0xFFEEF6FB));
    canvas.drawCircle(c, 240, Paint()..color = Colors.white);
    final tick = Paint()
      ..color = _brand.withValues(alpha: .22)
      ..strokeWidth = 1.2;
    for (var deg = -64.0; deg <= 64; deg += 4) {
      final a = (deg - rotation % 4) * math.pi / 180;
      final dir = Offset(math.sin(a), -math.cos(a));
      canvas.drawLine(c + dir * 273, c + dir * 281, tick);
    }
  }

  @override
  bool shouldRepaint(covariant _DialPainter old) =>
      old.rotation != rotation || old.cy != cy;
}

// ─── The chosen group ────────────────────────────────────────────────────────

class _SourceCard extends StatelessWidget {
  const _SourceCard({
    required this.info,
    required this.month,
    required this.previousScore,
    required this.previousPeriod,
  });

  final ReceivedGroupInfo info;
  final ReceivedGroupMonth? month;
  final double? previousScore;
  final String? previousPeriod;

  @override
  Widget build(BuildContext context) {
    final m = month;
    final ready = m?.status == ReceivedStatus.ready;
    final managerName = info.key == ReceivedGroupKey.manager
        ? _firstName(m?.people.firstOrNull?.name)
        : '';
    final subject = _subjectFirst(context);
    final from = switch (info.key) {
      ReceivedGroupKey.manager =>
        subject != null
            ? 'From your monthly review'
            : managerName.isEmpty
            ? 'From your manager'
            : 'From your manager, $managerName',
      ReceivedGroupKey.team =>
        subject == null ? 'From your team' : 'From $subject’s team',
      ReceivedGroupKey.self => '${subject ?? 'Their'}’s self-review',
      ReceivedGroupKey.stakeholders => 'From stakeholders',
      ReceivedGroupKey.collaborators => 'From collaborators',
    };
    final privacy = info.named ? 'named' : 'names hidden';
    final meta = info.key == ReceivedGroupKey.manager
        ? 'Monthly review · named'
        : m == null || m.status == ReceivedStatus.none
        ? 'Nothing this month · $privacy'
        : m.status == ReceivedStatus.waiting
        ? '${m.replies} of ${m.needed} replied · $privacy'
        : m.asked != null
        ? '${m.replies} of ${m.asked} replied · $privacy'
        : '${m.replies} replied · $privacy';

    final delta = ready && previousScore != null
        ? ((m!.score! - previousScore!) * 10).round() / 10
        : null;
    // Sora has no arrows, so the direction is an icon beside the number.
    final deltaText = delta?.abs().toStringAsFixed(1);
    final deltaIcon = delta == null || delta == 0
        ? Icons.drag_handle_rounded
        : delta > 0
        ? Icons.arrow_upward_rounded
        : Icons.arrow_downward_rounded;
    final deltaColor = delta == null || delta == 0
        ? _brand
        : delta > 0
        ? _green
        : _amber;

    return Semantics(
      container: true,
      label:
          '$from. $meta'
          '${ready ? '. ${_score(m!.score!)} out of 5' : ''}'
          '${delta == null ? '' : '. ${delta >= 0 ? 'Up' : 'Down'} ${delta.abs().toStringAsFixed(1)} since ${_monthLong(previousPeriod!)}'}',
      child: _Card(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
        border: Border.all(color: _brand, width: 1.5),
        shadow: [
          BoxShadow(
            color: _brand.withValues(alpha: .10),
            blurRadius: 16,
            offset: const Offset(0, 4),
          ),
        ],
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                _groupIcon(context, info.key, 36),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        from,
                        style: _t(14, FontWeight.w600, _ink, height: 20 / 14),
                      ),
                      Text(
                        meta,
                        style: _t(11, FontWeight.w400, _ink3, height: 16 / 11),
                      ),
                    ],
                  ),
                ),
                if (ready)
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.baseline,
                    textBaseline: TextBaseline.alphabetic,
                    children: [
                      Text(
                        _score(m!.score!),
                        style: _t(
                          28,
                          FontWeight.w700,
                          _ink,
                          height: 32 / 28,
                        ).copyWith(letterSpacing: -1),
                      ),
                      const SizedBox(width: 2),
                      Text('/5', style: _t(12, FontWeight.w400, _ink3)),
                      if (deltaText != null) ...[
                        const SizedBox(width: 6),
                        Icon(deltaIcon, size: 12, color: deltaColor),
                        const SizedBox(width: 1),
                        Text(
                          deltaText,
                          style: _t(11, FontWeight.w600, deltaColor),
                        ),
                      ],
                    ],
                  ),
              ],
            ),
            if (m?.status == ReceivedStatus.waiting) ...[
              const SizedBox(height: 10),
              SizedBox(
                width: 140,
                child: Row(
                  children: [
                    for (var i = 0; i < m!.needed; i++) ...[
                      if (i > 0) const SizedBox(width: 6),
                      Expanded(
                        child: Container(
                          height: 8,
                          decoration: BoxDecoration(
                            color: i < m.replies ? _brand : _subtle,
                            borderRadius: BorderRadius.circular(8),
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 10),
              Text(
                'Their feedback shows once ${m.needed} people reply, so no one stands out. It isn’t part of ${_whose(context)} overall yet.',
                style: _t(12, FontWeight.w400, _ink2, height: 16 / 12),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _SuwiCard extends StatelessWidget {
  const _SuwiCard({required this.group});

  final ReceivedGroupMonth group;

  @override
  Widget build(BuildContext context) {
    final subject = _subjectFirst(context);
    final sub = switch (group.key) {
      ReceivedGroupKey.manager when subject != null =>
        'From your monthly review',
      ReceivedGroupKey.manager =>
        'From ${_firstName(group.people.firstOrNull?.name).isEmpty ? 'your manager' : _firstName(group.people.first.name)}’s monthly review',
      ReceivedGroupKey.team =>
        'From ${group.replies} people in ${_whose(context)} team',
      ReceivedGroupKey.self => 'From ${subject ?? 'their'}’s self-review',
      _ => 'From ${group.replies} ${group.key.people}',
    };
    final isSelf = group.key == ReceivedGroupKey.self;
    Widget item(String text, IconData icon, Color bg, Color fg) => Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 18,
            height: 18,
            margin: const EdgeInsets.only(top: 1),
            decoration: BoxDecoration(color: bg, shape: BoxShape.circle),
            child: Icon(icon, size: 11, color: fg),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text,
              style: _t(14, FontWeight.w400, _ink, height: 20 / 14),
            ),
          ),
        ],
      ),
    );
    Widget head(String text, Color color) => Text(
      text.toUpperCase(),
      style: _t(
        11,
        FontWeight.w600,
        color,
        height: 16 / 11,
      ).copyWith(letterSpacing: .4),
    );

    return Semantics(
      container: true,
      label: 'Suwi’s summary',
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(16),
          gradient: const LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [Color(0xFFFFF7F2), Color(0xFFFFECE2)],
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Image.asset(_suwi, width: 36, height: 36, fit: BoxFit.contain),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Suwi’s summary',
                        style: _t(14, FontWeight.w600, _clay, height: 20 / 14),
                      ),
                      Text(
                        sub,
                        style: _t(11, FontWeight.w400, _ink2, height: 16 / 11),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            if (group.strengths.isNotEmpty) ...[
              const SizedBox(height: 12),
              head(
                isSelf
                    ? 'What ${subject ?? 'they'} rates highest'
                    : 'What they value in ${subject ?? 'you'}',
                _green,
              ),
              for (final s in group.strengths)
                item(s, Icons.check_rounded, _greenTint, _green),
            ],
            if (group.strengths.isNotEmpty && group.grow.isNotEmpty) ...[
              const SizedBox(height: 12),
              Container(height: 1, color: _clay.withValues(alpha: .12)),
            ],
            if (group.grow.isNotEmpty) ...[
              const SizedBox(height: 12),
              head(
                isSelf
                    ? 'Where ${subject ?? 'they'} wants to grow'
                    : 'Where ${subject ?? 'you'} could grow',
                _clay,
              ),
              for (final s in group.grow)
                item(s, Icons.north_east_rounded, _amberTint, _clay),
            ],
          ],
        ),
      ),
    );
  }
}

// ─── Month by month ──────────────────────────────────────────────────────────

class _MonthGraph extends StatelessWidget {
  const _MonthGraph({
    required this.months,
    required this.groupKey,
    required this.selected,
    required this.onPick,
    required this.onOpenPicker,
  });

  final List<ReceivedMonth> months;
  final ReceivedGroupKey groupKey;
  final int selected;
  final ValueChanged<int> onPick;
  final VoidCallback onOpenPicker;

  @override
  Widget build(BuildContext context) {
    // This group's score each month; null where it had nothing to show.
    final values = [
      for (final m in months)
        switch (m.group(groupKey)) {
          final g? when g.status == ReceivedStatus.ready => g.score,
          _ => null,
        },
    ];
    final known = values.whereType<double>().toList();
    final lo = known.reduce(math.min) - .25;
    final hi = known.reduce(math.max) + .1;
    double yOf(double v) => hi == lo ? 32 : 64 - (v - lo) / (hi - lo) * 64;

    return _Card(
      padding: const EdgeInsets.fromLTRB(12, 12, 12, 10),
      child: Column(
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  'Month by month',
                  style: _t(12, FontWeight.w600, _ink3),
                ),
              ),
              _MonthPill(
                label: _monthShort(months[selected].period),
                semantic:
                    'Month: ${_monthLong(months[selected].period)}. Change',
                onTap: onOpenPicker,
              ),
            ],
          ),
          const SizedBox(height: 6),
          SizedBox(
            height: 132,
            child: LayoutBuilder(
              builder: (context, box) {
                final colW = box.maxWidth / months.length;
                return Stack(
                  clipBehavior: Clip.none,
                  children: [
                    Positioned.fill(
                      child: CustomPaint(
                        painter: _GraphPainter(values: values, yOf: yOf),
                      ),
                    ),
                    Row(
                      children: [
                        for (var i = 0; i < months.length; i++)
                          SizedBox(
                            width: colW,
                            child: _GraphColumn(
                              label: _monthName(months[i].period),
                              value: values[i],
                              top: values[i] == null
                                  ? null
                                  : yOf(values[i]!) + 28,
                              on: i == selected,
                              aria: values[i] == null
                                  ? '${_monthLong(months[i].period)}, no feedback'
                                  : '${_monthLong(months[i].period)}, ${_score(values[i]!)} out of 5',
                              onTap: () => onPick(i),
                            ),
                          ),
                      ],
                    ),
                  ],
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

class _GraphColumn extends StatelessWidget {
  const _GraphColumn({
    required this.label,
    required this.value,
    required this.top,
    required this.on,
    required this.aria,
    required this.onTap,
  });

  final String label;
  final double? value;
  final double? top;
  final bool on;
  final String aria;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final size = on ? 16.0 : 8.0;
    return Semantics(
      button: true,
      selected: on,
      label: aria,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Stack(
          clipBehavior: Clip.none,
          alignment: Alignment.topCenter,
          children: [
            if (top != null && on)
              Positioned(
                top: top! - 34,
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 2,
                  ),
                  decoration: BoxDecoration(
                    color: _brand,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    _score(value!),
                    style: _t(12, FontWeight.w700, Colors.white),
                  ),
                ),
              ),
            if (top != null)
              Positioned(
                top: top! - size / 2,
                child: Container(
                  width: size,
                  height: size,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: on ? _brand : Colors.white,
                    border: Border.all(
                      color: on ? Colors.white : _brand,
                      width: on ? 4 : 2,
                    ),
                    boxShadow: on
                        ? [
                            const BoxShadow(color: _brand, spreadRadius: 1.5),
                            BoxShadow(
                              color: _brand.withValues(alpha: .3),
                              blurRadius: 10,
                              offset: const Offset(0, 4),
                            ),
                          ]
                        : null,
                  ),
                ),
              ),
            Align(
              alignment: Alignment.bottomCenter,
              child: Padding(
                padding: const EdgeInsets.only(bottom: 2),
                child: Text(
                  label,
                  style: _t(
                    11,
                    on ? FontWeight.w700 : FontWeight.w400,
                    on ? _brand : (value == null ? _lineStrong : _ink3),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _GraphPainter extends CustomPainter {
  _GraphPainter({required this.values, required this.yOf});

  final List<double?> values;
  final double Function(double) yOf;

  @override
  void paint(Canvas canvas, Size size) {
    final colW = size.width / values.length;
    final pts = [
      for (var i = 0; i < values.length; i++)
        if (values[i] != null) Offset(colW * (i + .5), yOf(values[i]!) + 28),
    ];
    if (pts.isEmpty) return;
    final line = Path()..moveTo(pts.first.dx, pts.first.dy);
    for (final p in pts.skip(1)) {
      line.lineTo(p.dx, p.dy);
    }
    const floor = 28 + 64.0;
    final area = Path.from(line)
      ..lineTo(pts.last.dx, floor)
      ..lineTo(pts.first.dx, floor)
      ..close();
    canvas.drawPath(
      area,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [_brand.withValues(alpha: .18), _brand.withValues(alpha: 0)],
        ).createShader(Rect.fromLTRB(0, 0, size.width, floor)),
    );
    canvas.drawPath(
      line,
      Paint()
        ..color = _brand
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..strokeJoin = StrokeJoin.round,
    );
  }

  @override
  bool shouldRepaint(covariant _GraphPainter old) => old.values != values;
}

// ─── Question by question ────────────────────────────────────────────────────

class _QuestionCard extends StatelessWidget {
  const _QuestionCard({required this.question});

  final ReceivedQuestion question;

  @override
  Widget build(BuildContext context) {
    final (word, bg, fg, bar) = switch (question.tag) {
      QuestionTag.strength => ('A real strength', _greenTint, _green, _green),
      QuestionTag.grow => ('Room to grow', _amberTint, _amber, _orange),
      QuestionTag.well => ('Going well', _brandSubtle, _brand, _brand),
    };
    final from = question.fromComments == 1
        ? 'From 1 comment'
        : 'From ${question.fromComments} comments';
    return Semantics(
      container: true,
      label: '${question.text}, $word, ${_score(question.score)} out of 5',
      child: Container(
        width: 280,
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: _line),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              question.text,
              style: _t(14, FontWeight.w600, _ink, height: 20 / 14),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 2,
                  ),
                  decoration: BoxDecoration(
                    color: bg,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(word, style: _t(11, FontWeight.w600, fg)),
                ),
                const Spacer(),
                Text(
                  _score(question.score),
                  style: _t(12, FontWeight.w600, _ink2),
                ),
              ],
            ),
            const SizedBox(height: 8),
            ClipRRect(
              borderRadius: BorderRadius.circular(4),
              child: SizedBox(
                height: 4,
                child: Stack(
                  children: [
                    Container(color: _subtle),
                    FractionallySizedBox(
                      widthFactor: (question.score / 5).clamp(0, 1),
                      child: Container(color: bar),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 10),
            Expanded(
              child: question.summary == null
                  ? Container(
                      width: double.infinity,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 10,
                      ),
                      decoration: BoxDecoration(
                        color: _subtle,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Text(
                        'No comments on this one yet',
                        style: _t(11, FontWeight.w400, _ink3),
                      ),
                    )
                  : Container(
                      width: double.infinity,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 10,
                      ),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(12),
                        gradient: const LinearGradient(
                          colors: [Color(0xFFFFF7F2), Color(0xFFFFEFE6)],
                        ),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Padding(
                            padding: const EdgeInsets.only(top: 1),
                            child: Image.asset(
                              _suwi,
                              width: 20,
                              height: 20,
                              fit: BoxFit.contain,
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Flexible(
                                  child: Text(
                                    question.summary!,
                                    style: _t(
                                      12,
                                      FontWeight.w400,
                                      _ink,
                                      height: 16 / 12,
                                    ),
                                    maxLines: 6,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                const SizedBox(height: 3),
                                Text(
                                  'Suwi’s summary · $from',
                                  style: _t(11, FontWeight.w400, _ink3),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

// ─── Each person's feedback ──────────────────────────────────────────────────

const _avatarTints = [
  (Color(0xFFE6F2F8), Color(0xFF0571A6)),
  (Color(0xFFFDEEE6), Color(0xFFA13A18)),
  (Color(0xFFEAF6EE), Color(0xFF16794A)),
  (Color(0xFFF1ECFB), Color(0xFF6B46C1)),
];

class _PeopleCards extends StatelessWidget {
  const _PeopleCards({required this.group, required this.period});

  final ReceivedGroupMonth group;
  final String period;

  @override
  Widget build(BuildContext context) {
    final single = group.people.length == 1;
    if (single) {
      return _PersonCard(
        person: group.people.first,
        groupKey: group.key,
        period: period,
        tint: 0,
      );
    }
    // Cards as tall as the tallest, scrolled sideways.
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      clipBehavior: Clip.none,
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (var i = 0; i < group.people.length; i++) ...[
              if (i > 0) const SizedBox(width: 10),
              SizedBox(
                width: 280,
                child: _PersonCard(
                  person: group.people[i],
                  groupKey: group.key,
                  period: period,
                  tint: i,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _PersonCard extends StatelessWidget {
  const _PersonCard({
    required this.person,
    required this.groupKey,
    required this.period,
    required this.tint,
  });

  final ReceivedPerson person;
  final ReceivedGroupKey groupKey;
  final String period;
  final int tint;

  @override
  Widget build(BuildContext context) {
    final who = person.anonymous ? 'Anonymous' : (person.name ?? 'A colleague');
    final sub = person.anonymous
        ? '${person.index} of ${person.of} reviews'
        : groupKey == ReceivedGroupKey.manager
        ? '${_subjectFirst(context) == null ? 'Your manager' : 'Your review'} · ${_monthName(period)}'
        : groupKey == ReceivedGroupKey.self
        ? 'Self-review · ${_monthName(period)}'
        : person.role ?? '';
    final comments = person.answers.where((a) => a.comment != null).length;
    final (bg, fg) = _avatarTints[tint % _avatarTints.length];
    final photo = _photo(person.photoUrl);

    return Semantics(
      container: true,
      label:
          '$who, $sub, ${comments == 0
              ? 'rated only'
              : comments == 1
              ? '1 comment'
              : '$comments comments'}',
      child: Container(
        padding: const EdgeInsets.fromLTRB(14, 14, 14, 4),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: _line),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                if (person.anonymous)
                  Container(
                    width: 40,
                    height: 40,
                    decoration: const BoxDecoration(
                      color: _subtle,
                      shape: BoxShape.circle,
                    ),
                    alignment: Alignment.bottomCenter,
                    child: const Icon(
                      Icons.person_rounded,
                      size: 32,
                      color: _ink3,
                    ),
                  )
                else
                  CircleAvatar(
                    radius: 20,
                    backgroundColor: bg,
                    foregroundImage: photo,
                    child: Text(
                      person.initials ?? '',
                      style: _t(14, FontWeight.w700, fg),
                    ),
                  ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        who,
                        style: _t(14, FontWeight.w600, _ink, height: 20 / 14),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      if (sub.isNotEmpty)
                        Text(
                          sub,
                          style: _t(
                            11,
                            FontWeight.w400,
                            _ink3,
                            height: 16 / 11,
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            for (var i = 0; i < person.answers.length; i++)
              _AnswerRow(answer: person.answers[i], first: i == 0),
          ],
        ),
      ),
    );
  }
}

class _AnswerRow extends StatelessWidget {
  const _AnswerRow({required this.answer, required this.first});

  final ReceivedAnswer answer;
  final bool first;

  @override
  Widget build(BuildContext context) {
    final filled = answer.score.round();
    return Container(
      padding: EdgeInsets.only(top: first ? 2 : 10, bottom: 10),
      decoration: BoxDecoration(
        border: first
            ? null
            : const Border(top: BorderSide(color: Color(0xFFEEF1F4))),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  answer.question,
                  style: _t(12, FontWeight.w600, _ink),
                ),
              ),
              const SizedBox(width: 8),
              Semantics(
                label: '${answer.question}: ${answer.score.round()} out of 5',
                excludeSemantics: true,
                child: Row(
                  children: [
                    for (var n = 1; n <= 5; n++) ...[
                      if (n > 1) const SizedBox(width: 3),
                      Container(
                        width: 7,
                        height: 7,
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: n <= filled ? _brand : const Color(0xFFDFE5EA),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          if (answer.comment != null)
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: _subtle,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Text(
                '“${answer.comment}”',
                style: _t(12, FontWeight.w400, _ink, height: 16 / 12),
              ),
            )
          else
            Text(
              'No comment on this one',
              style: _t(11, FontWeight.w400, _ink3),
            ),
        ],
      ),
    );
  }
}

// ─── "See how it adds up" ────────────────────────────────────────────────────

class _AddsUpSheet extends StatelessWidget {
  const _AddsUpSheet({
    required this.data,
    required this.month,
    this.subjectFirst,
  });

  final ReceivedData data;
  final ReceivedMonth month;

  /// The person's first name in their manager's view; null for their own.
  final String? subjectFirst;

  @override
  Widget build(BuildContext context) {
    // Groups on the wheel that did not count this month (an anonymous group still short of replies).
    // Self-review never counts, so it isn't "not yet" either.
    final notYet = [
      for (final g in data.groups)
        if (g.key != ReceivedGroupKey.self &&
            !month.shares.any((s) => s.key == g.key))
          g.key,
    ];
    String names(List<ReceivedGroupKey> keys) =>
        _joinNames([for (final k in keys) k.people]);
    String cap(String s) => '${s[0].toUpperCase()}${s.substring(1)}';
    // Each group's own reason: the manager's one review, or the replies a group needs.
    String notYetNote() {
      final out = <String>[];
      if (notYet.contains(ReceivedGroupKey.manager)) {
        out.add('Your manager joins once their review is sent.');
      }
      final byNeeded = <int, List<ReceivedGroupKey>>{};
      for (final k in notYet) {
        if (k == ReceivedGroupKey.manager) continue;
        byNeeded.putIfAbsent(month.group(k)?.needed ?? 1, () => []).add(k);
      }
      for (final MapEntry(key: n, value: keys) in byNeeded.entries) {
        out.add(
          n > 1
              ? '${cap(names(keys))} join once $n people reply.'
              : '${cap(names(keys))} join once they reply.',
        );
      }
      return '${out.join(' ')} HR sets how much each group counts.';
    }

    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Center(child: _Grip()),
            Row(
              children: [
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(
                      subjectFirst == null
                          ? 'How your overall feedback score adds up'
                          : 'How $subjectFirst’s score adds up',
                      style: _t(18, FontWeight.w600, _ink, height: 24 / 18),
                    ),
                  ),
                ),
                IconButton(
                  tooltip: 'Close',
                  onPressed: () => Navigator.of(context).pop(),
                  icon: const Icon(Icons.close_rounded, color: _ink2),
                ),
              ],
            ),
            const SizedBox(height: 4),
            Text(
              'Each group’s average is multiplied by its share, then added up. A group’s own score is never ${subjectFirst == null ? 'your' : '$subjectFirst’s'} overall on its own.${subjectFirst == null ? '' : ' Self-review never counts.'}',
              style: _t(14, FontWeight.w400, _ink2, height: 20 / 14),
            ),
            const SizedBox(height: 12),
            Container(
              decoration: BoxDecoration(
                border: Border.all(color: _line),
                borderRadius: BorderRadius.circular(16),
              ),
              child: Column(
                children: [
                  for (final s in month.shares)
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 12,
                      ),
                      decoration: const BoxDecoration(
                        border: Border(bottom: BorderSide(color: _line)),
                      ),
                      child: Row(
                        children: [
                          _groupIcon(context, s.key, 32),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  s.key == ReceivedGroupKey.manager
                                      ? 'Manager (monthly review)'
                                      : s.key.title,
                                  style: _t(14, FontWeight.w600, _ink),
                                ),
                                Text(
                                  'Counts ${s.share}%',
                                  style: _t(11, FontWeight.w400, _ink3),
                                ),
                              ],
                            ),
                          ),
                          Text(
                            _score(s.score),
                            style: _t(16, FontWeight.w700, _ink),
                          ),
                          const SizedBox(width: 6),
                          Text(
                            '× ${s.share}%',
                            style: _t(12, FontWeight.w400, _ink3),
                          ),
                        ],
                      ),
                    ),
                  Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 14,
                      vertical: 12,
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            'Overall',
                            style: _t(14, FontWeight.w700, _ink),
                          ),
                        ),
                        Text(
                          month.overall == null ? '—' : _score(month.overall!),
                          style: _t(22, FontWeight.w700, _ink),
                        ),
                        Text('/5', style: _t(12, FontWeight.w400, _ink3)),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            if (notYet.isNotEmpty || data.off.isNotEmpty)
              const SizedBox(height: 12),
            if (notYet.isNotEmpty) _SheetNote(notYetNote()),
            if (data.off.isNotEmpty)
              _SheetNote(
                'Your company isn’t collecting feedback from ${names(data.off)} right now. HR sets which groups count and how much.',
              ),
            const SizedBox(height: 16),
            SizedBox(
              height: 48,
              child: FilledButton(
                onPressed: () => Navigator.of(context).pop(),
                style: FilledButton.styleFrom(
                  backgroundColor: _brand,
                  shape: const StadiumBorder(),
                ),
                child: Text(
                  'Got it',
                  style: _t(15, FontWeight.w600, Colors.white),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _SheetNote extends StatelessWidget {
  const _SheetNote(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 4),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Padding(
          padding: EdgeInsets.only(top: 1),
          child: Icon(Icons.info_outline_rounded, size: 16, color: _ink3),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            text,
            style: _t(12, FontWeight.w400, _ink3, height: 16 / 12),
          ),
        ),
      ],
    ),
  );
}
