import 'dart:convert';

import 'package:http/http.dart' as http;

import '../../services/api_client.dart';
import '../../services/api_config.dart';
import '../auth/data/auth_models.dart';

/// Grow › Give, Goals and a manager's view of a report (server: /grow/*,
/// features.feedback360). Every list, question, window and date is what the
/// server sent; the app only draws it.

String? _s(Object? v) => v is String && v.isNotEmpty ? v : null;
int _i(Object? v) => v is num ? v.toInt() : 0;
bool _b(Object? v) => v == true;
List<Map<String, dynamic>> _maps(Object? v) => v is List
    ? [
        for (final x in v)
          if (x is Map) x.cast<String, dynamic>(),
      ]
    : const [];
Map<String, dynamic>? _map(Object? v) =>
    v is Map ? v.cast<String, dynamic>() : null;

/// Someone on a list: their name, initials, photo and role.
class GrowPerson {
  const GrowPerson({
    required this.userId,
    required this.name,
    required this.initials,
    this.photoUrl,
    this.role,
  });

  final String userId;
  final String name;
  final String initials;
  final String? photoUrl;
  final String? role;

  String get firstName => name.trim().split(RegExp(r'\s+')).first;

  factory GrowPerson.fromJson(Map<String, dynamic> j) => GrowPerson(
    userId: _s(j['userId']) ?? '',
    name: _s(j['name']) ?? 'A colleague',
    initials: _s(j['initials']) ?? '?',
    photoUrl: _s(j['photoUrl']),
    role: _s(j['role']),
  );
}

/// The groups someone gives feedback in. 'review' is a manager's own monthly
/// review of a report, which lives in the existing review flow.
enum GiveGroup {
  self,
  team,
  stakeholders,
  collaborators,
  review;

  static GiveGroup? parse(Object? raw) => switch (raw) {
    'self' => self,
    'team' => team,
    'stakeholders' => stakeholders,
    'collaborators' => collaborators,
    'review' => review,
    _ => null,
  };

  String get title => switch (this) {
    self => 'Yourself',
    team => 'Your team',
    stakeholders => 'Stakeholders',
    collaborators => 'Collaborators',
    review => 'Monthly review',
  };
}

/// One person on the Give list.
class GivePerson extends GrowPerson {
  const GivePerson({
    required super.userId,
    required super.name,
    required super.initials,
    super.photoUrl,
    super.role,
    required this.group,
    required this.given,
    this.last,
    this.todo = const [],
  });

  final GiveGroup group;
  final bool given;

  /// The last month the viewer gave this person feedback here ('Nov'), or null.
  final String? last;

  /// For a manager's own report: 'goal', 'feedback', 'reviewers' still to do.
  final List<String> todo;

  factory GivePerson.fromJson(Map<String, dynamic> j) {
    final p = GrowPerson.fromJson(j);
    return GivePerson(
      userId: p.userId,
      name: p.name,
      initials: p.initials,
      photoUrl: p.photoUrl,
      role: p.role,
      group: GiveGroup.parse(j['group']) ?? GiveGroup.team,
      given: _b(j['given']),
      last: _s(j['last']),
      todo: [
        for (final t in (j['todo'] as List? ?? const []))
          if (t is String) t,
      ],
    );
  }
}

class GrowWindow {
  const GrowWindow({
    required this.period,
    required this.opensOn,
    required this.closesOn,
    this.pickBy,
  });
  final String period;
  final String opensOn;
  final String closesOn;

  /// For a window still to open: the last day reviewers can be picked.
  final String? pickBy;

  static GrowWindow? fromJson(Object? raw) {
    final j = _map(raw);
    if (j == null) return null;
    return GrowWindow(
      period: _s(j['period']) ?? '',
      opensOn: _s(j['opensOn']) ?? '',
      closesOn: _s(j['closesOn']) ?? '',
      pickBy: _s(j['pickBy']),
    );
  }
}

