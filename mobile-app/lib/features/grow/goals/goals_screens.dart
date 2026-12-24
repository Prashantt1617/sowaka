import 'package:flutter/material.dart';

import '../give/grow_voice.dart';
import '../grow_api.dart';
import '../grow_kit.dart';

/// A goal says how much: the same check the server makes for the manager.
bool goalHasNumber(String text) => RegExp(r'\d|%|₹').hasMatch(text);

/// The server's day ('2026-12-22'), else the phone's.
DateTime _dayOf(String ymd) {
  final d = DateTime.tryParse(ymd);
  final n = DateTime.now();
  return d ?? DateTime(n.year, n.month, n.day);
}

String _ymd(DateTime d) =>
    '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// '1 Jan – 31 Mar 2027'
String _range(GoalQuarter q) =>
    '${growDay(q.startsOn)} – ${growDay(q.endsOn, year: true)}';

String _firstOf(String name) => name.trim().split(RegExp(r'\s+')).first;

// Peach, for Suwi's ideas (the design's tinted card).
const _peach = Color(0xFFFFF4EC);
const _peach2 = Color(0xFFFDEEE6);
const _peachLine = Color(0xFFF6D9C8);

/// Each rating's colour, the same on both sides.
({Color fg, Color bg, Color dot}) _ratingLook(GoalRating r) => switch (r) {
  GoalRating.exceeded => (
    fg: GrowColors.green,
    bg: GrowColors.greenTint,
    dot: const Color(0xFF16794A),
  ),
  GoalRating.met => (
    fg: GrowColors.brand,
    bg: GrowColors.brandSubtle,
    dot: GrowColors.brand,
  ),
  GoalRating.partly => (
    fg: GrowColors.amber,
    bg: GrowColors.amberTint,
    dot: const Color(0xFFD97706),
  ),
  GoalRating.notMet => (
    fg: GrowColors.ink2,
    bg: GrowColors.subtle,
    dot: const Color(0xFF7A8794),
  ),
};

// ─── Small parts ────────────────────────────────────────────────────────────

/// A status word with a dot, on the right of a goal card's quarter line.
class _Status extends StatelessWidget {
  const _Status(this.text, {required this.fg, required this.bg});
  final String text;
  final Color fg;
  final Color bg;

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
        Container(
          width: 6,
          height: 6,
          decoration: BoxDecoration(color: fg, shape: BoxShape.circle),
        ),
        const SizedBox(width: 5),
        Text(text, style: gt(11, FontWeight.w600, fg, height: 16 / 11)),
      ],
    ),
  );
}

_Status _waitingFor(String name) => _Status(
  'Waiting for $name',
  fg: GrowColors.amber,
  bg: GrowColors.amberTint,
);
const _inProgress = _Status(
  'In progress',
  fg: GrowColors.brand,
  bg: GrowColors.brandSubtle,
);

class _RatingPill extends StatelessWidget {
  const _RatingPill(this.rating);
  final GoalRating rating;

  @override
  Widget build(BuildContext context) {
    final l = _ratingLook(rating);
    return GrowPill(rating.label, bg: l.bg, fg: l.fg);
  }
}

/// 'JAN – MAR 2027' on the left, the status on the right.
class _QuarterLine extends StatelessWidget {
  const _QuarterLine(this.label, {this.trailing});
  final String label;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      Expanded(
        child: Text(
          label.toUpperCase(),
          style: gt(
            11,
            FontWeight.w600,
            GrowColors.ink3,
            height: 16 / 11,
          ).copyWith(letterSpacing: .4),
        ),
      ),
      ?trailing,
    ],
  );
}

/// The quarter's From–To bar: how far in, and how many days are left.
class _QuarterBar extends StatelessWidget {
  const _QuarterBar(this.quarter, {required this.today});
  final GoalQuarter quarter;
  final DateTime today;

  @override
  Widget build(BuildContext context) {
    final q = quarter;
    final toStart = growDaysUntil(q.startsOn, today: today);
    final toEnd = growDaysUntil(q.endsOn, today: today);
    final double done;
    final String mid;
    if (toStart > 0) {
      done = 0;
      mid = 'Starts ${growDay(q.startsOn)}';
    } else if (toEnd < 0) {
      done = 1;
      mid = 'Quarter ended';
    } else {
      final total = toEnd - toStart;
      done = total <= 0 ? 1 : (-toStart / total).clamp(0, 1).toDouble();
      mid = toEnd == 0
          ? 'Last day'
          : '$toEnd ${toEnd == 1 ? 'day' : 'days'} left';
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(6),
          child: LinearProgressIndicator(
            value: done,
            minHeight: 6,
            color: GrowColors.brand,
            backgroundColor: GrowColors.subtle,
          ),
        ),
        const SizedBox(height: 6),
        Row(
          children: [
            Text(
              growDay(q.startsOn),
              style: gt(11, FontWeight.w400, GrowColors.ink3),
            ),
            Expanded(
              child: Text(
                mid,
                textAlign: TextAlign.center,
                style: gt(11, FontWeight.w600, GrowColors.ink),
              ),
            ),
            Text(
              growDay(q.endsOn),
              style: gt(11, FontWeight.w400, GrowColors.ink3),
            ),
          ],
        ),
      ],
    );
  }
}

/// A grey box inside a card: someone's note, a look-back.
class _Inset extends StatelessWidget {
  const _Inset({required this.label, required this.text, this.extra});
  final String label;
  final String text;
  final Widget? extra;

  @override
  Widget build(BuildContext context) => Container(
    width: double.infinity,
    padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
    decoration: BoxDecoration(
      color: GrowColors.subtle,
      borderRadius: BorderRadius.circular(12),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: gt(11, FontWeight.w600, GrowColors.ink3)),
        const SizedBox(height: 4),
        Text(
          text,
          style: gt(13, FontWeight.w400, GrowColors.ink, height: 19 / 13),
        ),
        ?extra,
      ],
    ),
  );
}

/// A tinted line at the top: approved, changes suggested, look-back sent.
class _Banner extends StatelessWidget {
  const _Banner({
    required this.icon,
    required this.title,
    this.sub,
    required this.fg,
    required this.bg,
  });
  final IconData icon;
  final String title;
  final String? sub;
  final Color fg;
  final Color bg;

  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    child: Container(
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
                  style: gt(
                    13,
                    FontWeight.w600,
                    GrowColors.ink,
                    height: 18 / 13,
                  ),
                ),
                if (sub != null)
                  Text(
                    sub!,
                    style: gt(
                      12,
                      FontWeight.w400,
                      GrowColors.ink2,
                      height: 17 / 12,
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    ),
  );
}

/// The lock line: who sees this.
class _Lock extends StatelessWidget {
  const _Lock(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Row(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      const Padding(
        padding: EdgeInsets.only(top: 1),
        child: Icon(
          Icons.lock_outline_rounded,
          size: 14,
          color: GrowColors.ink3,
        ),
      ),
      const SizedBox(width: 6),
      Expanded(
        child: Text(
          text,
          style: gt(12, FontWeight.w400, GrowColors.ink3, height: 17 / 12),
        ),
      ),
    ],
  );
}

Widget _label(String text, {double size = 16}) => Semantics(
  header: true,
  child: Text(
    text,
    style: gt(size, FontWeight.w600, GrowColors.ink, height: 22 / 16),
  ),
);

