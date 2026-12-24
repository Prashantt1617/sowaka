import 'package:flutter/material.dart';

import '../give/give_kit.dart';
import '../give/give_screens.dart';
import '../grow_api.dart';
import '../grow_kit.dart';
import 'person_screen.dart';

/// Give › Your team, for a manager: the team's overall month by month, then
/// every direct report with their overall, their self-review and what's still
/// to do for them. Any peers the manager was picked to review follow.
class TeamScreen extends StatefulWidget {
  const TeamScreen({
    super.key,
    required this.ctx,
    required this.people,
    this.period,
    required this.named,
    required this.minReplies,
  });

  final GiveContext ctx;

  /// Give's team list: the manager's reports ('review') and any peers ('team').
  final List<GivePerson> people;

  /// The open window's month, for the subtitle.
  final String? period;
  final bool named;
  final int minReplies;

  @override
  State<TeamScreen> createState() => _TeamScreenState();
}

class _TeamScreenState extends State<TeamScreen> {
  TeamView? _team;
  late List<GivePerson> _peers = [
    for (final p in widget.people)
      if (p.group != GiveGroup.review) p,
  ];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final t = await widget.ctx.api.team();
      if (mounted) setState(() => _team = t);
    } catch (_) {}
  }

  Future<void> _openReport(GivePerson p) async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => PersonScreen(
          api: widget.ctx.api,
          person: p,
          onOpenReview: widget.ctx.onOpenReview,
        ),
      ),
    );
    await _load();
  }

  Future<void> _openPeer(GivePerson p) async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => GiveProfileScreen(ctx: widget.ctx, person: p),
      ),
    );
    try {
      final v = await widget.ctx.api.give();
      if (!mounted) return;
      setState(
        () => _peers = [
          for (final p in _peers)
            v.team
                    .where((x) => x.userId == p.userId && x.group == p.group)
                    .firstOrNull ??
                p,
        ],
      );
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final t = _team;
    // Until the server answers, Give's own list stands in (without scores).
    final List<GivePerson> reports =
        t?.people ??
        [
          for (final p in widget.people)
            if (p.group == GiveGroup.review) p,
        ];
    final count = reports.length;
    return GrowScaffold(
      title: 'Your team',
      subtitle: [
        givePeople(count),
        if (widget.period != null) giveMonthYear(widget.period!),
      ].join(' · '),
      body: RefreshIndicator(
        color: GrowColors.brand,
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (t != null && t.months.isNotEmpty) ...[
              _TeamOverall(months: t.months),
              const SizedBox(height: 16),
            ],
            if (reports.isNotEmpty) ...[
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Semantics(
                        header: true,
                        child: Text(
                          'Your people',
                          style: gt(13, FontWeight.w600, GrowColors.ink3),
                        ),
                      ),
                    ),
                    const _Legend(),
                  ],
                ),
              ),
              for (var i = 0; i < reports.length; i++)
                _ReportRow(
                  person: reports[i],
                  seed: i,
                  scored: t != null,
                  onTap: () => _openReport(reports[i]),
                ),
            ],
            if (_peers.isNotEmpty) ...[
              const SizedBox(height: 16),
              giveGroupNote(
                GiveGroup.team,
                named: widget.named,
                minReplies: widget.minReplies,
              ),
              const SizedBox(height: 16),
              GiveListHeading(
                title: 'People you review',
                trailing:
                    '${_peers.where((p) => p.given).length} of ${_peers.length} given',
              ),
              for (var i = 0; i < _peers.length; i++)
                GivePersonRow(
                  person: _peers[i],
                  seed: i + reports.length,
                  onTap: () => _openPeer(_peers[i]),
                ),
            ],
          ],
        ),
      ),
    );
  }
}

class _Legend extends StatelessWidget {
  const _Legend();

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 12,
          height: 5,
          decoration: BoxDecoration(
            color: GrowColors.brand,
            borderRadius: BorderRadius.circular(3),
          ),
        ),
        const SizedBox(width: 5),
        Text('Others', style: gt(11, FontWeight.w400, GrowColors.ink3)),
        const SizedBox(width: 12),
        Container(
          width: 3,
          height: 11,
          decoration: BoxDecoration(
            color: GrowColors.ink,
            borderRadius: BorderRadius.circular(2),
          ),
        ),
        const SizedBox(width: 5),
        Text('Self', style: gt(11, FontWeight.w400, GrowColors.ink3)),
      ],
    ),
  );
}