/// GET /grow/give: everyone the viewer is asked to give feedback to.
class GiveView {
  const GiveView({
    required this.enabled,
    required this.setUp,
    this.window,
    this.nextOpensOn,
    this.nextClosesOn,
    this.closed,
    this.voiceSeconds,
    this.given = 0,
    this.total = 0,
    this.self,
    this.manager,
    this.teamKind = 'peers',
    this.teamNamed = true,
    this.team = const [],
    this.stakeholdersNamed = true,
    this.stakeholders = const [],
    this.collaboratorsNamed = true,
    this.collaborators = const [],
    this.minReplies = 3,
  });

  final bool enabled;
  final bool setUp;
  final GrowWindow? window;
  final String? nextOpensOn;
  final String? nextClosesOn;

  /// No window open: the last one that closed and how much of the list went ungiven.
  final ({String period, String closesOn, int given, int total, int missed})?
  closed;
  final int? voiceSeconds;
  final int given;
  final int total;

  /// The self-review: null when the company has it off.
  final ({bool given, String managerName})? self;
  final GivePerson? manager;

  /// 'reports' (a manager's own people) or 'peers' (teammates picked for them).
  final String teamKind;

  /// Whether the people the viewer reviews as a teammate see the viewer's name.
  final bool teamNamed;
  final List<GivePerson> team;
  final bool stakeholdersNamed;
  final List<GivePerson> stakeholders;
  final bool collaboratorsNamed;
  final List<GivePerson> collaborators;
  final int minReplies;

  int get left => total - given;

  factory GiveView.fromJson(Map<String, dynamic> j) {
    if (!_b(j['enabled'])) return const GiveView(enabled: false, setUp: false);
    if (!_b(j['setUp'])) return const GiveView(enabled: true, setUp: false);
    final self = _map(j['self']);
    final team = _map(j['team']) ?? const {};
    final st = _map(j['stakeholders']) ?? const {};
    final co = _map(j['collaborators']) ?? const {};
    final mgr = _map(j['manager']);
    final closed = _map(j['closed']);
    return GiveView(
      enabled: true,
      setUp: true,
      window: GrowWindow.fromJson(j['window']),
      nextOpensOn: _s(j['nextOpensOn']),
      nextClosesOn: _s(j['nextClosesOn']),
      closed: closed == null
          ? null
          : (
              period: _s(closed['period']) ?? '',
              closesOn: _s(closed['closesOn']) ?? '',
              given: _i(closed['given']),
              total: _i(closed['total']),
              missed: _i(closed['missed']),
            ),
      voiceSeconds: j['voiceSeconds'] is num ? _i(j['voiceSeconds']) : null,
      given: _i(j['given']),
      total: _i(j['total']),
      self: self == null
          ? null
          : (
              given: _b(self['given']),
              managerName: _s(self['managerName']) ?? 'Your manager',
            ),
      manager: mgr == null ? null : GivePerson.fromJson(mgr),
      teamKind: _s(team['kind']) ?? 'peers',
      teamNamed: team['named'] != false,
      team: _maps(team['people']).map(GivePerson.fromJson).toList(),
      stakeholdersNamed: st['named'] != false,
      stakeholders: _maps(st['people']).map(GivePerson.fromJson).toList(),
      collaboratorsNamed: co['named'] != false,
      collaborators: _maps(co['people']).map(GivePerson.fromJson).toList(),
      minReplies: j['minReplies'] is num ? _i(j['minReplies']) : 3,
    );
  }
}

class GiveQuestion {
  const GiveQuestion({required this.id, required this.text});
  final String id;
  final String text;
}

class GiveHistory {
  const GiveHistory({
    required this.period,
    required this.sentAt,
    required this.answers,
  });
  final String period;
  final String sentAt;
  final List<({String question, int score, String? comment})> answers;
}