/// A big writing box with Speak inside it, bottom right.
class _WriteBox extends StatelessWidget {
  const _WriteBox({
    required this.controller,
    required this.voice,
    required this.hint,
    this.minLines = 6,
    this.maxLength = 1200,
  });
  final TextEditingController controller;
  final GrowDictation voice;
  final String hint;
  final int minLines;
  final int maxLength;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: voice,
    builder: (context, _) => Container(
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(
          color: voice.listening ? GrowColors.brand : GrowColors.lineStrong,
          width: 1.5,
        ),
      ),
      child: Stack(
        children: [
          TextField(
            controller: controller,
            minLines: minLines,
            maxLines: minLines + 6,
            maxLength: maxLength,
            style: gt(15, FontWeight.w400, GrowColors.ink, height: 22 / 15),
            decoration: InputDecoration(
              hintText: hint,
              hintMaxLines: 4,
              semanticCounterText: '',
              hintStyle: gt(
                14,
                FontWeight.w400,
                GrowColors.ink3,
                height: 20 / 14,
              ),
              // The box draws its own frame; the theme's outline would add
              // label room above the text.
              filled: false,
              isDense: true,
              border: InputBorder.none,
              enabledBorder: InputBorder.none,
              focusedBorder: InputBorder.none,
              disabledBorder: InputBorder.none,
              counterText: '',
              contentPadding: const EdgeInsets.fromLTRB(14, 14, 14, 60),
            ),
          ),
          Positioned(
            right: 10,
            bottom: 10,
            child: Semantics(
              button: true,
              label: voice.listening ? 'Stop speaking' : 'Say it instead',
              excludeSemantics: true,
              child: Material(
                color: voice.listening ? GrowColors.red : GrowColors.brand,
                borderRadius: BorderRadius.circular(999),
                child: InkWell(
                  borderRadius: BorderRadius.circular(999),
                  onTap: () => voice.toggle(context, controller),
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(10, 10, 14, 10),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          voice.listening
                              ? Icons.stop_rounded
                              : Icons.mic_none_rounded,
                          size: 18,
                          color: Colors.white,
                        ),
                        const SizedBox(width: 6),
                        Text(
                          voice.listening ? 'Stop' : 'Speak',
                          style: gt(13, FontWeight.w600, Colors.white),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    ),
  );
}

/// The pinned foot of a screen or tab.
class _Foot extends StatelessWidget {
  const _Foot({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => Container(
    width: double.infinity,
    decoration: const BoxDecoration(
      color: Colors.white,
      border: Border(top: BorderSide(color: GrowColors.line)),
    ),
    padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
    child: child,
  );
}

// ─── The person's own Goals tab ─────────────────────────────────────────────

class GoalsTab extends StatefulWidget {
  const GoalsTab({super.key, required this.api, this.onBadge});
  final GrowApi api;
  final ValueChanged<int>? onBadge;

  @override
  State<GoalsTab> createState() => _GoalsTabState();
}

class _GoalsTabState extends State<GoalsTab> {
  GoalsView? _view;
  Object? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final v = await widget.api.goals();
      _set(v);
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  void _set(GoalsView v) {
    if (!mounted) return;
    setState(() {
      _view = v;
      _error = null;
    });
    widget.onBadge?.call(v.badge);
  }

  Future<void> _write({({String title, String from})? idea}) async {
    final v = _view!;
    final r = await Navigator.of(context).push<GoalsView>(
      MaterialPageRoute(
        builder: (_) => GoalWriteScreen(
          api: widget.api,
          view: v,
          idea: idea ?? v.goal?.fromIdea,
        ),
      ),
    );
    if (r != null) _set(r);
  }

  Future<void> _lookBack(GoalQuarter q, Goal g) async {
    final r = await Navigator.of(context).push<GoalsView>(
      MaterialPageRoute(
        builder: (_) => LookBackScreen(
          api: widget.api,
          quarter: q,
          goal: g,
          managerFirst: _view!.managerFirst,
          today: _view!.today,
        ),
      ),
    );
    if (r != null) _set(r);
  }

  Future<void> _note(Goal g, {bool speak = false}) async {
    final text = await growNoteSheet(
      context,
      title: 'Note for your 1:1',
      hint: 'What do you want to bring up?',
      speak: speak,
    );
    if (text == null) return;
    try {
      _set(await widget.api.addMyNote(g.id, text));
    } catch (e) {
      if (mounted) growToast(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final v = _view;
    if (v == null) {
      return ColoredBox(
        color: GrowColors.canvas,
        child: _error != null
            ? GrowMessage(
                title: 'Couldn’t load your goals',
                body: 'Check your connection.',
                onRetry: _load,
              )
            : const Center(
                child: CircularProgressIndicator(color: GrowColors.brand),
              ),
      );
    }
    if (!v.enabled || !v.setUp || v.current == null) {
      return const ColoredBox(
        color: GrowColors.canvas,
        child: GrowMessage(title: 'Goals aren’t set up yet'),
      );
    }
    final q = v.current!;
    final g = v.goal;
    final mgr = v.managerFirst;
    final today = _dayOf(v.today);
    final todayYmd = v.today.isEmpty ? _ymd(today) : v.today;

    final children = <Widget>[
      if (v.lookBackDue case final dq?)
        if (v.lookBackGoal case final dg?)
          GrowCard(
            color: GrowColors.amberTint,
            border: GrowColors.amberTint,
            onTap: () => _lookBack(dq, dg),
            child: Row(
              children: [
                const Icon(Icons.flag_outlined, color: GrowColors.amber),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Look back on your ${dq.label} goal',
                        style: gt(14, FontWeight.w600, GrowColors.ink),
                      ),
                      if (todayYmd.compareTo(dq.endsOn) <= 0)
                        Text(
                          'Needed by ${growDay(dq.endsOn)}',
                          style: gt(12, FontWeight.w400, GrowColors.amber),
                        ),
                    ],
                  ),
                ),
                const Icon(
                  Icons.chevron_right_rounded,
                  color: GrowColors.amber,
                ),
              ],
            ),
          ),
      if (v.joiner)
        _JoinerCard(quarter: q, joinedOn: v.joinedOn, next: v.next)
      else if (g == null) ...[
        if (v.managerName == null)
          const GrowNote(
            icon: Icons.info_outline_rounded,
            title: 'Ask HR to add your manager, then set your goal here.',
            bg: GrowColors.amberTint,
            fg: GrowColors.amber,
          )
        else ...[
          _OpenLine(quarter: q, today: todayYmd),
          _WriteOwnRow(onTap: () => _write()),
          if (v.ideas.isNotEmpty)
            _IdeasCard(
              ideas: v.ideas,
              onPick: (i) => _write(idea: i),
            ),
        ],
      ] else ...[
        ?_bannerFor(v, g, q, todayYmd),
        _MyGoalCard(
          goal: g,
          quarter: q,
          today: today,
          managerFirst: mgr,
          canWrite: v.canWrite,
          onEdit: () => _write(),
          onLookBack: () => _lookBack(q, g),
        ),
        if (g.status == GoalStatus.approved)
          _NotesCard(
            notes: g.myNotes,
            onAdd: ({bool speak = false}) => _note(g, speak: speak),
            footnote: q.lookBackOpen
                ? null
                : 'Your look-back opens ${growDay(q.lookBackOpensOn)}.',
          ),
        if (g.lookBack case final lb?
            when g.status == GoalStatus.lookedBack ||
                g.status == GoalStatus.reviewed)
          GrowCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Your review',
                  style: gt(14, FontWeight.w600, GrowColors.ink),
                ),
                const SizedBox(height: 8),
                _RatingPill(lb.rating),
                const SizedBox(height: 8),
                Text(
                  lb.text,
                  style: gt(
                    13,
                    FontWeight.w400,
                    GrowColors.ink,
                    height: 19 / 13,
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  'Sent to $mgr and HR · ${growDay(lb.sentAt)}',
                  style: gt(11, FontWeight.w400, GrowColors.ink3),
                ),
              ],
            ),
          ),
      ],
      if (v.past.isNotEmpty && !v.joiner)
        _PastQuarters(items: v.past, lookBackLabel: 'Your look-back'),
    ];

    return ColoredBox(
      color: GrowColors.canvas,
      child: Column(
        children: [
          Expanded(
            child: RefreshIndicator(
              color: GrowColors.brand,
              onRefresh: _load,
              child: ListView.separated(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
                itemCount: children.length,
                separatorBuilder: (_, _) => const SizedBox(height: 14),
                itemBuilder: (_, i) => children[i],
              ),
            ),
          ),
          if (g?.status == GoalStatus.waiting && v.canWrite)
            _Foot(
              child: GrowButton(label: 'Edit goal', onPressed: () => _write()),
            ),
        ],
      ),
    );
  }

  /// The line at the top once something has happened to the goal.
  Widget? _bannerFor(GoalsView v, Goal g, GoalQuarter q, String today) {
    final mgr = v.managerFirst;
    switch (g.status) {
      case GoalStatus.approved:
        final at = g.approvedAt;
        if (at == null) return null;
        final starts = today.compareTo(q.startsOn) < 0;
        if (!starts && at != today) return null;
        return _Banner(
          icon: Icons.check_circle_outline_rounded,
          title: '$mgr approved your goal',
          sub: starts
              ? '${growDay(at)} · it starts on ${growDay(q.startsOn)}'
              : growDay(at),
          fg: GrowColors.green,
          bg: GrowColors.greenTint,
        );
      case GoalStatus.changes:
        final s = g.suggestion;
        return _Banner(
          icon: Icons.edit_note_rounded,
          title: '$mgr suggested changes',
          sub: s == null || s.at.isEmpty
              ? null
              : '${growDay(s.at)} · edit your goal and send it again',
          fg: GrowColors.brand,
          bg: GrowColors.brandSubtle,
        );
      case GoalStatus.lookedBack:
      case GoalStatus.reviewed:
        final lb = g.lookBack;
        final next = v.next;
        return _Banner(
          icon: Icons.check_circle_outline_rounded,
          title: 'Your look-back is with $mgr and HR',
          sub: [
            if (lb != null) growDay(lb.sentAt),
            if (next != null)
              'your goal for ${next.label} opens on ${growDay(next.opensOn)}',
          ].join(' · '),
          fg: GrowColors.green,
          bg: GrowColors.greenTint,
        );
      case GoalStatus.waiting:
        return null;
    }
  }
}

/// "Goals for Jan – Mar 2027 are open. Set yours by Sun, 10 Jan."
class _OpenLine extends StatelessWidget {
  const _OpenLine({required this.quarter, required this.today});
  final GoalQuarter quarter;
  final String today;

