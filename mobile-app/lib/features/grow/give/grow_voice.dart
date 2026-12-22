import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:speech_to_text/speech_to_text.dart' as stt;

import '../grow_api.dart';
import '../grow_kit.dart';

/// Talk instead of typing: the full-screen recorder ("0:14 of 2:00", the live
/// words, Cancel / Done), then the check step where Suwi's tidied version and
/// what was said sit side by side. Returns the comment to use, or null.
///
/// The recording is never stored: the phone turns speech into words and only
/// the words go to Suwi.
Future<({String text, List<String> changes})?> growSpeak(
  BuildContext context, {
  required GrowApi api,
  required String question,
  required bool anonymous,
  required int seconds,
}) async {
  final said = await Navigator.of(context).push<String>(
    MaterialPageRoute(
      fullscreenDialog: true,
      builder: (_) =>
          _Recorder(question: question, anonymous: anonymous, seconds: seconds),
    ),
  );
  if (said == null || said.trim().isEmpty || !context.mounted) return null;
  return Navigator.of(context).push<({String text, List<String> changes})>(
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
  final int seconds;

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
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      setState(() => _elapsed++);
      if (_elapsed >= widget.seconds) _done();
    });
    await _speech.listen(
      listenOptions: stt.SpeechListenOptions(
        partialResults: true,
        cancelOnError: false,
        listenFor: Duration(seconds: widget.seconds),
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
    return Scaffold(
      backgroundColor: Colors.white,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 24, 20, 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                widget.question,
                style: gt(18, FontWeight.w600, GrowColors.ink, height: 24 / 18),
              ),
              const SizedBox(height: 6),
              Semantics(
                liveRegion: true,
                child: Text(
                  '${_clock(_elapsed)} of ${_clock(widget.seconds)}',
                  style: gt(13, FontWeight.w600, GrowColors.red),
                ),
              ),
              const SizedBox(height: 24),
              Expanded(
                child: SingleChildScrollView(
                  reverse: true,
                  child: Text(
                    _failed
                        ? 'Voice typing isn’t available on this phone, or the microphone is off for Sowaka. You can still type your comment.'
                        : _words.isEmpty
                        ? 'Listening…'
                        : _words,
                    style: gt(
                      20,
                      FontWeight.w500,
                      _words.isEmpty ? GrowColors.ink3 : GrowColors.ink,
                      height: 30 / 20,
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
              const SizedBox(height: 16),
              Row(
                children: [
                  Expanded(
                    child: GrowButton(
                      label: 'Cancel',
                      secondary: true,
                      onPressed: () => Navigator.of(context).pop(),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: GrowButton(
                      label: 'Done',
                      onPressed: _failed ? null : _done,
                    ),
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

class _Wave extends StatelessWidget {
  const _Wave({required this.level, required this.active});
  final double level;
  final bool active;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: SizedBox(
      height: 48,
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          for (var i = 0; i < 28; i++)
            AnimatedContainer(
              duration: const Duration(milliseconds: 120),
              margin: const EdgeInsets.symmetric(horizontal: 2),
              width: 3,
              height: active
                  ? 6 + 38 * level * (.35 + .65 * (math.sin(i * 1.7) + 1) / 2)
                  : 6,
              decoration: BoxDecoration(
                color: GrowColors.brand,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
        ],
      ),
    ),
  );
}

/// "Check it before it goes": Suwi's version and what was said, then Edit,
/// Say it again or Use this comment.
class GrowCheckScreen extends StatefulWidget {
  const GrowCheckScreen({
    super.key,
    required this.api,
    required this.question,
    required this.said,
    required this.anonymous,
    required this.seconds,
  });

  final GrowApi api;
  final String question;
  final String said;
  final bool anonymous;
  final int seconds;

  @override
  State<GrowCheckScreen> createState() => _GrowCheckScreenState();
}

class _GrowCheckScreenState extends State<GrowCheckScreen> {
  late String _said = widget.said;
  Refined? _refined;
  bool _loading = true;
  bool _showSaid = false;
  bool _editing = false;
  final _edit = TextEditingController();

  @override
  void initState() {
    super.initState();
    _refine();
  }

  Future<void> _refine() async {
    setState(() => _loading = true);
    try {
      final r = await widget.api.refine(
        _said,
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
        _refined = Refined(text: _said, changes: const [], refined: false);
        _edit.text = _said;
      });
    } finally {
      if (mounted) setState(() => _loading = false);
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
    await _refine();
  }

  @override
  void dispose() {
    _edit.dispose();
    super.dispose();
  }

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
                SegmentedButton<bool>(
                  showSelectedIcon: false,
                  segments: [
                    ButtonSegment(
                      value: false,
                      label: Text(
                        'Suwi’s version',
                        style: gt(13, FontWeight.w600, GrowColors.ink),
                      ),
                    ),
                    ButtonSegment(
                      value: true,
                      label: Text(
                        'What you said',
                        style: gt(13, FontWeight.w600, GrowColors.ink),
                      ),
                    ),
                  ],
                  selected: {_showSaid},
                  onSelectionChanged: (s) =>
                      setState(() => _showSaid = s.first),
                ),
                const SizedBox(height: 12),
                GrowCard(
                  child: _showSaid
                      ? Text(
                          _said,
                          style: gt(
                            15,
                            FontWeight.w400,
                            GrowColors.ink2,
                            height: 22 / 15,
                          ),
                        )
                      : _editing
                      ? TextField(
                          controller: _edit,
                          autofocus: true,
                          minLines: 3,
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
                          ),
                        )
                      : Text(
                          _edit.text,
                          style: gt(
                            15,
                            FontWeight.w400,
                            GrowColors.ink,
                            height: 22 / 15,
                          ),
                        ),
                ),
                if (_editing && widget.anonymous && !_showSaid) ...[
                  const SizedBox(height: 8),
                  Text(
                    'Editing Suwi’s version. Keep out anything that points to you.',
                    style: gt(12, FontWeight.w400, GrowColors.ink3),
                  ),
                ],
                if (!_showSaid && r.changes.isNotEmpty) ...[
                  const SizedBox(height: 16),
                  Text(
                    'WHAT SUWI CHANGED',
                    style: gt(
                      11,
                      FontWeight.w600,
                      GrowColors.ink3,
                    ).copyWith(letterSpacing: .4),
                  ),
                  const SizedBox(height: 6),
                  for (final c in r.changes)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Padding(
                            padding: EdgeInsets.only(top: 3),
                            child: Icon(
                              Icons.check_rounded,
                              size: 14,
                              color: GrowColors.green,
                            ),
                          ),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              c,
                              style: gt(
                                13,
                                FontWeight.w400,
                                GrowColors.ink2,
                                height: 18 / 13,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                ],
                if (!r.refined && r.changes.isEmpty) ...[
                  const SizedBox(height: 12),
                  Text(
                    'Suwi had nothing to change.',
                    style: gt(12, FontWeight.w400, GrowColors.ink3),
                  ),
                ],
                const SizedBox(height: 16),
                Row(
                  children: [
                    if (!_showSaid)
                      TextButton.icon(
                        onPressed: () => setState(() => _editing = !_editing),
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
                    TextButton.icon(
                      onPressed: _again,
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
                  ],
                ),
              ],
            ),
      footer: GrowButton(
        label: 'Use this comment',
        onPressed: _loading || _edit.text.trim().isEmpty
            ? null
            : () => Navigator.of(context).pop((
                text: _edit.text.trim(),
                changes: r?.changes ?? const <String>[],
              )),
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