/// GET /grow/give/:userId?group=: the form and what the viewer gave before.
class GivePage {
  const GivePage({
    required this.subject,
    required this.group,
    required this.named,
    required this.minReplies,
    this.managerName,
    required this.questions,
    this.window,
    this.voiceSeconds,
    required this.canGive,
    this.sentAt,
    required this.history,
    required this.firstTime,
    this.relation = 'team',
    this.joinedOn,
  });

  final GrowPerson subject;
  final GiveGroup group;
  final bool named;
  final int minReplies;
  final String? managerName;
  final List<GiveQuestion> questions;
  final GrowWindow? window;
  final int? voiceSeconds;
  final bool canGive;
  final String? sentAt;
  final List<GiveHistory> history;
  final bool firstTime;

  /// Who the subject is to the viewer: 'manager', 'self', or the group.
  final String relation;

  /// When a new joiner joined (YYYY-MM-DD); null for everyone else.
  final String? joinedOn;

  bool get toManager => relation == 'manager';

  factory GivePage.fromJson(Map<String, dynamic> j) => GivePage(
    subject: GrowPerson.fromJson(_map(j['subject']) ?? const {}),
    group: GiveGroup.parse(j['group']) ?? GiveGroup.team,
    named: j['named'] != false,
    minReplies: j['minReplies'] is num ? _i(j['minReplies']) : 3,
    managerName: _s(j['managerName']),
    questions: [
      for (final q in _maps(j['questions']))
        GiveQuestion(id: _s(q['id']) ?? '', text: _s(q['text']) ?? ''),
    ],
    window: GrowWindow.fromJson(j['window']),
    voiceSeconds: j['voiceSeconds'] is num ? _i(j['voiceSeconds']) : null,
    canGive: _b(j['canGive']),
    sentAt: _s(j['sentAt']),
    history: [
      for (final h in _maps(j['history']))
        GiveHistory(
          period: _s(h['period']) ?? '',
          sentAt: _s(h['sentAt']) ?? '',
          answers: [
            for (final a in _maps(h['answers']))
              (
                question: _s(a['question']) ?? '',
                score: _i(a['score']),
                comment: _s(a['comment']),
              ),
          ],
        ),
    ],
    firstTime: _b(j['firstTime']),
    relation: _s(j['relation']) ?? _s(j['group']) ?? 'team',
    joinedOn: _s(j['joinedOn']),
  );
}

/// What Suwi did to a spoken comment (POST /grow/refine).
class Refined {
  const Refined({
    required this.text,
    required this.changes,
    required this.refined,
  });
  final String text;
  final List<String> changes;
  final bool refined;
}

/// A reviewer group in the picker (GET /grow/people/:id/reviewers).
class ReviewerGroup {
  const ReviewerGroup({
    required this.key,
    required this.named,
    required this.needed,
    required this.picked,
    required this.auto,
    required this.suggested,
  });

  final GiveGroup key;
  final bool named;
  final int needed;
  final List<GrowPerson> picked;
  final bool auto;
  final List<({GrowPerson person, String reason})> suggested;
}

class ReviewerPicker {
  const ReviewerPicker({
    required this.subject,
    this.window,
    required this.groups,
  });
  final GrowPerson subject;
  final GrowWindow? window;
  final List<ReviewerGroup> groups;

  factory ReviewerPicker.fromJson(Map<String, dynamic> j) => ReviewerPicker(
    subject: GrowPerson.fromJson(_map(j['subject']) ?? const {}),
    window: GrowWindow.fromJson(j['window']),
    groups: [
      for (final g in _maps(j['groups']))
        if (GiveGroup.parse(g['key']) case final key?)
          ReviewerGroup(
            key: key,
            named: g['named'] != false,
            needed: _i(g['needed']).clamp(1, 99),
            picked: _maps(g['picked']).map(GrowPerson.fromJson).toList(),
            auto: _b(g['auto']),
            suggested: [
              for (final s in _maps(g['suggested']))
                (person: GrowPerson.fromJson(s), reason: _s(s['reason']) ?? ''),
            ],
          ),
    ],
  );
}