  @override
  Widget build(BuildContext context) {
    final q = quarter;
    final late = today.compareTo(q.setBy) > 0;
    return Semantics(
      container: true,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: GrowColors.amberTint,
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(
          children: [
            const Icon(
              Icons.notifications_none_rounded,
              size: 16,
              color: GrowColors.amber,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text.rich(
                TextSpan(
                  children: [
                    TextSpan(
                      text: 'Goals for ${q.label} are open.',
                      style: gt(13, FontWeight.w600, GrowColors.ink),
                    ),
                    TextSpan(
                      text: late
                          ? ' Yours was due on ${growDay(q.setBy, weekday: true)}.'
                          : ' Set yours by ${growDay(q.setBy, weekday: true)}.',
                    ),
                  ],
                ),
                style: gt(13, FontWeight.w400, GrowColors.ink, height: 18 / 13),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// The dashed "Write your own goal" row.
class _WriteOwnRow extends StatelessWidget {
  const _WriteOwnRow({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    child: Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: onTap,
        child: CustomPaint(
          painter: const _DashedBorder(),
          child: Container(
            constraints: const BoxConstraints(minHeight: 52),
            padding: const EdgeInsets.symmetric(horizontal: 14),
            child: Row(
              children: [
                Container(
                  width: 28,
                  height: 28,
                  decoration: const BoxDecoration(
                    color: GrowColors.brandSubtle,
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(
                    Icons.add_rounded,
                    size: 18,
                    color: GrowColors.brand,
                  ),
                ),
                const SizedBox(width: 10),
                Text(
                  'Write your own goal',
                  style: gt(14, FontWeight.w600, GrowColors.brand),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

class _DashedBorder extends CustomPainter {
  const _DashedBorder();

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = GrowColors.lineStrong
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.5;
    final path = Path()
      ..addRRect(
        RRect.fromRectAndRadius(
          Offset.zero & size,
          const Radius.circular(16),
        ).deflate(.75),
      );
    for (final m in path.computeMetrics()) {
      var d = 0.0;
      while (d < m.length) {
        canvas.drawPath(m.extractPath(d, d + 6), paint);
        d += 10;
      }
    }
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

/// Suwi's ideas: one small tinted card, one line each.
class _IdeasCard extends StatelessWidget {
  const _IdeasCard({required this.ideas, required this.onPick});
  final List<({String title, String from})> ideas;
  final ValueChanged<({String title, String from})> onPick;

  @override
  Widget build(BuildContext context) => Semantics(
    label: 'Suwi’s ideas',
    container: true,
    child: Container(
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 4),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [_peach, _peach2],
        ),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: _peachLine),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Row(
              children: [
                Image.asset(growSuwi, width: 20, height: 20),
                const SizedBox(width: 6),
                Text(
                  'Or start from a Suwi idea',
                  style: gt(12, FontWeight.w600, GrowColors.clay),
                ),
              ],
            ),
          ),
          for (final idea in ideas)
            Semantics(
              button: true,
              label:
                  'Suwi idea: ${idea.title}. Based on feedback from ${idea.from}',
              excludeSemantics: true,
              child: InkWell(
                onTap: () => onPick(idea),
                child: Container(
                  constraints: const BoxConstraints(minHeight: 44),
                  decoration: const BoxDecoration(
                    border: Border(top: BorderSide(color: _peachLine)),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          idea.title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: gt(14, FontWeight.w600, GrowColors.ink),
                        ),
                      ),
                      const Icon(
                        Icons.chevron_right_rounded,
                        size: 20,
                        color: GrowColors.ink3,
                      ),
                    ],
                  ),
                ),
              ),
            ),
        ],
      ),
    ),
  );
}

/// Joined partway through the quarter: no goal this quarter, no button, no badge.
class _JoinerCard extends StatelessWidget {
  const _JoinerCard({required this.quarter, this.joinedOn, this.next});
  final GoalQuarter quarter;
  final String? joinedOn;
  final ({String label, String opensOn})? next;

  @override
  Widget build(BuildContext context) {
    final n = next;
    final when = joinedOn == null
        ? 'You joined partway through ${quarter.label}'
        : 'You joined on ${growDay(joinedOn!)}, partway through ${quarter.label}';
    return GrowCard(
      padding: const EdgeInsets.fromLTRB(16, 24, 16, 24),
      child: Column(
        children: [
          Container(
            width: 48,
            height: 48,
            decoration: const BoxDecoration(
              color: GrowColors.brandSubtle,
              shape: BoxShape.circle,
            ),
            child: const Icon(Icons.flag_outlined, color: GrowColors.brand),
          ),
          const SizedBox(height: 10),
          Text(
            n == null
                ? 'Your first goal is for next quarter'
                : 'Your first goal is for ${n.label}',
            textAlign: TextAlign.center,
            style: gt(15, FontWeight.w600, GrowColors.ink, height: 21 / 15),
          ),
          const SizedBox(height: 4),
          Text(
            '$when, so there’s no goal this quarter.'
            '${n == null ? '' : ' Goals for ${n.label} open on ${growDay(n.opensOn)}.'}',
            textAlign: TextAlign.center,
            style: gt(13, FontWeight.w400, GrowColors.ink2, height: 19 / 13),
          ),
        ],
      ),
    );
  }
}

class _MyGoalCard extends StatelessWidget {
  const _MyGoalCard({
    required this.goal,
    required this.quarter,
    required this.today,
    required this.managerFirst,
    required this.canWrite,
    required this.onEdit,
    required this.onLookBack,
  });

  final Goal goal;
  final GoalQuarter quarter;
  final DateTime today;
  final String managerFirst;
  final bool canWrite;
  final VoidCallback onEdit;
  final VoidCallback onLookBack;

  @override
  Widget build(BuildContext context) {
    final g = goal;
    final q = quarter;
    final status = switch (g.status) {
      GoalStatus.waiting => _waitingFor(managerFirst),
      GoalStatus.changes => const _Status(
        'Changes suggested',
        fg: GrowColors.amber,
        bg: GrowColors.amberTint,
      ),
      GoalStatus.approved => _inProgress,
      GoalStatus.lookedBack || GoalStatus.reviewed => const _Status(
        'Review sent',
        fg: GrowColors.green,
        bg: GrowColors.greenTint,
      ),
    };
    return GrowCard(
      semanticLabel: 'Goal for ${q.label}. ${status.text}',
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _QuarterLine(q.label, trailing: status),
          const SizedBox(height: 10),
          _label('What will you achieve by ${growDay(q.endsOn)}?', size: 15),
          const SizedBox(height: 6),
          Text(
            g.text,
            style: gt(14, FontWeight.w400, GrowColors.ink, height: 20 / 14),
          ),
          if (g.status == GoalStatus.changes && g.suggestion != null) ...[
            const SizedBox(height: 10),
            _Inset(
              label: '$managerFirst’s note',
              text: '“${g.suggestion!.text}”',
            ),
          ],
          const SizedBox(height: 12),
          _QuarterBar(q, today: today),
          if (g.status == GoalStatus.waiting) ...[
            const SizedBox(height: 10),
            Text(
              '${g.sentAt == null ? 'Sent' : 'Sent ${growDay(g.sentAt!)}'}. You can still edit it until $managerFirst reviews.',
              style: gt(12, FontWeight.w400, GrowColors.ink3, height: 17 / 12),
            ),
          ],
          if (g.status == GoalStatus.changes && canWrite) ...[
            const SizedBox(height: 12),
            GrowButton(label: 'Edit and send again', onPressed: onEdit),
          ],
          if (g.status == GoalStatus.approved) ...[
            const SizedBox(height: 10),
            const Divider(height: 1, color: GrowColors.line),
            InkWell(
              onTap: q.lookBackOpen ? onLookBack : null,
              child: Padding(
                padding: const EdgeInsets.only(top: 10),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        'Look back on your goal',
                        style: gt(
                          14,
                          FontWeight.w600,
                          q.lookBackOpen ? GrowColors.brand : GrowColors.ink3,
                        ),
                      ),
                    ),
                    if (!q.lookBackOpen)
                      Text(
                        'Opens ${growDay(q.lookBackOpensOn)}',
                        style: gt(12, FontWeight.w400, GrowColors.ink3),
                      ),
                    Icon(
                      Icons.chevron_right_rounded,
                      color: q.lookBackOpen
                          ? GrowColors.brand
                          : GrowColors.lineStrong,
                    ),
                  ],
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// Private notes for the 1:1: only the writer ever sees them.
class _NotesCard extends StatelessWidget {
  const _NotesCard({required this.notes, required this.onAdd, this.footnote});
  final List<GoalNote> notes;
  final void Function({bool speak}) onAdd;
  final String? footnote;

  @override
  Widget build(BuildContext context) => GrowCard(
    padding: const EdgeInsets.all(14),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Semantics(
                header: true,
                child: Text(
                  'My notes for the 1:1',
                  style: gt(14, FontWeight.w600, GrowColors.ink),
                ),
              ),
            ),
            const Icon(
              Icons.lock_outline_rounded,
              size: 12,
              color: GrowColors.ink3,
            ),
            const SizedBox(width: 4),
            Text('Only you', style: gt(12, FontWeight.w400, GrowColors.ink3)),
          ],
        ),
        for (final n in notes.take(5)) ...[
          const SizedBox(height: 8),
          const Divider(height: 1, color: GrowColors.line),
          const SizedBox(height: 8),
          Text(
            n.text,
            style: gt(13, FontWeight.w400, GrowColors.ink, height: 19 / 13),
          ),
          Text(growDay(n.at), style: gt(11, FontWeight.w400, GrowColors.ink3)),
        ],
        const SizedBox(height: 10),
        Semantics(
          button: true,
          label: 'Add a note',
          excludeSemantics: true,
          child: InkWell(
            borderRadius: BorderRadius.circular(999),
            onTap: () => onAdd(),
            child: Container(
              height: 44,
              padding: const EdgeInsets.fromLTRB(12, 0, 6, 0),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(999),
                border: Border.all(color: GrowColors.lineStrong),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      'Add a note',
                      style: gt(14, FontWeight.w400, GrowColors.ink3),
                    ),
                  ),
                  Semantics(
                    button: true,
                    label: 'Speak a note',
                    child: InkWell(
                      customBorder: const CircleBorder(),
                      onTap: () => onAdd(speak: true),
                      child: Container(
                        width: 32,
                        height: 32,
                        decoration: const BoxDecoration(
                          color: GrowColors.brandSubtle,
                          shape: BoxShape.circle,
                        ),
                        child: const Icon(
                          Icons.mic_none_rounded,
                          size: 18,
                          color: GrowColors.brand,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
        if (footnote != null) ...[
          const SizedBox(height: 10),
          Text(footnote!, style: gt(12, FontWeight.w400, GrowColors.ink3)),
        ],
      ],
    ),
  );
}

/// Earlier quarters: tap one to see the goal and the look-back.
class _PastQuarters extends StatelessWidget {
  const _PastQuarters({
    required this.items,
    required this.lookBackLabel,
    this.title = 'Past quarters',
  });
  final List<({GoalQuarter quarter, Goal goal})> items;
  final String lookBackLabel;
  final String title;

  @override
  Widget build(BuildContext context) {
    final years = {for (final p in items) p.quarter.endsOn.split('-').first};
    return Semantics(
      label: title,
      container: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 6, bottom: 8),
            child: Row(
              children: [
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(
                      title,
                      style: gt(14, FontWeight.w600, GrowColors.ink),
                    ),
                  ),
                ),
                if (years.length == 1)
                  Text(
                    years.first,
                    style: gt(12, FontWeight.w400, GrowColors.ink3),
                  ),
              ],
            ),
          ),
          for (final p in items) ...[
            _PastQuarter(
              quarter: p.quarter,
              goal: p.goal,
              lookBackLabel: lookBackLabel,
            ),
            const SizedBox(height: 8),
          ],
        ],
      ),
    );
  }
}

class _PastQuarter extends StatefulWidget {
  const _PastQuarter({
    required this.quarter,
    required this.goal,
    required this.lookBackLabel,
  });
  final GoalQuarter quarter;
  final Goal goal;
  final String lookBackLabel;

  @override
  State<_PastQuarter> createState() => _PastQuarterState();
}

class _PastQuarterState extends State<_PastQuarter> {
  bool _open = false;

  @override
  Widget build(BuildContext context) {
    final g = widget.goal;
    final lb = g.lookBack;
    final Widget pill = lb != null
        ? _RatingPill(lb.rating)
        : GrowPill(
            g.status == GoalStatus.approved ? 'No look-back' : 'Not approved',
          );
    return Container(
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: GrowColors.line),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            button: true,
            expanded: _open,
            child: InkWell(
              borderRadius: BorderRadius.circular(16),
              onTap: () => setState(() => _open = !_open),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 12,
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            widget.quarter.label,
                            style: gt(11, FontWeight.w600, GrowColors.ink3),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            g.fromIdea?.title ?? g.text,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: gt(14, FontWeight.w600, GrowColors.ink),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    pill,
                    AnimatedRotation(
                      turns: _open ? .5 : 0,
                      duration: const Duration(milliseconds: 150),
                      child: const Icon(
                        Icons.expand_more_rounded,
                        color: GrowColors.ink3,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (_open)
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    g.text,
                    style: gt(
                      13,
                      FontWeight.w400,
                      GrowColors.ink2,
                      height: 19 / 13,
                    ),
                  ),
                  if (lb != null) ...[
                    const SizedBox(height: 8),
                    _Inset(
                      label: lb.sentAt.isEmpty
                          ? widget.lookBackLabel
                          : '${widget.lookBackLabel} · ${growDay(lb.sentAt)}',
                      text: lb.text,
                    ),
                  ],
                ],
              ),
            ),
        ],
      ),
    );
  }
}

// ─── Writing the goal ───────────────────────────────────────────────────────

/// Write (or rewrite) the quarter's goal and send it to the manager.
class GoalWriteScreen extends StatefulWidget {
  const GoalWriteScreen({
    super.key,
    required this.api,
    required this.view,
    this.idea,
  });
  final GrowApi api;
  final GoalsView view;
  final ({String title, String from})? idea;

