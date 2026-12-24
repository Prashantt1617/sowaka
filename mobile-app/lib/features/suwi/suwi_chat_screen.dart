import 'dart:async';

import 'package:flutter/material.dart';

import '../shared/attachment_picker.dart';
import '../shared/photo_viewer.dart';
import 'suwi_api.dart';
import 'suwi_attach.dart';
import 'suwi_cards.dart';
import 'suwi_controller.dart';
import 'suwi_globe.dart';
import 'suwi_look.dart';
import 'suwi_markdown.dart';

/// Ask Suwi, full screen: the dashboard's side panel at phone size
/// (hr-admin-web suwi/SuwiPanel.tsx and suwi.css). The person asks in plain
/// words; the answer shows what Suwi checked, buttons to the records, and any
/// change it prepared as a "What will happen" card that only Confirm carries
/// out.

/// What the chat needs from the app around it.
class SuwiChatActions {
  const SuwiChatActions({
    required this.canOpen,
    required this.open,
    required this.openPerson,
    required this.openWeb,
    required this.saveFile,
  });

  /// Whether a button under an answer leads anywhere in the app. One that
  /// does not (a dashboard page with no app screen) is left out.
  final bool Function(SuwiLink link) canOpen;
  final void Function(BuildContext context, SuwiLink link) open;
  final void Function(BuildContext context, String userId) openPerson;
  final void Function(String url) openWeb;

  /// Hands a finished file to the phone (the share sheet): save it, send it.
  final Future<void> Function(
    BuildContext context,
    String name,
    List<int> bytes,
  )
  saveFile;
}

/// Questions to start from: a manager's Suwi sees their own team only.
const suwiManagerPrompts = [
  'Help me write a review for someone in my team',
  'Who in my team is absent or on leave today?',
  'Who in my team was late 3 or more times this month?',
];
const suwiPrompts = [
  'What needs my attention today?',
  'Who was late 3 or more times this month?',
  'What can you help with?',
];

class SuwiChatScreen extends StatefulWidget {
  const SuwiChatScreen({
    super.key,
    required this.controller,
    required this.firstName,
    required this.actions,
    this.teamScope = false,
    this.intro = true,
  });

  final SuwiController controller;
  final String firstName;
  final SuwiChatActions actions;

  /// A manager, not HR: their own starter questions.
  final bool teamScope;

  /// The opening sequence (the copper wash and the greeting). Off in tests.
  final bool intro;

  @override
  State<SuwiChatScreen> createState() => _SuwiChatScreenState();
}