/// GET /grow/people/:id: a report, for their manager.
class PersonView {
  const PersonView({
    required this.person,
    required this.reportsToViewer,
    this.goalTodo,
    this.reviewersTodo,
    required this.received,
  });

  final GrowPerson person;
  final bool reportsToViewer;

  /// A goal waiting on the manager: ('2027-Q1', 'review' | 'final').
  final ({String quarter, String kind})? goalTodo;

  /// Reviewers still to pick for the next window.
  final ({String period, String pickBy})? reviewersTodo;
  final Map<String, dynamic> received;

  factory PersonView.fromJson(Map<String, dynamic> j) {
    final person = _map(j['person']) ?? const {};
    final todo = _map(j['todo']) ?? const {};
    final goal = _map(todo['goal']);
    final rev = _map(todo['reviewers']);
    return PersonView(
      person: GrowPerson.fromJson(person),
      reportsToViewer: _b(person['reportsToViewer']),
      goalTodo: goal == null
          ? null
          : (
              quarter: _s(goal['quarter']) ?? '',
              kind: _s(goal['kind']) ?? 'review',
            ),
      reviewersTodo: rev == null
          ? null
          : (period: _s(rev['period']) ?? '', pickBy: _s(rev['pickBy']) ?? ''),
      received: _map(j['received']) ?? const {},
    );
  }
}

/// One of a manager's reports on Give › Your team.
class TeamMemberView extends GivePerson {
  const TeamMemberView({
    required super.userId,
    required super.name,
    required super.initials,
    super.photoUrl,
    super.role,
    required super.given,
    super.todo,
    this.score,
    this.self,
  }) : super(group: GiveGroup.review);

  /// Their overall in the newest released month; null when not enough came in.
  final double? score;

  /// Their newest self-review score; null when they haven't sent one.
  final double? self;

  factory TeamMemberView.fromJson(Map<String, dynamic> j) {
    final p = GivePerson.fromJson(j);
    return TeamMemberView(
      userId: p.userId,
      name: p.name,
      initials: p.initials,
      photoUrl: p.photoUrl,
      role: p.role,
      given: p.given,
      todo: p.todo,
      score: j['score'] is num ? (j['score'] as num).toDouble() : null,
      self: j['self'] is num ? (j['self'] as num).toDouble() : null,
    );
  }
}

/// GET /grow/team: a manager's direct reports and the team's overall by month.
class TeamView {
  const TeamView({this.window, required this.people, required this.months});
  final GrowWindow? window;
  final List<TeamMemberView> people;
  final List<({String period, double score})> months;

  factory TeamView.fromJson(Map<String, dynamic> j) => TeamView(
    window: GrowWindow.fromJson(j['window']),
    people: _maps(j['people']).map(TeamMemberView.fromJson).toList(),
    months: [
      for (final m in _maps(j['months']))
        if (m['score'] is num)
          (
            period: _s(m['period']) ?? '',
            score: (m['score'] as num).toDouble(),
          ),
    ],
  );
}

// ─── Goals ──────────────────────────────────────────────────────────────────

enum GoalStatus {
  waiting,
  changes,
  approved,
  lookedBack,
  reviewed;

  static GoalStatus parse(Object? raw) => switch (raw) {
    'changes' => changes,
    'approved' => approved,
    'lookedBack' => lookedBack,
    'reviewed' => reviewed,
    _ => waiting,
  };
}

/// The 4-point scale both the person and their manager use at the end.
enum GoalRating {
  exceeded('Exceeded', 'Did more than the number'),
  met('Met', 'Reached the number'),
  partly('Partly met', 'Got some of the way'),
  notMet('Not met', 'Didn’t get there');

  const GoalRating(this.label, this.sub);
  final String label;
  final String sub;

