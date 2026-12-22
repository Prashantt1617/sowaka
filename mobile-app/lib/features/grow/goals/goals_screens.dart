import 'package:flutter/material.dart';

import '../give/grow_voice.dart';
import '../grow_api.dart';
import '../grow_kit.dart';

/// A goal says how much: the same check the server makes for the manager.
bool goalHasNumber(String text) => RegExp(r'\d|%|₹').hasMatch(text);

/// Elapsed share of the quarter, for the progress bar.
double _quarterDone(GoalQuarter q) {
  final total = growDaysUntil(q.endsOn) - growDaysUntil(q.startsOn);
  if (total <= 0) return 1;
  return ((-growDaysUntil(q.startsOn)) / total).clamp(0, 1).toDouble();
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
        ),
      ),
    );
    if (r != null) _set(r);
  }

  Future<void> _note(Goal g) async {
    final text = await growNoteSheet(
      context,
      title: 'Note for your 1:1',
      hint: 'What do you want to bring up?',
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
        child: GrowMessage(
          title: 'Goals aren’t set up yet',
          body: 'Your HR team sets when each quarter’s goals open.',
        ),
      );
    }
    final q = v.current!;
    final g = v.goal;
    final mgr = v.managerFirst;
    return ColoredBox(
      color: GrowColors.canvas,
      child: RefreshIndicator(
        color: GrowColors.brand,
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
          children: [
            if (v.lookBackDue case final dq?)
              if (v.lookBackGoal case final dg?) ...[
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
                            Text(
                              'Goes to $mgr and HR. You can’t skip this one.',
                              style: gt(12, FontWeight.w400, GrowColors.ink2),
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
                const SizedBox(height: 16),
              ],
            GrowHeading(q.label),
            if (v.joiner)
              GrowCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Welcome aboard',
                      style: gt(15, FontWeight.w600, GrowColors.ink),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'You joined partway through ${q.label}, so your first goal is for ${v.next?.label ?? 'next quarter'}.'
                      '${v.next == null ? '' : ' Goals open on ${growDay(v.next!.opensOn, year: true)}.'}',
                      style: gt(
                        13,
                        FontWeight.w400,
                        GrowColors.ink2,
                        height: 19 / 13,
                      ),
                    ),
                  ],
                ),
              )
            else if (g == null) ...[
              GrowNote(
                icon: Icons.schedule_rounded,
                title:
                    'Goals for ${q.label} are open. Set yours by ${growDay(q.setBy, weekday: true)}.',
                bg: GrowColors.amberTint,
                fg: GrowColors.amber,
              ),
              const SizedBox(height: 16),
              GrowButton(
                label: 'Write your own goal',
                icon: Icons.edit_outlined,
                onPressed: () => _write(),
              ),
              if (v.ideas.isNotEmpty) ...[
                const SizedBox(height: 20),
                GrowCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Image.asset(growSuwi, width: 20, height: 20),
                          const SizedBox(width: 8),
                          Text(
                            'Ideas from your feedback',
                            style: gt(14, FontWeight.w600, GrowColors.ink),
                          ),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Suwi picked these from where people said you could grow.',
                        style: gt(12, FontWeight.w400, GrowColors.ink3),
                      ),
                      for (final idea in v.ideas)
                        InkWell(
                          onTap: () => _write(idea: idea),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(vertical: 10),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        idea.title,
                                        style: gt(
                                          14,
                                          FontWeight.w500,
                                          GrowColors.ink,
                                          height: 20 / 14,
                                        ),
                                      ),
                                      Text(
                                        'From ${idea.from}',
                                        style: gt(
                                          11,
                                          FontWeight.w400,
                                          GrowColors.ink3,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                const Icon(
                                  Icons.add_circle_outline_rounded,
                                  color: GrowColors.brand,
                                ),
                              ],
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ] else
              _MyGoalCard(
                goal: g,
                quarter: q,
                managerFirst: mgr,
                canWrite: v.canWrite,
                onEdit: () => _write(),
                onNote: () => _note(g),
                onLookBack: () => _lookBack(q, g),
              ),
            if (v.next != null && !v.joiner) ...[
              const SizedBox(height: 16),
              Text(
                '${v.next!.label} goals open on ${growDay(v.next!.opensOn, year: true)}.',
                style: gt(12, FontWeight.w400, GrowColors.ink3),
              ),
            ],
            if (v.past.isNotEmpty) ...[
              const SizedBox(height: 24),
              const GrowHeading('Past quarters'),
              for (final p in v.past)
                _PastGoal(quarter: p.quarter, goal: p.goal),
            ],
          ],
        ),
      ),
    );
  }
}