  @override
  State<GoalWriteScreen> createState() => _GoalWriteScreenState();
}

class _GoalWriteScreenState extends State<GoalWriteScreen> {
  late ({String title, String from})? _idea = widget.idea;

  /// An idea starts the box with its words, ready to edit.
  late final _text = TextEditingController(
    text: widget.view.goal?.text ?? widget.idea?.title ?? '',
  )..addListener(_changed);
  final _voice = GrowDictation();
  bool _sending = false;

  void _changed() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _text.dispose();
    _voice.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    setState(() => _sending = true);
    try {
      final v = await widget.api.sendGoal(_text.text.trim(), fromIdea: _idea);
      if (mounted) Navigator.of(context).pop(v);
    } catch (e) {
      if (mounted) growToast(context, e);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = widget.view.current!;
    final g = widget.view.goal;
    final mgr = widget.view.managerFirst;
    final t = _text.text.trim();
    final ({IconData icon, Color fg, String text}) check = t.isEmpty
        ? (
            icon: Icons.info_outline_rounded,
            fg: GrowColors.ink3,
            text: 'Add a number so you both know when it’s done',
          )
        : goalHasNumber(t)
        ? (
            icon: Icons.check_circle_outline_rounded,
            fg: GrowColors.green,
            text: 'Suwi: it has a number, so it can be measured',
          )
        : (
            icon: Icons.info_outline_rounded,
            fg: GrowColors.amber,
            text: 'Suwi: add a number, like how many or how often',
          );
    return GrowScaffold(
      title: g == null ? 'Your goal' : 'Edit your goal',
      subtitle: _range(q),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (g?.status == GoalStatus.changes && g?.suggestion != null) ...[
            _Inset(label: '$mgr’s note', text: '“${g!.suggestion!.text}”'),
            const SizedBox(height: 16),
          ],
          _label('What will you achieve by ${growDay(q.endsOn)}?', size: 18),
          const SizedBox(height: 12),
          if (_idea != null) ...[
            Container(
              padding: const EdgeInsets.fromLTRB(10, 4, 4, 4),
              decoration: BoxDecoration(
                gradient: const LinearGradient(colors: [_peach, _peach2]),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: _peachLine),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text.rich(
                      TextSpan(
                        children: [
                          TextSpan(
                            text: 'From Suwi’s idea',
                            style: gt(12, FontWeight.w600, GrowColors.clay),
                          ),
                          TextSpan(
                            text: _idea!.from.isEmpty
                                ? '. Make it yours.'
                                : ' · based on feedback from ${_idea!.from}. Make it yours.',
                          ),
                        ],
                      ),
                      style: gt(
                        12,
                        FontWeight.w400,
                        GrowColors.ink2,
                        height: 17 / 12,
                      ),
                    ),
                  ),
                  TextButton(
                    // A new goal goes back to the ideas; an edit just drops the tag.
                    onPressed: g == null
                        ? () => Navigator.of(context).maybePop()
                        : () => setState(() => _idea = null),
                    child: Text(
                      'Change',
                      style: gt(12, FontWeight.w600, GrowColors.brand),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
          ],
          _WriteBox(
            controller: _text,
            voice: _voice,
            minLines: 7,
            hint:
                'What you will do, the number that shows it’s done, and by when. For example: reply to design review requests within 1 working day, in 10 of 12 weeks.',
          ),
          const SizedBox(height: 10),
          Semantics(
            liveRegion: true,
            child: Row(
              children: [
                Icon(check.icon, size: 16, color: check.fg),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    check.text,
                    style: gt(13, FontWeight.w400, check.fg),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: GrowColors.subtle,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    'Quarter',
                    style: gt(13, FontWeight.w400, GrowColors.ink2),
                  ),
                ),
                Text(_range(q), style: gt(13, FontWeight.w600, GrowColors.ink)),
              ],
            ),
          ),
          const SizedBox(height: 12),
          _Lock(
            '$mgr sees this goal and can approve it or suggest changes. You’ll see the answer here.',
          ),
        ],
      ),
      footer: GrowButton(
        label: 'Send to $mgr',
        busy: _sending,
        onPressed: t.length >= 10 ? _send : null,
      ),
    );
  }
}

