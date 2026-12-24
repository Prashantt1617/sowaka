import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import '../../services/api_client.dart';
import '../../services/api_config.dart';
import '../auth/data/auth_models.dart';

/// Suwi in the app: the dashboard's own /suwi routes, with the same sign-in,
/// so a person sees and can do here exactly what they can there (server:
/// backend/src/suwi/routes.ts; switched on by features.suwiApp).

String _s(Object? v) => v is String ? v : '';
String? _opt(Object? v) => v is String && v.isNotEmpty ? v : null;
List<Map<String, dynamic>> _maps(Object? v) => v is List
    ? [
        for (final x in v)
          if (x is Map) x.cast<String, dynamic>(),
      ]
    : const [];
List<String> _strings(Object? v) => v is List
    ? [
        for (final x in v)
          if (x is String) x,
      ]
    : const [];

/// A button under an answer: a person's profile, a dashboard page, a web
/// link, or a file Suwi made.
class SuwiLink {
  const SuwiLink({
    required this.label,
    this.view,
    this.userId,
    this.url,
    this.file,
    this.review = false,
  });

  final String label;

  /// The dashboard page it opens there (its view key).
  final String? view;
  final String? userId;
  final String? url;
  final SuwiFile? file;

  /// Opens the dashboard's review page filled in: no such page in the app.
  final bool review;

  factory SuwiLink.fromJson(Map<String, dynamic> j) {
    final file = j['file'];
    return SuwiLink(
      label: _s(j['label']),
      view: _opt(j['view']),
      userId: _opt(j['userId']),
      url: _opt(j['url']),
      file: file is Map
          ? SuwiFile.fromJson(file.cast<String, dynamic>())
          : null,
      review: j['review'] is Map,
    );
  }
}

class SuwiFile {
  const SuwiFile({required this.path, required this.name, required this.size});

  final String path;
  final String name;
  final int size;

  factory SuwiFile.fromJson(Map<String, dynamic> j) => SuwiFile(
    path: _s(j['path']),
    name: _s(j['name']),
    size: j['size'] is num ? (j['size'] as num).toInt() : 0,
  );
}

/// A list under an answer, drawn from the data.
class SuwiTable {
  const SuwiTable({
    required this.title,
    required this.columns,
    required this.rows,
    this.report,
  });

  final String title;
  final List<String> columns;

  /// Each cell as the server sent it: text, or a number.
  final List<List<Object>> rows;

  /// The dashboard page with the same list ("See all in …").
  final SuwiLink? report;

  factory SuwiTable.fromJson(Map<String, dynamic> j) => SuwiTable(
    title: _s(j['title']),
    columns: _strings(j['columns']),
    rows: [
      for (final r in (j['rows'] as List? ?? const []))
        if (r is List)
          [for (final c in r) c is num ? c : (c == null ? '' : '$c')],
    ],
    report: j['report'] is Map
        ? SuwiLink.fromJson((j['report'] as Map).cast<String, dynamic>())
        : null,
  );
}

class SuwiProposalLine {
  const SuwiProposalLine({required this.text, this.why, this.warn = false});

  final String text;
  final String? why;
  final bool warn;
}

class SuwiPreviewRow {
  const SuwiPreviewRow(this.name, this.current, this.next);

  final String name;
  final String current;
  final String next;
}

/// A bulk change: each person's current and new value, and who was left out.
class SuwiPreview {
  const SuwiPreview({
    required this.field,
    required this.rows,
    required this.skipped,
  });

  final String field;
  final List<SuwiPreviewRow> rows;
  final List<(String who, String reason)> skipped;
}

/// A change Suwi prepared: nothing is saved until it is confirmed.
class SuwiProposal {
  const SuwiProposal({
    required this.id,
    required this.title,
    required this.summary,
    required this.lines,
    required this.status,
    this.effectiveFrom,
    this.undoable = false,
    this.typeToConfirm,
    this.message,
    this.preview,
  });

  final String id;
  final String title;
  final String summary;
  final List<SuwiProposalLine> lines;

  /// pending, done, failed, cancelled, undone or expired.
  final String status;
  final String? effectiveFrom;
  final bool undoable;
  final String? typeToConfirm;
  final String? message;
  final SuwiPreview? preview;

  SuwiProposal withStatus(String status) => SuwiProposal(
    id: id,
    title: title,
    summary: summary,
    lines: lines,
    status: status,
    effectiveFrom: effectiveFrom,
    undoable: undoable,
    typeToConfirm: typeToConfirm,
    message: message,
    preview: preview,
  );

