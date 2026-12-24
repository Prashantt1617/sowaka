import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../grow_api.dart';
import '../grow_kit.dart';
import '../manage/team_screen.dart';
import 'give_kit.dart';
import 'grow_voice.dart';

/// Opens a manager's own monthly review of a report (the existing review flow).
typedef OpenReview = void Function(BuildContext context, String userId);

/// Grow › Give: everyone the person is asked to give feedback to this window.
class GiveTab extends StatefulWidget {
  const GiveTab({
    super.key,
    required this.api,
    required this.viewerName,
    required this.viewerInitials,
    this.viewerPhotoUrl,
    this.onOpenReview,
    this.onBadge,
  });

  final GrowApi api;
  final String viewerName;
  final String viewerInitials;
  final String? viewerPhotoUrl;
  final OpenReview? onOpenReview;

  /// How many are still to give, for the section's badge.
  final ValueChanged<int>? onBadge;

  @override
  State<GiveTab> createState() => _GiveTabState();
}

class _GiveTabState extends State<GiveTab> {
  GiveView? _view;
  Object? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final v = await widget.api.give();
      if (!mounted) return;
      setState(() {
        _view = v;
        _error = null;
      });
      widget.onBadge?.call(v.setUp && v.window != null ? v.left : 0);
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  Future<void> _push(Widget page) async {
    await Navigator.of(
      context,
    ).push(MaterialPageRoute<void>(builder: (_) => page));
    await _load();
  }

  GiveContext get _ctx => GiveContext(
    api: widget.api,
    viewerName: widget.viewerName,
    viewerInitials: widget.viewerInitials,
    viewerPhotoUrl: widget.viewerPhotoUrl,
    onOpenReview: widget.onOpenReview,
  );

  void _openGroup(GiveView v, GiveGroup group) {
    final period = v.window?.period;
    if (group == GiveGroup.team && v.teamKind == 'reports') {
      _push(
        TeamScreen(
          ctx: _ctx,
          people: v.team,
          period: period,
          named: v.teamNamed,
          minReplies: v.minReplies,
        ),
      );
      return;
    }
    final (people, named) = switch (group) {
      GiveGroup.stakeholders => (v.stakeholders, v.stakeholdersNamed),
      GiveGroup.collaborators => (v.collaborators, v.collaboratorsNamed),
      _ => (v.team, v.teamNamed),
    };
    _push(
      GiveGroupScreen(
        ctx: _ctx,
        group: group,
        people: people,
        named: named,
        minReplies: v.minReplies,
        period: period,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final v = _view;
    if (v == null) {
      return ColoredBox(
        color: GrowColors.canvas,
        child: _error != null
            ? GrowMessage(
                title: 'Couldn’t load your list',
                body: 'Check your connection.',
                onRetry: _load,
              )
            : const _GiveSkeleton(),
      );
    }
    if (!v.enabled || !v.setUp) {
      return const ColoredBox(
        color: GrowColors.canvas,
        child: GrowMessage(
          title: 'Feedback isn’t set up yet',
          body:
              'Your HR team sets up who gives feedback and when. You’ll see your list here once it opens.',
        ),
      );
    }
    final w = v.window;
    Widget groupTile(GiveGroup group, String title, List<GivePerson> people) {
      final done = people.where((p) => p.given).length;
      return _GroupTile(
        title: title,
        sub: givePeople(people.length),
        top: GrowAvatarStack(people: people, size: 26),
        pill: GiveDotPill.progress(done, people.length),
        semanticLabel:
            '$title, ${givePeople(people.length)}. $done of ${people.length} given',
        onTap: () => _openGroup(v, group),
      );
    }

    final tiles = <Widget>[
      if (v.manager case final m?)
        _GroupTile(
          title: 'Your manager',
          sub: m.name,
          top: Image.asset(giveManagerIcon, width: 30, height: 30),
          pill: GiveDotPill(
            m.given ? 'Given' : 'Pending',
            tone: m.given ? GiveTone.success : GiveTone.warning,
          ),
          semanticLabel:
              'Your manager, ${m.name}. ${m.given ? 'Given' : 'Pending'}. Open profile',
          onTap: () => _push(GiveProfileScreen(ctx: _ctx, person: m)),
        ),
      if (v.team.isNotEmpty) groupTile(GiveGroup.team, 'Your team', v.team),
      if (v.stakeholders.isNotEmpty)
        groupTile(GiveGroup.stakeholders, 'Stakeholders', v.stakeholders),
      if (v.collaborators.isNotEmpty)
        groupTile(GiveGroup.collaborators, 'Collaborators', v.collaborators),
    ];
    return ColoredBox(
      color: GrowColors.canvas,
      child: RefreshIndicator(
        color: GrowColors.brand,
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.baseline,
              textBaseline: TextBaseline.alphabetic,
              children: [
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(
                      'Who’s on your list',
                      style: gt(
                        16,
                        FontWeight.w600,
                        GrowColors.ink,
                        height: 22 / 16,
                      ),
                    ),
                  ),
                ),
                if (w != null)
                  Text(
                    '${v.given} of ${v.total} given · by ${growDay(w.closesOn)}',
                    style: gt(12, FontWeight.w400, GrowColors.ink3),
                  ),
              ],
            ),
            const SizedBox(height: 12),
            if (w == null)
              _BetweenWindows(view: v)
            else ...[
              if (v.self case final self?) ...[
                _SelfTile(
                  initials: widget.viewerInitials,
                  photoUrl: widget.viewerPhotoUrl,
                  given: self.given,
                  onTap: () => _push(
                    GiveFormScreen(
                      ctx: _ctx,
                      subject: GrowPerson(
                        userId: '',
                        name: widget.viewerName,
                        initials: widget.viewerInitials,
                        photoUrl: widget.viewerPhotoUrl,
                      ),
                      group: GiveGroup.self,
                    ),
                  ),
                ),
                const SizedBox(height: 12),
              ],
              if (tiles.isEmpty && v.self == null)
                const GrowMessage(
                  title: 'No one on your list this round',
                  body: 'Your manager or HR picks who you give feedback to.',
                )
              else
                _Grid(children: tiles),
            ],
          ],
        ),
      ),
    );
  }
}