  String get wire => this == notMet ? 'not_met' : name;

  static GoalRating? parse(Object? raw) => switch (raw) {
    'exceeded' => exceeded,
    'met' => met,
    'partly' => partly,
    'not_met' => notMet,
    _ => null,
  };
}

class GoalQuarter {
  const GoalQuarter({
    required this.quarter,
    required this.label,
    required this.startsOn,
    required this.endsOn,
    required this.setBy,
    required this.lookBackOpensOn,
    required this.lookBackOpen,
    required this.ended,
  });

  final String quarter;
  final String label;
  final String startsOn;
  final String endsOn;
  final String setBy;
  final String lookBackOpensOn;
  final bool lookBackOpen;
  final bool ended;

  static GoalQuarter? fromJson(Object? raw) {
    final j = _map(raw);
    if (j == null) return null;
    return GoalQuarter(
      quarter: _s(j['quarter']) ?? '',
      label: _s(j['label']) ?? '',
      startsOn: _s(j['startsOn']) ?? '',
      endsOn: _s(j['endsOn']) ?? '',
      setBy: _s(j['setBy']) ?? '',
      lookBackOpensOn: _s(j['lookBackOpensOn']) ?? '',
      lookBackOpen: _b(j['lookBackOpen']),
      ended: _b(j['ended']),
    );
  }
}

typedef GoalNote = ({String text, String at});

List<GoalNote> _notes(Object? v) => [
  for (final n in _maps(v)) (text: _s(n['text']) ?? '', at: _s(n['at']) ?? ''),
];

class Goal {
  const Goal({
    required this.id,
    required this.quarter,
    required this.text,
    this.fromIdea,
    required this.status,
    this.sentAt,
    this.suggestion,
    this.previousText,
    this.approvedAt,
    this.myNotes = const [],
    this.lookBack,
    this.quarterInfo,
    this.managerNotes = const [],
    this.managerReview,
    this.hasNumber,
    this.fromFeedback,
  });

  final String id;
  final String quarter;
  final String text;
  final ({String title, String from})? fromIdea;
  final GoalStatus status;
  final String? sentAt;

  /// The manager's suggested changes (what to rewrite), with its day.
  final GoalNote? suggestion;
  final String? previousText;
  final String? approvedAt;
  final List<GoalNote> myNotes;
  final ({GoalRating rating, String text, String sentAt})? lookBack;

  // Manager's view only.
  final GoalQuarter? quarterInfo;
  final List<GoalNote> managerNotes;
  final ({GoalRating rating, String comment, String sentAt})? managerReview;
  final bool? hasNumber;
  final String? fromFeedback;

  static Goal? fromJson(Object? raw) {
    final j = _map(raw);
    if (j == null) return null;
    final idea = _map(j['fromIdea']);
    final sug = _map(j['suggestion']);
    final lb = _map(j['lookBack']);
    final mr = _map(j['managerReview']);
    final check = _map(j['check']);
    return Goal(
      id: _s(j['id']) ?? '',
      quarter: _s(j['quarter']) ?? '',
      text: _s(j['text']) ?? '',
      fromIdea: idea == null
          ? null
          : (title: _s(idea['title']) ?? '', from: _s(idea['from']) ?? ''),
      status: GoalStatus.parse(j['status']),
      sentAt: _s(j['sentAt']),
      suggestion: sug == null
          ? null
          : (text: _s(sug['note']) ?? '', at: _s(sug['at']) ?? ''),
      previousText: _s(j['previousText']),
      approvedAt: _s(j['approvedAt']),
      myNotes: _notes(j['myNotes']),
      lookBack: lb == null || GoalRating.parse(lb['rating']) == null
          ? null
          : (
              rating: GoalRating.parse(lb['rating'])!,
              text: _s(lb['text']) ?? '',
              sentAt: _s(lb['sentAt']) ?? '',
            ),
      quarterInfo: GoalQuarter.fromJson(
        j['quarter'] is Map ? j['quarter'] : null,
      ),
      managerNotes: _notes(j['managerNotes']),
      managerReview: mr == null || GoalRating.parse(mr['rating']) == null
          ? null
          : (
              rating: GoalRating.parse(mr['rating'])!,
              comment: _s(mr['comment']) ?? '',
              sentAt: _s(mr['sentAt']) ?? '',
            ),
      hasNumber: check == null ? null : _b(check['hasNumber']),
      fromFeedback: check == null ? null : _s(check['fromFeedback']),
    );
  }
}