class _MyGoalCard extends StatelessWidget {
  const _MyGoalCard({
    required this.goal,
    required this.quarter,
    required this.managerFirst,
    required this.canWrite,
    required this.onEdit,
    required this.onNote,
    required this.onLookBack,
  });

  final Goal goal;
  final GoalQuarter quarter;
  final String managerFirst;
  final bool canWrite;
  final VoidCallback onEdit;
  final VoidCallback onNote;
  final VoidCallback onLookBack;

  @override
  Widget build(BuildContext context) {
    final g = goal;
    final text = Text(
      g.text,
      style: gt(16, FontWeight.w500, GrowColors.ink, height: 23 / 16),
    );
    switch (g.status) {
      case GoalStatus.waiting:
        return GrowCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              GrowPill(
                'Waiting for $managerFirst',
                bg: GrowColors.amberTint,
                fg: GrowColors.amber,
                icon: Icons.hourglass_top_rounded,
              ),
              const SizedBox(height: 12),
              text,
              const SizedBox(height: 8),
              Text(
                'Sent ${growDay(g.sentAt ?? '')}. You can still edit it until $managerFirst reviews.',
                style: gt(
                  12,
                  FontWeight.w400,
                  GrowColors.ink3,
                  height: 17 / 12,
                ),
              ),
              if (canWrite) ...[
                const SizedBox(height: 12),
                GrowButton(
                  label: 'Edit goal',
                  secondary: true,
                  onPressed: onEdit,
                ),
              ],
            ],
          ),
        );
      case GoalStatus.changes:
        return GrowCard(
          border: GrowColors.amber.withValues(alpha: .4),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              GrowPill(
                '$managerFirst suggested changes',
                bg: GrowColors.amberTint,
                fg: GrowColors.amber,
                icon: Icons.edit_note_rounded,
              ),
              const SizedBox(height: 12),
              if (g.suggestion != null)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: GrowColors.amberTint,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '“${g.suggestion!.text}”',
                        style: gt(
                          14,
                          FontWeight.w400,
                          GrowColors.ink,
                          height: 20 / 14,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '$managerFirst · ${growDay(g.suggestion!.at)}',
                        style: gt(11, FontWeight.w500, GrowColors.ink3),
                      ),
                    ],
                  ),
                ),
              const SizedBox(height: 12),
              Text(
                'WHAT YOU SENT',
                style: gt(
                  11,
                  FontWeight.w600,
                  GrowColors.ink3,
                ).copyWith(letterSpacing: .4),
              ),
              const SizedBox(height: 4),
              Text(
                g.text,
                style: gt(
                  14,
                  FontWeight.w400,
                  GrowColors.ink2,
                  height: 20 / 14,
                ),
              ),
              const SizedBox(height: 12),
              GrowButton(label: 'Rewrite and send again', onPressed: onEdit),
            ],
          ),
        );
      case GoalStatus.approved:
        return Column(
          children: [
            GrowCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  GrowPill(
                    'Approved${g.approvedAt == null ? '' : ' · ${growDay(g.approvedAt!)}'}',
                    bg: GrowColors.greenTint,
                    fg: GrowColors.green,
                    icon: Icons.check_rounded,
                  ),
                  const SizedBox(height: 12),
                  text,
                  const SizedBox(height: 12),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(4),
                    child: LinearProgressIndicator(
                      value: _quarterDone(quarter),
                      minHeight: 6,
                      color: GrowColors.brand,
                      backgroundColor: GrowColors.subtle,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    '${growDay(quarter.startsOn)} – ${growDay(quarter.endsOn)}',
                    style: gt(11, FontWeight.w400, GrowColors.ink3),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            _NotesCard(
              title: 'My notes for the 1:1',
              who: 'Only you',
              notes: g.myNotes,
              onAdd: onNote,
            ),
            const SizedBox(height: 12),
            GrowCard(
              onTap: quarter.lookBackOpen ? onLookBack : null,
              child: Row(
                children: [
                  Icon(
                    Icons.flag_outlined,
                    color: quarter.lookBackOpen
                        ? GrowColors.brand
                        : GrowColors.ink3,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Look back on your goal',
                          style: gt(14, FontWeight.w600, GrowColors.ink),
                        ),
                        Text(
                          quarter.lookBackOpen
                              ? 'Open now. Goes to $managerFirst and HR.'
                              : 'Opens ${growDay(quarter.lookBackOpensOn)}',
                          style: gt(12, FontWeight.w400, GrowColors.ink3),
                        ),
                      ],
                    ),
                  ),
                  if (quarter.lookBackOpen)
                    const Icon(
                      Icons.chevron_right_rounded,
                      color: GrowColors.brand,
                    ),
                ],
              ),
            ),
          ],
        );
      case GoalStatus.lookedBack:
      case GoalStatus.reviewed:
        return GrowCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              GrowPill(
                g.status == GoalStatus.reviewed ? 'Reviewed' : 'Look-back sent',
                bg: GrowColors.greenTint,
                fg: GrowColors.green,
                icon: Icons.check_rounded,
              ),
              const SizedBox(height: 12),
              text,
              if (g.lookBack != null) ...[
                const SizedBox(height: 12),
                Text(
                  'You said: ${g.lookBack!.rating.label}',
                  style: gt(13, FontWeight.w600, GrowColors.ink),
                ),
                const SizedBox(height: 2),
                Text(
                  g.lookBack!.text,
                  style: gt(
                    13,
                    FontWeight.w400,
                    GrowColors.ink2,
                    height: 19 / 13,
                  ),
                ),
              ],
            ],
          ),
        );
    }
  }
}