/// While the list loads: the shape of the real cards.
class _GiveSkeleton extends StatelessWidget {
  const _GiveSkeleton();

  @override
  Widget build(BuildContext context) {
    Widget tile() => GrowCard(
      padding: const EdgeInsets.all(14),
      child: const Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          GiveBone(width: 70, height: 30),
          SizedBox(height: 12),
          GiveBone(width: 90),
          SizedBox(height: 6),
          GiveBone(width: 60, height: 10),
          SizedBox(height: 12),
          GiveBone(width: 50, height: 18),
        ],
      ),
    );
    return Semantics(
      label: 'Loading your list',
      child: ExcludeSemantics(
        child: ListView(
          padding: const EdgeInsets.all(16),
          physics: const NeverScrollableScrollPhysics(),
          children: [
            const Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                GiveBone(width: 140, height: 16),
                GiveBone(width: 110),
              ],
            ),
            const SizedBox(height: 16),
            const GiveBoneRow(),
            const SizedBox(height: 12),
            _Grid(children: [tile(), tile(), tile(), tile()]),
          ],
        ),
      ),
    );
  }
}

/// No window open: either all caught up (with when the next one runs), or the
/// last one closed with some left ungiven.
class _BetweenWindows extends StatelessWidget {
  const _BetweenWindows({required this.view});
  final GiveView view;

  @override
  Widget build(BuildContext context) {
    final closed = view.closed;
    if (closed != null && closed.missed > 0) {
      return GrowCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    '${growMonth(closed.period)} feedback',
                    style: gt(15, FontWeight.w600, GrowColors.ink),
                  ),
                ),
                const _ClosedPill(),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              'The window closed on ${growDay(closed.closesOn, year: true)}. You didn’t give ${closed.missed} of your ${closed.total} ${closed.total == 1 ? 'review' : 'reviews'}. If you need more time, ask HR to reopen it for you.',
              style: gt(13, FontWeight.w400, GrowColors.ink2, height: 19 / 13),
            ),
          ],
        ),
      );
    }
    final opens = view.nextOpensOn;
    final closes = view.nextClosesOn;
    return GrowCard(
      padding: const EdgeInsets.fromLTRB(20, 24, 20, 24),
      child: Column(
        children: [
          Image.asset(giveStar, width: 48, height: 48),
          const SizedBox(height: 12),
          Text(
            'You’re all caught up',
            textAlign: TextAlign.center,
            style: gt(16, FontWeight.w600, GrowColors.ink),
          ),
          const SizedBox(height: 6),
          Text(
            opens == null
                ? 'Your HR team hasn’t set the next feedback window yet.'
                : closes == null
                ? 'The next feedback window opens on ${growDay(opens, year: true)}.'
                : 'The next feedback window runs from ${growDay(opens)} to ${growDay(closes, year: true)}.',
            textAlign: TextAlign.center,
            style: gt(13, FontWeight.w400, GrowColors.ink2, height: 19 / 13),
          ),
        ],
      ),
    );
  }
}

class _ClosedPill extends StatelessWidget {
  const _ClosedPill();

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
    decoration: BoxDecoration(
      color: GrowColors.subtle,
      borderRadius: BorderRadius.circular(999),
    ),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 6,
          height: 6,
          decoration: const BoxDecoration(
            color: GrowColors.ink3,
            shape: BoxShape.circle,
          ),
        ),
        const SizedBox(width: 5),
        Text(
          'Closed',
          style: gt(11, FontWeight.w600, GrowColors.ink2, height: 16 / 11),
        ),
      ],
    ),
  );
}

/// What every Give screen needs: the client, who's giving, and how to open a monthly review.
class GiveContext {
  const GiveContext({
    required this.api,
    required this.viewerName,
    required this.viewerInitials,
    this.viewerPhotoUrl,
    this.onOpenReview,
  });
  final GrowApi api;
  final String viewerName;
  final String viewerInitials;
  final String? viewerPhotoUrl;
  final OpenReview? onOpenReview;
  String get viewerFirst => viewerName.trim().split(RegExp(r'\s+')).first;
}

class _Grid extends StatelessWidget {
  const _Grid({required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Column(
    children: [
      for (var i = 0; i < children.length; i += 2) ...[
        if (i > 0) const SizedBox(height: 12),
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(child: children[i]),
              const SizedBox(width: 12),
              Expanded(
                child: i + 1 < children.length
                    ? children[i + 1]
                    : const SizedBox(),
              ),
            ],
          ),
        ),
      ],
    ],
  );
}

