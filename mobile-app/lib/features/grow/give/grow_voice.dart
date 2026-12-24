import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:speech_to_text/speech_to_text.dart' as stt;

import '../grow_api.dart';
import '../grow_kit.dart';

/// A spoken comment once checked: the words to use, what was said, and what Suwi changed.
typedef GrowSpoken = ({String text, String said, List<String> changes});

/// Talk instead of typing: the full-screen recorder ("0:14 of 2:00", the live
/// words, Cancel / Done), then the check step where Suwi's tidied version and
/// what was said sit side by side. Returns the comment to use, or null.
///
/// [seconds] is HR's longest spoken comment; null when HR set no limit.
/// The recording is never stored: the phone turns speech into words and only
/// the words go to Suwi.
Future<GrowSpoken?> growSpeak(
  BuildContext context, {
  required GrowApi api,
  required String question,
  required bool anonymous,
  required int? seconds,
}) async {
  final said = await Navigator.of(context).push<String>(
    MaterialPageRoute(
      fullscreenDialog: true,
      builder: (_) =>
          _Recorder(question: question, anonymous: anonymous, seconds: seconds),
    ),
  );
  if (said == null || said.trim().isEmpty || !context.mounted) return null;
  return Navigator.of(context).push<GrowSpoken>(
    MaterialPageRoute(
      fullscreenDialog: true,
      builder: (_) => GrowCheckScreen(
        api: api,
        question: question,
        said: said.trim(),
        anonymous: anonymous,
        seconds: seconds,
      ),
    ),
  );
}

String _clock(int s) => '${s ~/ 60}:${(s % 60).toString().padLeft(2, '0')}';

class _Recorder extends StatefulWidget {
  const _Recorder({
    required this.question,
    required this.anonymous,
    required this.seconds,
  });
  final String question;
  final bool anonymous;
  final int? seconds;

  @override
  State<_Recorder> createState() => _RecorderState();
}

