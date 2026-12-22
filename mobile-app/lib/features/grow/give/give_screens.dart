import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../grow_api.dart';
import '../grow_kit.dart';
import '../manage/person_screen.dart';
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
            : const Center(
                child: CircularProgressIndicator(color: GrowColors.brand),
              ),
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
    final tiles = <Widget>[
      if (v.manager case final m?)
        _GroupTile(
          title: 'Your manager',
          sub: m.name,
          faces: [m],
          status: m.given ? 'Given' : 'Pending',
          done: m.given,
          onTap: () => _push(GiveProfileScreen(ctx: _ctx, person: m)),
        ),
      if (v.team.isNotEmpty)
        _GroupTile(
          title: 'Your team',
          sub: '${v.team.length} ${v.team.length == 1 ? 'person' : 'people'}',
          faces: v.team,
          status: '${v.team.where((p) => p.given).length} of ${v.team.length}',
          done: v.team.every((p) => p.given),
          onTap: () => _push(
            GiveGroupScreen(
              ctx: _ctx,
              title: 'Your team',
              people: v.team,
              reports: v.teamKind == 'reports',
              named: v.teamKind == 'reports' || v.teamNamed,
              minReplies: v.minReplies,
            ),
          ),
        ),
      if (v.stakeholders.isNotEmpty)
        _GroupTile(
          title: 'Stakeholders',
          sub:
              '${v.stakeholders.length} ${v.stakeholders.length == 1 ? 'person' : 'people'}',
          faces: v.stakeholders,
          status:
              '${v.stakeholders.where((p) => p.given).length} of ${v.stakeholders.length}',
          done: v.stakeholders.every((p) => p.given),
          onTap: () => _push(
            GiveGroupScreen(
              ctx: _ctx,
              title: 'Stakeholders',
              people: v.stakeholders,
              named: v.stakeholdersNamed,
              minReplies: v.minReplies,
            ),
          ),
        ),
      if (v.collaborators.isNotEmpty)
        _GroupTile(
          title: 'Collaborators',
          sub:
              '${v.collaborators.length} ${v.collaborators.length == 1 ? 'person' : 'people'}',
          faces: v.collaborators,
          status:
              '${v.collaborators.where((p) => p.given).length} of ${v.collaborators.length}',
          done: v.collaborators.every((p) => p.given),
          onTap: () => _push(
            GiveGroupScreen(
              ctx: _ctx,
              title: 'Collaborators',
              people: v.collaborators,
              named: v.collaboratorsNamed,
              minReplies: v.minReplies,
            ),
          ),
        ),
    ];
    return ColoredBox(
      color: GrowColors.canvas,
      child: RefreshIndicator(
        color: GrowColors.brand,
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
          children: [
            GrowHeading('Who’s on your list'),
            Text(
              w == null
                  ? (v.nextOpensOn == null
                        ? 'Nothing open right now'
                        : 'Opens on ${growDay(v.nextOpensOn!, weekday: true)}')
                  : '${v.given} of ${v.total} given · by ${growDay(w.closesOn)}',
              style: gt(13, FontWeight.w400, GrowColors.ink2, height: 18 / 13),
            ),
            const SizedBox(height: 16),
            if (w == null) ...[
              GrowNote(
                icon: Icons.schedule_rounded,
                title: 'Feedback isn’t open right now',
                body: v.nextOpensOn == null
                    ? 'Your HR team hasn’t set the next window yet.'
                    : 'The next round opens on ${growDay(v.nextOpensOn!, year: true)}. You can look back at what you gave before.',
              ),
              const SizedBox(height: 16),
            ],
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
        ),
      ),
    );
  }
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
    semanticLabel: 'Yourself, self-review, ${given ? 'given' : 'pending'}',
    child: Row(
      children: [
        GrowSelfFace(initials: initials, photoUrl: photoUrl, size: 40),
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
        _Status(text: given ? 'Given' : 'Pending', done: given),
      ],
    ),
  );
}

class _Status extends StatelessWidget {
  const _Status({required this.text, required this.done});
  final String text;
  final bool done;

  @override
  Widget build(BuildContext context) => done
      ? GrowPill(
          text,
          bg: GrowColors.greenTint,
          fg: GrowColors.green,
          icon: Icons.check_rounded,
        )
      : GrowPill(text, bg: GrowColors.amberTint, fg: GrowColors.amber);
}

class _GroupTile extends StatelessWidget {
  const _GroupTile({
    required this.title,
    required this.sub,
    required this.faces,
    required this.status,
    required this.done,
    required this.onTap,
  });

