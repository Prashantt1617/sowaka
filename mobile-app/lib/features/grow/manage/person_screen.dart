import 'package:flutter/material.dart';

import '../goals/goals_screens.dart';
import '../grow_api.dart';
import '../grow_kit.dart';
import '../received/received_api.dart';
import '../received/received_screen.dart';
import 'pick_reviewers_screen.dart';

/// A report, for their manager (or HR): what's still to do, their feedback
/// (with their self-review first) and their goals.
class PersonScreen extends StatefulWidget {
  const PersonScreen({
    super.key,
    required this.api,
    required this.person,
    this.onOpenReview,
    this.startOnGoals = false,
  });

  final GrowApi api;
  final GrowPerson person;

  /// Opens the manager's own monthly review of this person.
  final void Function(BuildContext context, String userId)? onOpenReview;
  final bool startOnGoals;

  @override
  State<PersonScreen> createState() => _PersonScreenState();
}

class _PersonScreenState extends State<PersonScreen>
    with SingleTickerProviderStateMixin {
  late final _tabs = TabController(
    length: 2,
    vsync: this,
    initialIndex: widget.startOnGoals ? 1 : 0,
  );
  PersonView? _view;
  late ReceivedApi _received = _receivedApi();

  ReceivedApi _receivedApi() => ReceivedApi(
    session: widget.api.session,
    subjectUserId: widget.person.userId,
    baseUrl: widget.api.baseUrl,
    client: widget.api.client,
  );

  @override
  void initState() {
    super.initState();
    // The Goals tab has its own foot (Approve, Send to HR).
    _tabs.addListener(() {
      if (mounted && !_tabs.indexIsChanging) setState(() {});
    });
    _load();
  }

  Future<void> _load() async {
    try {
      final v = await widget.api.person(widget.person.userId);
      if (mounted) setState(() => _view = v);
    } catch (_) {}
  }

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  Future<void> _pick() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) =>
            PickReviewersScreen(api: widget.api, person: widget.person),
      ),
    );
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final p = _view?.person ?? widget.person;
    final first = p.firstName;
    final v = _view;
    final goalTodo = v?.goalTodo;
    final revTodo = v?.reviewersTodo;
    final todos = <Widget>[
      if (goalTodo != null)
        _TodoRow(
          text: goalTodo.kind == 'review'
              ? 'Review $first’s goal'
              : 'Send HR your review of $first’s goal',
          action: 'Review',
          onTap: () => _tabs.animateTo(1),
        ),
      if (revTodo != null)
        _TodoRow(
          text: 'Pick who reviews $first',
          when: 'by ${growDay(revTodo.pickBy)}',
          action: 'Pick',
          onTap: _pick,
        ),
    ];
    return GrowScaffold(
      title: p.name,
      subtitle: [
        if (p.role != null) p.role!,
        if (v?.reportsToViewer ?? false) 'reports to you',
      ].join(' · '),
      leading: GrowAvatar.of(p, size: 32),
      actions: [
        IconButton(
          tooltip: 'Pick reviewers',
          onPressed: _pick,
          icon: const Icon(Icons.group_add_outlined, color: GrowColors.ink2),
        ),
      ],
      body: Column(
        children: [
          Container(
            color: Colors.white,
            child: TabBar(
              controller: _tabs,
              labelColor: GrowColors.brand,
              unselectedLabelColor: GrowColors.ink3,
              indicatorColor: GrowColors.brand,
              labelStyle: gt(14, FontWeight.w600, GrowColors.brand),
              tabs: [
                const Tab(text: 'Feedback'),
                Tab(
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Text('Goals'),
                      if (goalTodo != null) ...[
                        const SizedBox(width: 6),
                        const GrowPill(
                          '1',
                          bg: GrowColors.brand,
                          fg: Colors.white,
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          ),
          if (todos.isNotEmpty)
            Container(
              color: GrowColors.canvas,
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
              child: GrowCard(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 4,
                ),
                child: Column(
                  children: [
                    for (var i = 0; i < todos.length; i++) ...[
                      if (i > 0)
                        const Divider(height: 1, color: GrowColors.line),
                      todos[i],
                    ],
                  ],
                ),
              ),
            ),
          Expanded(
            child: TabBarView(
              controller: _tabs,
              children: [
                RefreshIndicator(
                  onRefresh: () async {
                    setState(() => _received = _receivedApi());
                    await _load();
                  },
                  child: ReceivedTab(
                    key: ValueKey(_received),
                    api: _received,
                    subjectName: p.name,
                  ),
                ),
                ManagerGoalsView(api: widget.api, person: p, onChanged: _load),
              ],
            ),
          ),
        ],
      ),
      footer:
          _tabs.index == 0 &&
              (v?.reportsToViewer ?? false) &&
              widget.onOpenReview != null
          ? GrowButton(
              label: 'Give $first feedback',
              onPressed: () => widget.onOpenReview!(context, p.userId),
            )
          : null,
    );
  }
}

class _TodoRow extends StatelessWidget {
  const _TodoRow({
    required this.text,
    this.when,
    required this.action,
    required this.onTap,
  });
  final String text;
  final String? when;
  final String action;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: Row(
      children: [
        Container(
          width: 8,
          height: 8,
          decoration: const BoxDecoration(
            color: GrowColors.amber,
            shape: BoxShape.circle,
          ),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Text.rich(
            TextSpan(
              children: [
                TextSpan(
                  text: text,
                  style: gt(14, FontWeight.w600, GrowColors.ink),
                ),
                if (when != null)
                  TextSpan(
                    text: ' · $when',
                    style: gt(13, FontWeight.w400, GrowColors.ink3),
                  ),
              ],
            ),
          ),
        ),
        TextButton(
          onPressed: onTap,
          child: Text(action, style: gt(14, FontWeight.w600, GrowColors.brand)),
        ),
      ],
    ),
  );
}