  factory SuwiProposal.fromJson(Map<String, dynamic> j) {
    final preview = j['preview'];
    return SuwiProposal(
      id: _s(j['id']),
      title: _s(j['title']),
      summary: _s(j['summary']),
      lines: [
        for (final l in _maps(j['lines']))
          SuwiProposalLine(
            text: _s(l['text']),
            why: _opt(l['why']),
            warn: l['tone'] == 'warn',
          ),
      ],
      status: _opt(j['status']) ?? 'pending',
      effectiveFrom: _opt(j['effectiveFrom']),
      undoable: j['undoable'] == true,
      typeToConfirm: _opt(j['typeToConfirm']),
      message: _opt(j['message']),
      preview: preview is Map
          ? SuwiPreview(
              field: _s(preview['field']),
              rows: [
                for (final r in _maps(preview['rows']))
                  SuwiPreviewRow(
                    _s(r['name']),
                    _s(r['current']),
                    _s(r['next']),
                  ),
              ],
              skipped: [
                for (final k in _maps(preview['skipped']))
                  (_s(k['who']), _s(k['reason'])),
              ],
            )
          : null,
    );
  }
}

/// A question Suwi stopped to ask: a tapped choice goes back with its id.
class SuwiAsk {
  const SuwiAsk({required this.id, required this.choices});

  final String id;
  final List<(String id, String label)> choices;
}

class SuwiAnswer {
  const SuwiAnswer({
    required this.text,
    this.checked = const [],
    this.links = const [],
    this.proposals = const [],
    this.tables = const [],
    this.followUps = const [],
    this.ask,
  });

  final String text;
  final List<String> checked;
  final List<SuwiLink> links;
  final List<SuwiProposal> proposals;
  final List<SuwiTable> tables;
  final List<String> followUps;
  final SuwiAsk? ask;

  SuwiAnswer withProposals(List<SuwiProposal> proposals) => SuwiAnswer(
    text: text,
    checked: checked,
    links: links,
    proposals: proposals,
    tables: tables,
    followUps: followUps,
    ask: ask,
  );

  factory SuwiAnswer.fromJson(Map<String, dynamic> j) {
    final ask = j['ask'];
    return SuwiAnswer(
      text: _s(j['text']),
      checked: _strings(j['checked']),
      links: [for (final l in _maps(j['links'])) SuwiLink.fromJson(l)],
      proposals: [
        for (final p in _maps(j['proposals'])) SuwiProposal.fromJson(p),
      ],
      tables: [for (final t in _maps(j['tables'])) SuwiTable.fromJson(t)],
      followUps: _strings(j['followUps']),
      ask: ask is Map && _s(ask['id']).isNotEmpty
          ? SuwiAsk(
              id: _s(ask['id']),
              choices: [
                for (final c in _maps(ask['choices']))
                  (_s(c['id']), _s(c['label'])),
              ],
            )
          : null,
    );
  }
}

/// A file sent with a question: an image as base64, or a spreadsheet already
/// read into CSV text (the server only ever receives rows).
class SuwiAttachment {
  const SuwiAttachment.image({
    required this.name,
    required String this.mimeType,
    required String this.data,
  }) : text = null;
  const SuwiAttachment.table({required this.name, required String this.text})
    : mimeType = null,
      data = null;

  final String name;
  final String? mimeType;
  final String? data;
  final String? text;

  Map<String, dynamic> toJson() => text != null
      ? {'kind': 'table', 'name': name, 'text': text}
      : {'kind': 'image', 'name': name, 'mimeType': mimeType, 'data': data};
}

class SuwiApiError implements Exception {
  const SuwiApiError(this.status, this.message);

  final int status;

  /// The server's own sentence, shown as it is.
  final String message;

  @override
  String toString() => message;
}

const suwiCouldNotAnswer =
    'Suwi could not answer just now. Try again in a moment.';

class SuwiApi {
  SuwiApi({required this.session, String? baseUrl, http.Client? client})
    : _baseUrl = baseUrl ?? ApiConfig.baseUrl,
      _client = client ?? ApiClient.shared;

  /// Tests swap the client for a fake server.
  static SuwiApi Function(AuthSession session)? testOverride;
  static SuwiApi forSession(AuthSession session) =>
      testOverride?.call(session) ?? SuwiApi(session: session);

  final AuthSession session;
  final String _baseUrl;
  final http.Client _client;

  /// How often a slow answer is looked for (the dashboard's half second).
  Duration pollEvery = const Duration(milliseconds: 500);

  Map<String, String> get _headers => {
    'Authorization': 'Bearer ${session.token}',
    'Content-Type': 'application/json',
  };

