import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../../../services/api_client.dart';
import '../../../services/api_config.dart';
import '../../auth/data/auth_models.dart';

/// Grow › Received (server: GET /grow/received, features.feedback360).
///
/// Everything here is what the server sent: the groups, their shares, the
/// scores, the words and Suwi's summaries. The app works out nothing but
/// what to draw (labels, deltas between months).

enum ReceivedGroupKey {
  manager,
  team,
  stakeholders,
  collaborators,

  /// The person's self-review: only in their manager's view, and it never counts.
  self;

  static ReceivedGroupKey? parse(Object? raw) => switch (raw) {
    'self' => self,
    'manager' => manager,
    'team' => team,
    'stakeholders' => stakeholders,
    'collaborators' => collaborators,
    _ => null,
  };

  String get icon => 'assets/icons/grow/received_$name.png';

  /// The short name on the wheel.
  String get short => switch (this) {
    manager => 'Manager',
    team => 'Team',
    stakeholders => 'Stakeholders',
    collaborators => 'Collaborators',
    self => 'Self-review',
  };

  /// The name in sentences and the "adds up" sheet.
  String get title => switch (this) {
    manager => 'Your manager',
    team => 'Your team',
    stakeholders => 'Stakeholders',
    collaborators => 'Collaborators',
    self => 'Self-review',
  };

  /// The plural used in "From 4 stakeholders".
  String get people => switch (this) {
    manager => 'manager',
    team => 'your team',
    stakeholders => 'stakeholders',
    collaborators => 'collaborators',
    self => 'self-review',
  };
}

/// ready: enough replies to show; waiting: some, not enough yet; none: nothing this month.
enum ReceivedStatus {
  ready,
  waiting,
  none;

  static ReceivedStatus parse(Object? raw) => switch (raw) {
    'ready' => ready,
    'waiting' => waiting,
    _ => none,
  };
}

/// The word on a question: A real strength / Going well / Room to grow.
enum QuestionTag {
  strength,
  well,
  grow;

  static QuestionTag parse(Object? raw) => switch (raw) {
    'strength' => strength,
    'grow' => grow,
    _ => well,
  };
}

double? _num(Object? raw) => raw is num ? raw.toDouble() : null;
int _int(Object? raw) => raw is num ? raw.toInt() : 0;
String? _str(Object? raw) =>
    raw is String && raw.trim().isNotEmpty ? raw : null;
List<Map<String, dynamic>> _list(Object? raw) => [
  if (raw is List)
    for (final item in raw)
      if (item is Map) item.cast<String, dynamic>(),
];

class ReceivedGroupInfo {
  const ReceivedGroupInfo({
    required this.key,
    required this.named,
    required this.weight,
  });

  final ReceivedGroupKey key;
  final bool named;

  /// HR's share for this group, in percent.
  final double weight;
}

class ReceivedQuestion {
  const ReceivedQuestion({
    required this.id,
    required this.text,
    required this.score,
    required this.tag,
    this.summary,
    this.fromComments = 0,
  });

  factory ReceivedQuestion.fromJson(Map<String, dynamic> j) {
    final summary = j['summary'] is Map
        ? (j['summary'] as Map).cast<String, dynamic>()
        : null;
    return ReceivedQuestion(
      id: '${j['id'] ?? ''}',
      text: '${j['text'] ?? ''}',
      score: _num(j['score']) ?? 0,
      tag: QuestionTag.parse(j['tag']),
      summary: _str(summary?['text']),
      fromComments: _int(summary?['fromComments']),
    );
  }

  final String id;
  final String text;
  final double score;
  final QuestionTag tag;

  /// Suwi's summary of everyone's comments on it; null when there is none.
  final String? summary;
  final int fromComments;
}

class ReceivedAnswer {
  const ReceivedAnswer({
    required this.question,
    required this.score,
    this.comment,
  });

  final String question;
  final double score;
  final String? comment;
}

class ReceivedPerson {
  const ReceivedPerson({
    required this.anonymous,
    required this.index,
    required this.of,
    required this.answers,
    this.name,
    this.initials,
    this.photoUrl,
    this.role,
  });

  factory ReceivedPerson.fromJson(Map<String, dynamic> j) => ReceivedPerson(
    name: _str(j['name']),
    initials: _str(j['initials']),
    photoUrl: _str(j['photoUrl']),
    role: _str(j['role']),
    anonymous: j['anonymous'] == true,
    index: _int(j['index']),
    of: _int(j['of']),
    answers: [
      for (final a in _list(j['answers']))
        ReceivedAnswer(
          question: '${a['question'] ?? ''}',
          score: _num(a['score']) ?? 0,
          comment: _str(a['comment']),
        ),
    ],
  );

  /// Null for an anonymous reply.
  final String? name;
  final String? initials;
  final String? photoUrl;
  final String? role;
  final bool anonymous;

  /// 1-based place in the group's list, and the list's length.
  final int index;
  final int of;
  final List<ReceivedAnswer> answers;
}

class ReceivedGroupMonth {
  const ReceivedGroupMonth({
    required this.key,
    required this.status,
    required this.replies,
    required this.needed,
    required this.questions,
    required this.people,
    required this.strengths,
    required this.grow,
    this.asked,
    this.score,
  });