/// GET /grow/goals: the person's own goals.
class GoalsView {
  const GoalsView({
    required this.enabled,
    required this.setUp,
    this.today = '',
    this.managerName,
    this.current,
    this.canWrite = false,
    this.joiner = false,
    this.joinedOn,
    this.goal,
    this.lookBackDue,
    this.lookBackGoal,
    this.next,
    this.ideas = const [],
    this.past = const [],
  });

  final bool enabled;
  final bool setUp;
  final String today;
  final String? managerName;
  final GoalQuarter? current;
  final bool canWrite;
  final bool joiner;

  /// For a joiner: the day they joined.
  final String? joinedOn;
  final Goal? goal;
  final GoalQuarter? lookBackDue;
  final Goal? lookBackGoal;
  final ({String label, String opensOn})? next;
  final List<({String title, String from})> ideas;
  final List<({GoalQuarter quarter, Goal goal})> past;

  String get managerFirst =>
      (managerName ?? 'your manager').trim().split(RegExp(r'\s+')).first;

  /// What needs the person: a goal to write or rewrite, or a look-back.
  int get badge {
    if (!setUp) return 0;
    var n = 0;
    if (lookBackDue != null) n++;
    if (goal?.status == GoalStatus.approved &&
        (current?.lookBackOpen ?? false)) {
      n++;
    }
    if (!joiner && (goal == null || goal!.status == GoalStatus.changes)) n++;
    return n;
  }

  factory GoalsView.fromJson(Map<String, dynamic> j) {
    if (!_b(j['enabled'])) return const GoalsView(enabled: false, setUp: false);
    if (!_b(j['setUp'])) return const GoalsView(enabled: true, setUp: false);
    final cur = _map(j['current']) ?? const {};
    final due = _map(j['lookBackDue']);
    final next = _map(j['next']);
    return GoalsView(
      enabled: true,
      setUp: true,
      today: _s(j['today']) ?? '',
      managerName: _s(j['managerName']),
      current: GoalQuarter.fromJson(cur),
      canWrite: _b(cur['canWrite']),
      joiner: _b(cur['joiner']),
      joinedOn: _s(cur['joinedOn']),
      goal: Goal.fromJson(cur['goal']),
      lookBackDue: due == null ? null : GoalQuarter.fromJson(due),
      lookBackGoal: due == null ? null : Goal.fromJson(due['goal']),
      next: next == null
          ? null
          : (
              label: _s(next['label']) ?? '',
              opensOn: _s(next['opensOn']) ?? '',
            ),
      ideas: [
        for (final i in _maps(j['ideas']))
          (title: _s(i['title']) ?? '', from: _s(i['from']) ?? ''),
      ],
      past: [
        for (final p in _maps(j['past']))
          if (GoalQuarter.fromJson(p) case final q?)
            if (Goal.fromJson(p['goal']) case final g?) (quarter: q, goal: g),
      ],
    );
  }
}

/// GET /grow/people/:id/goals: a report's goals, for their manager.
class PersonGoals {
  const PersonGoals({
    required this.person,
    this.canAct = true,
    this.today = '',
    this.current,
    this.joiner = false,
    this.joinedOn,
    this.goal,
    this.others = const [],
  });
  final GrowPerson person;

  /// Their manager approves, suggests changes and reviews; HR only looks.
  final bool canAct;
  final String today;
  final GoalQuarter? current;

