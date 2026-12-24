import 'dart:async';

import 'package:flutter/material.dart';

import '../give/give_kit.dart';
import '../grow_api.dart';
import '../grow_kit.dart';

/// The manager picks who gives a report feedback in the next window: their
/// team, stakeholders and collaborators. The report never sees who was picked.
/// Pops with true once the picks are saved.
class PickReviewersScreen extends StatefulWidget {
  const PickReviewersScreen({
    super.key,
    required this.api,
    required this.person,
  });
  final GrowApi api;
  final GrowPerson person;

  @override
  State<PickReviewersScreen> createState() => _PickReviewersScreenState();
}

/// What a group is called in the picker.
String pickGroupName(GiveGroup g) =>
    g == GiveGroup.team ? 'Team members' : g.title;

class _PickReviewersScreenState extends State<PickReviewersScreen> {
  ReviewerPicker? _picker;
  Object? _error;

  /// What the manager has picked, per group (starts from the saved picks).
  final _picks = <GiveGroup, List<GrowPerson>>{};
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final p = await widget.api.reviewers(widget.person.userId);
      if (!mounted) return;
      setState(() {
        _picker = p;
        _picks
          ..clear()
          ..addAll({
            for (final g in p.groups) g.key: [...g.picked],
          });
      });
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  Future<void> _edit(ReviewerGroup g) async {
    final result = await showModalBottomSheet<List<GrowPerson>>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (_) => _PickSheet(
        api: widget.api,
        group: g,
        subject: widget.person,
        picked: _picks[g.key] ?? const [],
      ),
    );
    if (result == null || !mounted) return;
    setState(() => _picks[g.key] = result);
  }

  /// How many more a group needs before it can show.
  int _short(ReviewerGroup g) =>
      (g.needed - (_picks[g.key]?.length ?? 0)).clamp(0, 99);

  Future<void> _save() async {
    setState(() => _saving = true);
    try {
      // Every group goes, so a team still on its automatic picks is saved as picked.
      await widget.api.saveReviewers(widget.person.userId, {
        for (final g in _picker!.groups)
          g.key: [
            for (final x in _picks[g.key] ?? const <GrowPerson>[]) x.userId,
          ],
      });
      if (!mounted) return;
      final messenger = ScaffoldMessenger.maybeOf(context);
      Navigator.of(context).pop(true);
      messenger?.showSnackBar(
        const SnackBar(
          content: Text('Picks saved'),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } catch (e) {
      if (mounted) growToast(context, e);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = _picker;
    final first = widget.person.firstName;
    final left = p == null
        ? 0
        : p.groups.fold<int>(0, (sum, g) => sum + _short(g));
    return GrowScaffold(
      title: p?.window == null
          ? 'Pick reviewers'
          : 'Reviewers for ${growMonth(p!.window!.period)}',
      body: p == null
          ? (_error != null
                ? GrowMessage(
                    title: 'Couldn’t load',
                    body: _error is GrowApiError
                        ? (_error! as GrowApiError).message
                        : 'Check your connection.',
                    onRetry: _load,
                  )
                : const Center(
                    child: CircularProgressIndicator(color: GrowColors.brand),
                  ))
          : p.window == null
          ? const GrowMessage(
              title: 'No feedback window yet',
              body:
                  'HR sets when feedback opens. You can pick reviewers once a window is set.',
            )
          : ListView(
              padding: const EdgeInsets.fromLTRB(16, 20, 16, 16),
              children: [
                Row(
                  children: [
                    GrowAvatar.of(p.subject, size: 48),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Semantics(
                            header: true,
                            child: Text(
                              'Who gives feedback to $first?',
                              style: gt(
                                18,
                                FontWeight.w600,
                                GrowColors.ink,
                                height: 24 / 18,
                              ),
                            ),
                          ),
                          Text(
                            [p.subject.name, ?p.subject.role].join(' · '),
                            style: gt(13, FontWeight.w400, GrowColors.ink3),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                for (final g in p.groups) ...[
                  _GroupRow(
                    group: g,
                    picked: _picks[g.key] ?? const [],
                    short: _short(g),
                    onTap: () => _edit(g),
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
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        '$first never sees who was picked. $first sees names only on groups HR sets to Named.',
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
              ],
            ),
      footer: p == null || p.window == null
          ? null
          : GrowButton(
              label: left > 0
                  ? 'Pick $left more to save'
                  : 'Save $first’s reviewers',
              busy: _saving,
              onPressed: left > 0 ? null : _save,
            ),
    );
  }
}

class _GroupRow extends StatelessWidget {
  const _GroupRow({
    required this.group,
    required this.picked,
    required this.short,
    required this.onTap,
  });
  final ReviewerGroup group;
  final List<GrowPerson> picked;
  final int short;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final n = picked.length;
    final name = pickGroupName(group.key);
    final vis = group.named ? 'Named' : 'Anonymous';
    final status = short > 0 ? 'Pick $short more' : 'Ready';
    return GrowCard(
      onTap: onTap,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      semanticLabel: '$name, $n picked, $vis. $status',
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 46),
        child: Row(
          children: [
            Image.asset(giveGroupIcon(group.key), width: 36, height: 36),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(name, style: gt(15, FontWeight.w600, GrowColors.ink)),
                  const SizedBox(height: 4),
                  Row(
                    children: [
                      if (picked.isNotEmpty) ...[
                        GrowAvatarStack(people: picked, size: 18, max: 4),
                        const SizedBox(width: 6),
                      ],
                      Flexible(
                        child: Text(
                          '$n picked · $vis',
                          overflow: TextOverflow.ellipsis,
                          style: gt(12, FontWeight.w400, GrowColors.ink3),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            GiveDotPill(
              status,
              tone: short > 0 ? GiveTone.warning : GiveTone.success,
            ),
            const SizedBox(width: 4),
            const Icon(
              Icons.chevron_right_rounded,
              size: 18,
              color: GrowColors.ink3,
            ),
          ],
        ),
      ),
    );
  }
}

/// Search and tick people for one group: who is picked and suggestions first,
/// then anyone in the company by name, employee id, role or department.
class _PickSheet extends StatefulWidget {
  const _PickSheet({
    required this.api,
    required this.group,
    required this.subject,
    required this.picked,
  });
  final GrowApi api;
  final ReviewerGroup group;
  final GrowPerson subject;
  final List<GrowPerson> picked;

  @override
  State<_PickSheet> createState() => _PickSheetState();
}

class _PickSheetState extends State<_PickSheet> {
  late final _picked = <String, GrowPerson>{
    for (final p in widget.picked) p.userId: p,
  };
  final _search = TextEditingController();
  List<GrowPerson>? _results;
  Timer? _debounce;

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  void _onSearch(String q) {
    _debounce?.cancel();
    if (q.trim().isEmpty) {
      setState(() => _results = null);
      return;
    }
    _debounce = Timer(const Duration(milliseconds: 300), () async {
      try {
        final r = await widget.api.searchPeople(q.trim());
        if (mounted && _search.text.trim() == q.trim()) {
          setState(() => _results = r);
        }
      } catch (_) {}
    });
  }

  void _toggle(GrowPerson p) => setState(() {
    if (_picked.remove(p.userId) == null) _picked[p.userId] = p;
  });

  @override
  Widget build(BuildContext context) {
    final g = widget.group;
    final first = widget.subject.firstName;
    final rows = <({GrowPerson person, String? reason})>[];
    final seen = <String>{widget.subject.userId};
    void add(GrowPerson p, String? reason) {
      if (seen.add(p.userId)) rows.add((person: p, reason: reason));
    }

    if (_results != null) {
      for (final p in _results!) {
        add(p, null);
      }
    } else {
      for (final p in widget.picked) {
        add(p, g.auto ? 'Reports to $first' : 'Picked');
      }
      for (final s in g.suggested) {
        add(s.person, s.reason);
      }
    }
    final short = (g.needed - _picked.length).clamp(0, 99);
    // Names show on a named group, so only an anonymous one can be traced.
    final hint = short > 0
        ? (g.named
              ? 'Pick $short more'
              : 'Pick $short more so no one can be traced')
        : g.named
        ? '$first will see these names'
        : 'Enough people to keep it anonymous';
    return Padding(
      padding: EdgeInsets.only(
        bottom: MediaQuery.of(context).viewInsets.bottom,
      ),
      child: SizedBox(
        height: MediaQuery.of(context).size.height * .8,
        child: Column(
          children: [
            const SizedBox(height: 8),
            Container(
              width: 40,
              height: 4,
              decoration: BoxDecoration(
                color: GrowColors.lineStrong,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 4, 0),
              child: Row(
                children: [
                  Expanded(
                    child: Semantics(
                      header: true,
                      child: Text(
                        '${pickGroupName(g.key)} for $first',
                        style: gt(17, FontWeight.w600, GrowColors.ink),
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Close',
                    onPressed: () => Navigator.of(context).pop(),
                    icon: const Icon(
                      Icons.close_rounded,
                      color: GrowColors.ink,
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
              child: Column(
                children: [
                  // Whether names show is HR's setting for the group.
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 10,
                    ),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: GrowColors.line),
                    ),
                    child: Row(
                      children: [
                        Icon(
                          g.named
                              ? Icons.person_outline_rounded
                              : Icons.lock_outline_rounded,
                          size: 20,
                          color: GrowColors.brand,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                g.named
                                    ? '$first sees their names'
                                    : '$first doesn’t see their names',
                                style: gt(14, FontWeight.w600, GrowColors.ink),
                              ),
                              Text(
                                g.named
                                    ? 'Their names show next to what they say'
                                    : 'Shown only as an average of ${g.needed} or more',
                                style: gt(12, FontWeight.w400, GrowColors.ink3),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: _search,
                    onChanged: _onSearch,
                    style: gt(14, FontWeight.w400, GrowColors.ink),
                    decoration: InputDecoration(
                      hintText: 'Search people',
                      hintStyle: gt(14, FontWeight.w400, GrowColors.ink3),
                      prefixIcon: const Icon(
                        Icons.search_rounded,
                        color: GrowColors.ink3,
                      ),
                      isDense: true,
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(10),
                        borderSide: const BorderSide(
                          color: GrowColors.lineStrong,
                        ),
                      ),
                      enabledBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(10),
                        borderSide: const BorderSide(
                          color: GrowColors.lineStrong,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              child: rows.isEmpty
                  ? GrowMessage(
                      title: _results == null
                          ? 'No suggestions yet'
                          : 'No one matches',
                      body: _results == null
                          ? 'Search for anyone in your company.'
                          : null,
                    )
                  : ListView.separated(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      itemCount: rows.length,
                      separatorBuilder: (_, _) =>
                          const Divider(height: 1, color: GrowColors.line),
                      itemBuilder: (_, i) {
                        final r = rows[i];
                        final on = _picked.containsKey(r.person.userId);
                        return Semantics(
                          checked: on,
                          button: true,
                          label: [
                            r.person.name,
                            ?r.person.role,
                            ?r.reason,
                          ].join(', '),
                          excludeSemantics: true,
                          child: InkWell(
                            onTap: () => _toggle(r.person),
                            child: ConstrainedBox(
                              constraints: const BoxConstraints(minHeight: 60),
                              child: Row(
                                children: [
                                  GrowAvatar.of(r.person, size: 36, seed: i),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Text(
                                          r.person.name,
                                          style: gt(
                                            14,
                                            FontWeight.w600,
                                            GrowColors.ink,
                                          ),
                                        ),
                                        if (r.person.role != null ||
                                            r.reason != null)
                                          Text(
                                            [
                                              ?r.person.role,
                                              ?r.reason,
                                            ].join(' · '),
                                            style: gt(
                                              12,
                                              FontWeight.w400,
                                              GrowColors.ink3,
                                            ),
                                          ),
                                      ],
                                    ),
                                  ),
                                  AnimatedContainer(
                                    duration: const Duration(milliseconds: 120),
                                    width: 24,
                                    height: 24,
                                    decoration: BoxDecoration(
                                      color: on
                                          ? GrowColors.brand
                                          : Colors.white,
                                      borderRadius: BorderRadius.circular(6),
                                      border: Border.all(
                                        color: on
                                            ? GrowColors.brand
                                            : GrowColors.lineStrong,
                                        width: 2,
                                      ),
                                    ),
                                    child: on
                                        ? const Icon(
                                            Icons.check_rounded,
                                            size: 16,
                                            color: Colors.white,
                                          )
                                        : null,
                                  ),
                                ],
                              ),
                            ),
                          ),
                        );
                      },
                    ),
            ),
            Container(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
              decoration: const BoxDecoration(
                border: Border(top: BorderSide(color: GrowColors.line)),
              ),
              child: Column(
                children: [
                  Text(
                    hint,
                    textAlign: TextAlign.center,
                    style: gt(
                      12,
                      FontWeight.w400,
                      short > 0 ? GrowColors.amber : GrowColors.ink3,
                    ),
                  ),
                  const SizedBox(height: 8),
                  GrowButton(
                    label: 'Done · ${_picked.length} picked',
                    onPressed: () =>
                        Navigator.of(context).pop(_picked.values.toList()),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