class _SelfTile extends StatelessWidget {
  const _SelfTile({
    required this.initials,
    this.photoUrl,
    required this.given,
    required this.onTap,
  });
  final String initials;
  final String? photoUrl;
  final bool given;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => GrowCard(
    onTap: onTap,
    padding: const EdgeInsets.all(14),
    semanticLabel: 'Yourself. Self-review. ${given ? 'Given' : 'Pending'}',
    child: Row(
      children: [
        Container(
          padding: const EdgeInsets.all(2),
          decoration: const BoxDecoration(
            shape: BoxShape.circle,
            color: GrowColors.brandSubtle,
          ),
          child: Container(
            padding: const EdgeInsets.all(2),
            decoration: const BoxDecoration(
              shape: BoxShape.circle,
              color: Colors.white,
            ),
            child: GrowSelfFace(
              initials: initials,
              photoUrl: photoUrl,
              size: 40,
            ),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Yourself',
                style: gt(15, FontWeight.w600, GrowColors.ink, height: 20 / 15),
              ),
              Text(
                'Just you',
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
        GiveDotPill(
          given ? 'Given' : 'Pending',
          tone: given ? GiveTone.success : GiveTone.warning,
        ),
        const SizedBox(width: 4),
        const Icon(
          Icons.chevron_right_rounded,
          size: 18,
          color: GrowColors.ink3,
        ),
      ],
    ),
  );
}

class _GroupTile extends StatelessWidget {
  const _GroupTile({
    required this.title,
    required this.sub,
    required this.top,
    required this.pill,
    required this.semanticLabel,
    required this.onTap,
  });

  final String title;
  final String sub;
  final Widget top;
  final Widget pill;
  final String semanticLabel;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => GrowCard(
    onTap: onTap,
    semanticLabel: semanticLabel,
    padding: const EdgeInsets.all(14),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            top,
            const Spacer(),
            const Icon(
              Icons.chevron_right_rounded,
              size: 18,
              color: GrowColors.ink3,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Text(
          title,
          style: gt(15, FontWeight.w600, GrowColors.ink, height: 20 / 15),
        ),
        Text(
          sub,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: gt(12, FontWeight.w400, GrowColors.ink3, height: 16 / 12),
        ),
        const SizedBox(height: 10),
        pill,
      ],
    ),
  );
}

/// One person you give feedback to: their face, name and role, then whether
/// your feedback is given or pending.
class GivePersonRow extends StatelessWidget {
  const GivePersonRow({
    super.key,
    required this.person,
    required this.seed,
    required this.onTap,
  });
  final GivePerson person;
  final int seed;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = person;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: GrowCard(
        onTap: onTap,
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
        semanticLabel:
            '${[p.name, ?p.role].join(', ')}. Your feedback ${p.given ? 'given' : 'pending'}. Open profile',
        child: Column(
          children: [
            Row(
              children: [
                GrowAvatar.of(p, size: 40, seed: seed),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        p.name,
                        style: gt(
                          15,
                          FontWeight.w600,
                          GrowColors.ink,
                          height: 20 / 15,
                        ),
                      ),
                      if (p.role != null)
                        Text(
                          p.role!,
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
                const Icon(
                  Icons.chevron_right_rounded,
                  size: 18,
                  color: GrowColors.ink3,
                ),
              ],
            ),
            const SizedBox(height: 8),
            const Divider(height: 1, color: GrowColors.subtle),
            const SizedBox(height: 8),
            Row(
              children: [
                Container(
                  width: 16,
                  height: 16,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: p.given
                        ? GrowColors.greenTint
                        : GrowColors.amberTint,
                  ),
                  child: Icon(
                    p.given ? Icons.check_rounded : Icons.schedule_rounded,
                    size: 11,
                    color: p.given ? GrowColors.green : GrowColors.amber,
                  ),
                ),
                const SizedBox(width: 6),
                Text(
                  p.given ? 'Your feedback given' : 'Your feedback pending',
                  style: gt(12, FontWeight.w400, GrowColors.ink2),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// "People you review" with how many are given, as a small heading.
class GiveListHeading extends StatelessWidget {
  const GiveListHeading({super.key, required this.title, this.trailing});
  final String title;
  final String? trailing;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 8),
    child: Row(
      children: [
        Expanded(
          child: Semantics(
            header: true,
            child: Text(title, style: gt(13, FontWeight.w600, GrowColors.ink3)),
          ),
        ),
        if (trailing != null)
          Text(trailing!, style: gt(12, FontWeight.w400, GrowColors.ink3)),
      ],
    ),
  );
}

/// Who sees the giver's name in a group, as the list's top note.
Widget giveGroupNote(
  GiveGroup group, {
  required bool named,
  required int minReplies,
}) {
  if (named) {
    return GiveIconNote(
      icon: giveGroupIcon(group),
      title: 'They’ll see your name',
      body: 'Your name shows with what you write.',
    );
  }
  if (group == GiveGroup.team) {
    return GrowNote(
      icon: Icons.lock_outline_rounded,
      title:
          'Your name stays hidden. Each person sees only an average, once $minReplies people reply.',
    );
  }
  return GiveIconNote(
    icon: giveGroupIcon(group),
    title: 'Your name stays hidden',
    body: 'Each person sees an average once $minReplies people reply.',
  );
}

/// Give › a group: the people in it, given or pending, in the order they came.
class GiveGroupScreen extends StatefulWidget {
  const GiveGroupScreen({
    super.key,
    required this.ctx,
    required this.group,
    required this.people,
    required this.named,
    required this.minReplies,
    this.period,
  });

  final GiveContext ctx;
  final GiveGroup group;
  final List<GivePerson> people;
  final bool named;
  final int minReplies;

  /// The open window's month, for the subtitle.
  final String? period;

  @override
  State<GiveGroupScreen> createState() => _GiveGroupScreenState();
}

class _GiveGroupScreenState extends State<GiveGroupScreen> {
  late List<GivePerson> _people = widget.people;

  Future<void> _open(GivePerson p) async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => GiveProfileScreen(ctx: widget.ctx, person: p),
      ),
    );
    try {
      final v = await widget.ctx.api.give();
      final all = [
        ?v.manager,
        ...v.team,
        ...v.stakeholders,
        ...v.collaborators,
      ];
      if (!mounted) return;
      setState(
        () => _people = [
          for (final p in _people)
            all
                    .where((x) => x.userId == p.userId && x.group == p.group)
                    .firstOrNull ??
                p,
        ],
      );
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final given = _people.where((p) => p.given).length;
    final title = widget.group.title;
    return GrowScaffold(
      title: title,
      subtitle: [
        givePeople(_people.length),
        if (widget.period != null) giveMonthYear(widget.period!),
      ].join(' · '),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          giveGroupNote(
            widget.group,
            named: widget.named,
            minReplies: widget.minReplies,
          ),
          const SizedBox(height: 16),
          GiveListHeading(
            title: 'People you review',
            trailing: '$given of ${_people.length} given',
          ),
          for (var i = 0; i < _people.length; i++)
            GivePersonRow(
              person: _people[i],
              seed: i,
              onTap: () => _open(_people[i]),
            ),
          const SizedBox(height: 8),
          Text(
            'Your manager picked these people for you. Open anyone to see what you gave them before.',
            style: gt(12, FontWeight.w400, GrowColors.ink3, height: 17 / 12),
          ),
        ],
      ),
    );
  }
}

/// Who someone is to the viewer, after their role: "Your manager", "Your team".
String giveRelation(String relation) => switch (relation) {
  'manager' => 'Your manager',
  'stakeholders' => 'Stakeholder',
  'collaborators' => 'Collaborator',
  'self' => 'Self-review',
  _ => 'Your team',
};

/// A person you give feedback to: this window's state and what you gave them before.
class GiveProfileScreen extends StatefulWidget {
  const GiveProfileScreen({super.key, required this.ctx, required this.person});
  final GiveContext ctx;
  final GivePerson person;