// ─── The look-back ──────────────────────────────────────────────────────────

/// The compulsory look-back: how it went, on the 4-point scale, and why.
class LookBackScreen extends StatefulWidget {
  const LookBackScreen({
    super.key,
    required this.api,
    required this.quarter,
    required this.goal,
    required this.managerFirst,
    this.today = '',
  });
  final GrowApi api;
  final GoalQuarter quarter;
  final Goal goal;
  final String managerFirst;

  /// The server's day, for "Needed by".
  final String today;

  @override
  State<LookBackScreen> createState() => _LookBackScreenState();
}

class _LookBackScreenState extends State<LookBackScreen> {
  GoalRating? _rating;
  late final _text = TextEditingController()
    ..addListener(() {
      if (mounted) setState(() {});
    });
  final _voice = GrowDictation();
  bool _sending = false;
  bool _showGoal = false;

  @override
  void dispose() {
    _text.dispose();
    _voice.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    setState(() => _sending = true);
    try {
      final v = await widget.api.sendLookBack(
        widget.goal.id,
        _rating!,
        _text.text.trim(),
      );
      if (mounted) Navigator.of(context).pop(v);
    } catch (e) {
      if (mounted) growToast(context, e);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = widget.quarter;
    final mgr = widget.managerFirst;
    final today = widget.today.isEmpty ? _ymd(_dayOf('')) : widget.today;
    final hasText = _text.text.trim().length >= 10;
    final ready = _rating != null && hasText;
    return GrowScaffold(
      title: 'Look back on your goal',
      subtitle: today.compareTo(q.endsOn) <= 0
          ? 'Needed by ${growDay(q.endsOn)}'
          : q.label,
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          GrowCard(
            padding: EdgeInsets.zero,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Semantics(
                  button: true,
                  expanded: _showGoal,
                  child: InkWell(
                    borderRadius: BorderRadius.circular(16),
                    onTap: () => setState(() => _showGoal = !_showGoal),
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(14, 12, 10, 12),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              'Your goal · ${q.label}',
                              style: gt(14, FontWeight.w600, GrowColors.ink),
                            ),
                          ),
                          Icon(
                            _showGoal
                                ? Icons.expand_less_rounded
                                : Icons.expand_more_rounded,
                            color: GrowColors.ink3,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                if (_showGoal)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
                    child: Text(
                      widget.goal.text,
                      style: gt(
                        13,
                        FontWeight.w400,
                        GrowColors.ink2,
                        height: 19 / 13,
                      ),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 18),
          _label('How did you do against your goal?', size: 18),
          const SizedBox(height: 10),
          RatingChoices(
            value: _rating,
            onChanged: (r) => setState(() => _rating = r),
          ),
          const SizedBox(height: 18),
          _label('What did you do, and what got in the way?'),
          const SizedBox(height: 8),
          _WriteBox(
            controller: _text,
            voice: _voice,
            minLines: 7,
            maxLength: 2000,
            hint:
                'What you did against the number, what helped, and any difficulty you hit. Speak it if that’s easier.',
          ),
          const SizedBox(height: 12),
          _Lock('Goes to $mgr and HR. You can’t skip this one.'),
        ],
      ),
      footer: _FootHint(
        hint: ready
            ? '$mgr and HR get it right away'
            : !hasText
            ? 'Write or speak a few lines to send'
            : 'Pick how you did to send',
        child: GrowButton(
          label: 'Send review',
          busy: _sending,
          onPressed: ready ? _send : null,
        ),
      ),
    );
  }
}

/// A footer button with one line above it (GrowScaffold draws the bar).
class _FootHint extends StatelessWidget {
  const _FootHint({required this.hint, required this.child});
  final String hint;
  final Widget child;