  /// They joined partway through the current quarter, so have no goal for it.
  final bool joiner;
  final String? joinedOn;
  final Goal? goal;
  final List<Goal> others;

  /// Their goal for the current quarter, if they have one.
  Goal? get currentGoal => [
    ?goal,
    ...others,
  ].where((g) => g.quarterInfo?.quarter == current?.quarter).firstOrNull;

  factory PersonGoals.fromJson(Map<String, dynamic> j) {
    final cur = _map(j['current']);
    return PersonGoals(
      person: GrowPerson.fromJson(_map(j['person']) ?? const {}),
      canAct: j['canAct'] != false,
      today: _s(j['today']) ?? '',
      current: GoalQuarter.fromJson(cur),
      joiner: _b(cur?['joiner']),
      joinedOn: _s(cur?['joinedOn']),
      goal: Goal.fromJson(j['goal']),
      others: [for (final g in _maps(j['others'])) ?Goal.fromJson(g)],
    );
  }
}

// ─── Client ─────────────────────────────────────────────────────────────────

class GrowApiError implements Exception {
  const GrowApiError(this.status, this.message);
  final int status;

  /// The server's own sentence ("Pick at least 3 people…"), shown as it is.
  final String message;
  @override
  String toString() => message;
}

class GrowApi {
  GrowApi({required this.session, String? baseUrl, http.Client? client})
    : _baseUrl = baseUrl ?? ApiConfig.baseUrl,
      _client = client ?? ApiClient.shared;

  /// Tests swap the client for a fake server.
  static GrowApi Function(AuthSession session)? testOverride;
  static GrowApi forSession(AuthSession session) =>
      testOverride?.call(session) ?? GrowApi(session: session);

  final AuthSession session;
  final String _baseUrl;
  final http.Client _client;

  String get baseUrl => _baseUrl;
  http.Client get client => _client;

  Map<String, String> get _headers => {
    'Authorization': 'Bearer ${session.token}',
    'Content-Type': 'application/json',
  };

  Future<Map<String, dynamic>> _send(
    String method,
    String path, [
    Object? body,
  ]) async {
    final uri = Uri.parse('$_baseUrl/grow$path');
    final response = switch (method) {
      'POST' => await _client.post(
        uri,
        headers: _headers,
        body: jsonEncode(body ?? const {}),
      ),
      'PUT' => await _client.put(
        uri,
        headers: _headers,
        body: jsonEncode(body ?? const {}),
      ),
      _ => await _client.get(uri, headers: _headers),
    };
    Object? decoded;
    try {
      decoded = jsonDecode(response.body);
    } catch (_) {}
    if (response.statusCode != 200) {
      final msg = decoded is Map && decoded['error'] is String
          ? decoded['error'] as String
          : decoded is Map && decoded['message'] is String
          ? decoded['message'] as String
          : 'Something went wrong. Try again.';
      throw GrowApiError(response.statusCode, msg);
    }
    if (decoded is! Map) {
      throw const GrowApiError(0, 'Something went wrong. Try again.');
    }
    return decoded.cast<String, dynamic>();
  }

  String _id(String id) => Uri.encodeComponent(id);

  // Give
  Future<GiveView> give() async =>
      GiveView.fromJson(await _send('GET', '/give'));
  Future<TeamView> team() async =>
      TeamView.fromJson(await _send('GET', '/team'));
  Future<GivePage> givePage(String userId, GiveGroup group) async =>
      GivePage.fromJson(
        await _send('GET', '/give/${_id(userId)}?group=${group.name}'),
      );
  Future<({String period, String closesOn})> sendGive(
    String userId,
    GiveGroup group,
    List<({String questionId, int score, String? comment})> answers,
  ) async {
    final r = await _send('POST', '/give/${_id(userId)}', {
      'group': group.name,
      'answers': [
        for (final a in answers)
          {
            'questionId': a.questionId,
            'score': a.score,
            if (a.comment != null && a.comment!.trim().isNotEmpty)
              'comment': a.comment!.trim(),
          },
      ],
    });
    return (period: _s(r['period']) ?? '', closesOn: _s(r['closesOn']) ?? '');
  }