  @override
  State<GiveProfileScreen> createState() => _GiveProfileScreenState();
}

class _GiveProfileScreenState extends State<GiveProfileScreen> {
  GivePage? _page;
  Object? _error;
  int _month = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final p = await widget.ctx.api.givePage(
        widget.person.userId,
        widget.person.group,
      );
      if (mounted) setState(() => _page = p);
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  Future<void> _give() async {
    final p = _page!;
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => GiveFormScreen(
          ctx: widget.ctx,
          subject: p.subject,
          group: p.group,
          page: p,
        ),
      ),
    );
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final person = widget.person;
    final p = _page;
    final first = person.firstName;
    Widget body;
    if (p == null) {
      body = _error != null
          ? GrowMessage(
              title: 'Couldn’t load',
              body: _error is GrowApiError
                  ? (_error! as GrowApiError).message
                  : 'Check your connection.',
              onRetry: _load,
            )
          : const Center(
              child: CircularProgressIndicator(color: GrowColors.brand),
            );
    } else {
      final month = p.window == null ? null : growMonth(p.window!.period);
      final joined = p.joinedOn == null
          ? null
          : 'joined ${giveMonthYear(p.joinedOn!.substring(0, 7))}';
      final lock = p.toManager && !p.named
          ? 'Only you see this page. $first never sees who said what, only an average once ${p.minReplies} people reply.'
          : 'Only you see this page. It shows just the feedback you gave $first, not what others said or their score.';
      final h = p.history.isEmpty
          ? null
          : p.history[_month.clamp(0, p.history.length - 1)];
      body = ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Semantics(
            container: true,
            child: Column(
              children: [
                const SizedBox(height: 8),
                GrowAvatar.of(person, size: 64),
                const SizedBox(height: 8),
                Text(
                  person.name,
                  textAlign: TextAlign.center,
                  style: gt(18, FontWeight.w600, GrowColors.ink),
                ),
                const SizedBox(height: 2),
                Text(
                  [
                    ?p.subject.role,
                    joined ?? giveRelation(p.relation),
                  ].join(' · '),
                  textAlign: TextAlign.center,
                  style: gt(12, FontWeight.w400, GrowColors.ink3),
                ),
                const SizedBox(height: 4),
              ],
            ),
          ),
          const SizedBox(height: 12),
          if (p.canGive && p.window != null) ...[
            _StatusBar(
              bg: GrowColors.amberTint,
              lead: Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  _daysLeft(p.window!.closesOn),
                  style: gt(11, FontWeight.w600, GrowColors.amber),
                ),
              ),
              text: p.firstTime
                  ? 'First feedback for $first'
                  : '$month feedback pending',
            ),
            const SizedBox(height: 12),
          ] else if (p.sentAt != null) ...[
            _StatusBar(
              bg: GrowColors.greenTint,
              lead: Container(
                width: 20,
                height: 20,
                decoration: const BoxDecoration(
                  color: Colors.white,
                  shape: BoxShape.circle,
                ),
                child: const Icon(
                  Icons.check_rounded,
                  size: 13,
                  color: GrowColors.green,
                ),
              ),
              text: '$month feedback given',
              after: ' · ${growDay(p.sentAt!)}',
            ),
            const SizedBox(height: 12),
          ],
          Row(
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
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  lock,
                  style: gt(
                    12,
                    FontWeight.w400,
                    GrowColors.ink3,
                    height: 17 / 12,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),
          if (h == null)
            _FirstTime(first: first, joinedOn: p.joinedOn)
          else ...[
            Row(
              children: [
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(
                      'What you gave $first',
                      style: gt(13, FontWeight.w600, GrowColors.ink3),
                    ),
                  ),
                ),
                PopupMenuButton<int>(
                  tooltip: 'Pick a month',
                  initialValue: _month,
                  onSelected: (i) => setState(() => _month = i),
                  position: PopupMenuPosition.under,
                  color: Colors.white,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                  itemBuilder: (_) => [
                    for (var i = 0; i < p.history.length; i++)
                      PopupMenuItem(
                        value: i,
                        child: Text(
                          giveMonthYear(p.history[i].period, long: true),
                          style: gt(13, FontWeight.w400, GrowColors.ink),
                        ),
                      ),
                  ],
                  child: Container(
                    height: 36,
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(color: GrowColors.line),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          giveMonthYear(h.period, long: true),
                          style: gt(13, FontWeight.w600, GrowColors.ink),
                        ),
                        const SizedBox(width: 4),
                        const Icon(
                          Icons.keyboard_arrow_down_rounded,
                          size: 18,
                          color: GrowColors.ink2,
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            _HistoryCard(h: h),
          ],
        ],
      );
    }
    return GrowScaffold(
      title: person.name,
      body: body,
      footer: p == null || !p.canGive || p.sentAt != null
          ? null
          : GrowButton(label: 'Give $first feedback', onPressed: _give),
    );
  }
}