  @override
  Widget build(BuildContext context) => Column(
    mainAxisSize: MainAxisSize.min,
    children: [
      Text(
        hint,
        textAlign: TextAlign.center,
        style: gt(12, FontWeight.w400, GrowColors.ink3),
      ),
      const SizedBox(height: 8),
      child,
    ],
  );
}

/// The four ratings, two by two. [theirPick] marks the person's own answer
/// on the manager's review, so the two can be compared.
class RatingChoices extends StatelessWidget {
  const RatingChoices({
    super.key,
    required this.value,
    required this.onChanged,
    this.theirPick,
    this.theirName,
  });
  final GoalRating? value;
  final ValueChanged<GoalRating> onChanged;
  final GoalRating? theirPick;
  final String? theirName;

  Widget _option(GoalRating r) {
    final on = value == r;
    final look = _ratingLook(r);
    final pick = theirPick == r && theirName != null;
    return Semantics(
      inMutuallyExclusiveGroup: true,
      checked: on,
      button: true,
      label: '${r.label}, ${r.sub}${pick ? ', $theirName’s pick' : ''}',
      excludeSemantics: true,
      child: Material(
        color: on ? Colors.white : Colors.transparent,
        borderRadius: BorderRadius.circular(12),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: () => onChanged(r),
          child: Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: on ? look.dot : GrowColors.line,
                width: 1.5,
              ),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.only(top: 3),
                  child: Container(
                    width: 12,
                    height: 12,
                    decoration: BoxDecoration(
                      color: on ? look.dot : GrowColors.lineStrong,
                      shape: BoxShape.circle,
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        r.label,
                        style: gt(14, FontWeight.w600, GrowColors.ink),
                      ),
                      Text(
                        r.sub,
                        style: gt(
                          12,
                          FontWeight.w400,
                          GrowColors.ink3,
                          height: 16 / 12,
                        ),
                      ),
                      if (pick)
                        Text(
                          '$theirName’s pick',
                          style: gt(12, FontWeight.w600, GrowColors.amber),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    const all = GoalRating.values;
    return Column(
      children: [
        for (var i = 0; i < all.length; i += 2) ...[
          if (i > 0) const SizedBox(height: 8),
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(child: _option(all[i])),
                const SizedBox(width: 8),
                Expanded(
                  child: i + 1 < all.length
                      ? _option(all[i + 1])
                      : const SizedBox(),
                ),
              ],
            ),
          ),
        ],
      ],
    );
  }
}

// ─── A note for the 1:1 ─────────────────────────────────────────────────────

/// A sheet with one text box (and Speak); returns the text, or null.
Future<String?> growNoteSheet(
  BuildContext context, {
  required String title,
  required String hint,
  String action = 'Save note',
  String? help,
  int minLength = 1,
  bool speak = false,
}) => showModalBottomSheet<String>(
  context: context,
  isScrollControlled: true,
  backgroundColor: Colors.white,
  shape: const RoundedRectangleBorder(
    borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
  ),
  builder: (context) => _NoteSheet(
    title: title,
    hint: hint,
    action: action,
    help: help,
    minLength: minLength,
    speak: speak,
  ),
);

class _NoteSheet extends StatefulWidget {
  const _NoteSheet({
    required this.title,
    required this.hint,
    required this.action,
    this.help,
    required this.minLength,
    this.speak = false,
  });
  final String title;
  final String hint;
  final String action;
  final String? help;
  final int minLength;
  final bool speak;

  @override
  State<_NoteSheet> createState() => _NoteSheetState();
}

class _NoteSheetState extends State<_NoteSheet> {
  late final _c = TextEditingController()
    ..addListener(() {
      if (mounted) setState(() {});
    });
  final _voice = GrowDictation();

  @override
  void initState() {
    super.initState();
    if (widget.speak) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _voice.toggle(context, _c);
      });
    }
  }

  @override
  void dispose() {
    _c.dispose();
    _voice.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Padding(
    padding: EdgeInsets.fromLTRB(
      16,
      16,
      16,
      // Above the keyboard, or above the home bar when it's closed.
      16 +
          (MediaQuery.of(context).viewInsets.bottom >
                  MediaQuery.of(context).viewPadding.bottom
              ? MediaQuery.of(context).viewInsets.bottom
              : MediaQuery.of(context).viewPadding.bottom),
    ),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(widget.title, style: gt(17, FontWeight.w600, GrowColors.ink)),
        if (widget.help != null) ...[
          const SizedBox(height: 4),
          Text(
            widget.help!,
            style: gt(12, FontWeight.w400, GrowColors.ink3, height: 17 / 12),
          ),
        ],
        const SizedBox(height: 12),
        _WriteBox(
          controller: _c,
          voice: _voice,
          hint: widget.hint,
          minLines: 3,
          maxLength: 800,
        ),
        const SizedBox(height: 12),
        GrowButton(
          label: widget.action,
          onPressed: _c.text.trim().length >= widget.minLength
              ? () => Navigator.of(context).pop(_c.text.trim())
              : null,
        ),
      ],
    ),
  );
}

// ─── A manager's view of a report's goals ───────────────────────────────────

class ManagerGoalsView extends StatefulWidget {
  const ManagerGoalsView({
    super.key,
    required this.api,
    required this.person,
    this.onChanged,
  });
  final GrowApi api;
  final GrowPerson person;
  final VoidCallback? onChanged;

  @override
  State<ManagerGoalsView> createState() => _ManagerGoalsViewState();
}