  Map<String, dynamic> _read(http.Response response) {
    Object? decoded;
    try {
      decoded = jsonDecode(utf8.decode(response.bodyBytes));
    } catch (_) {}
    final body = decoded is Map
        ? decoded.cast<String, dynamic>()
        : const <String, dynamic>{};
    if (response.statusCode != 200 && response.statusCode != 202) {
      throw SuwiApiError(
        response.statusCode,
        _opt(body['message']) ?? suwiCouldNotAnswer,
      );
    }
    return body;
  }

  /// Asks Suwi. A slow answer comes back as a ticket, then is looked for
  /// every half second for up to five minutes; meanwhile [onChecking] hears
  /// what Suwi is looking at and [onPartial] the words written so far.
  /// [stop] turning true ends the wait.
  Future<SuwiAnswer> ask({
    required String question,
    required String page,
    required List<(bool user, String text)> history,
    SuwiAttachment? attachment,
    (String askId, String id)? choice,
    bool Function()? stop,
    void Function(String what)? onChecking,
    void Function(String textSoFar)? onPartial,
  }) async {
    Map<String, dynamic> reply = _read(
      await _client.post(
        Uri.parse('$_baseUrl/suwi/ask'),
        headers: _headers,
        body: jsonEncode({
          'question': question,
          'page': page,
          'client': 'app',
          'history': [
            for (final (user, text) in history)
              {'role': user ? 'user' : 'assistant', 'text': text},
          ],
          if (attachment != null) 'attachments': [attachment.toJson()],
          if (choice != null) 'choice': {'askId': choice.$1, 'id': choice.$2},
          'screen': {'view': page},
        }),
      ),
    );
    final until = DateTime.now().add(const Duration(minutes: 5));
    final ticket = _opt(reply['pending']);
    while (true) {
      final answer = reply['answer'];
      if (answer is Map) {
        return SuwiAnswer.fromJson(answer.cast<String, dynamic>());
      }
      final checking = _opt(reply['checking']);
      if (checking != null) onChecking?.call(checking);
      final partial = _opt(reply['partial']);
      if (partial != null) onPartial?.call(partial);
      if (ticket == null || DateTime.now().isAfter(until)) break;
      await Future<void>.delayed(pollEvery);
      // The thread was cleared while waiting: stop looking.
      if (stop?.call() ?? false) {
        throw const SuwiApiError(499, 'Stopped.');
      }
      reply = _read(
        await _client.get(
          Uri.parse('$_baseUrl/suwi/ask/${Uri.encodeComponent(ticket)}'),
          headers: _headers,
        ),
      );
    }
    throw const SuwiApiError(
      504,
      'Suwi is taking too long to answer. Try again in a moment.',
    );
  }

  Future<SuwiProposal> _action(String id, String what, [Object? body]) async {
    final reply = _read(
      await _client.post(
        Uri.parse('$_baseUrl/suwi/actions/${Uri.encodeComponent(id)}/$what'),
        headers: _headers,
        body: jsonEncode(body ?? const {}),
      ),
    );
    final action = reply['action'];
    if (action is! Map) throw const SuwiApiError(500, 'Could not do that');
    return SuwiProposal.fromJson(action.cast<String, dynamic>());
  }

  Future<SuwiProposal> confirm(String id, String typed) =>
      _action(id, 'confirm', {'typed': typed});

  Future<SuwiProposal> undo(String id) => _action(id, 'undo');

  Future<void> cancel(String id) async {
    _read(
      await _client.post(
        Uri.parse('$_baseUrl/suwi/actions/${Uri.encodeComponent(id)}/cancel'),
        headers: _headers,
        body: '{}',
      ),
    );
  }

  /// A file Suwi made, fetched with the person's sign-in; [onProgress] hears
  /// 0 to 1 as it arrives.
  Future<Uint8List> download(
    SuwiFile file,
    void Function(double share) onProgress,
  ) async {
    final request = http.Request('GET', Uri.parse('$_baseUrl${file.path}'))
      ..headers['Authorization'] = 'Bearer ${session.token}';
    final response = await _client.send(request);
    if (response.statusCode != 200) {
      var message = 'Could not download that file. Try again.';
      try {
        final body = jsonDecode(await response.stream.bytesToString());
        if (body is Map) message = _opt(body['message']) ?? message;
      } catch (_) {}
      throw SuwiApiError(response.statusCode, message);
    }
    final total = response.contentLength ?? file.size;
    final bytes = BytesBuilder(copy: false);
    await for (final chunk in response.stream) {
      bytes.add(chunk);
      if (total > 0) onProgress((bytes.length / total).clamp(0, 1).toDouble());
    }
    onProgress(1);
    return bytes.takeBytes();
  }
}