  static ReceivedGroupMonth? fromJson(Map<String, dynamic> j) {
    final key = ReceivedGroupKey.parse(j['key']);
    if (key == null) return null;
    final summary = j['summary'] is Map
        ? (j['summary'] as Map).cast<String, dynamic>()
        : null;
    List<String> words(Object? raw) => [
      if (raw is List)
        for (final w in raw)
          if (w is String && w.trim().isNotEmpty) w,
    ];
    return ReceivedGroupMonth(
      key: key,
      status: ReceivedStatus.parse(j['status']),
      replies: _int(j['replies']),
      asked: j['asked'] is num ? (j['asked'] as num).toInt() : null,
      needed: _int(j['needed']),
      score: _num(j['score']),
      questions: [
        for (final q in _list(j['questions'])) ReceivedQuestion.fromJson(q),
      ],
      people: [for (final p in _list(j['people'])) ReceivedPerson.fromJson(p)],
      strengths: words(summary?['strengths']),
      grow: words(summary?['grow']),
    );
  }

  final ReceivedGroupKey key;
  final ReceivedStatus status;
  final int replies;

  /// How many were asked; null when nobody recorded it.
  final int? asked;

  /// Replies this group needs before it shows.
  final int needed;
  final double? score;
  final List<ReceivedQuestion> questions;
  final List<ReceivedPerson> people;

  /// Suwi's summary: what they value, and where the person could grow.
  final List<String> strengths;
  final List<String> grow;

  bool get hasSummary => strengths.isNotEmpty || grow.isNotEmpty;
}

class ReceivedShare {
  const ReceivedShare({
    required this.key,
    required this.share,
    required this.score,
  });

  final ReceivedGroupKey key;

  /// Percent of the overall this month.
  final int share;
  final double score;
}

class ReceivedMonth {
  const ReceivedMonth({
    required this.period,
    required this.shares,
    required this.groups,
    this.overall,
  });

  factory ReceivedMonth.fromJson(Map<String, dynamic> j) => ReceivedMonth(
    period: '${j['period'] ?? ''}',
    overall: _num(j['overall']),
    shares: [
      for (final s in _list(j['shares']))
        if (ReceivedGroupKey.parse(s['key']) case final key?)
          ReceivedShare(
            key: key,
            share: _int(s['share']),
            score: _num(s['score']) ?? 0,
          ),
    ],
    groups: [
      for (final g in _list(j['groups'])) ?ReceivedGroupMonth.fromJson(g),
    ],
  );

  /// YYYY-MM.
  final String period;
  final double? overall;
  final List<ReceivedShare> shares;
  final List<ReceivedGroupMonth> groups;

  ReceivedGroupMonth? group(ReceivedGroupKey key) =>
      groups.where((g) => g.key == key).firstOrNull;
}

class ReceivedData {
  const ReceivedData({
    required this.enabled,
    required this.setUp,
    this.groups = const [],
    this.off = const [],
    this.months = const [],
    this.firstClosesOn,
  });

  factory ReceivedData.fromJson(Map<String, dynamic> j) => ReceivedData(
    enabled: j['enabled'] == true,
    setUp: j['setUp'] == true,
    groups: [
      for (final g in _list(j['groups']))
        if (ReceivedGroupKey.parse(g['key']) case final key?)
          ReceivedGroupInfo(
            key: key,
            named: g['named'] == true,
            weight: _num(g['weight']) ?? 0,
          ),
    ],
    off: [
      if (j['off'] is List)
        for (final k in j['off'] as List) ?ReceivedGroupKey.parse(k),
    ],
    months: [for (final m in _list(j['months'])) ReceivedMonth.fromJson(m)],
    firstClosesOn: _str(j['firstClosesOn']),
  );

  final bool enabled;

  /// False until HR has set up which groups count and how much.
  final bool setUp;

  /// The groups on this person's wheel, in order.
  final List<ReceivedGroupInfo> groups;

  /// Groups HR switched off.
  final List<ReceivedGroupKey> off;

  /// Released months, oldest first.
  final List<ReceivedMonth> months;

  /// Before the first month: when the open window closes (YYYY-MM-DD).
  final String? firstClosesOn;
}

class ReceivedApi {
  ReceivedApi({
    required this.session,
    this.subjectUserId,
    String? baseUrl,
    http.Client? client,
  }) : _baseUrl = baseUrl ?? ApiConfig.baseUrl,
       _client = client ?? ApiClient.shared;

  /// A report's feedback, for their manager (GET /grow/people/:id); null: the person's own.
  final String? subjectUserId;

  /// Answers every call, in tests.
  @visibleForTesting
  static ReceivedApi Function(AuthSession session)? testOverride;

  static ReceivedApi forSession(AuthSession session) =>
      testOverride?.call(session) ?? ReceivedApi(session: session);

  final AuthSession session;
  final String _baseUrl;
  final http.Client _client;

  Future<ReceivedData> fetch() async {
    final subject = subjectUserId;
    final response = await _client.get(
      Uri.parse(
        subject == null
            ? '$_baseUrl/grow/received'
            : '$_baseUrl/grow/people/${Uri.encodeComponent(subject)}',
      ),
      headers: {'Authorization': 'Bearer ${session.token}'},
    );
    if (response.statusCode != 200) {
      throw ReceivedLoadError(response.statusCode);
    }
    final body = jsonDecode(response.body);
    if (body is! Map) throw const ReceivedLoadError(0);
    final map = body.cast<String, dynamic>();
    final received = subject == null ? map : map['received'];
    if (received is! Map) throw const ReceivedLoadError(0);
    return ReceivedData.fromJson(received.cast<String, dynamic>());
  }
}

class ReceivedLoadError implements Exception {
  const ReceivedLoadError(this.status);
  final int status;
  @override
  String toString() => 'Received failed ($status)';
}