class _SuwiChatScreenState extends State<SuwiChatScreen>
    with SingleTickerProviderStateMixin {
  final _draft = TextEditingController();
  final _focus = FocusNode();
  final _scroll = ScrollController();
  late final AnimationController _intro = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 2600),
  );
  bool _reading = false;
  bool _introStarted = false;

  SuwiController get _c => widget.controller;

  @override
  void initState() {
    super.initState();
    _c.addListener(_onChanged);
    _draft.addListener(() => setState(() {}));
    _focus.addListener(() => setState(() {}));
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_introStarted) return;
    _introStarted = true;
    // The opening plays each time Suwi opens, unless the phone asks for less motion.
    final still = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    if (widget.intro && !still) {
      _intro.forward();
    } else {
      _intro.value = 1;
    }
  }

  @override
  void dispose() {
    _c.removeListener(_onChanged);
    _draft.dispose();
    _focus.dispose();
    _scroll.dispose();
    _intro.dispose();
    super.dispose();
  }

  void _onChanged() {
    if (!mounted) return;
    setState(() {});
    // The newest words stay in view.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_scroll.hasClients) return;
      _scroll.animateTo(
        _scroll.position.maxScrollExtent,
        duration: const Duration(milliseconds: 260),
        curve: Curves.easeOut,
      );
    });
  }

  void _ask(String text, {(String, String)? choice}) {
    if (_reading) return;
    if (text.trim().isEmpty && _c.attached == null) return;
    _draft.clear();
    unawaited(_c.ask(text, choice: choice));
  }

  Future<void> _pickFile() async {
    if (_c.busy || _reading) return;
    final picked = await pickAttachment(
      context,
      allowedExtensions: suwiAttachExtensions,
      maxBytes: suwiAttachMaxBytes,
    );
    if (picked == null || !mounted) return;
    setState(() => _reading = true);
    // A frame first, so a large workbook does not freeze the tap that chose it.
    await Future<void>.delayed(Duration.zero);
    _c.attach(picked.name, picked.bytes);
    if (mounted) setState(() => _reading = false);
  }

  @override
  Widget build(BuildContext context) {
    final keyboardUp = MediaQuery.viewInsetsOf(context).bottom > 0;
    final content = CurvedAnimation(
      parent: _intro,
      curve: const Interval(.45, .92, curve: Curves.easeInOut),
    );
    return Scaffold(
      backgroundColor: SuwiLook.surface,
      body: Stack(
        children: [
          // The panel's wash: Suwi's soft copper at the top, gone by 160.
          const Positioned(
            top: 0,
            left: 0,
            right: 0,
            height: 160,
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [SuwiLook.suwiSoft, SuwiLook.surface],
                ),
              ),
            ),
          ),
          FadeTransition(
            opacity: content,
            child: SafeArea(
              bottom: false,
              child: Column(
                children: [
                  _header(context),
                  Expanded(child: _thread(context)),
                  _footer(context, keyboardUp),
                ],
              ),
            ),
          ),
          SuwiOpening(animation: _intro, firstName: widget.firstName),
        ],
      ),
    );
  }

  Widget _header(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 12),
      child: Row(
        children: [
          // Lively while Suwi is working, resting otherwise (as on the site).
          SuwiGlobe(diameter: 28, energy: _c.busy ? 1 : .2),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Suwi', style: SuwiLook.text(16, weight: FontWeight.w600)),
                Text(
                  "Answers from your company's data · only what you can see",
                  style: SuwiLook.text(
                    11.5,
                    color: SuwiLook.ink3,
                    height: 1.35,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          if (_c.msgs.isNotEmpty) ...[
            SuwiButton(label: 'Clear', onTap: _c.clear),
            const SizedBox(width: 6),
          ],
          SuwiButton.icon(
            semanticLabel: 'Close',
            icon: Icons.close_rounded,
            onTap: () => Navigator.of(context).maybePop(),
          ),
        ],
      ),
    );
  }

  Widget _thread(BuildContext context) {
    final msgs = _c.msgs;
    if (msgs.isEmpty && !_c.busy) {
      return Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const SuwiGlobe(diameter: 56, energy: .2),
              const SizedBox(height: 16),
              Text(
                "Hi ${widget.firstName}, I'm Suwi.",
                textAlign: TextAlign.center,
                style: SuwiLook.text(18, weight: FontWeight.w600),
              ),
              const SizedBox(height: 10),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 300),
                child: Text(
                  'I look across requests, attendance, people, payroll and claims, and I only act after you confirm.',
                  textAlign: TextAlign.center,
                  style: SuwiLook.text(
                    13.5,
                    color: SuwiLook.ink2,
                    height: 1.55,
                  ),
                ),
              ),
            ],
          ),
        ),
      );
    }
    final children = <Widget>[
      for (var i = 0; i < msgs.length; i++)
        switch (msgs[i]) {
          final SuwiUserMsg m => _UserBubble(msg: m),
          final SuwiAnswerMsg m => _AnswerBlock(
            key: ValueKey('answer-$i'),
            msg: m,
            actions: widget.actions,
            controller: _c,
            // What to ask next: on the latest answer only, so the thread stays clean.
            latest: !_c.busy && i == msgs.length - 1,
            onAsk: _ask,
          ),
        },
      if (_c.busy && _c.partial.isNotEmpty)
        _SuwiRow(
          child: SuwiBubble(
            child: SuwiMarkdown(
              text: _c.partial,
              onPerson: (id) => widget.actions.openPerson(context, id),
              onWeb: widget.actions.openWeb,
            ),
          ),
        ),
      if (_c.busy && _c.partial.isEmpty) _Typing(checking: _c.checking),
    ];
    return ListView.separated(
      controller: _scroll,
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
      itemCount: children.length,
      separatorBuilder: (_, _) => const SizedBox(height: 14),
      itemBuilder: (_, i) => children[i],
    );
  }

  Widget _footer(BuildContext context, bool keyboardUp) {
    final last = _c.msgs.isEmpty ? null : _c.msgs.last;
    final hasFollowUps =
        last is SuwiAnswerMsg &&
        (last.answer.followUps.isNotEmpty ||
            (last.answer.ask?.choices.isNotEmpty ?? false));
    final prompts = widget.teamScope ? suwiManagerPrompts : suwiPrompts;
    final showPrompts = !_c.busy && !hasFollowUps;
    final attached = _c.attached;
    final canSend =
        !_c.busy &&
        !_reading &&
        (_draft.text.trim().isNotEmpty || attached != null);
    final bottom = keyboardUp
        ? 10.0
        : 14.0 + MediaQuery.paddingOf(context).bottom;
    return Container(
      decoration: const BoxDecoration(
        color: SuwiLook.surface,
        border: Border(top: BorderSide(color: SuwiLook.line)),
      ),
      padding: EdgeInsets.fromLTRB(16, 10, 16, bottom),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (showPrompts)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              // With the keyboard up there is no room for three rows: one row to swipe.
              child: keyboardUp
                  ? SizedBox(
                      height: 30,
                      child: ListView.separated(
                        scrollDirection: Axis.horizontal,
                        itemCount: prompts.length,
                        separatorBuilder: (_, _) => const SizedBox(width: 6),
                        itemBuilder: (_, i) => SuwiChip(
                          label: prompts[i],
                          onTap: () => _ask(prompts[i]),
                        ),
                      ),
                    )
                  : Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        for (final p in prompts)
                          SuwiChip(label: p, onTap: () => _ask(p)),
                      ],
                    ),
            ),
          if (attached != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: SuwiFileCard(
                name: attached.name,
                size: attached.size,
                image: attached.image,
                onRemove: _c.dropAttachment,
              ),
            ),
          Container(
            padding: const EdgeInsets.fromLTRB(14, 4, 4, 4),
            decoration: BoxDecoration(
              color: SuwiLook.surface,
              borderRadius: BorderRadius.circular(22),
              border: Border.all(
                color: _focus.hasFocus ? SuwiLook.suwi : SuwiLook.line2,
              ),
              boxShadow: _focus.hasFocus
                  ? const [BoxShadow(color: SuwiLook.suwiSoft, spreadRadius: 3)]
                  : null,
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  child: TextField(
                    key: const ValueKey('suwi-field'),
                    controller: _draft,
                    focusNode: _focus,
                    enabled: !_c.busy,
                    minLines: 1,
                    maxLines: 6,
                    keyboardType: TextInputType.text,
                    textInputAction: TextInputAction.send,
                    textCapitalization: TextCapitalization.sentences,
                    onSubmitted: _ask,
                    cursorColor: SuwiLook.suwi,
                    style: SuwiLook.text(13.5, height: 1.45),
                    decoration: InputDecoration(
                      isCollapsed: true,
                      filled: false,
                      border: InputBorder.none,
                      enabledBorder: InputBorder.none,
                      focusedBorder: InputBorder.none,
                      disabledBorder: InputBorder.none,
                      contentPadding: const EdgeInsets.symmetric(vertical: 7.5),
                      hintText: 'Ask Suwi about your people…',
                      hintStyle: SuwiLook.text(
                        13.5,
                        color: SuwiLook.ink3,
                        height: 1.45,
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                Semantics(
                  button: true,
                  label: 'Attach an image or Excel file',
                  child: InkResponse(
                    onTap: _c.busy || _reading ? null : _pickFile,
                    radius: 20,
                    child: SizedBox.square(
                      dimension: 34,
                      child: Opacity(
                        opacity: _c.busy || _reading ? .45 : 1,
                        child: Transform.rotate(
                          angle: .7,
                          child: const Icon(
                            Icons.attach_file_rounded,
                            size: 18,
                            color: SuwiLook.ink3,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                Semantics(
                  button: true,
                  label: 'Send',
                  child: GestureDetector(
                    key: const ValueKey('suwi-send'),
                    onTap: canSend ? () => _ask(_draft.text) : null,
                    child: Opacity(
                      opacity: canSend ? 1 : .45,
                      child: Container(
                        width: 34,
                        height: 34,
                        decoration: const BoxDecoration(
                          color: SuwiLook.suwi,
                          shape: BoxShape.circle,
                        ),
                        child: const Icon(
                          Icons.arrow_forward_rounded,
                          size: 17,
                          color: Colors.white,
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          if (_c.attachError.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 6, 4, 0),
              child: Text(
                _c.attachError,
                style: SuwiLook.text(12, color: SuwiLook.bad, height: 1.4),
              ),
            ),
          if (!keyboardUp)
            Padding(
              padding: const EdgeInsets.fromLTRB(2, 8, 2, 0),
              child: Text(
                'Suwi never changes anything without your confirmation. Answers can be wrong: check the records it links to.',
                style: SuwiLook.text(11, color: SuwiLook.ink3, height: 1.45),
              ),
            ),
        ],
      ),
    );
  }
}

/// Suwi's side of the thread: the ball, then what it says.
class _SuwiRow extends StatelessWidget {
  const _SuwiRow({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Padding(
          padding: EdgeInsets.only(top: 2),
          child: SuwiBall(size: 20),
        ),
        const SizedBox(width: 10),
        Expanded(child: child),
      ],
    );
  }
}

/// The person's own question: light brand blue, their file above their words.
class _UserBubble extends StatelessWidget {
  const _UserBubble({required this.msg});
  final SuwiUserMsg msg;

  @override
  Widget build(BuildContext context) {
    final image = msg.image;
    return Align(
      alignment: Alignment.centerRight,
      child: FractionallySizedBox(
        widthFactor: .85,
        alignment: Alignment.centerRight,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.end,
          mainAxisSize: MainAxisSize.min,
          children: [
            if (image != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: Semantics(
                  button: true,
                  label: 'Open ${msg.fileName ?? 'the image'} full size',
                  child: GestureDetector(
                    onTap: () => showPhotoViewer(
                      context,
                      image: MemoryImage(image),
                      label: msg.fileName ?? 'Photo',
                    ),
                    child: Container(
                      constraints: const BoxConstraints(
                        maxWidth: 220,
                        maxHeight: 200,
                      ),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: SuwiLook.line2),
                      ),
                      clipBehavior: Clip.antiAlias,
                      child: Image.memory(image, fit: BoxFit.cover),
                    ),
                  ),
                ),
              ),
            if (image == null && msg.fileName != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 260),
                  child: SuwiFileCard(name: msg.fileName!, size: msg.fileSize),
                ),
              ),
            if (msg.text.isNotEmpty)
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 13,
                  vertical: 9,
                ),
                decoration: BoxDecoration(
                  color: SuwiLook.hiSoft,
                  border: Border.all(color: SuwiLook.hiLine),
                  borderRadius: const BorderRadius.only(
                    topLeft: Radius.circular(16),
                    topRight: Radius.circular(16),
                    bottomLeft: Radius.circular(16),
                    bottomRight: Radius.circular(4),
                  ),
                ),
                child: Text(msg.text, style: SuwiLook.text(13.5, height: 1.45)),
              ),
          ],
        ),
      ),
    );
  }
}

/// One answer: the bubble (words, lists, buttons, what was checked), then any
/// prepared change, then what to ask next.
class _AnswerBlock extends StatelessWidget {
  const _AnswerBlock({
    super.key,
    required this.msg,
    required this.actions,
    required this.controller,
    required this.latest,
    required this.onAsk,
  });

  final SuwiAnswerMsg msg;
  final SuwiChatActions actions;
  final SuwiController controller;
  final bool latest;
  final void Function(String text, {(String, String)? choice}) onAsk;

  @override
  Widget build(BuildContext context) {
    final a = msg.answer;
    final links = [
      for (final l in a.links)
        if (actions.canOpen(l)) l,
    ];
    final ask = a.ask;
    return _SuwiRow(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          SuwiBubble(
            error: msg.error,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                SuwiMarkdown(
                  text: a.text,
                  color: msg.error ? SuwiLook.bad : SuwiLook.ink,
                  onPerson: (id) => actions.openPerson(context, id),
                  onWeb: actions.openWeb,
                ),
                for (final t in a.tables)
                  SuwiAnswerTable(
                    key: ValueKey(t.title),
                    table: t,
                    actions: actions,
                  ),
                if (links.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        for (final l in links)
                          l.file != null
                              ? SuwiFileDownload(
                                  label: l.label,
                                  file: l.file!,
                                  api: controller.api,
                                  save: actions.saveFile,
                                )
                              : SuwiButton(
                                  label: '${l.label} ›',
                                  onTap: () => actions.open(context, l),
                                ),
                      ],
                    ),
                  ),
                if (a.checked.isNotEmpty) SuwiChecked(checked: a.checked),
              ],
            ),
          ),
          for (final p in a.proposals)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: SuwiProposalCard(
                key: ValueKey(p.id),
                proposal: p,
                api: controller.api,
                onChange: controller.replaceProposal,
              ),
            ),
          // A question Suwi asked: its choices, each sent back with its id. Otherwise the next questions to ask.
          if (latest && ask != null && ask.choices.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 14),
              child: Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final (id, label) in ask.choices)
                    SuwiChip(
                      label: label,
                      onTap: () => onAsk(label, choice: (ask.id, id)),
                    ),
                ],
              ),
            )
          else if (latest && a.followUps.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 14),
              child: Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final f in a.followUps)
                    SuwiChip(label: f, onTap: () => onAsk(f)),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