class _StatusBar extends StatelessWidget {
  const _StatusBar({
    required this.bg,
    required this.lead,
    required this.text,
    this.after,
  });
  final Color bg;
  final Widget lead;
  final String text;
  final String? after;

  @override
  Widget build(BuildContext context) => Container(
    constraints: const BoxConstraints(minHeight: 44),
    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
    decoration: BoxDecoration(
      color: bg,
      borderRadius: BorderRadius.circular(12),
    ),
    child: Row(
      children: [
        lead,
        const SizedBox(width: 10),
        Expanded(
          child: Text.rich(
            TextSpan(
              children: [
                TextSpan(
                  text: text,
                  style: gt(13, FontWeight.w600, GrowColors.ink),
                ),
                if (after != null)
                  TextSpan(
                    text: after,
                    style: gt(13, FontWeight.w400, GrowColors.ink2),
                  ),
              ],
            ),
          ),
        ),
      ],
    ),
  );
}

class _FirstTime extends StatelessWidget {
  const _FirstTime({required this.first, this.joinedOn});
  final String first;
  final String? joinedOn;

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(16),
      border: Border.all(color: GrowColors.lineStrong),
    ),
    child: Padding(
      padding: const EdgeInsets.fromLTRB(20, 28, 20, 28),
      child: Column(
        children: [
          Container(
            width: 56,
            height: 56,
            decoration: const BoxDecoration(
              color: GrowColors.brandSubtle,
              shape: BoxShape.circle,
            ),
            child: const Icon(
              Icons.chat_bubble_outline_rounded,
              color: GrowColors.brand,
            ),
          ),
          const SizedBox(height: 8),
          Text(
            'Your first feedback for $first',
            textAlign: TextAlign.center,
            style: gt(15, FontWeight.w600, GrowColors.ink),
          ),
          const SizedBox(height: 4),
          Text(
            [
              if (joinedOn != null)
                '$first joined in ${growMonth(joinedOn!.substring(0, 7))}.',
              'Once you give feedback, it shows up here, month by month.',
            ].join(' '),
            textAlign: TextAlign.center,
            style: gt(13, FontWeight.w400, GrowColors.ink2, height: 19 / 13),
          ),
        ],
      ),
    ),
  );
}

String _daysLeft(String closesOn) {
  final d = growDaysUntil(closesOn);
  if (d < 0) return 'Closed';
  if (d == 0) return 'Last day';
  return d == 1 ? '1 day left' : '$d days left';
}

class _HistoryCard extends StatelessWidget {
  const _HistoryCard({required this.h});
  final GiveHistory h;