class _NotesCard extends StatelessWidget {
  const _NotesCard({
    required this.title,
    required this.who,
    required this.notes,
    required this.onAdd,
  });
  final String title;
  final String who;
  final List<GoalNote> notes;
  final VoidCallback onAdd;

  @override
  Widget build(BuildContext context) => GrowCard(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                title,
                style: gt(14, FontWeight.w600, GrowColors.ink),
              ),
            ),
            GrowPill(who, icon: Icons.lock_outline_rounded),
          ],
        ),
        for (final n in notes.take(5)) ...[
          const SizedBox(height: 10),
          Text(
            n.text,
            style: gt(13, FontWeight.w400, GrowColors.ink, height: 19 / 13),
          ),
          Text(growDay(n.at), style: gt(11, FontWeight.w400, GrowColors.ink3)),
        ],
        const SizedBox(height: 4),
        TextButton.icon(
          onPressed: onAdd,
          icon: const Icon(
            Icons.add_rounded,
            size: 18,
            color: GrowColors.brand,
          ),
          label: Text(
            'Add a note',
            style: gt(13, FontWeight.w600, GrowColors.brand),
          ),
        ),
      ],
    ),
  );
}

class _PastGoal extends StatelessWidget {
  const _PastGoal({required this.quarter, required this.goal});
  final GoalQuarter quarter;
  final Goal goal;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 8),
    child: Container(
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: GrowColors.line),
      ),
      child: Theme(
        data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
        child: ExpansionTile(
          shape: const RoundedRectangleBorder(),
          title: Text(
            quarter.label,
            style: gt(14, FontWeight.w600, GrowColors.ink),
          ),
          subtitle: Text(
            goal.lookBack == null
                ? 'No look-back'
                : 'You said: ${goal.lookBack!.rating.label}',
            style: gt(12, FontWeight.w400, GrowColors.ink3),
          ),
          childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          expandedCrossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              goal.text,
              style: gt(14, FontWeight.w400, GrowColors.ink, height: 20 / 14),
            ),
            if (goal.lookBack != null) ...[
              const SizedBox(height: 8),
              Text(
                goal.lookBack!.text,
                style: gt(
                  13,
                  FontWeight.w400,
                  GrowColors.ink2,
                  height: 19 / 13,
                ),
              ),
            ],
          ],
        ),
      ),
    ),
  );
}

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
  late final _text = TextEditingController(text: widget.view.goal?.text ?? '');
  late ({String title, String from})? _idea = widget.idea;
  final _voice = GrowDictation();
  bool _sending = false;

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
    return GrowScaffold(
      title: g == null ? 'Your goal' : 'Edit your goal',
      subtitle: q.label,
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (g?.status == GoalStatus.changes && g?.suggestion != null) ...[
            GrowNote(
              icon: Icons.edit_note_rounded,
              title: '$mgr suggested',
              body: '“${g!.suggestion!.text}”',
              bg: GrowColors.amberTint,
              fg: GrowColors.amber,
            ),
            const SizedBox(height: 16),
          ],
          Semantics(
            header: true,
            child: Text(
              'What will you achieve by ${growDay(q.endsOn)}?',
              style: gt(18, FontWeight.w600, GrowColors.ink, height: 24 / 18),
            ),
          ),
          const SizedBox(height: 12),
          if (_idea != null) ...[
            Container(
              padding: const EdgeInsets.fromLTRB(12, 4, 4, 4),
              decoration: BoxDecoration(
                color: GrowColors.brandSubtle,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Row(
                children: [
                  Image.asset(growSuwi, width: 16, height: 16),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'From Suwi’s idea: ${_idea!.title}',
                      style: gt(
                        12,
                        FontWeight.w500,
                        GrowColors.ink,
                        height: 17 / 12,
                      ),
                    ),
                  ),
                  TextButton(
                    onPressed: () => setState(() => _idea = null),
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
          ListenableBuilder(
            listenable: _voice,
            builder: (context, _) => TextField(
              controller: _text,
              minLines: 5,
              maxLines: 10,
              maxLength: 1200,
              onChanged: (_) => setState(() {}),
              style: gt(15, FontWeight.w400, GrowColors.ink, height: 22 / 15),
              decoration: InputDecoration(
                hintText:
                    'Say what you’ll do and how you’ll know it’s done, with a number.',
                hintStyle: gt(
                  14,
                  FontWeight.w400,
                  GrowColors.ink3,
                  height: 20 / 14,
                ),
                hintMaxLines: 3,
                filled: true,
                fillColor: Colors.white,
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: const BorderSide(color: GrowColors.line),
                ),
                enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: const BorderSide(color: GrowColors.line),
                ),
                helperText: _voice.listening
                    ? 'Listening… tap Speak to stop'
                    : null,
              ),
            ),
          ),
          Row(
            children: [
              ListenableBuilder(
                listenable: _voice,
                builder: (context, _) => TextButton.icon(
                  onPressed: () => _voice.toggle(context, _text),
                  icon: Icon(
                    _voice.listening
                        ? Icons.stop_circle_outlined
                        : Icons.mic_none_rounded,
                    color: _voice.listening ? GrowColors.red : GrowColors.brand,
                    size: 18,
                  ),
                  label: Text(
                    'Speak',
                    style: gt(
                      13,
                      FontWeight.w600,
                      _voice.listening ? GrowColors.red : GrowColors.brand,
                    ),
                  ),
                ),
              ),
            ],
          ),
          if (t.length >= 10) ...[
            const SizedBox(height: 8),
            GrowNote(
              icon: goalHasNumber(t)
                  ? Icons.check_circle_outline_rounded
                  : Icons.info_outline_rounded,
              title: goalHasNumber(t)
                  ? 'It has a number, so you’ll both know when it’s done'
                  : 'Add a number so you’ll both know when it’s done',
              bg: goalHasNumber(t)
                  ? GrowColors.greenTint
                  : GrowColors.amberTint,
              fg: goalHasNumber(t) ? GrowColors.green : GrowColors.amber,
            ),
          ],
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

/// The compulsory look-back: how it went, on the 4-point scale, and why.
class LookBackScreen extends StatefulWidget {
  const LookBackScreen({
    super.key,
    required this.api,
    required this.quarter,
    required this.goal,
    required this.managerFirst,
  });
  final GrowApi api;
  final GoalQuarter quarter;
  final Goal goal;
  final String managerFirst;

  @override
  State<LookBackScreen> createState() => _LookBackScreenState();
}

class _LookBackScreenState extends State<LookBackScreen> {
  GoalRating? _rating;
  final _text = TextEditingController();
  bool _sending = false;

  @override
  void dispose() {
    _text.dispose();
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
  Widget build(BuildContext context) => GrowScaffold(
    title: 'Look back',
    subtitle: widget.quarter.label,
    body: ListView(
      padding: const EdgeInsets.all(16),
      children: [
        GrowCard(
          child: Text(
            widget.goal.text,
            style: gt(15, FontWeight.w500, GrowColors.ink, height: 22 / 15),
          ),
        ),
        const SizedBox(height: 16),
        Semantics(
          header: true,
          child: Text(
            'How did it go?',
            style: gt(17, FontWeight.w600, GrowColors.ink),
          ),
        ),
        const SizedBox(height: 8),
        RatingChoices(
          value: _rating,
          onChanged: (r) => setState(() => _rating = r),
        ),
        const SizedBox(height: 16),
        TextField(
          controller: _text,
          minLines: 4,
          maxLines: 10,
          maxLength: 2000,
          onChanged: (_) => setState(() {}),
          style: gt(15, FontWeight.w400, GrowColors.ink, height: 22 / 15),
          decoration: InputDecoration(
            hintText: 'What did you do, and what got in the way?',
            hintStyle: gt(14, FontWeight.w400, GrowColors.ink3),
            filled: true,
            fillColor: Colors.white,
            border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: const BorderSide(color: GrowColors.line),
            ),
            enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: const BorderSide(color: GrowColors.line),
            ),
          ),
        ),
        Text(
          'Goes to ${widget.managerFirst} and HR. You can’t skip this one.',
          style: gt(12, FontWeight.w400, GrowColors.ink3),
        ),
      ],
    ),
    footer: GrowButton(
      label: 'Send review',
      busy: _sending,
      onPressed: _rating != null && _text.text.trim().length >= 10
          ? _send
          : null,
    ),
  );
}

/// The four ratings as tappable rows.
class RatingChoices extends StatelessWidget {
  const RatingChoices({
    super.key,
    required this.value,
    required this.onChanged,
  });
  final GoalRating? value;
  final ValueChanged<GoalRating> onChanged;

  @override
  Widget build(BuildContext context) => Column(
    children: [
      for (final r in GoalRating.values)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: GrowCard(
            onTap: () => onChanged(r),
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            border: value == r ? GrowColors.brand : GrowColors.line,
            color: value == r ? GrowColors.brandSubtle : Colors.white,
            semanticLabel:
                '${r.label}, ${r.sub}${value == r ? ', selected' : ''}',
            child: Row(
              children: [
                Icon(
                  value == r
                      ? Icons.radio_button_checked_rounded
                      : Icons.radio_button_off_rounded,
                  color: value == r ? GrowColors.brand : GrowColors.lineStrong,
                ),
                const SizedBox(width: 12),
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
                        style: gt(12, FontWeight.w400, GrowColors.ink3),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
    ],
  );
}

/// A sheet with one text box; returns the text, or null.
Future<String?> growNoteSheet(
  BuildContext context, {
  required String title,
  required String hint,
  String action = 'Save note',
  String? help,
  int minLength = 1,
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
  ),
);

class _NoteSheet extends StatefulWidget {
  const _NoteSheet({
    required this.title,
    required this.hint,
    required this.action,
    this.help,
    required this.minLength,
  });
  final String title;
  final String hint;
  final String action;
  final String? help;
  final int minLength;

  @override
  State<_NoteSheet> createState() => _NoteSheetState();
}

class _NoteSheetState extends State<_NoteSheet> {
  final _c = TextEditingController();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Padding(
    padding: EdgeInsets.fromLTRB(
      16,
      16,
      16,
      16 + MediaQuery.of(context).viewInsets.bottom,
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
        TextField(
          controller: _c,
          autofocus: true,
          minLines: 3,
          maxLines: 8,
          maxLength: 800,
          onChanged: (_) => setState(() {}),
          style: gt(15, FontWeight.w400, GrowColors.ink, height: 22 / 15),
          decoration: InputDecoration(
            hintText: widget.hint,
            hintStyle: gt(14, FontWeight.w400, GrowColors.ink3),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
          ),
        ),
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
  final _comment = TextEditingController();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _comment.dispose();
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
    final first = widget.person.firstName;
    final note = await growNoteSheet(
      context,
      title: 'Suggest changes',
      hint:
          'What should $first change? For example: add a number, or narrow it to one project.',
      help:
          '$first reads your note, rewrites the goal and sends it to you again.',
      action: 'Send to $first',
      minLength: 5,
    );
    if (note == null) return;
    await _run(
      () => widget.api.suggestChanges(widget.person.userId, g.id, note),
    );
  }

  Future<void> _note(Goal g) async {
    final text = await growNoteSheet(
      context,
      title: 'Note for your 1:1',
      hint: 'What do you want to bring up?',
    );
    if (text == null) return;
    await _run(() => widget.api.addManagerNote(g.id, text));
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
    if (g == null) {
      return GrowMessage(
        title: '$first hasn’t sent a goal yet',
        body: d.current == null
            ? 'Goals aren’t set up yet.'
            : 'Goals for ${d.current!.label} are due by ${growDay(d.current!.setBy, weekday: true)}.',
      );
    }
    final q = g.quarterInfo;
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
        children: [
          if (g.status == GoalStatus.waiting) ...[
            GrowHeading(
              'Needs your review',
              trailing: q == null
                  ? null
                  : Text(
                      'by ${growDay(q.setBy)}',
                      style: gt(12, FontWeight.w500, GrowColors.amber),
                    ),
            ),
            GrowCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${q?.label ?? g.quarter} · sent ${growDay(g.sentAt ?? '')}',
                    style: gt(12, FontWeight.w400, GrowColors.ink3),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    g.text,
                    style: gt(
                      16,
                      FontWeight.w500,
                      GrowColors.ink,
                      height: 23 / 16,
                    ),
                  ),
                  if (g.previousText != null) ...[
                    const SizedBox(height: 8),
                    Text(
                      'Before your suggestion: ${g.previousText}',
                      style: gt(
                        12,
                        FontWeight.w400,
                        GrowColors.ink3,
                        height: 17 / 12,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 12),
            GrowCard(
              color: GrowColors.brandSubtle,
              border: GrowColors.brandSubtle,
              semanticLabel: 'Suwi’s check',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Image.asset(growSuwi, width: 18, height: 18),
                      const SizedBox(width: 8),
                      Text(
                        'Suwi’s check',
                        style: gt(13, FontWeight.w600, GrowColors.brand),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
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
            const SizedBox(height: 16),
            GrowButton(
              label: 'Approve',
              busy: _busy,
              onPressed: () => _run(
                () => widget.api.approveGoal(widget.person.userId, g.id),
              ),
            ),
            const SizedBox(height: 10),
            GrowButton(
              label: 'Suggest changes',
              secondary: true,
              onPressed: _busy ? null : () => _suggest(g),
            ),
          ] else if (g.status == GoalStatus.changes) ...[
            GrowHeading('Waiting for $first'),
            GrowCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    g.text,
                    style: gt(
                      15,
                      FontWeight.w500,
                      GrowColors.ink2,
                      height: 22 / 15,
                    ),
                  ),
                  if (g.suggestion != null) ...[
                    const SizedBox(height: 12),
                    GrowNote(
                      icon: Icons.edit_note_rounded,
                      title: 'You suggested on ${growDay(g.suggestion!.at)}',
                      body: '“${g.suggestion!.text}”',
                      bg: GrowColors.amberTint,
                      fg: GrowColors.amber,
                    ),
                  ],
                  const SizedBox(height: 8),
                  Text(
                    '$first rewrites it and sends it to you again.',
                    style: gt(12, FontWeight.w400, GrowColors.ink3),
                  ),
                ],
              ),
            ),
          ] else if (g.status == GoalStatus.approved) ...[
            GrowHeading(q?.label ?? 'Goal'),
            GrowCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  GrowPill(
                    'Approved${g.approvedAt == null ? '' : ' · ${growDay(g.approvedAt!)}'}',
                    bg: GrowColors.greenTint,
                    fg: GrowColors.green,
                    icon: Icons.check_rounded,
                  ),
                  const SizedBox(height: 10),
                  Text(
                    g.text,
                    style: gt(
                      16,
                      FontWeight.w500,
                      GrowColors.ink,
                      height: 23 / 16,
                    ),
                  ),
                  if (q != null) ...[
                    const SizedBox(height: 10),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(4),
                      child: LinearProgressIndicator(
                        value: _quarterDone(q),
                        minHeight: 6,
                        color: GrowColors.brand,
                        backgroundColor: GrowColors.subtle,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      '$first looks back from ${growDay(q.lookBackOpensOn)}',
                      style: gt(11, FontWeight.w400, GrowColors.ink3),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 12),
            _NotesCard(
              title: 'Your notes for the 1:1',
              who: 'Only you',
              notes: g.managerNotes,
              onAdd: () => _note(g),
            ),
          ] else if (g.status == GoalStatus.lookedBack) ...[
            GrowHeading('Final review'),
            GrowCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    g.text,
                    style: gt(
                      15,
                      FontWeight.w500,
                      GrowColors.ink,
                      height: 22 / 15,
                    ),
                  ),
                  if (g.lookBack != null) ...[
                    const SizedBox(height: 12),
                    Text(
                      '$first says: ${g.lookBack!.rating.label}',
                      style: gt(13, FontWeight.w600, GrowColors.ink),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      g.lookBack!.text,
                      style: gt(
                        13,
                        FontWeight.w400,
                        GrowColors.ink2,
                        height: 19 / 13,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 16),
            Text(
              'How did $first do?',
              style: gt(16, FontWeight.w600, GrowColors.ink),
            ),
            const SizedBox(height: 8),
            RatingChoices(
              value: _rating,
              onChanged: (r) => setState(() => _rating = r),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _comment,
              minLines: 3,
              maxLines: 8,
              maxLength: 2000,
              onChanged: (_) => setState(() {}),
              style: gt(15, FontWeight.w400, GrowColors.ink, height: 22 / 15),
              decoration: InputDecoration(
                hintText: 'Tell HR how it went',
                hintStyle: gt(14, FontWeight.w400, GrowColors.ink3),
                filled: true,
                fillColor: Colors.white,
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: const BorderSide(color: GrowColors.line),
                ),
                enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: const BorderSide(color: GrowColors.line),
                ),
              ),
            ),
            Text(
              'Only HR sees your rating and comment.',
              style: gt(12, FontWeight.w400, GrowColors.ink3),
            ),
            const SizedBox(height: 12),
            GrowButton(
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
            ),
          ] else ...[
            GrowHeading(q?.label ?? 'Goal'),
            GrowCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  GrowPill(
                    'Reviewed',
                    bg: GrowColors.greenTint,
                    fg: GrowColors.green,
                    icon: Icons.check_rounded,
                  ),
                  const SizedBox(height: 10),
                  Text(
                    g.text,
                    style: gt(
                      15,
                      FontWeight.w500,
                      GrowColors.ink,
                      height: 22 / 15,
                    ),
                  ),
                  if (g.managerReview != null) ...[
                    const SizedBox(height: 10),
                    Text(
                      'You told HR: ${g.managerReview!.rating.label}',
                      style: gt(13, FontWeight.w600, GrowColors.ink),
                    ),
                  ],
                ],
              ),
            ),
          ],
          if (d.others.isNotEmpty) ...[
            const SizedBox(height: 24),
            const GrowHeading('Other quarters'),
            for (final o in d.others)
              if (o.quarterInfo != null)
                _PastGoal(quarter: o.quarterInfo!, goal: o),
          ],
        ],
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
    padding: const EdgeInsets.only(top: 4),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 2),
          child: Icon(
            ok
                ? Icons.check_circle_outline_rounded
                : Icons.info_outline_rounded,
            size: 16,
            color: ok ? GrowColors.green : GrowColors.amber,
          ),
        ),
        const SizedBox(width: 6),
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