class _RecorderState extends State<_Recorder> {
  final _speech = stt.SpeechToText();
  String _words = '';
  int _elapsed = 0;
  double _level = 0;
  bool _failed = false;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _start();
  }

  Future<void> _start() async {
    var ready = false;
    try {
      ready = await _speech.initialize(onError: (_) {}, onStatus: (_) {});
    } catch (_) {}
    if (!mounted) return;
    if (!ready) {
      setState(() => _failed = true);
      return;
    }
    final limit = widget.seconds;
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      setState(() => _elapsed++);
      if (limit != null && _elapsed >= limit) _done();
    });
    await _speech.listen(
      listenOptions: stt.SpeechListenOptions(
        partialResults: true,
        cancelOnError: false,
        listenFor: limit == null ? null : Duration(seconds: limit),
        pauseFor: const Duration(seconds: 30),
      ),
      onSoundLevelChange: (l) {
        if (mounted) {
          setState(() => _level = ((l + 2) / 12).clamp(0, 1).toDouble());
        }
      },
      onResult: (r) {
        if (mounted) setState(() => _words = r.recognizedWords);
      },
    );
  }

  Future<void> _done() async {
    _timer?.cancel();
    await _speech.stop();
    if (mounted) Navigator.of(context).pop(_words);
  }

  @override
  void dispose() {
    _timer?.cancel();
    _speech.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final hint = widget.anonymous
        ? 'Just talk. Suwi tidies it up and removes anything that could identify you.'
        : 'Just talk. Suwi tidies it up for you.';
    final limit = widget.seconds;
    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.white,
        elevation: 0,
        titleSpacing: 0,
        leading: IconButton(
          tooltip: 'Back',
          icon: const Icon(Icons.arrow_back_rounded, color: GrowColors.ink),
          onPressed: () => Navigator.of(context).pop(),
        ),
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              widget.question,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: gt(16, FontWeight.w600, GrowColors.ink, height: 22 / 16),
            ),
            Semantics(
              liveRegion: true,
              child: Text(
                limit == null
                    ? _clock(_elapsed)
                    : '${_clock(_elapsed)} of ${_clock(limit)}',
                style: gt(12, FontWeight.w600, GrowColors.red, height: 16 / 12),
              ),
            ),
          ],
        ),
      ),
      body: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 16, 24, 16),
          child: Column(
            children: [
              Expanded(
                child: Center(
                  child: SingleChildScrollView(
                    reverse: true,
                    child: Semantics(
                      liveRegion: true,
                      child: Text(
                        _failed
                            ? 'Voice typing isn’t available on this phone, or the microphone is off for Sowaka. You can still type your comment.'
                            : _words.isEmpty
                            ? 'Listening…'
                            : _words,
                        textAlign: TextAlign.center,
                        style: gt(
                          20,
                          FontWeight.w500,
                          _words.isEmpty ? GrowColors.ink3 : GrowColors.ink,
                          height: 30 / 20,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              _Wave(level: _level, active: !_failed),
              const SizedBox(height: 16),
              Text(
                hint,
                textAlign: TextAlign.center,
                style: gt(
                  12,
                  FontWeight.w400,
                  GrowColors.ink3,
                  height: 17 / 12,
                ),
              ),
              const SizedBox(height: 24),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                children: [
                  _RoundAction(
                    icon: Icons.close_rounded,
                    label: 'Cancel',
                    semantics: 'Cancel recording',
                    onTap: () => Navigator.of(context).pop(),
                  ),
                  Semantics(
                    label: _failed ? 'Not listening' : 'Listening',
                    child: Container(
                      width: 72,
                      height: 72,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: _failed ? GrowColors.subtle : GrowColors.brand,
                        boxShadow: _failed
                            ? null
                            : [
                                BoxShadow(
                                  color: GrowColors.brand.withValues(
                                    alpha: .25,
                                  ),
                                  blurRadius: 16,
                                  spreadRadius: 4 + 8 * _level,
                                ),
                              ],
                      ),
                      child: Icon(
                        Icons.mic_rounded,
                        size: 32,
                        color: _failed ? GrowColors.ink3 : Colors.white,
                      ),
                    ),
                  ),
                  _RoundAction(
                    icon: Icons.check_rounded,
                    label: 'Done',
                    semantics: 'Done speaking',
                    onTap: _failed ? null : _done,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _RoundAction extends StatelessWidget {
  const _RoundAction({
    required this.icon,
    required this.label,
    required this.semantics,
    required this.onTap,
  });
  final IconData icon;
  final String label;
  final String semantics;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    enabled: onTap != null,
    label: semantics,
    excludeSemantics: true,
    child: InkResponse(
      onTap: onTap,
      radius: 32,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 52,
            height: 52,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: GrowColors.canvas,
              border: Border.all(color: GrowColors.line),
            ),
            child: Icon(
              icon,
              color: onTap == null ? GrowColors.lineStrong : GrowColors.ink,
            ),
          ),
          const SizedBox(height: 6),
          Text(label, style: gt(12, FontWeight.w600, GrowColors.ink2)),
        ],
      ),
    ),
  );
}

class _Wave extends StatelessWidget {
  const _Wave({required this.level, required this.active});
  final double level;
  final bool active;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: SizedBox(
      height: 64,
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          for (var i = 0; i < 36; i++)
            AnimatedContainer(
              duration: const Duration(milliseconds: 120),
              margin: const EdgeInsets.symmetric(horizontal: 1.5),
              width: 3,
              height: active
                  ? 6 +
                        52 *
                            level *
                            (1 - (i - 17.5).abs() / 17.5 * .7) *
                            (.35 + .65 * (math.sin(i * 1.7) + 1) / 2)
                  : 6,
              decoration: BoxDecoration(
                color: i >= 18 ? GrowColors.brand : const Color(0xFFB9D6E8),
                borderRadius: BorderRadius.circular(2),
              ),
            ),
        ],
      ),
    ),
  );
}

/// "Check it before it goes": Suwi's version and what was said, then Edit,
/// Say it again or Use this comment. With [initial], it opens on a version
/// already checked (the form's Edit) instead of asking Suwi again.
class GrowCheckScreen extends StatefulWidget {
  const GrowCheckScreen({
    super.key,
    required this.api,
    required this.question,
    required this.said,
    required this.anonymous,
    required this.seconds,
    this.initial,
    this.startEditing = false,
  });

  final GrowApi api;
  final String question;
  final String said;
  final bool anonymous;
  final int? seconds;
  final Refined? initial;
  final bool startEditing;

  @override
  State<GrowCheckScreen> createState() => _GrowCheckScreenState();
}

class _GrowCheckScreenState extends State<GrowCheckScreen> {
  late String _said = widget.said;
  Refined? _refined;
  bool _loading = true;
  bool _showSaid = false;
  late bool _editing = widget.startEditing;
  final _edit = TextEditingController();

  @override
  void initState() {
    super.initState();
    final initial = widget.initial;
    if (initial != null) {
      _refined = initial;
      _edit.text = initial.text;
      _loading = false;
    } else {
      _refine(_said);
    }
  }

  Future<void> _refine(String text) async {
    setState(() => _loading = true);
    try {
      final r = await widget.api.refine(
        text,
        question: widget.question,
        anonymous: widget.anonymous,
      );
      if (!mounted) return;
      setState(() {
        _refined = r;
        _edit.text = r.text;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _refined = Refined(text: text, changes: const [], refined: false);
        _edit.text = text;
      });
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  /// Done editing: for a hidden group, Suwi checks the edited words again so
  /// nothing added points back to the giver.
  Future<void> _doneEditing() async {
    final edited = _edit.text.trim();
    setState(() => _editing = false);
    if (widget.anonymous && edited.isNotEmpty && edited != _refined?.text) {
      await _refine(edited);
    } else if (_refined != null) {
      setState(
        () => _refined = Refined(
          text: edited,
          changes: _refined!.changes,
          refined: _refined!.refined,
        ),
      );
    }
  }

  Future<void> _again() async {
    final said = await Navigator.of(context).push<String>(
      MaterialPageRoute(
        fullscreenDialog: true,
        builder: (_) => _Recorder(
          question: widget.question,
          anonymous: widget.anonymous,
          seconds: widget.seconds,
        ),
      ),
    );
    if (said == null || said.trim().isEmpty || !mounted) return;
    setState(() {
      _said = said.trim();
      _editing = false;
    });
    await _refine(_said);
  }

  @override
  void dispose() {
    _edit.dispose();
    super.dispose();
  }

  Widget _tab(String label, bool on, VoidCallback onTap, {Widget? lead}) =>
      Expanded(
        child: Semantics(
          selected: on,
          button: true,
          child: GestureDetector(
            onTap: onTap,
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 150),
              height: 36,
              decoration: BoxDecoration(
                color: on ? Colors.white : Colors.transparent,
                borderRadius: BorderRadius.circular(999),
                boxShadow: on
                    ? const [
                        BoxShadow(
                          color: Color(0x14000000),
                          blurRadius: 4,
                          offset: Offset(0, 1),
                        ),
                      ]
                    : null,
              ),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  if (lead != null) ...[lead, const SizedBox(width: 6)],
                  Text(
                    label,
                    style: gt(
                      13,
                      FontWeight.w600,
                      on ? GrowColors.brand : GrowColors.ink2,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final r = _refined;
    return GrowScaffold(
      title: widget.question,
      subtitle: 'Check it before it goes',
      body: _loading || r == null
          ? const Center(
              child: CircularProgressIndicator(color: GrowColors.brand),
            )
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                Container(
                  padding: const EdgeInsets.all(3),
                  decoration: BoxDecoration(
                    color: GrowColors.subtle,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Row(
                    children: [
                      _tab(
                        'Suwi’s version',
                        !_showSaid,
                        () => setState(() => _showSaid = false),
                        lead: Image.asset(growSuwi, width: 16, height: 16),
                      ),
                      _tab(
                        'What you said',
                        _showSaid,
                        () => setState(() {
                          _showSaid = true;
                          _editing = false;
                        }),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 16),
                if (_showSaid)
                  Text(
                    '“$_said”',
                    style: gt(
                      16,
                      FontWeight.w400,
                      GrowColors.ink2,
                      height: 24 / 16,
                    ),
                  )
                else if (_editing) ...[
                  GrowCard(
                    padding: const EdgeInsets.all(12),
                    child: TextField(
                      controller: _edit,
                      autofocus: true,
                      minLines: 4,
                      maxLines: 10,
                      maxLength: 1500,
                      onChanged: (_) => setState(() {}),
                      style: gt(
                        15,
                        FontWeight.w400,
                        GrowColors.ink,
                        height: 22 / 15,
                      ),
                      decoration: const InputDecoration(
                        border: InputBorder.none,
                        isCollapsed: true,
                        counterText: '',
                      ),
                    ),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    widget.anonymous
                        ? 'Editing Suwi’s version. Suwi checks again that nothing points to you.'
                        : 'Editing Suwi’s version.',
                    style: gt(12, FontWeight.w400, GrowColors.ink3),
                  ),
                ] else
                  Text(
                    _edit.text,
                    style: gt(
                      16,
                      FontWeight.w600,
                      GrowColors.ink,
                      height: 24 / 16,
                    ),
                  ),
                if (!_showSaid && !_editing && r.changes.isNotEmpty) ...[
                  const SizedBox(height: 16),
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
                            const Icon(
                              Icons.auto_awesome_rounded,
                              size: 14,
                              color: GrowColors.brand,
                            ),
                            const SizedBox(width: 6),
                            Text(
                              'What Suwi changed',
                              style: gt(12, FontWeight.w600, GrowColors.brand),
                            ),
                          ],
                        ),
                        const SizedBox(height: 4),
                        Text(
                          r.changes.join(' · '),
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
              ],
            ),
      footer: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              Expanded(
                child: TextButton.icon(
                  onPressed: _loading
                      ? null
                      : _editing
                      ? _doneEditing
                      : () => setState(() {
                          _editing = true;
                          _showSaid = false;
                        }),
                  icon: Icon(
                    _editing ? Icons.check_rounded : Icons.edit_outlined,
                    size: 18,
                    color: GrowColors.brand,
                  ),
                  label: Text(
                    _editing ? 'Done editing' : 'Edit',
                    style: gt(14, FontWeight.w600, GrowColors.brand),
                  ),
                ),
              ),
              Expanded(
                child: TextButton.icon(
                  onPressed: _loading ? null : _again,
                  icon: const Icon(
                    Icons.mic_none_rounded,
                    size: 18,
                    color: GrowColors.brand,
                  ),
                  label: Text(
                    'Say it again',
                    style: gt(14, FontWeight.w600, GrowColors.brand),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          GrowButton(
            label: 'Use this comment',
            onPressed: _loading || _editing || _edit.text.trim().isEmpty
                ? null
                : () => Navigator.of(context).pop((
                    text: _edit.text.trim(),
                    said: _said,
                    changes: r?.changes ?? const <String>[],
                  )),
          ),
        ],
      ),
    );
  }
}

/// Plain dictation into a text box (a goal, a note): the words go in as they
/// are, with no Suwi step.
class GrowDictation extends ChangeNotifier {
  final stt.SpeechToText _speech = stt.SpeechToText();
  bool _ready = false;
  bool listening = false;

  Future<void> toggle(
    BuildContext context,
    TextEditingController controller,
  ) async {
    if (listening) {
      listening = false;
      notifyListeners();
      await _speech.stop();
      return;
    }
    if (!_ready) {
      try {
        _ready = await _speech.initialize(
          onStatus: (s) {
            if (s == 'done' || s == 'notListening') {
              listening = false;
              notifyListeners();
            }
          },
          onError: (_) {
            listening = false;
            notifyListeners();
          },
        );
      } catch (_) {
        _ready = false;
      }
    }
    if (!_ready) {
      if (context.mounted) {
        ScaffoldMessenger.maybeOf(context)?.showSnackBar(
          const SnackBar(
            content: Text(
              'Voice typing isn’t available, or the microphone is off for Sowaka.',
            ),
          ),
        );
      }
      return;
    }
    final before = controller.text.trim();
    listening = true;
    notifyListeners();
    await _speech.listen(
      onResult: (r) {
        final words = r.recognizedWords.trim();
        if (words.isNotEmpty) {
          controller.text = before.isEmpty ? words : '$before $words';
        }
      },
    );
  }

  @override
  void dispose() {
    _speech.cancel();
    super.dispose();
  }
}
