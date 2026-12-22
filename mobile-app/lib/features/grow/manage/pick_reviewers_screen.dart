import 'dart:async';

import 'package:flutter/material.dart';

import '../grow_api.dart';
import '../grow_kit.dart';

/// The manager picks who gives a report feedback in the next window: their
/// team, stakeholders and collaborators. The report never sees who was picked.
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

class _PickReviewersScreenState extends State<PickReviewersScreen> {
  ReviewerPicker? _picker;
  Object? _error;

  /// What the manager has picked, per group (starts from the saved picks).
  final _picks = <GiveGroup, List<GrowPerson>>{};
  final _changed = <GiveGroup>{};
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
        _changed.clear();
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
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (_) => _PickSheet(
        api: widget.api,
        group: g,
        subjectId: widget.person.userId,
        picked: _picks[g.key] ?? const [],
      ),
    );
    if (result == null || !mounted) return;
    setState(() {
      _picks[g.key] = result;
      _changed.add(g.key);
    });
  }

  Future<void> _save() async {
    setState(() => _saving = true);
    try {
      final p = await widget.api.saveReviewers(widget.person.userId, {
        for (final k in _changed)
          k: [for (final x in _picks[k] ?? const <GrowPerson>[]) x.userId],
      });
      if (!mounted) return;
      setState(() {
        _picker = p;
        _changed.clear();
      });
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(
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

  String? _problem(ReviewerGroup g) {
    final n = _picks[g.key]?.length ?? 0;
    if (n > 0 && n < g.needed) {
      return 'Pick at least ${g.needed} so no one can be singled out';
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final p = _picker;
    final first = widget.person.firstName;
    final blocked =
        p?.groups.any((g) => _changed.contains(g.key) && _problem(g) != null) ??
        true;
    return GrowScaffold(
      title: p?.window == null
          ? 'Pick reviewers'
          : 'Reviewers for ${growMonth(p!.window!.period)}',
      subtitle: p?.window == null
          ? null
          : 'You can change picks until ${growDay(p!.window!.pickBy ?? p.window!.opensOn)}',
      body: p == null
          ? (_error != null
                ? GrowMessage(
                    title: 'Couldn’t load',
                    body: _error.toString(),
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
              padding: const EdgeInsets.all(16),
              children: [
                Row(
                  children: [
                    GrowAvatar.of(p.subject, size: 44),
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
                                17,
                                FontWeight.w600,
                                GrowColors.ink,
                                height: 23 / 17,
                              ),
                            ),
                          ),
                          Text(
                            [p.subject.name, ?p.subject.role].join(' · '),
                            style: gt(12, FontWeight.w400, GrowColors.ink3),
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
                    auto: g.auto && !_changed.contains(g.key),
                    problem: _problem(g),
                    onTap: () => _edit(g),
                  ),
                  const SizedBox(height: 12),
                ],
                Text(
                  '$first never sees who was picked. Names show only where HR has the group set to named.',
                  style: gt(
                    12,
                    FontWeight.w400,
                    GrowColors.ink3,
                    height: 17 / 12,
                  ),
                ),
              ],
            ),
      footer: p == null || p.window == null
          ? null
          : GrowButton(
              label: 'Save picks',
              busy: _saving,
              onPressed: _changed.isEmpty || blocked ? null : _save,
            ),
    );
  }
}

class _GroupRow extends StatelessWidget {
  const _GroupRow({
    required this.group,
    required this.picked,
    required this.auto,
    required this.problem,
    required this.onTap,
  });
  final ReviewerGroup group;
  final List<GrowPerson> picked;
  final bool auto;
  final String? problem;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final n = picked.length;
    final status = n == 0
        ? GrowPill(
            'None picked',
            bg: GrowColors.amberTint,
            fg: GrowColors.amber,
          )
        : problem != null
        ? GrowPill('Too few', bg: GrowColors.amberTint, fg: GrowColors.amber)
        : GrowPill(
            auto ? 'Their reports' : 'Ready',
            bg: GrowColors.greenTint,
            fg: GrowColors.green,
            icon: Icons.check_rounded,
          );
    return GrowCard(
      onTap: onTap,
      semanticLabel:
          '${group.key.title}, $n picked, ${group.named ? 'named' : 'hidden'}',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  group.key == GiveGroup.team ? 'Team' : group.key.title,
                  style: gt(15, FontWeight.w600, GrowColors.ink),
                ),
              ),
              GrowPill(
                group.named ? 'Named' : 'Hidden',
                icon: group.named
                    ? Icons.person_outline_rounded
                    : Icons.lock_outline_rounded,
              ),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              if (picked.isNotEmpty) ...[
                GrowAvatarStack(people: picked, size: 24, max: 4),
                const SizedBox(width: 10),
              ],
              Expanded(
                child: Text(
                  n == 0 ? 'Tap to pick' : '$n ${n == 1 ? 'person' : 'people'}',
                  style: gt(13, FontWeight.w400, GrowColors.ink2),
                ),
              ),
              status,
            ],
          ),
          if (problem != null) ...[
            const SizedBox(height: 8),
            Text(problem!, style: gt(12, FontWeight.w500, GrowColors.amber)),
          ],
        ],
      ),
    );
  }
}

/// Search and tick people for one group: suggestions first, then search results.
class _PickSheet extends StatefulWidget {
  const _PickSheet({
    required this.api,
    required this.group,
    required this.subjectId,
    required this.picked,
  });
  final GrowApi api;
  final ReviewerGroup group;
  final String subjectId;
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
    final rows = <({GrowPerson person, String? reason})>[];
    final seen = <String>{widget.subjectId};
    void add(GrowPerson p, String? reason) {
      if (seen.add(p.userId)) rows.add((person: p, reason: reason));
    }

    if (_results != null) {
      for (final p in _results!) {
        add(p, null);
      }
    } else {
      for (final p in widget.picked) {
        add(p, 'Picked');
      }
      for (final s in g.suggested) {
        add(s.person, s.reason);
      }
    }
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
              width: 36,
              height: 4,
              decoration: BoxDecoration(
                color: GrowColors.lineStrong,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      g.key == GiveGroup.team ? 'Team' : g.key.title,
                      style: gt(17, FontWeight.w600, GrowColors.ink),
                    ),
                  ),
                  if (!g.named)
                    Text(
                      'At least ${g.needed}',
                      style: gt(12, FontWeight.w500, GrowColors.ink3),
                    ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: TextField(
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
                  filled: true,
                  fillColor: GrowColors.canvas,
                  isDense: true,
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(12),
                    borderSide: BorderSide.none,
                  ),
                ),
              ),
            ),
            const SizedBox(height: 8),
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
                  : ListView.builder(
                      itemCount: rows.length,
                      itemBuilder: (_, i) {
                        final r = rows[i];
                        final on = _picked.containsKey(r.person.userId);
                        return CheckboxListTile(
                          value: on,
                          onChanged: (_) => _toggle(r.person),
                          activeColor: GrowColors.brand,
                          controlAffinity: ListTileControlAffinity.trailing,
                          secondary: GrowAvatar.of(r.person, size: 36, seed: i),
                          title: Text(
                            r.person.name,
                            style: gt(14, FontWeight.w600, GrowColors.ink),
                          ),
                          subtitle: Text(
                            [?r.person.role, ?r.reason].join(' · '),
                            style: gt(12, FontWeight.w400, GrowColors.ink3),
                          ),
                        );
                      },
                    ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
              child: GrowButton(
                label: 'Done · ${_picked.length} picked',
                onPressed: () =>
                    Navigator.of(context).pop(_picked.values.toList()),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