class _ManagerGoalsViewState extends State<ManagerGoalsView> {
  PersonGoals? _data;
  Object? _error;
  bool _busy = false;
  GoalRating? _rating;
  final _voice = GrowDictation();
  late final _comment = TextEditingController()
    ..addListener(() {
      if (mounted) setState(() {});
    });
  bool _showEarlier = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _comment.dispose();
    _voice.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final d = await widget.api.personGoals(widget.person.userId);
      if (mounted) setState(() => _data = d);
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  Future<void> _run(Future<PersonGoals> Function() call) async {
    setState(() => _busy = true);
    try {
      final d = await call();
      if (!mounted) return;
      setState(() => _data = d);
      widget.onChanged?.call();
    } catch (e) {
      if (mounted) growToast(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _suggest(Goal g) async {
    final r = await Navigator.of(context).push<PersonGoals>(
      MaterialPageRoute(
        builder: (_) => SuggestChangesScreen(
          api: widget.api,
          person: widget.person,
          goal: g,
        ),
      ),
    );
    if (r == null || !mounted) return;
    setState(() => _data = r);
    widget.onChanged?.call();
  }

  Future<void> _note(Goal g, {bool speak = false}) async {
    final text = await growNoteSheet(
      context,
      title: 'Note for your 1:1',
      hint: 'What do you want to bring up?',
      speak: speak,
    );
    if (text == null) return;
    await _run(() => widget.api.addManagerNote(g.id, text));
  }

  /// A quarter with no goal from them: not sent yet, or they joined partway.
  Widget _noGoal(PersonGoals d, String first) {
    final q = d.current!;
    final today = d.today.isEmpty ? _ymd(_dayOf('')) : d.today;
    final String line;
    if (d.joiner) {
      line = d.joinedOn == null
          ? '$first joined partway through ${q.label}, so there’s no goal this quarter.'
          : '$first joined on ${growDay(d.joinedOn!)}, partway through ${q.label}, so there’s no goal this quarter.';
    } else {
      line = today.compareTo(q.setBy) > 0
          ? '$first’s goal was due on ${growDay(q.setBy, weekday: true)}.'
          : '$first’s goal is due by ${growDay(q.setBy, weekday: true)}.';
    }
    return GrowCard(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _QuarterLine(
            q.label,
            trailing: _Status(
              d.joiner ? 'No goal this quarter' : 'Not sent yet',
              fg: GrowColors.ink2,
              bg: GrowColors.subtle,
            ),
          ),
          const SizedBox(height: 10),
          Text(
            line,
            style: gt(14, FontWeight.w400, GrowColors.ink, height: 20 / 14),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final d = _data;
    if (d == null) {
      return _error != null
          ? GrowMessage(
              title: 'Couldn’t load goals',
              body: _error.toString(),
              onRetry: _load,
            )
          : const Center(
              child: CircularProgressIndicator(color: GrowColors.brand),
            );
    }
    final first = widget.person.firstName;
    final g = d.goal;
    final today = _dayOf(d.today);
    if (g == null && d.current == null) {
      return const GrowMessage(title: 'Goals aren’t set up yet');
    }
    final q = g?.quarterInfo;
    final acts = d.canAct;
    final children = <Widget>[
      if (d.current != null && d.currentGoal == null) _noGoal(d, first),
      if (g != null && q != null) ..._focus(d, g, q, first, today),
      if (d.others.isNotEmpty)
        _PastQuarters(
          title: 'Other quarters',
          lookBackLabel: '$first’s look-back',
          items: [
            for (final o in d.others)
              if (o.quarterInfo != null) (quarter: o.quarterInfo!, goal: o),
          ],
        ),
    ];

    Widget? foot;
    if (g != null && acts && g.status == GoalStatus.waiting) {
      foot = Row(
        children: [
          Expanded(
            flex: 3,
            child: GrowButton(
              label: 'Suggest changes',
              secondary: true,
              onPressed: _busy ? null : () => _suggest(g),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            flex: 2,
            child: GrowButton(
              label: 'Approve',
              busy: _busy,
              onPressed: () => _run(
                () => widget.api.approveGoal(widget.person.userId, g.id),
              ),
            ),
          ),
        ],
      );
    } else if (g != null && acts && g.status == GoalStatus.lookedBack) {
      foot = GrowButton(
        label: 'Send to HR',
        busy: _busy,
        onPressed: _rating != null && _comment.text.trim().length >= 10
            ? () => _run(
                () => widget.api.reviewGoal(
                  widget.person.userId,
                  g.id,
                  _rating!,
                  _comment.text.trim(),
                ),
              )
            : null,
      );
    }

    return Column(
      children: [
        Expanded(
          child: RefreshIndicator(
            color: GrowColors.brand,
            onRefresh: _load,
            child: ListView.separated(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
              itemCount: children.length,
              separatorBuilder: (_, _) => const SizedBox(height: 14),
              itemBuilder: (_, i) => children[i],
            ),
          ),
        ),
        if (foot != null) _Foot(child: foot),
      ],
    );
  }

  /// The goal that needs the manager first, in its state.
  List<Widget> _focus(
    PersonGoals d,
    Goal g,
    GoalQuarter q,
    String first,
    DateTime today,
  ) {
    final acts = d.canAct;
    final todayYmd = d.today.isEmpty ? _ymd(today) : d.today;
    final text = Text(
      g.text,
      style: gt(14, FontWeight.w400, GrowColors.ink, height: 20 / 14),
    );
    switch (g.status) {
      case GoalStatus.waiting:
        final s = g.suggestion;
        return [
          GrowCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _QuarterLine(
                  q.label,
                  trailing: const _Status(
                    'Needs your review',
                    fg: GrowColors.amber,
                    bg: GrowColors.amberTint,
                  ),
                ),
                const SizedBox(height: 10),
                _label(
                  'What $first will achieve by ${growDay(q.endsOn)}',
                  size: 15,
                ),
                const SizedBox(height: 6),
                text,
                if (s != null) ...[
                  const SizedBox(height: 10),
                  _Inset(
                    label: s.at.isEmpty
                        ? 'Your note'
                        : 'Your note · ${growDay(s.at)}',
                    text: '“${s.text}”',
                    extra: g.previousText == null
                        ? null
                        : Padding(
                            padding: const EdgeInsets.only(top: 6),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                InkWell(
                                  onTap: () => setState(
                                    () => _showEarlier = !_showEarlier,
                                  ),
                                  child: Text(
                                    _showEarlier
                                        ? 'Hide the earlier version'
                                        : 'See the earlier version',
                                    style: gt(
                                      13,
                                      FontWeight.w600,
                                      GrowColors.brand,
                                    ),
                                  ),
                                ),
                                if (_showEarlier) ...[
                                  const SizedBox(height: 4),
                                  Text(
                                    g.previousText!,
                                    style:
                                        gt(
                                          13,
                                          FontWeight.w400,
                                          GrowColors.ink3,
                                          height: 19 / 13,
                                        ).copyWith(
                                          decoration:
                                              TextDecoration.lineThrough,
                                        ),
                                  ),
                                ],
                              ],
                            ),
                          ),
                  ),
                ],
                const SizedBox(height: 10),
                Text(
                  [
                    if (g.sentAt != null) 'Sent ${growDay(g.sentAt!)}',
                    if (todayYmd.compareTo(q.setBy) <= 0)
                      'review by ${growDay(q.setBy)}',
                  ].join(' · '),
                  style: gt(12, FontWeight.w400, GrowColors.ink3),
                ),
              ],
            ),
          ),
          GrowCard(
            color: GrowColors.subtle,
            border: GrowColors.subtle,
            padding: const EdgeInsets.all(14),
            semanticLabel: 'Suwi’s check',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Image.asset(growSuwi, width: 24, height: 24),
                    const SizedBox(width: 8),
                    Text(
                      'Suwi’s check',
                      style: gt(14, FontWeight.w600, GrowColors.ink),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                _CheckLine(
                  ok: g.hasNumber ?? false,
                  text: (g.hasNumber ?? false)
                      ? 'Has a number, so you’ll both know when it’s done'
                      : 'No number yet: you may not agree on when it’s done',
                ),
                if (g.fromFeedback != null)
                  _CheckLine(ok: true, text: g.fromFeedback!),
              ],
            ),
          ),
        ];
      case GoalStatus.changes:
        final s = g.suggestion;
        return [
          GrowCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _QuarterLine(q.label, trailing: _waitingFor(first)),
                const SizedBox(height: 10),
                _label(
                  'What $first will achieve by ${growDay(q.endsOn)}',
                  size: 15,
                ),
                const SizedBox(height: 6),
                text,
                if (s != null) ...[
                  const SizedBox(height: 10),
                  _Inset(
                    label: s.at.isEmpty
                        ? 'Your note'
                        : 'Your note · ${growDay(s.at)}',
                    text: '“${s.text}”',
                  ),
                ],
              ],
            ),
          ),
        ];
      case GoalStatus.approved:
        return [
          GrowCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _QuarterLine(q.label, trailing: _inProgress),
                const SizedBox(height: 10),
                text,
                const SizedBox(height: 12),
                _QuarterBar(q, today: today),
                if (g.approvedAt != null) ...[
                  const SizedBox(height: 10),
                  Text(
                    acts
                        ? 'You approved it on ${growDay(g.approvedAt!)}.'
                        : 'Approved on ${growDay(g.approvedAt!)}.',
                    style: gt(12, FontWeight.w400, GrowColors.ink3),
                  ),
                ],
              ],
            ),
          ),
          if (acts)
            _NotesCard(
              notes: g.managerNotes,
              onAdd: ({bool speak = false}) => _note(g, speak: speak),
            ),
          Text(
            q.lookBackOpen
                ? 'Yours opens once $first sends their look-back.'
                : '$first’s look-back opens ${growDay(q.lookBackOpensOn)}. Yours opens once they send it.',
            textAlign: TextAlign.center,
            style: gt(12, FontWeight.w400, GrowColors.ink3),
          ),
        ];
      case GoalStatus.lookedBack:
      case GoalStatus.reviewed:
        final lb = g.lookBack;
        final mr = g.managerReview;
        return [
          GrowCard(
            color: GrowColors.subtle,
            border: GrowColors.subtle,
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _QuarterLine(
                  'Goal · ${q.label}',
                  trailing: g.approvedAt == null
                      ? null
                      : Text(
                          '${acts ? 'You approved' : 'Approved'} ${growDay(g.approvedAt!)}',
                          style: gt(11, FontWeight.w400, GrowColors.ink3),
                        ),
                ),
                const SizedBox(height: 8),
                text,
                if (lb != null) ...[
                  const SizedBox(height: 12),
                  const Divider(height: 1, color: GrowColors.lineStrong),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          '$first’s look-back',
                          style: gt(14, FontWeight.w600, GrowColors.ink),
                        ),
                      ),
                      _RatingPill(lb.rating),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text(
                    lb.text,
                    style: gt(
                      13,
                      FontWeight.w400,
                      GrowColors.ink,
                      height: 19 / 13,
                    ),
                  ),
                  if (lb.sentAt.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Text(
                      'Sent ${growDay(lb.sentAt)}',
                      style: gt(11, FontWeight.w400, GrowColors.ink3),
                    ),
                  ],
                ],
              ],
            ),
          ),
          if (g.status == GoalStatus.lookedBack && acts) ...[
            _label('How did $first do?', size: 18),
            RatingChoices(
              value: _rating,
              onChanged: (r) => setState(() => _rating = r),
              theirPick: lb?.rating,
              theirName: first,
            ),
            _label('What should HR know?'),
            _WriteBox(
              controller: _comment,
              voice: _voice,
              minLines: 4,
              maxLength: 2000,
              hint:
                  'Results against the number, and anything outside $first’s control.',
            ),
            _Lock(
              'Only HR sees your rating and comment. $first never does. HR uses it for pay reviews and support plans.',
            ),
          ],
          if (mr != null)
            GrowCard(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          acts ? 'Your review for HR' : 'Manager’s review',
                          style: gt(14, FontWeight.w600, GrowColors.ink),
                        ),
                      ),
                      _RatingPill(mr.rating),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text(
                    mr.comment,
                    style: gt(
                      13,
                      FontWeight.w400,
                      GrowColors.ink,
                      height: 19 / 13,
                    ),
                  ),
                  if (mr.sentAt.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Text(
                      'Sent to HR · ${growDay(mr.sentAt)}',
                      style: gt(11, FontWeight.w400, GrowColors.ink3),
                    ),
                  ],
                ],
              ),
            ),
        ];
    }
  }
}