  Future<Refined> refine(
    String text, {
    String? question,
    bool anonymous = false,
  }) async {
    final r = await _send('POST', '/refine', {
      'text': text,
      'question': ?question,
      'anonymous': anonymous,
    });
    return Refined(
      text: _s(r['text']) ?? text,
      changes: [
        for (final c in (r['changes'] as List? ?? const []))
          if (c is String) c,
      ],
      refined: _b(r['refined']),
    );
  }

  // Goals
  Future<GoalsView> goals() async =>
      GoalsView.fromJson(await _send('GET', '/goals'));
  Future<GoalsView> sendGoal(
    String text, {
    ({String title, String from})? fromIdea,
  }) async => GoalsView.fromJson(
    await _send('POST', '/goals', {
      'text': text,
      if (fromIdea != null)
        'fromIdea': {'title': fromIdea.title, 'from': fromIdea.from},
    }),
  );
  Future<GoalsView> addMyNote(String goalId, String text) async =>
      GoalsView.fromJson(
        await _send('POST', '/goals/${_id(goalId)}/notes', {'text': text}),
      );
  Future<GoalsView> sendLookBack(
    String goalId,
    GoalRating rating,
    String text,
  ) async => GoalsView.fromJson(
    await _send('POST', '/goals/${_id(goalId)}/look-back', {
      'rating': rating.wire,
      'text': text,
    }),
  );

  // A manager's view of a report
  Future<PersonView> person(String userId) async =>
      PersonView.fromJson(await _send('GET', '/people/${_id(userId)}'));
  Future<ReviewerPicker> reviewers(String userId) async =>
      ReviewerPicker.fromJson(
        await _send('GET', '/people/${_id(userId)}/reviewers'),
      );
  Future<ReviewerPicker> saveReviewers(
    String userId,
    Map<GiveGroup, List<String>> groups,
  ) async => ReviewerPicker.fromJson(
    await _send('PUT', '/people/${_id(userId)}/reviewers', {
      'groups': {for (final e in groups.entries) e.key.name: e.value},
    }),
  );
  Future<List<GrowPerson>> searchPeople(String q) async {
    final r = await _send(
      'GET',
      '/people/search?q=${Uri.encodeQueryComponent(q)}',
    );
    return _maps(r['people']).map(GrowPerson.fromJson).toList();
  }

  Future<PersonGoals> personGoals(String userId) async =>
      PersonGoals.fromJson(await _send('GET', '/people/${_id(userId)}/goals'));
  Future<PersonGoals> approveGoal(String userId, String goalId) async =>
      PersonGoals.fromJson(
        await _send(
          'POST',
          '/people/${_id(userId)}/goals/${_id(goalId)}/approve',
        ),
      );
  Future<PersonGoals> suggestChanges(
    String userId,
    String goalId,
    String note,
  ) async => PersonGoals.fromJson(
    await _send('POST', '/people/${_id(userId)}/goals/${_id(goalId)}/suggest', {
      'note': note,
    }),
  );
  Future<PersonGoals> reviewGoal(
    String userId,
    String goalId,
    GoalRating rating,
    String comment,
  ) async => PersonGoals.fromJson(
    await _send('POST', '/people/${_id(userId)}/goals/${_id(goalId)}/review', {
      'rating': rating.wire,
      'comment': comment,
    }),
  );

  /// The manager's own private note on a report's goal.
  Future<PersonGoals> addManagerNote(String goalId, String text) async =>
      PersonGoals.fromJson(
        await _send('POST', '/goals/${_id(goalId)}/notes', {'text': text}),
      );
}