  final String title;
  final String sub;
  final List<GrowPerson> faces;
  final String status;
  final bool done;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => GrowCard(
    onTap: onTap,
    semanticLabel: '$title, $sub, $status',
    padding: const EdgeInsets.all(14),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        GrowAvatarStack(people: faces, size: 26),
        const SizedBox(height: 12),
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
        _Status(text: status, done: done),
      ],
    ),
  );
}

/// Give › a group: the people in it, given or pending. A manager's own
/// reports show what's still to do for each, and open their page.
class GiveGroupScreen extends StatefulWidget {
  const GiveGroupScreen({
    super.key,
    required this.ctx,
    required this.title,
    required this.people,
    required this.named,
    required this.minReplies,
    this.reports = false,
  });

  final GiveContext ctx;
  final String title;
  final List<GivePerson> people;
  final bool named;
  final int minReplies;
  final bool reports;

  @override
  State<GiveGroupScreen> createState() => _GiveGroupScreenState();
}

class _GiveGroupScreenState extends State<GiveGroupScreen> {
  late List<GivePerson> _people = widget.people;

  Future<void> _open(GivePerson p) async {
    if (widget.reports) {
      await Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => PersonScreen(
            api: widget.ctx.api,
            person: p,
            onOpenReview: widget.ctx.onOpenReview,
          ),
        ),
      );
    } else {
      await Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => GiveProfileScreen(ctx: widget.ctx, person: p),
        ),
      );
    }
    try {
      final v = await widget.ctx.api.give();
      final all = [...v.team, ...v.stakeholders, ...v.collaborators];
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

  static String _todoLine(GivePerson p) {
    final words = [
      for (final t in p.todo)
        switch (t) {
          'goal' => 'Review goal',
          'feedback' => 'Monthly review',
          'reviewers' => 'Pick reviewers',
          _ => t,
        },
    ];
    if (words.isEmpty) return 'All done';
    return words.length == 1
        ? 'Next: ${words.first}'
        : 'Next: ${words.first} · +${words.length - 1} more';
  }

  @override
  Widget build(BuildContext context) {
    final given = _people.where((p) => p.given).toList();
    final pending = _people.where((p) => !p.given).toList();
    Widget row(GivePerson p, int i) => Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: GrowCard(
        onTap: () => _open(p),
        padding: const EdgeInsets.all(12),
        semanticLabel: widget.reports
            ? '${p.name}, ${p.todo.length} things to do'
            : '${p.name}, ${p.given ? 'given' : 'pending'}',
        child: Row(
          children: [
            GrowAvatar.of(p, size: 40, seed: i),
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
                  Text(
                    widget.reports ? _todoLine(p) : (p.role ?? ''),
                    style: gt(
                      12,
                      FontWeight.w400,
                      widget.reports && p.todo.isNotEmpty
                          ? GrowColors.amber
                          : GrowColors.ink3,
                      height: 16 / 12,
                    ),
                  ),
                ],
              ),
            ),
            if (widget.reports && p.todo.isNotEmpty)
              GrowPill(
                '${p.todo.length} to do',
                bg: GrowColors.amberTint,
                fg: GrowColors.amber,
              )
            else if (p.last != null && !p.given)
              Text(
                'Last: ${p.last}',
                style: gt(11, FontWeight.w400, GrowColors.ink3),
              ),
            const SizedBox(width: 4),
            const Icon(Icons.chevron_right_rounded, color: GrowColors.ink3),
          ],
        ),
      ),
    );
    return GrowScaffold(
      title: widget.title,
      subtitle:
          '${_people.length} ${_people.length == 1 ? 'person' : 'people'}',
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (!widget.named) ...[
            GrowNote(
              icon: Icons.lock_outline_rounded,
              title: 'Your name stays hidden',
              body:
                  'They see an average once ${widget.minReplies} people have responded.',
            ),
            const SizedBox(height: 16),
          ],
          if (widget.reports) ...[
            for (var i = 0; i < _people.length; i++) row(_people[i], i),
          ] else ...[
            if (pending.isNotEmpty) ...[
              const GrowHeading('Your feedback pending'),
              for (var i = 0; i < pending.length; i++) row(pending[i], i),
              const SizedBox(height: 8),
            ],
            if (given.isNotEmpty) ...[
              const GrowHeading('Your feedback given'),
              for (var i = 0; i < given.length; i++)
                row(given[i], i + pending.length),
            ],
            const SizedBox(height: 8),
            Text(
              'Your manager picked these people for you. Open anyone to see what you gave them before.',
              style: gt(12, FontWeight.w400, GrowColors.ink3, height: 17 / 12),
            ),
          ],
        ],
      ),
    );
  }
}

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
    final body = p == null
        ? (_error != null
              ? GrowMessage(
                  title: 'Couldn’t load',
                  body: _error.toString(),
                  onRetry: _load,
                )
              : const Center(
                  child: CircularProgressIndicator(color: GrowColors.brand),
                ))
        : ListView(
            padding: const EdgeInsets.all(16),
            children: [
              if (p.window != null && p.sentAt == null && p.canGive) ...[
                GrowCard(
                  color: GrowColors.amberTint,
                  border: GrowColors.amberTint,
                  child: Row(
                    children: [
                      const Icon(
                        Icons.schedule_rounded,
                        color: GrowColors.amber,
                        size: 20,
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'Your ${growMonth(p.window!.period)} feedback for $first is pending',
                          style: gt(
                            13,
                            FontWeight.w600,
                            GrowColors.ink,
                            height: 18 / 13,
                          ),
                        ),
                      ),
                      Text(
                        _daysLeft(p.window!.closesOn),
                        style: gt(12, FontWeight.w600, GrowColors.amber),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 16),
              ] else if (p.sentAt != null) ...[
                GrowNote(
                  icon: Icons.check_circle_outline_rounded,
                  title: 'You gave $first feedback on ${growDay(p.sentAt!)}',
                  bg: GrowColors.greenTint,
                  fg: GrowColors.green,
                ),
                const SizedBox(height: 16),
              ],
              if (!p.named) ...[
                GrowNote(
                  icon: Icons.lock_outline_rounded,
                  title: 'Your name stays hidden',
                  body:
                      '$first sees an average once ${p.minReplies} people have responded.',
                ),
                const SizedBox(height: 16),
              ],
              if (p.history.isEmpty)
                GrowCard(
                  child: Column(
                    children: [
                      const Icon(
                        Icons.chat_bubble_outline_rounded,
                        color: GrowColors.ink3,
                        size: 28,
                      ),
                      const SizedBox(height: 8),
                      Text(
                        'First time giving $first feedback',
                        textAlign: TextAlign.center,
                        style: gt(15, FontWeight.w600, GrowColors.ink),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'What you give shows here, month by month, so you can look back before the next round.',
                        textAlign: TextAlign.center,
                        style: gt(
                          12,
                          FontWeight.w400,
                          GrowColors.ink2,
                          height: 17 / 12,
                        ),
                      ),
                    ],
                  ),
                )
              else ...[
                GrowHeading(
                  'What you gave $first',
                  trailing: DropdownButton<int>(
                    value: _month.clamp(0, p.history.length - 1),
                    underline: const SizedBox(),
                    borderRadius: BorderRadius.circular(12),
                    style: gt(13, FontWeight.w600, GrowColors.brand),
                    items: [
                      for (var i = 0; i < p.history.length; i++)
                        DropdownMenuItem(
                          value: i,
                          child: Text(growMonth(p.history[i].period)),
                        ),
                    ],
                    onChanged: (i) => setState(() => _month = i ?? 0),
                  ),
                ),
                _HistoryCard(
                  h: p.history[_month.clamp(0, p.history.length - 1)],
                ),
              ],
            ],
          );
    return GrowScaffold(
      title: person.name,
      subtitle: person.role,
      leading: GrowAvatar.of(person, size: 32),
      body: body,
      footer: p == null || !p.canGive || p.sentAt != null
          ? null
          : GrowButton(label: 'Give $first feedback', onPressed: _give),
    );
  }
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
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Sent ${growDay(h.sentAt, year: true)}',
          style: gt(12, FontWeight.w400, GrowColors.ink3),
        ),
        for (final a in h.answers) ...[
          const SizedBox(height: 12),
          Text(
            a.question,
            style: gt(14, FontWeight.w600, GrowColors.ink, height: 20 / 14),
          ),
          const SizedBox(height: 4),
          Row(
            children: [
              for (var i = 1; i <= 5; i++)
                Icon(
                  i <= a.score
                      ? Icons.star_rounded
                      : Icons.star_outline_rounded,
                  size: 18,
                  color: i <= a.score ? GrowColors.star : GrowColors.lineStrong,
                ),
              const SizedBox(width: 6),
              Text(
                _words[a.score.clamp(1, 5) - 1],
                style: gt(12, FontWeight.w500, GrowColors.ink2),
              ),
            ],
          ),
          if (a.comment != null) ...[
            const SizedBox(height: 4),
            Text(
              '“${a.comment}”',
              style: gt(13, FontWeight.w400, GrowColors.ink2, height: 19 / 13),
            ),
          ],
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
      seconds: p.voiceSeconds ?? 120,
    );
    if (r == null || !mounted) return;
    setState(() {
      _a(q.id).comment.text = r.text;
      _a(q.id).refinedChanges = r.changes;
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
        title: _self ? 'About you' : widget.subject.name,
        body: _error != null
            ? GrowMessage(
                title: 'Couldn’t load',
                body: _error.toString(),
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
        ? GrowNote(
            icon: Icons.visibility_outlined,
            title: '$manager will see this',
            body:
                'They see it next to what others said. It doesn’t change your score.',
          )
        : p.named
        ? GrowNote(
            icon: Icons.person_outline_rounded,
            title: '$first sees your name',
            body: 'With your answers, after the window closes.',
          )
        : GrowNote(
            icon: Icons.lock_outline_rounded,
            title: 'Your name stays hidden',
            body:
                '$first sees an average once ${p.minReplies} people have responded.',
          );
    return GrowScaffold(
      title: _self ? 'About you' : p.subject.name,
      subtitle: _self
          ? 'Self-review${p.window == null ? '' : ' · ${growMonth(p.window!.period)}'}'
          : p.group == GiveGroup.team &&
                p.subject.userId.isNotEmpty &&
                p.named &&
                p.managerName == null
          ? (p.subject.role ?? '')
          : p.subject.role,
      leading: _self
          ? GrowSelfFace(
              initials: widget.ctx.viewerInitials,
              photoUrl: widget.ctx.viewerPhotoUrl,
              size: 32,
            )
          : GrowAvatar.of(p.subject, size: 32),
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
              label: left == 0 ? 'Send feedback' : 'Rate $left more to send',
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
    required this.onChanged,
  });

  final int num;
  final GiveQuestion question;
  final _Answer answer;
  final ValueChanged<int> onScore;
  final VoidCallback onSpeak;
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
                            ? GrowColors.star
                            : GrowColors.lineStrong,
                      ),
                    ),
                  ),
                ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  answer.score == 0 ? '' : _words[answer.score - 1],
                  style: gt(13, FontWeight.w600, GrowColors.ink2),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          if (refined) ...[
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
                  if (answer.refinedChanges!.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Text(
                      answer.refinedChanges!.join(' · '),
                      style: gt(
                        11,
                        FontWeight.w400,
                        GrowColors.ink3,
                        height: 16 / 11,
                      ),
                    ),
                  ],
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
                        onPressed: () {
                          answer.refinedChanges = null;
                          onChanged();
                        },
                        child: Text(
                          'Edit',
                          style: gt(13, FontWeight.w600, GrowColors.brand),
                        ),
                      ),
                      TextButton(
                        onPressed: () {
                          answer.comment.clear();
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
            ),
          ] else
            TextField(
              controller: answer.comment,
              minLines: 2,
              maxLines: 6,
              maxLength: 1500,
              onChanged: (_) => onChanged(),
              style: gt(14, FontWeight.w400, GrowColors.ink, height: 20 / 14),
              decoration: InputDecoration(
                hintText: 'Add a comment (optional)',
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
                  tooltip: 'Speak your comment',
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
        : 'Thanks, ${ctx.viewerFirst}. $first will see it in an average after the window closes on $when.';
    final a = after;
    GivePerson? next;
    if (a != null) {
      next = [
        ?a.manager,
        ...a.team,
        ...a.stakeholders,
        ...a.collaborators,
      ].where((p) => !p.given && p.group != GiveGroup.review).firstOrNull;
    }
    return Scaffold(
      backgroundColor: Colors.white,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            children: [
              const Spacer(),
              Container(
                width: 72,
                height: 72,
                decoration: const BoxDecoration(
                  color: GrowColors.greenTint,
                  shape: BoxShape.circle,
                ),
                child: const Icon(
                  Icons.check_rounded,
                  size: 40,
                  color: GrowColors.green,
                ),
              ),
              const SizedBox(height: 20),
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
              if (a != null) ...[
                const SizedBox(height: 24),
                Text(
                  '${a.given} of ${a.total} given',
                  style: gt(15, FontWeight.w600, GrowColors.ink),
                ),
                const SizedBox(height: 8),
                ClipRRect(
                  borderRadius: BorderRadius.circular(4),
                  child: LinearProgressIndicator(
                    value: a.total == 0 ? 0 : a.given / a.total,
                    minHeight: 6,
                    color: GrowColors.green,
                    backgroundColor: GrowColors.subtle,
                  ),
                ),
              ],
              const Spacer(),
              if (next != null) ...[
                GrowButton(
                  label: 'Next: ${next.name}',
                  onPressed: () => Navigator.of(context).pushReplacement(
                    MaterialPageRoute<void>(
                      builder: (_) =>
                          GiveProfileScreen(ctx: ctx, person: next!),
                    ),
                  ),
                ),
                const SizedBox(height: 12),
              ],
              GrowButton(
                label: 'Back to Grow',
                secondary: true,
                onPressed: () => Navigator.of(context).pop(),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