/// Suggest changes: a note the person reads; they edit the goal and send it
/// again. The manager never edits the goal itself.
class SuggestChangesScreen extends StatefulWidget {
  const SuggestChangesScreen({
    super.key,
    required this.api,
    required this.person,
    required this.goal,
  });
  final GrowApi api;
  final GrowPerson person;
  final Goal goal;

  @override
  State<SuggestChangesScreen> createState() => _SuggestChangesScreenState();
}

class _SuggestChangesScreenState extends State<SuggestChangesScreen> {
  late final _note = TextEditingController()
    ..addListener(() {
      if (mounted) setState(() {});
    });
  final _voice = GrowDictation();
  bool _sending = false;

  @override
  void dispose() {
    _note.dispose();
    _voice.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    setState(() => _sending = true);
    try {
      final r = await widget.api.suggestChanges(
        widget.person.userId,
        widget.goal.id,
        _note.text.trim(),
      );
      if (mounted) Navigator.of(context).pop(r);
    } catch (e) {
      if (mounted) growToast(context, e);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final first = _firstOf(widget.person.name);
    final q = widget.goal.quarterInfo;
    return GrowScaffold(
      title: 'Suggest changes',
      subtitle: q == null ? null : _range(q),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          _label(
            q == null
                ? 'What $first will achieve'
                : 'What $first will achieve by ${growDay(q.endsOn)}',
          ),
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: GrowColors.subtle,
              borderRadius: BorderRadius.circular(16),
            ),
            child: Text(
              widget.goal.text,
              style: gt(14, FontWeight.w400, GrowColors.ink, height: 20 / 14),
            ),
          ),
          const SizedBox(height: 18),
          Semantics(
            header: true,
            child: Text.rich(
              TextSpan(
                children: [
                  TextSpan(text: 'What should $first change? '),
                  TextSpan(
                    text: '($first sees this)',
                    style: gt(14, FontWeight.w400, GrowColors.ink3),
                  ),
                ],
              ),
              style: gt(16, FontWeight.w600, GrowColors.ink, height: 22 / 16),
            ),
          ),
          const SizedBox(height: 8),
          _WriteBox(
            controller: _note,
            voice: _voice,
            minLines: 4,
            maxLength: 800,
            hint: 'A line so $first knows what to change',
          ),
          const SizedBox(height: 12),
          _Lock(
            '$first sees your note with the goal, edits it and sends it to you again.',
          ),
        ],
      ),
      footer: GrowButton(
        label: 'Send to $first',
        busy: _sending,
        onPressed: _note.text.trim().length >= 5 ? _send : null,
      ),
    );
  }
}

class _CheckLine extends StatelessWidget {
  const _CheckLine({required this.ok, required this.text});
  final bool ok;
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 6),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 2),
          child: Icon(
            ok ? Icons.check_rounded : Icons.info_outline_rounded,
            size: 16,
            color: ok ? GrowColors.green : GrowColors.amber,
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            text,
            style: gt(13, FontWeight.w400, GrowColors.ink, height: 19 / 13),
          ),
        ),
      ],
    ),
  );
}
