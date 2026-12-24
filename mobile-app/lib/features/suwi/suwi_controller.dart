import 'package:flutter/foundation.dart';

import '../auth/data/auth_models.dart';
import 'suwi_api.dart';
import 'suwi_attach.dart';

/// One conversation with Suwi: what was asked and answered, whether Suwi is
/// working, and the file waiting to go with the next question. It outlives
/// the chat screen, so closing Suwi and opening it again shows the same
/// thread (as the dashboard's panel does) until Clear or sign-out.

sealed class SuwiMsg {
  const SuwiMsg();
}

class SuwiUserMsg extends SuwiMsg {
  const SuwiUserMsg({
    required this.text,
    this.fileName,
    this.fileSize = 0,
    this.image,
  });

  final String text;

  /// The file sent with it: a picture ([image]) or a spreadsheet (its name).
  final String? fileName;
  final int fileSize;
  final Uint8List? image;
}

class SuwiAnswerMsg extends SuwiMsg {
  const SuwiAnswerMsg(this.answer, {this.error = false});

  final SuwiAnswer answer;
  final bool error;
}

class SuwiController extends ChangeNotifier {
  SuwiController({required this.api, required this.page});

  final SuwiApi api;

  /// The app screen the person is on when they ask (`app:connect`, …).
  final String Function() page;

  final List<SuwiMsg> msgs = [];
  bool busy = false;

  /// What Suwi is looking at, and the words it has written so far.
  String checking = '';
  String partial = '';

  SuwiAttached? attached;
  String attachError = '';

  bool _disposed = false;
  int _thread = 0;

  void _changed() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  /// What the server is told of the thread so far: the words, and a file by name.
  List<(bool user, String text)> get _history => [
    for (final m in msgs)
      if (m is SuwiUserMsg)
        (true, m.text.isNotEmpty ? m.text : '(sent ${m.fileName ?? 'a file'})')
      else if (m is SuwiAnswerMsg && !m.error)
        (false, m.answer.text),
  ];

  void attach(String name, Uint8List bytes) {
    try {
      attached = readSuwiAttachment(name, bytes);
      attachError = '';
    } on SuwiAttachError catch (e) {
      attachError = e.message;
    } catch (_) {
      attachError = 'Could not read that file. Try again.';
    }
    _changed();
  }

  void dropAttachment() {
    attached = null;
    attachError = '';
    _changed();
  }

  /// Start over.
  void clear() {
    _thread++;
    msgs.clear();
    busy = false;
    checking = '';
    partial = '';
    attached = null;
    attachError = '';
    _changed();
  }

  Future<void> ask(String q, {(String askId, String id)? choice}) async {
    final question = q.trim();
    final file = attached;
    if ((question.isEmpty && file == null) || busy) return;
    final history = _history;
    final thread = _thread;
    msgs.add(
      SuwiUserMsg(
        text: question,
        fileName: file?.name,
        fileSize: file?.size ?? 0,
        image: file?.image,
      ),
    );
    attached = null;
    attachError = '';
    busy = true;
    checking = '';
    partial = '';
    _changed();
    SuwiAnswerMsg reply;
    try {
      final answer = await api.ask(
        question: question,
        page: page(),
        history: history,
        attachment: file?.send,
        choice: choice,
        // Cleared or signed out: nobody is waiting for it any more.
        stop: () => thread != _thread || _disposed,
        onChecking: (what) {
          if (thread != _thread) return;
          checking = what;
          _changed();
        },
        onPartial: (text) {
          if (thread != _thread) return;
          partial = text;
          _changed();
        },
      );
      reply = SuwiAnswerMsg(answer);
    } catch (e) {
      reply = SuwiAnswerMsg(
        SuwiAnswer(text: e is SuwiApiError ? e.message : suwiCouldNotAnswer),
        error: true,
      );
    }
    // Cleared while Suwi was working: the answer belongs to a thread that is gone.
    if (thread != _thread) return;
    msgs.add(reply);
    busy = false;
    partial = '';
    _changed();
  }

  /// A card after Confirm, Cancel or Undo.
  void replaceProposal(SuwiProposal p) {
    for (var i = 0; i < msgs.length; i++) {
      final m = msgs[i];
      if (m is! SuwiAnswerMsg || !m.answer.proposals.any((q) => q.id == p.id)) {
        continue;
      }
      msgs[i] = SuwiAnswerMsg(
        m.answer.withProposals([
          for (final q in m.answer.proposals) q.id == p.id ? p : q,
        ]),
        error: m.error,
      );
    }
    _changed();
  }

  // —— One conversation per sign-in ——
  static SuwiController? _current;
  static String? _token;

  /// The conversation for [session], kept until another account signs in.
  static SuwiController of(
    AuthSession session, {
    required String Function() page,
  }) {
    final kept = _current;
    if (kept != null && _token == session.token) return kept;
    kept?.dispose();
    _token = session.token;
    return _current = SuwiController(
      api: SuwiApi.forSession(session),
      page: page,
    );
  }

  /// Signed out: nothing of the thread is left for whoever signs in next.
  static void forget() {
    _current?.dispose();
    _current = null;
    _token = null;
  }
}