  @override
  Widget build(BuildContext context) => GrowCard(
    padding: const EdgeInsets.fromLTRB(14, 12, 14, 14),
    semanticLabel: 'Your feedback for ${giveMonthYear(h.period, long: true)}',
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          giveMonthYear(h.period, long: true),
          style: gt(12, FontWeight.w600, GrowColors.ink3),
        ),
        for (var i = 0; i < h.answers.length; i++) ...[
          Padding(
            padding: EdgeInsets.only(top: i == 0 ? 6 : 10),
            child: i == 0
                ? null
                : const Divider(height: 1, color: GrowColors.subtle),
          ),
          if (i > 0) const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: Text(
                  h.answers[i].question,
                  style: gt(
                    14,
                    FontWeight.w600,
                    GrowColors.ink,
                    height: 20 / 14,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              GiveDots(h.answers[i].score),
            ],
          ),
          const SizedBox(height: 4),
          if (h.answers[i].comment != null)
            Text(
              '“${h.answers[i].comment}”',
              style: gt(13, FontWeight.w400, GrowColors.ink2, height: 19 / 13),
            )
          else
            Text(
              'No comment on this one',
              style: gt(12, FontWeight.w400, GrowColors.ink3),
            ),
        ],
      ],
    ),
  );
}

const _words = ['Needs work', 'Fair', 'Good', 'Very good', 'Excellent'];

/// The feedback form: each question gets 1–5 stars and an optional comment,
/// typed or spoken (Suwi tidies a spoken one and, when anonymous, takes out
/// anything that could identify the giver).
class GiveFormScreen extends StatefulWidget {
  const GiveFormScreen({
    super.key,
    required this.ctx,
    required this.subject,
    required this.group,
    this.page,
  });

  final GiveContext ctx;
  final GrowPerson subject;
  final GiveGroup group;

  /// Already loaded (from the profile); else the form loads it.
  final GivePage? page;

  @override
  State<GiveFormScreen> createState() => _GiveFormScreenState();
}

class _Answer {
  int score = 0;
  final comment = TextEditingController();

  /// What was said, when the comment came from speaking (for Edit and "What you said").
  String? said;
  List<String>? refinedChanges;
}

class _GiveFormScreenState extends State<GiveFormScreen> {
  GivePage? _page;
  Object? _error;
  final _answers = <String, _Answer>{};
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    _page = widget.page;
    if (_page == null) _load();
  }

  Future<void> _load() async {
    try {
      final p = await widget.ctx.api.givePage(
        widget.subject.userId.isEmpty ? 'me' : widget.subject.userId,
        widget.group,
      );
      if (mounted) setState(() => _page = p);
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  @override
  void dispose() {
    for (final a in _answers.values) {
      a.comment.dispose();
    }
    super.dispose();
  }

  _Answer _a(String id) => _answers.putIfAbsent(id, _Answer.new);

  bool get _self => widget.group == GiveGroup.self;

  Future<void> _speak(GiveQuestion q) async {
    final p = _page!;
    final r = await growSpeak(
      context,
      api: widget.ctx.api,
      question: q.text,
      anonymous: !p.named,
      seconds: p.voiceSeconds,
    );
    if (r == null || !mounted) return;
    setState(() {
      _a(q.id).comment.text = r.text;
      _a(q.id).said = r.said;
      _a(q.id).refinedChanges = r.changes;
    });
  }

  /// Edit Suwi's version on the check screen, as it was left.
  Future<void> _edit(GiveQuestion q) async {
    final p = _page!;
    final a = _a(q.id);
    final r = await Navigator.of(context).push<GrowSpoken>(
      MaterialPageRoute(
        fullscreenDialog: true,
        builder: (_) => GrowCheckScreen(
          api: widget.ctx.api,
          question: q.text,
          said: a.said ?? a.comment.text,
          anonymous: !p.named,
          seconds: p.voiceSeconds,
          initial: Refined(
            text: a.comment.text,
            changes: a.refinedChanges ?? const [],
            refined: true,
          ),
          startEditing: true,
        ),
      ),
    );
    if (r == null || !mounted) return;
    setState(() {
      a.comment.text = r.text;
      a.said = r.said;
      a.refinedChanges = r.changes;
    });
  }

  Future<void> _send() async {
    final p = _page!;
    setState(() => _sending = true);
    try {
      final r = await widget.ctx.api.sendGive(p.subject.userId, p.group, [
        for (final q in p.questions)
          (
            questionId: q.id,
            score: _a(q.id).score,
            comment: _a(q.id).comment.text,
          ),
      ]);
      GiveView? after;
      try {
        after = await widget.ctx.api.give();
      } catch (_) {}
      if (!mounted) return;
      await Navigator.of(context).pushReplacement(
        MaterialPageRoute<void>(
          builder: (_) => GiveSentScreen(
            ctx: widget.ctx,
            page: p,
            closesOn: r.closesOn,
            after: after,
          ),
        ),
      );
    } catch (e) {
      if (mounted) growToast(context, e);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = _page;
    if (p == null) {
      return GrowScaffold(
        title: _self ? 'About you' : widget.subject.firstName,
        body: _error != null
            ? GrowMessage(
                title: 'Couldn’t load',
                body: _error is GrowApiError
                    ? (_error! as GrowApiError).message
                    : 'Check your connection.',
                onRetry: _load,
              )
            : const Center(
                child: CircularProgressIndicator(color: GrowColors.brand),
              ),
      );
    }
    final first = p.subject.firstName;
    final manager = (p.managerName ?? 'Your manager').split(' ').first;
    final left = p.questions.where((q) => _a(q.id).score == 0).length;
    final lock = _self
        ? GiveIconNote(
            icon: giveManagerIcon,
            title: '$manager will see this',
            body:
                'They see it next to what others said. It doesn’t change your score.',
          )
        : p.named
        ? GiveIconNote(
            icon: giveGroupIcon(p.group),
            title: '$first sees your name',
            body: 'Your name shows with what you write.',
          )
        : GiveIconNote(
            icon: giveLock,
            title: 'Your name stays hidden',
            body:
                '$first sees an average once ${p.minReplies} people have responded.',
          );
    return GrowScaffold(
      title: _self ? 'About you' : first,
      subtitle: _self
          ? [
              'Self-review',
              if (p.window != null) giveMonthYear(p.window!.period),
            ].join(' · ')
          : giveRelation(p.relation),
      body: !p.canGive
          ? GrowMessage(
              title: p.sentAt != null ? 'Already sent' : 'Not open right now',
              body: p.sentAt != null
                  ? 'You sent this on ${growDay(p.sentAt!)}.'
                  : 'You can give feedback once the window opens.',
            )
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                lock,
                const SizedBox(height: 16),
                for (var i = 0; i < p.questions.length; i++) ...[
                  _QuestionCard(
                    num: i + 1,
                    question: p.questions[i],
                    answer: _a(p.questions[i].id),
                    onScore: (s) =>
                        setState(() => _a(p.questions[i].id).score = s),
                    onSpeak: () => _speak(p.questions[i]),
                    onEdit: () => _edit(p.questions[i]),
                    onChanged: () => setState(() {}),
                  ),
                  const SizedBox(height: 12),
                ],
                Text(
                  _self || p.named
                      ? 'Tap the mic on any question and just talk. Suwi tidies it up for you. Your recording isn’t stored.'
                      : 'Tap the mic on any question and just talk. Suwi tidies it up and takes out anything that could identify you. Your recording isn’t stored.',
                  style: gt(
                    12,
                    FontWeight.w400,
                    GrowColors.ink3,
                    height: 17 / 12,
                  ),
                ),
              ],
            ),
      footer: !p.canGive
          ? null
          : GrowButton(
              label: left > 0
                  ? 'Rate $left more to send'
                  : _self
                  ? 'Send self-review'
                  : 'Send feedback',
              busy: _sending,
              onPressed: left == 0 ? _send : null,
            ),
    );
  }
}