/// The team's overall: the newest month's score, up or down since the first
/// month shown, and the line month by month.
class _TeamOverall extends StatelessWidget {
  const _TeamOverall({required this.months});
  final List<({String period, double score})> months;

  @override
  Widget build(BuildContext context) {
    final last = months.last;
    final first = months.first;
    final diff = ((last.score - first.score) * 10).round() / 10;
    final label = months.length < 2 || diff == 0
        ? 'Team overall ${last.score.toStringAsFixed(1)} out of 5'
        : 'Team overall ${last.score.toStringAsFixed(1)} out of 5, ${diff > 0 ? 'up' : 'down'} from ${first.score.toStringAsFixed(1)} in ${growMonth(first.period)}';
    return Semantics(
      container: true,
      label: label,
      child: ExcludeSemantics(
        child: Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: GrowColors.line),
            gradient: const LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: [Colors.white, Color(0xFFEEF6FB)],
            ),
          ),
          child: Column(
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Image.asset(giveTeamIcon, width: 40, height: 40),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      'Team overall',
                      style: gt(15, FontWeight.w600, GrowColors.ink),
                    ),
                  ),
                  Text(
                    last.score.toStringAsFixed(1),
                    style: gt(
                      32,
                      FontWeight.w700,
                      GrowColors.ink,
                      height: 36 / 32,
                    ).copyWith(letterSpacing: -1),
                  ),
                  Text('/5', style: gt(13, FontWeight.w400, GrowColors.ink3)),
                  if (months.length > 1 && diff != 0) ...[
                    const SizedBox(width: 8),
                    Container(
                      width: 24,
                      height: 24,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: diff > 0
                            ? GrowColors.greenTint
                            : GrowColors.amberTint,
                      ),
                      child: Icon(
                        diff > 0
                            ? Icons.arrow_upward_rounded
                            : Icons.arrow_downward_rounded,
                        size: 14,
                        color: diff > 0 ? GrowColors.green : GrowColors.amber,
                      ),
                    ),
                  ],
                ],
              ),
              if (months.length > 1) ...[
                const SizedBox(height: 10),
                SizedBox(
                  height: 48,
                  width: double.infinity,
                  child: CustomPaint(
                    painter: _LinePainter([for (final m in months) m.score]),
                  ),
                ),
                const SizedBox(height: 6),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    for (var i = 0; i < months.length; i++)
                      Text(
                        growMonth(months[i].period, short: true),
                        style: gt(
                          11,
                          i == months.length - 1
                              ? FontWeight.w600
                              : FontWeight.w400,
                          i == months.length - 1
                              ? GrowColors.brand
                              : GrowColors.ink3,
                        ),
                      ),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _LinePainter extends CustomPainter {
  _LinePainter(this.values);
  final List<double> values;

  @override
  void paint(Canvas canvas, Size size) {
    if (values.length < 2) return;
    final lo = values.reduce((a, b) => a < b ? a : b) - .25;
    final hi = values.reduce((a, b) => a > b ? a : b) + .1;
    const pad = 8.0;
    Offset at(int i) => Offset(
      pad + (size.width - 2 * pad) * i / (values.length - 1),
      size.height - 6 - (size.height - 12) * (values[i] - lo) / (hi - lo),
    );
    final path = Path()..moveTo(at(0).dx, at(0).dy);
    for (var i = 1; i < values.length; i++) {
      path.lineTo(at(i).dx, at(i).dy);
    }
    canvas.drawPath(
      path,
      Paint()
        ..color = GrowColors.brand
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.5
        ..strokeJoin = StrokeJoin.round
        ..strokeCap = StrokeCap.round,
    );
    canvas.drawCircle(
      at(values.length - 1),
      4,
      Paint()..color = GrowColors.brand,
    );
  }

  @override
  bool shouldRepaint(_LinePainter old) => old.values != values;
}

String _todoWord(String t) => switch (t) {
  'goal' => 'Review goal',
  'feedback' => 'Give feedback',
  'reviewers' => 'Pick reviewers',
  _ => t,
};

/// One report: a to-do badge on their face, their overall with a bar and a
/// mark for their self-review, then what's next for them.
class _ReportRow extends StatelessWidget {
  const _ReportRow({
    required this.person,
    required this.seed,
    required this.scored,
    required this.onTap,
  });
  final GivePerson person;
  final int seed;

  /// Whether scores have come (false while only Give's list is in hand).
  final bool scored;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = person;
    final m = p is TeamMemberView ? p : null;
    final score = m?.score;
    final self = m?.self;
    final n = p.todo.length;
    final selfLine = !scored
        ? null
        : score == null
        ? (self != null
              ? 'Not enough replies yet · Self ${self.toStringAsFixed(1)}'
              : 'Not enough replies yet')
        : (self != null
              ? 'Self ${self.toStringAsFixed(1)}'
              : 'No self-review yet');
    final next = n == 0
        ? 'All done for now'
        : 'Next: ${_todoWord(p.todo.first)}';
    final more = n > 1 ? ' · +${n - 1} more' : '';
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: GrowCard(
        onTap: onTap,
        padding: const EdgeInsets.all(14),
        semanticLabel: [
          p.name,
          if (scored)
            score == null
                ? 'Not enough replies yet'
                : 'Score ${score.toStringAsFixed(1)} out of 5',
          if (self != null) 'Self-review ${self.toStringAsFixed(1)}',
          n == 0
              ? 'All done for now'
              : '${p.todo.map(_todoWord).join(', ')} to do',
          'Open profile',
        ].join('. '),
        child: Column(
          children: [
            Row(
              children: [
                SizedBox(
                  width: 44,
                  height: 44,
                  child: Stack(
                    clipBehavior: Clip.none,
                    children: [
                      GrowAvatar.of(p, size: 40, seed: seed),
                      Positioned(
                        right: -2,
                        bottom: -2,
                        child: Container(
                          constraints: const BoxConstraints(minWidth: 20),
                          height: 20,
                          padding: const EdgeInsets.symmetric(horizontal: 5),
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            color: n == 0
                                ? GrowColors.green
                                : const Color(0xFFD97706),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: Colors.white, width: 2),
                          ),
                          child: n == 0
                              ? const Icon(
                                  Icons.check_rounded,
                                  size: 11,
                                  color: Colors.white,
                                )
                              : Text(
                                  '$n',
                                  style: gt(10, FontWeight.w600, Colors.white),
                                ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              p.name,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: gt(15, FontWeight.w600, GrowColors.ink),
                            ),
                          ),
                          if (scored)
                            Text(
                              score == null ? '–' : score.toStringAsFixed(1),
                              style: gt(15, FontWeight.w700, GrowColors.ink),
                            ),
                        ],
                      ),
                      if (scored) ...[
                        const SizedBox(height: 6),
                        _ScoreBar(score: score, self: self),
                        const SizedBox(height: 4),
                        Text(
                          selfLine!,
                          style: gt(11, FontWeight.w400, GrowColors.ink3),
                        ),
                      ] else if (p.role != null)
                        Text(
                          p.role!,
                          style: gt(12, FontWeight.w400, GrowColors.ink3),
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: 4),
                const Icon(
                  Icons.chevron_right_rounded,
                  size: 18,
                  color: GrowColors.ink3,
                ),
              ],
            ),
            const SizedBox(height: 10),
            const Divider(height: 1, color: GrowColors.subtle),
            const SizedBox(height: 10),
            Align(
              alignment: Alignment.centerLeft,
              child: Text.rich(
                TextSpan(
                  children: [
                    TextSpan(
                      text: next,
                      style: gt(
                        12,
                        FontWeight.w600,
                        n == 0 ? GrowColors.green : GrowColors.amber,
                      ),
                    ),
                    TextSpan(
                      text: more,
                      style: gt(12, FontWeight.w400, GrowColors.ink2),
                    ),
                  ],
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ScoreBar extends StatelessWidget {
  const _ScoreBar({required this.score, required this.self});
  final double? score;
  final double? self;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, c) {
      final w = c.maxWidth;
      return SizedBox(
        height: 14,
        child: Stack(
          clipBehavior: Clip.none,
          children: [
            Positioned(
              left: 0,
              right: 0,
              top: 4,
              child: Container(
                height: 6,
                decoration: BoxDecoration(
                  color: GrowColors.subtle,
                  borderRadius: BorderRadius.circular(6),
                ),
              ),
            ),
            if (score != null)
              Positioned(
                left: 0,
                top: 4,
                child: Container(
                  width: w * (score! / 5).clamp(0, 1),
                  height: 6,
                  decoration: BoxDecoration(
                    color: GrowColors.brand,
                    borderRadius: BorderRadius.circular(6),
                  ),
                ),
              ),
            if (self != null)
              Positioned(
                left: (w * (self! / 5).clamp(0, 1)) - 1.5,
                top: 0,
                child: Container(
                  width: 3,
                  height: 14,
                  decoration: BoxDecoration(
                    color: GrowColors.ink,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
          ],
        ),
      );
    },
  );
}