/// "Looking that up…", or what Suwi is checking right now.
class _Typing extends StatefulWidget {
  const _Typing({required this.checking});
  final String checking;

  @override
  State<_Typing> createState() => _TypingState();
}

class _TypingState extends State<_Typing> with SingleTickerProviderStateMixin {
  late final AnimationController _dots = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1200),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final still = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    if (still) {
      _dots.stop();
    } else if (!_dots.isAnimating) {
      _dots.repeat();
    }
  }

  @override
  void dispose() {
    _dots.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        const SuwiBall(size: 20),
        const SizedBox(width: 10),
        Flexible(
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(
              color: SuwiLook.surface,
              border: Border.all(color: SuwiLook.line),
              borderRadius: const BorderRadius.only(
                topLeft: Radius.circular(4),
                topRight: Radius.circular(16),
                bottomLeft: Radius.circular(16),
                bottomRight: Radius.circular(16),
              ),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                AnimatedBuilder(
                  animation: _dots,
                  builder: (_, _) => Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      for (var i = 0; i < 3; i++)
                        Padding(
                          padding: EdgeInsets.only(left: i == 0 ? 0 : 4),
                          child: _dot((_dots.value - i * .125) % 1),
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: 10),
                Flexible(
                  child: Text(
                    widget.checking.isNotEmpty
                        ? 'Checking: ${widget.checking}…'
                        : 'Looking that up…',
                    style: SuwiLook.text(13, color: SuwiLook.ink3),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  /// One dot of three: up and bright at 30% of its turn, back by 60%.
  Widget _dot(double t) {
    final k = t < .3 ? t / .3 : (t < .6 ? 1 - (t - .3) / .3 : 0.0);
    return Transform.translate(
      offset: Offset(0, -3 * k),
      child: Opacity(
        opacity: .35 + .65 * k,
        child: Container(
          width: 6,
          height: 6,
          decoration: const BoxDecoration(
            color: SuwiLook.suwi,
            shape: BoxShape.circle,
          ),
        ),
      ),
    );
  }
}

/// The opening: a copper wash with a pulsing orb of dots, the greeting, then
/// the wash dissolves from the top while the conversation fades up beneath.
/// A tap skips it.
class SuwiOpening extends StatelessWidget {
  const SuwiOpening({
    super.key,
    required this.animation,
    required this.firstName,
  });

  final AnimationController animation;
  final String firstName;

  static double _seg(double v, double a, double b) =>
      ((v - a) / (b - a)).clamp(0.0, 1.0);

  @override
  Widget build(BuildContext context) {
    const shadow = [
      Shadow(color: Color(0x596B1F00), blurRadius: 12, offset: Offset(0, 1)),
    ];
    return AnimatedBuilder(
      animation: animation,
      builder: (context, _) {
        final v = animation.value;
        if (v >= 1) return const SizedBox.shrink();
        // The edge of the dissolve: nothing until 42%, then it glides down past the bottom.
        final p = -.1 + 1.6 * Curves.easeInOut.transform(_seg(v, .42, 1));
        double alphaAt(double y) => ((y - (p - .45)) / .45).clamp(0.0, 1.0);
        final a = (p - .45).clamp(0.0, 1.0), b = p.clamp(0.0, 1.0);
        Color mask(double y) => Colors.black.withValues(alpha: alphaAt(y));
        // The greeting: in by 36%, held, lifted away by 72%.
        final greet = v < .52 ? _seg(v, .1, .3) : 1 - _seg(v, .52, .72);
        final lift = v < .52
            ? 8 * (1 - _seg(v, .1, .3))
            : -12 * _seg(v, .52, .72);
        // The dots pulse twice over the first 1.8 s.
        final beat = (v * 2600 / 900) % 2;
        final pulse = _seg(v, 0, 1800 / 2600) >= 1
            ? 1.0
            : Curves.easeInOut.transform(beat <= 1 ? beat : 2 - beat);
        return Positioned.fill(
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => animation.value = 1,
            child: ShaderMask(
              blendMode: BlendMode.dstIn,
              shaderCallback: (rect) => LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [mask(0), mask(a), mask(b), mask(1)],
                stops: [0, a, b, 1],
              ).createShader(rect),
              child: DecoratedBox(
                decoration: const BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: [
                      SuwiLook.suwi4,
                      SuwiLook.suwi,
                      SuwiLook.suwi2,
                      SuwiLook.suwi1,
                      Color(0x00FFD8C4),
                    ],
                    stops: [0, .22, .52, .78, 1],
                  ),
                ),
                child: Stack(
                  children: [
                    Center(
                      child: Transform.scale(
                        scale: .88 + .18 * pulse,
                        child: Opacity(
                          opacity: .8 + .2 * pulse,
                          child: const CustomPaint(
                            size: Size.square(84),
                            painter: _DotsPainter(),
                          ),
                        ),
                      ),
                    ),
                    Positioned.fill(
                      top: 152,
                      child: Center(
                        child: Opacity(
                          opacity: greet,
                          child: Transform.translate(
                            offset: Offset(0, lift),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 24,
                              ),
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Text(
                                    'Hi $firstName!',
                                    textAlign: TextAlign.center,
                                    style: SuwiLook.text(
                                      20,
                                      weight: FontWeight.w600,
                                      color: Colors.white,
                                    ).copyWith(shadows: shadow),
                                  ),
                                  const SizedBox(height: 8),
                                  Text(
                                    'What would you like to know about your people?',
                                    textAlign: TextAlign.center,
                                    style: SuwiLook.text(
                                      14,
                                      color: Colors.white,
                                    ).copyWith(shadows: shadow),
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
            ),
          ),
        );
      },
    );
  }
}

/// The opening's orb: white dots on a 10 px grid, fading out toward its edge.
class _DotsPainter extends CustomPainter {
  const _DotsPainter();

  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero);
    // Opaque to 40% of the way to the corner, gone by 71%.
    final reach = c.distance;
    for (var x = 5.0; x < size.width; x += 10) {
      for (var y = 5.0; y < size.height; y += 10) {
        final d = (Offset(x, y) - c).distance / reach;
        final alpha = (1 - (d - .4) / .31).clamp(0.0, 1.0) * .95;
        if (alpha <= 0) continue;
        canvas.drawCircle(
          Offset(x, y),
          1.9,
          Paint()..color = Colors.white.withValues(alpha: alpha),
        );
      }
    }
  }

  @override
  bool shouldRepaint(_DotsPainter old) => false;
}