class _QuestionCard extends StatelessWidget {
  const _QuestionCard({
    required this.num,
    required this.question,
    required this.answer,
    required this.onScore,
    required this.onSpeak,
    required this.onEdit,
    required this.onChanged,
  });

  final int num;
  final GiveQuestion question;
  final _Answer answer;
  final ValueChanged<int> onScore;
  final VoidCallback onSpeak;
  final VoidCallback onEdit;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final refined =
        answer.refinedChanges != null && answer.comment.text.isNotEmpty;
    return GrowCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 22,
                height: 22,
                alignment: Alignment.center,
                decoration: const BoxDecoration(
                  color: GrowColors.brandSubtle,
                  shape: BoxShape.circle,
                ),
                child: Text(
                  '$num',
                  style: gt(11, FontWeight.w600, GrowColors.brand),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  question.text,
                  style: gt(
                    15,
                    FontWeight.w600,
                    GrowColors.ink,
                    height: 21 / 15,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              for (var i = 1; i <= 5; i++)
                Semantics(
                  button: true,
                  selected: answer.score == i,
                  label: '$i of 5, ${_words[i - 1]}',
                  child: InkResponse(
                    radius: 22,
                    onTap: () {
                      HapticFeedback.selectionClick();
                      onScore(i);
                    },
                    child: Padding(
                      padding: const EdgeInsets.all(4),
                      child: Icon(
                        i <= answer.score
                            ? Icons.star_rounded
                            : Icons.star_outline_rounded,
                        size: 32,
                        color: i <= answer.score
                            ? GrowColors.brand
                            : GrowColors.lineStrong,
                      ),
                    ),
                  ),
                ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  answer.score == 0 ? 'Tap to rate' : _words[answer.score - 1],
                  style: gt(
                    13,
                    FontWeight.w600,
                    answer.score == 0 ? GrowColors.ink3 : GrowColors.brand,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          if (refined)
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: GrowColors.brandSubtle,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Image.asset(growSuwi, width: 16, height: 16),
                      const SizedBox(width: 6),
                      Text(
                        'Refined by Suwi',
                        style: gt(12, FontWeight.w600, GrowColors.brand),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text(
                    answer.comment.text,
                    style: gt(
                      14,
                      FontWeight.w400,
                      GrowColors.ink,
                      height: 20 / 14,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Wrap(
                    spacing: 4,
                    children: [
                      TextButton(
                        onPressed: onSpeak,
                        child: Text(
                          'Record again',
                          style: gt(13, FontWeight.w600, GrowColors.brand),
                        ),
                      ),
                      TextButton(
                        onPressed: onEdit,
                        child: Text(
                          'Edit',
                          style: gt(13, FontWeight.w600, GrowColors.brand),
                        ),
                      ),
                      TextButton(
                        onPressed: () {
                          answer.comment.clear();
                          answer.said = null;
                          answer.refinedChanges = null;
                          onChanged();
                        },
                        child: Text(
                          'Remove',
                          style: gt(13, FontWeight.w600, GrowColors.red),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            )
          else
            TextField(
              controller: answer.comment,
              minLines: 2,
              maxLines: 6,
              maxLength: 1500,
              onChanged: (_) => onChanged(),
              style: gt(14, FontWeight.w400, GrowColors.ink, height: 20 / 14),
              decoration: InputDecoration(
                hintText: 'Speak or type an example. Optional.',
                hintStyle: gt(14, FontWeight.w400, GrowColors.ink3),
                counterText: '',
                filled: true,
                fillColor: GrowColors.canvas,
                contentPadding: const EdgeInsets.fromLTRB(12, 10, 4, 10),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: const BorderSide(color: GrowColors.line),
                ),
                enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: const BorderSide(color: GrowColors.line),
                ),
                suffixIcon: IconButton(
                  tooltip: 'Speak an example for ${question.text}',
                  onPressed: onSpeak,
                  icon: const Icon(
                    Icons.mic_none_rounded,
                    color: GrowColors.brand,
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// "Feedback sent": who sees it and when, the count, and who's next.
class GiveSentScreen extends StatelessWidget {
  const GiveSentScreen({
    super.key,
    required this.ctx,
    required this.page,
    required this.closesOn,
    this.after,
  });
  final GiveContext ctx;
  final GivePage page;
  final String closesOn;
  final GiveView? after;

  @override
  Widget build(BuildContext context) {
    final self = page.group == GiveGroup.self;
    final first = page.subject.firstName;
    final manager = (page.managerName ?? 'Your manager').split(' ').first;
    final when = growDay(closesOn, year: true);
    final line = self
        ? 'Thanks, ${ctx.viewerFirst}. $manager will see it with the rest of your feedback after $when.'
        : page.named
        ? 'Thanks, ${ctx.viewerFirst}. $first will see it after the window closes on $when.'
        : page.toManager
        ? 'Thanks, ${ctx.viewerFirst}. $first will see it in the team’s average after the window closes on $when.'
        : 'Thanks, ${ctx.viewerFirst}. $first will see it in an average after the window closes on $when.';
    final a = after;
    // Who's next, in the list's order: the self-review, the manager, the team
    // (a manager's monthly reviews too), stakeholders, collaborators.
    String? nextLabel;
    VoidCallback? openNext;
    if (a != null) {
      final nav = Navigator.of(context);
      if (a.self != null && !a.self!.given && !self) {
        nextLabel = 'Next: Your self-review';
        openNext = () => nav.pushReplacement(
          MaterialPageRoute<void>(
            builder: (_) => GiveFormScreen(
              ctx: ctx,
              subject: GrowPerson(
                userId: '',
                name: ctx.viewerName,
                initials: ctx.viewerInitials,
                photoUrl: ctx.viewerPhotoUrl,
              ),
              group: GiveGroup.self,
            ),
          ),
        );
      } else {
        final next =
            [?a.manager, ...a.team, ...a.stakeholders, ...a.collaborators]
                .where((p) => !p.given)
                .where(
                  (p) =>
                      p.group != GiveGroup.review || ctx.onOpenReview != null,
                )
                .firstOrNull;
        if (next != null && next.group == GiveGroup.review) {
          nextLabel = 'Next: ${next.name}’s monthly review';
          openNext = () {
            nav.pop();
            ctx.onOpenReview!(nav.context, next.userId);
          };
        } else if (next != null) {
          nextLabel = 'Next: ${next.name}';
          openNext = () => nav.pushReplacement(
            MaterialPageRoute<void>(
              builder: (_) => GiveProfileScreen(ctx: ctx, person: next),
            ),
          );
        }
      }
    }
    return Scaffold(
      backgroundColor: Colors.white,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            children: [
              const Spacer(),
              Image.asset(giveStar, width: 64, height: 64),
              const SizedBox(height: 16),
              Semantics(
                header: true,
                child: Text(
                  self ? 'Self-review sent' : 'Feedback sent',
                  style: gt(22, FontWeight.w600, GrowColors.ink),
                ),
              ),
              const SizedBox(height: 8),
              Text(
                line,
                textAlign: TextAlign.center,
                style: gt(
                  14,
                  FontWeight.w400,
                  GrowColors.ink2,
                  height: 20 / 14,
                ),
              ),
              if (a != null && a.total > 0) ...[
                const SizedBox(height: 16),
                Text(
                  '${a.given} of ${a.total} given',
                  style: gt(13, FontWeight.w600, GrowColors.ink3),
                ),
              ],
              const Spacer(),
              if (nextLabel != null) ...[
                GrowButton(label: nextLabel, onPressed: openNext),
                const SizedBox(height: 8),
              ],
              TextButton(
                onPressed: () => Navigator.of(context).pop(),
                child: Text(
                  'Back to Grow',
                  style: gt(14, FontWeight.w600, GrowColors.brand),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
