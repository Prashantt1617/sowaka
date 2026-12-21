import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import '../../attendance/data/punch_location_service.dart';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../../shared/network_status.dart';
import 'dashboard_cache.dart';

import '../../../services/api_client.dart';
import '../../../services/api_config.dart';
import '../../auth/data/auth_models.dart';
import 'manager_models.dart';
import '../../face_id/face_camera.dart' show FaceBurst;
import '../../face_id/face_id_models.dart';

class ManagerApiService {
  ManagerApiService({
    required this.session,
    String? baseUrl,
    http.Client? client,
  }) : _baseUrl = baseUrl ?? ApiConfig.baseUrl,
       _client = client ?? ApiClient.shared;

  final AuthSession session;
  final String _baseUrl;
  final http.Client _client;

  /// While the dashboard loads, every reply it is built from is noted here
  /// by path, and the lot is kept on the device once it is complete.
  Map<String, Map<String, dynamic>>? _recording;

  /// Set while a dashboard is being rebuilt from the device's copy: a GET
  /// is answered from here instead of the network.
  Map<String, Map<String, dynamic>>? _replay;

  /// The last dashboard load kept a list as it was because its read failed.
  bool _partial = false;

  /// The dashboard as this person last saw it, from the device, or null
  /// when there is none or it no longer parses. Never touches the network.
  Future<ManagerDashboard?> fetchDashboardFromCache() async {
    final replies = await DashboardCache.read(session.user.id);
    if (replies == null || replies.isEmpty) return null;
    _replay = replies;
    try {
      return await fetchDashboard(keep: false);
    } catch (error) {
      debugPrint('Cached dashboard not usable: $error');
      return null;
    } finally {
      _replay = null;
    }
  }

  Future<LeaveBalance> fetchLeaveBalance() async {
    final json = await _request('GET', '/leaves/balance');
    return LeaveBalance.fromJson(json['balance'] as Map<String, dynamic>);
  }

  /// The whole dashboard. [onCore] fires as soon as the part the first
  /// screen needs is in — the workspace, today's attendance, the person's
  /// own leaves and balance — with the manager's inboxes and claims still
  /// to come, so the loader lasts one round of calls, not the slowest of
  /// ten. The returned future is the complete dashboard.
  Future<ManagerDashboard> fetchDashboard({
    /// What is on screen already, whose inboxes and claims the core keeps
    /// until the live ones land — so nothing flashes empty in between.
    ManagerDashboard? previous,
    void Function(ManagerDashboard core)? onCore,
    bool keep = true,

    /// Whose attendance to read: the month the calendar is on. This month
    /// when not given.
    DateTime? attendanceMonth,
  }) async {
    // One recording at a time: a second load while one is in flight would
    // split the replies between two maps and leave both copies incomplete.
    final recording = keep && _replay == null && _recording == null
        ? <String, Map<String, dynamic>>{}
        : null;
    final startedAt = DateTime.now();
    if (recording != null) _recording = recording;
    try {
      final dashboard = await _fetchDashboard(
        previous: previous,
        onCore: onCore,
        attendanceMonth: attendanceMonth ?? startedAt,
      );
      if (recording != null && !_partial) {
        unawaited(
          DashboardCache.write(
            session.user.id,
            recording,
            startedAt: startedAt,
          ),
        );
      }
      return dashboard;
    } finally {
      if (recording != null && identical(_recording, recording))
        _recording = null;
    }
  }

  Future<ManagerDashboard> _fetchDashboard({
    ManagerDashboard? previous,
    void Function(ManagerDashboard core)? onCore,
    required DateTime attendanceMonth,
  }) async {
    // Each part on its own, all at once. Only the workspace is the page: a
    // list that fails keeps what was on screen (or starts empty) rather than
    // failing the rest, and the load is then not kept as the device's copy,
    // which would be missing that list. Answering from the copy, a missing
    // reply still fails the copy, as before.
    _partial = false;
    Future<T> kept<T>(Future<T> part, T fallback) => _replay != null
        ? part
        : part.catchError((Object error) {
            debugPrint('Dashboard part not loaded, kept as it was: $error');
            _partial = true;
            return fallback;
          });
    final workspaceFuture = _request('GET', '/manager/workspace');
    final myLeavesFuture = kept(
      fetchMyLeaves(),
      previous?.myLeaves ?? const <LeaveRequest>[],
    );
    final managerLeavesFuture = kept(
      fetchManagerLeaves(),
      previous?.leaves ?? const <LeaveRequest>[],
    );
    final balanceFuture = _request('GET', '/leaves/balance');
    final myOvertimeFuture = kept(
      fetchMyOvertime(),
      previous?.myOvertime ?? const <OvertimeRequest>[],
    );
    final overtimeFuture = kept(
      fetchManagerOvertime(),
      previous?.overtime ?? const <OvertimeRequest>[],
    );
    final reimbursementsFuture = kept(
      fetchMyReimbursements(),
      previous?.myReimbursements ?? const <ReimbursementClaim>[],
    );
    final reimbursementTypesFuture = kept(fetchReimbursementSetup(), (
      previous?.reimbursementTypes ?? const <ReimbursementType>[],
      previous?.claimForm ?? const ClaimFormSettings(),
    ));
    final managerReimbursementsFuture = session.user.role == 'manager'
        ? kept(
            fetchManagerReimbursements(),
            previous?.reimbursements ?? const <ReimbursementClaim>[],
          )
        : Future<List<ReimbursementClaim>>.value(const []);
    final month = attendanceMonth;
    final attendanceFuture = kept(
      fetchAttendance(
        DateTime(month.year, month.month, 1),
        DateTime(month.year, month.month + 1, 0),
      ),
      (
        previous?.attendance ?? const <AttendanceRecord>[],
        previous?.regularizations ?? const <AttendanceRegularization>[],
        previous?.serverDays ?? const <String, ServerDayStatus>{},
      ),
    );
    final regularizationInboxFuture = session.user.role == 'manager'
        ? kept(
            fetchManagerAttendanceRegularizations(),
            previous?.managerRegularizations ??
                const <AttendanceRegularization>[],
          )
        : Future<List<AttendanceRegularization>>.value(const []);
    final workspace = await workspaceFuture;
    final teamValues = workspace['team'] as List<dynamic>? ?? const [];
    final team = teamValues.indexed.map((entry) {
      return TeamMember.fromJson(
        entry.$2 as Map<String, dynamic>,
        entry.$1 + 1,
      );
    }).toList();
    final candidateValues =
        workspace['recognitionCandidates'] as List<dynamic>? ?? const [];
    final recognitionCandidates = candidateValues.indexed.map((entry) {
      return TeamMember.fromJson(
        entry.$2 as Map<String, dynamic>,
        entry.$1 + 1,
      );
    }).toList();
    final nominations = workspace['nominations'] as List<dynamic>? ?? const [];
    final nomineeByCategory = <String, int>{};
    final reasonByCategory = <String, String>{};
    for (final value in nominations) {
      final nomination = value as Map<String, dynamic>;
      final userId = nomination['employeeUserId'] as String?;
      final member = recognitionCandidates
          .where((item) => item.userId == userId)
          .firstOrNull;
      if (member != null) {
        nomineeByCategory[nomination['category'] as String] = member.id;
      }
      final reason = nomination['reason'] as String?;
      if (reason != null && reason.isNotEmpty) {
        reasonByCategory[nomination['category'] as String] = reason;
      }
    }
    final recognitionHistory =
        (workspace['recognitionHistory'] as List<dynamic>? ?? const [])
            .map((value) => Nomination.fromJson(value as Map<String, dynamic>))
            .toList();

    final attendanceData = await attendanceFuture;
    final myLeaves = await myLeavesFuture;
    final leaveBalance = LeaveBalance.fromJson(
      (await balanceFuture)['balance'] as Map<String, dynamic>,
    );
    ManagerDashboard build({
      required List<LeaveRequest> leaves,
      required List<OvertimeRequest> overtime,
      required List<OvertimeRequest> myOvertime,
      required List<ReimbursementClaim> myReimbursements,
      required List<ReimbursementType> reimbursementTypes,
      ClaimFormSettings claimForm = const ClaimFormSettings(),
      required List<ReimbursementClaim> reimbursements,
      required List<AttendanceRegularization> managerRegularizations,
    }) => ManagerDashboard(
      managerName: session.user.name,
      managerInitial: session.user.name.isEmpty ? '?' : session.user.name[0],
      managerPhotoUrl: session.user.profilePhotoUrl,
      managerTeam: session.user.company,
      approverName: workspace['approverName'] as String? ?? 'Your manager',
      hasManager: workspace['hasManager'] as bool? ?? true,
      teamLevel: (workspace['teamLevel'] as num?)?.toInt() ?? 1,
      myParameters: (workspace['myParameters'] as List<dynamic>? ?? const [])
          .map((item) => FeedbackParam.fromJson(item as Map<String, dynamic>))
          .toList(),
      cycleEndsOn: switch (workspace['cycleEndsOn']) {
        final String value when value.isNotEmpty => DateTime.tryParse(value),
        _ => null,
      },
      managerScore: (workspace['managerScore'] as num?)?.toDouble() ?? 0,
      growthHistory: (workspace['growthHistory'] as List<dynamic>? ?? const [])
          .map((value) => GrowthRecord.fromJson(value as Map<String, dynamic>))
          .toList(),
      today: DateTime.now(),
      team: team,
      recognitionCandidates: recognitionCandidates,
      leaves: leaves,
      myLeaves: myLeaves,
      awards: _awardDefinitions
          .map(
            (award) => award.copyWith(
              nomineeId: nomineeByCategory[award.key],
              reason: reasonByCategory[award.key],
            ),
          )
          .toList(),
      recognitionHistory: recognitionHistory,
      leaveBalance: leaveBalance,
      holidays: (workspace['holidays'] as List<dynamic>? ?? const [])
          .map(
            (value) => CompanyHoliday.fromJson(value as Map<String, dynamic>),
          )
          .toList(),
      overtime: overtime,
      myOvertime: myOvertime,
      myReimbursements: myReimbursements,
      reimbursementTypes: reimbursementTypes,
      claimForm: claimForm,
      reimbursements: reimbursements,
      weekoffDays: (workspace['weekoffDays'] as List<dynamic>? ?? const [0])
          .map((value) => (value as num).toInt())
          .toList(),
      myOrgChart: (workspace['myOrgChart'] as List<dynamic>? ?? const [])
          .map((value) => OrgChartNode.fromJson(value as Map<String, dynamic>))
          .toList(),
      shift: ShiftPolicy.fromJson(
        workspace['shift'] as Map<String, dynamic>? ?? const {},
      ),
      overtimeEnabled: workspace['overtimeEnabled'] as bool? ?? true,
      attendance: attendanceData.$1,
      regularizations: attendanceData.$2,
      serverDays: attendanceData.$3,
      managerRegularizations: managerRegularizations,
    );
    // The first screen has what it needs; the rest fills in behind it,
    // and until it does the lists stay as they were.
    onCore?.call(
      build(
        leaves: previous?.leaves ?? const [],
        overtime: previous?.overtime ?? const [],
        myOvertime: previous?.myOvertime ?? const [],
        myReimbursements: previous?.myReimbursements ?? const [],
        reimbursementTypes: previous?.reimbursementTypes ?? const [],
        claimForm: previous?.claimForm ?? const ClaimFormSettings(),
        reimbursements: previous?.reimbursements ?? const [],
        managerRegularizations: previous?.managerRegularizations ?? const [],
      ),
    );
    return build(
      leaves: await managerLeavesFuture,
      overtime: await overtimeFuture,
      myOvertime: await myOvertimeFuture,
      myReimbursements: await reimbursementsFuture,
      reimbursementTypes: (await reimbursementTypesFuture).$1,
      claimForm: (await reimbursementTypesFuture).$2,
      reimbursements: await managerReimbursementsFuture,
      managerRegularizations: await regularizationInboxFuture,
    );
  }

  Future<
    (
      List<AttendanceRecord>,
      List<AttendanceRegularization>,
      Map<String, ServerDayStatus>,
    )
  >
  fetchAttendance(DateTime from, DateTime to) async {
    final json = await _request(
      'GET',
      '/attendance/mine?from=${_dateOnly(from)}&to=${_dateOnly(to)}',
    );
    return (
      (json['records'] as List<dynamic>? ?? const [])
          .map((v) => AttendanceRecord.fromJson(v as Map<String, dynamic>))
          .toList(),
      (json['regularizations'] as List<dynamic>? ?? const [])
          .map(
            (v) => AttendanceRegularization.fromJson(v as Map<String, dynamic>),
          )
          .toList(),
      ServerDayStatus.parseAll(json),
    );
  }

  /// This member's month, plus their own shift — they may be on a different
  /// template from the manager reading it, and their days are graded by
  /// theirs. The shift is null from a server that predates it; the
  /// single-punch flag is kept for that case.
  Future<
    (
      List<AttendanceRecord>,
      List<AttendanceRegularization>,
      bool,
      ShiftPolicy?,
      Map<String, ServerDayStatus>,
    )
  >
  fetchTeamMemberAttendance(
    String employeeUserId,
    DateTime from,
    DateTime to,
  ) async {
    final json = await _request(
      'GET',
      '/attendance/team/$employeeUserId?from=${_dateOnly(from)}&to=${_dateOnly(to)}',
    );
    return (
      (json['records'] as List<dynamic>? ?? const [])
          .map((v) => AttendanceRecord.fromJson(v as Map<String, dynamic>))
          .toList(),
      (json['regularizations'] as List<dynamic>? ?? const [])
          .map(
            (v) => AttendanceRegularization.fromJson(v as Map<String, dynamic>),
          )
          .toList(),
      json['singlePunch'] as bool? ?? false,
      json['shift'] is Map<String, dynamic>
          ? ShiftPolicy.fromJson(json['shift'] as Map<String, dynamic>)
          : null,
      ServerDayStatus.parseAll(json),
    );
  }

  /// Where a punch from here would land, without punching (POST
  /// /attendance/punch/check): the location step asks this, says "You're
  /// inside the office area", and only then opens Face ID. Read-only on the
  /// server; the punch itself is judged on its own reading.
  Future<PunchLocationCheck> checkPunchLocation(PunchReading? reading) async {
    final json = await _request(
      'POST',
      '/attendance/punch/check',
      body: {...?reading?.toJson()},
    );
    return PunchLocationCheck.fromJson(json);
  }

  Future<AttendanceRecord> recordPunch(
    String type, {
    PunchReading? reading,

    /// Why the employee is away, once the server has said they are outside.
    String? reason,

    /// Punch without saying why — allowed where the day is marked present
    /// without a manager's decision.
    bool skipReason = false,

    /// What a passed face check handed back, where the company checks faces.
    String? faceToken,
  }) async {
    final json = await _request(
      'POST',
      '/attendance/punch',
      body: {
        'type': type,
        ...?reading?.toJson(),
        if (reason != null) 'reason': reason,
        if (skipReason) 'skipReason': true,
        'faceToken': ?faceToken,
      },
    );
    return AttendanceRecord.fromJson(json);
  }

  /// Where this employee's org lets them punch from. Empty means their org is
  /// not geofenced and a punch needs no location at all.
  Future<List<PunchOffice>> fetchPunchOffices() async {
    final json = await _request('GET', '/attendance/punch-locations');
    return (json['offices'] as List<dynamic>? ?? const [])
        .map((item) => PunchOffice.fromJson(item as Map<String, dynamic>))
        .toList();
  }

  Future<AttendanceRegularization> submitAttendanceRegularization({
    required DateTime workDate,
    required String dayType,
    required String note,
    DateTime? punchIn,
    DateTime? punchOut,
  }) async {
    final json = await _request(
      'POST',
      '/attendance/regularizations',
      body: {
        'workDate': _dateOnly(workDate),
        'dayType': dayType,
        'note': note,
        if (punchIn != null) 'punchIn': punchIn.toUtc().toIso8601String(),
        if (punchOut != null) 'punchOut': punchOut.toUtc().toIso8601String(),
      },
    );
    return AttendanceRegularization.fromJson(
      json['regularization'] as Map<String, dynamic>,
    );
  }

  Future<List<AttendanceRegularization>>
  fetchManagerAttendanceRegularizations() async {
    final json = await _request('GET', '/attendance/regularizations/inbox');
    return (json['regularizations'] as List<dynamic>? ?? const [])
        .map(
          (value) =>
              AttendanceRegularization.fromJson(value as Map<String, dynamic>),
        )
        .toList();
  }

  Future<AttendanceRegularization> decideAttendanceRegularization(
    String id,
    LeaveDecision decision,
    String managerNote,
  ) async {
    final json = await _request(
      'PATCH',
      '/attendance/regularizations/$id/decision',
      body: {'decision': decision.name, 'managerNote': managerNote},
    );
    return AttendanceRegularization.fromJson(
      json['regularization'] as Map<String, dynamic>,
    );
  }

  /// The signed-in employee's shift policy on its own. Re-read while the app
  /// runs so an HR change — a leave type switched off, a new backdating
  /// window — lands without signing out.
  /// The signed-in person's last few payslips, newest first, with the
  /// company the slip is printed under.
  Future<(PayslipCompany company, List<Payslip>)> fetchMyPayslips() async {
    final json = await _request('GET', '/payslips/mine');
    final company = PayslipCompany.fromJson(
      json['company'] as Map<String, dynamic>? ?? const {},
    );
    final rows = json['payslips'] as List<dynamic>? ?? const [];
    return (
      company,
      rows.map((row) {
        final map = row as Map<String, dynamic>;
        return Payslip.fromJson(
          map['run'] as Map<String, dynamic>? ?? const {},
          map['payslip'] as Map<String, dynamic>? ?? const {},
        );
      }).toList(),
    );
  }

  /// One slip as the printable document, to be turned into a PDF.
  Future<String> fetchPayslipHtml(String payslipId) async {
    final json = await _request('GET', '/payslips/$payslipId/html');
    return json['html'] as String? ?? '';
  }

  /// The graded month behind a slip: why there was a loss of pay.
  Future<List<PayslipDay>> fetchPayslipDays(String payslipId) async {
    final json = await _request('GET', '/payslips/$payslipId/calendar');
    final calendar = json['calendar'] as Map<String, dynamic>? ?? const {};
    return (calendar['days'] as List<dynamic>? ?? const [])
        .map((d) => PayslipDay.fromJson(d as Map<String, dynamic>))
        .toList();
  }

  Future<ShiftPolicy> fetchShiftPolicy() async {
    final body = await _request('GET', '/manager/shift-policy');
    return ShiftPolicy.fromJson(
      body['shift'] as Map<String, dynamic>? ?? const {},
    );
  }

  /// Feedback as it stands now: the viewer's own growth history, and where
  /// each report's review sits this cycle. A sent review stays editable until
  /// the cycle closes, so what sign-in loaded goes stale as soon as a manager
  /// revises one.
  Future<FeedbackSnapshot> fetchFeedbackSnapshot() async {
    final body = await _request('GET', '/manager/feedback-snapshot');
    return FeedbackSnapshot(
      managerScore: (body['managerScore'] as num?)?.toDouble() ?? 0,
      cycleEndsOn: switch (body['cycleEndsOn']) {
        final String value when value.isNotEmpty => DateTime.tryParse(value),
        _ => null,
      },
      growthHistory: (body['growthHistory'] as List<dynamic>? ?? const [])
          .map((value) => GrowthRecord.fromJson(value as Map<String, dynamic>))
          .toList(),
      team: {
        for (final row in body['team'] as List<dynamic>? ?? const [])
          (row as Map<String, dynamic>)['userId'] as String: row,
      },
    );
  }

  Future<List<LeaveRequest>> fetchMyLeaves() async {
    final json = await _request('GET', '/leaves/mine');
    return _parseLeaves(json);
  }

  Future<List<LeaveRequest>> fetchManagerLeaves() async {
    final json = await _request('GET', '/leaves/inbox');
    return _parseLeaves(json);
  }

  Future<void> saveFeedback({
    required TeamMember member,
    required FeedbackStatus status,
    required List<FeedbackParam> params,
    required String extra,

    /// The cycle the review is for, when it is not the live one: the server
    /// accepts the previous cycle too.
    String? period,
  }) async {
    await _request(
      'PUT',
      '/manager/feedback/${member.userId}',
      body: {
        'status': status.name,
        'period': ?period,
        'parameters': params
            .map(
              (param) => {
                // The id lets the server reject a form built against an older
                // assignment rather than scoring the wrong parameter.
                if (param.parameterId != null) 'parameterId': param.parameterId,
                'name': param.name,
                'score': param.score,
                'note': param.note,
              },
            )
            .toList(),
        'extra': extra,
      },
    );
  }

  Future<LeaveRequest> decideLeave(
    String leaveId,
    LeaveDecision decision,
    String managerNote,
  ) async {
    final json = await _request(
      'PATCH',
      '/leaves/$leaveId/decision',
      body: {'decision': decision.name, 'managerNote': managerNote},
    );
    return LeaveRequest.fromJson(json['leave'] as Map<String, dynamic>);
  }

  /// Takes back a leave of your own: a pending one is withdrawn; an approved
  /// one comes back still approved, with a cancellation request for the
  /// manager. The note, if any, goes to the manager with it.
  Future<LeaveRequest> cancelLeave(String leaveId, String note) async {
    final json = await _request(
      'POST',
      '/leaves/$leaveId/cancel',
      body: {'note': note},
    );
    return LeaveRequest.fromJson(json['leave'] as Map<String, dynamic>);
  }

  /// The manager's answer to a report's request to cancel an approved leave:
  /// approved cancels the leave, declined keeps it (with the note, if any).
  Future<LeaveRequest> decideLeaveCancellation(
    String leaveId,
    LeaveDecision decision,
    String note,
  ) async {
    final json = await _request(
      'PATCH',
      '/leaves/$leaveId/cancellation',
      body: {'decision': decision.name, if (note.isNotEmpty) 'note': note},
    );
    return LeaveRequest.fromJson(json['leave'] as Map<String, dynamic>);
  }

  Future<void> nominateAward(
    String awardKey,
    TeamMember member,
    String reason,
  ) async {
    await _request(
      'PUT',
      '/manager/recognition/$awardKey',
      body: {'employeeUserId': member.userId, 'reason': reason},
    );
  }

  Future<LeaveRequest> submitLeaveApplication({
    required String type,
    required DateTime startDate,
    required DateTime endDate,
    required String reason,
    bool halfDay = false,
    String? documentName,
    Uint8List? documentBytes,
  }) async {
    // A supporting document turns this into a multipart post; without one the
    // plain JSON body is kept, which is what every existing caller sends.
    if (documentBytes != null && documentName != null) {
      final request =
          http.MultipartRequest('POST', Uri.parse('$_baseUrl/leaves'))
            ..headers['Authorization'] = 'Bearer ${session.token}'
            ..fields.addAll({
              'type': _leaveTypeToken(type),
              'startDate': _dateOnly(startDate),
              'endDate': _dateOnly(endDate),
              'reason': reason,
              'halfDay': halfDay ? 'true' : 'false',
            })
            ..files.add(
              http.MultipartFile.fromBytes(
                'document',
                documentBytes,
                filename: documentName,
              ),
            );
      final json = await _send(request);
      return LeaveRequest.fromJson(json['leave'] as Map<String, dynamic>);
    }
    final json = await _request(
      'POST',
      '/leaves',
      body: {
        'type': _leaveTypeToken(type),
        'startDate': _dateOnly(startDate),
        'endDate': _dateOnly(endDate),
        'reason': reason,
        'halfDay': halfDay,
      },
    );
    return LeaveRequest.fromJson(json['leave'] as Map<String, dynamic>);
  }

  Future<List<OvertimeRequest>> fetchMyOvertime() async {
    final json = await _request('GET', '/overtime/mine');
    return _parseOvertime(json);
  }

  Future<List<OvertimeRequest>> fetchManagerOvertime() async {
    final json = await _request('GET', '/overtime/inbox');
    return _parseOvertime(json);
  }

  Future<OvertimeRequest> submitOvertime({
    required DateTime workDate,
    required DateTime startTime,
    required DateTime endTime,
    required String duration,
    required String note,
    Map<String, Object>? compensation,
  }) async {
    final json = await _request(
      'POST',
      '/overtime',
      body: {
        'workDate': _dateOnly(workDate),
        'startTime': startTime.toUtc().toIso8601String(),
        'endTime': endTime.toUtc().toIso8601String(),
        // The claim itself: 'half_day' or 'full_day'. The times above are
        // what the day is worth on this shift, kept for the record.
        'duration': duration,
        'note': note,
        // Overtime pay or comp-off, as chosen on the form.
        'compensation': ?compensation,
      },
    );
    return OvertimeRequest.fromJson(json['overtime'] as Map<String, dynamic>);
  }

  /// [compensation] is the manager's final call on approval — overtime pay
  /// or comp-off; null leaves the employee's preference as it is.
  Future<OvertimeRequest> decideOvertimeRequest(
    String overtimeId,
    LeaveDecision decision,
    String managerNote, {
    Map<String, Object>? compensation,
  }) async {
    final json = await _request(
      'PATCH',
      '/overtime/$overtimeId/decision',
      body: {
        'decision': decision.name,
        'managerNote': managerNote,
        if (decision == LeaveDecision.approved && compensation != null)
          'compensation': compensation,
      },
    );
    return OvertimeRequest.fromJson(json['overtime'] as Map<String, dynamic>);
  }

  /// What a link resolves to — the artwork, title and site the composer shows
  /// before the post exists. Empty on failure: a preview that will not load is
  /// not a reason to block posting.
  Future<Map<String, String>> fetchLinkPreview(String url) async {
    if (url.trim().isEmpty) return const {};
    try {
      final json = await _request(
        'GET',
        '/connect/link-preview?url=${Uri.encodeQueryComponent(url.trim())}',
      );
      final preview = json['preview'] as Map<String, dynamic>? ?? const {};
      return {
        'imageUrl': preview['imageUrl'] as String? ?? '',
        'title': preview['title'] as String? ?? '',
        'siteName': preview['siteName'] as String? ?? '',
      };
    } catch (_) {
      return const {};
    }
  }

  /// The expense types this org offers, and how the claim form is laid out
  /// (a project field, how many receipts). An empty list and the plain form on
  /// failure rather than a throw: a claim form with no categories is
  /// recoverable, a crashed dashboard is not.
  Future<(List<ReimbursementType>, ClaimFormSettings)>
  fetchReimbursementSetup() async {
    try {
      final json = await _request('GET', '/reimbursements/types');
      final types = (json['types'] as List<dynamic>? ?? const [])
          .map(
            (value) =>
                ReimbursementType.fromJson(value as Map<String, dynamic>),
          )
          .where((type) => type.name.isNotEmpty)
          .toList();
      final maxReceipts = (json['maxReceipts'] as num?)?.toInt() ?? 1;
      return (
        types,
        ClaimFormSettings(
          projects: json['claimProjects'] == true,
          maxReceipts: maxReceipts < 1 ? 1 : maxReceipts,
          billAutofill: json['billAutofill'] == true,
        ),
      );
    } catch (_) {
      return (const <ReimbursementType>[], const ClaimFormSettings());
    }
  }

  /// Reads the bills picked for a new claim (features.billAutofill), one
  /// result per file in the order sent. Nothing is filed.
  Future<List<ClaimBillRead>> readClaimBills(
    List<({String name, Uint8List bytes})> bills,
  ) async {
    final request =
        http.MultipartRequest(
            'POST',
            Uri.parse('$_baseUrl/reimbursements/read-bills'),
          )
          ..headers['Authorization'] = 'Bearer ${session.token}'
          ..files.addAll([
            for (final bill in bills)
              http.MultipartFile.fromBytes(
                'receipts',
                bill.bytes,
                filename: bill.name,
              ),
          ]);
    final json = await _send(request);
    return [
      for (final value in json['bills'] as List<dynamic>? ?? const [])
        ClaimBillRead.fromJson(
          value is Map<String, dynamic> ? value : const <String, dynamic>{},
        ),
    ];
  }

  Future<List<ReimbursementClaim>> fetchMyReimbursements() async {
    final json = await _request('GET', '/reimbursements/mine');
    return _parseReimbursements(json);
  }

  Future<List<ReimbursementClaim>> fetchManagerReimbursements() async {
    final json = await _request('GET', '/reimbursements/inbox');
    return _parseReimbursements(json);
  }

  List<ReimbursementClaim> _parseReimbursements(Map<String, dynamic> json) {
    final values = json['claims'] as List<dynamic>? ?? const [];
    return values
        .map(
          (value) => ReimbursementClaim.fromJson(value as Map<String, dynamic>),
        )
        .toList();
  }

  /// Files a claim. [receipts] go in the order picked: one as `receipt`
  /// (what every server knows), several as `receipts` (features.claimProjects).
  /// [project] is sent only when typed.
  Future<ReimbursementClaim> submitReimbursement({
    required DateTime expenseDate,
    required String amount,
    required String category,
    List<({String name, Uint8List bytes})> receipts = const [],
    String project = '',
    required String note,
    List<({DateTime? date, double? amount, String? vendor})> bills = const [],
    List<String?> receiptRefs = const [],
  }) async {
    final trimmedProject = project.trim();
    // Bills the server kept when it read them go as refs, not as files again.
    final useRefs =
        receiptRefs.length == receipts.length &&
        receiptRefs.any((ref) => ref != null);
    if (receipts.isNotEmpty) {
      final field = receipts.length == 1 && !useRefs ? 'receipt' : 'receipts';
      final request =
          http.MultipartRequest('POST', Uri.parse('$_baseUrl/reimbursements'))
            ..headers['Authorization'] = 'Bearer ${session.token}'
            ..fields.addAll({
              'expenseDate': _dateOnly(expenseDate),
              'amount': amount.replaceAll(',', ''),
              'category': category.toLowerCase(),
              'note': note,
              if (trimmedProject.isNotEmpty) 'project': trimmedProject,
              if (bills.isNotEmpty)
                'bills': jsonEncode([
                  for (final bill in bills)
                    {
                      if (bill.date != null) 'date': _dateOnly(bill.date!),
                      if (bill.amount != null) 'amount': bill.amount,
                      if (bill.vendor != null) 'vendor': bill.vendor,
                    },
                ]),
              if (useRefs) 'receiptRefs': jsonEncode(receiptRefs),
            })
            ..files.addAll([
              for (final (index, receipt) in receipts.indexed)
                if (!useRefs || receiptRefs[index] == null)
                  http.MultipartFile.fromBytes(
                    field,
                    receipt.bytes,
                    filename: receipt.name,
                  ),
            ]);
      try {
        final json = await _send(request);
        return ReimbursementClaim.fromJson(
          json['claim'] as Map<String, dynamic>,
        );
      } catch (error) {
        // A kept bill expired (the form was left open a day): send the files.
        if (!useRefs || !error.toString().contains('no longer kept')) rethrow;
        return submitReimbursement(
          expenseDate: expenseDate,
          amount: amount,
          category: category,
          receipts: receipts,
          project: project,
          note: note,
          bills: bills,
        );
      }
    }
    final json = await _request(
      'POST',
      '/reimbursements',
      body: {
        'expenseDate': _dateOnly(expenseDate),
        'amount': double.tryParse(amount.replaceAll(',', '')),
        'category': category.toLowerCase(),
        'note': note,
        if (trimmedProject.isNotEmpty) 'project': trimmedProject,
      },
    );
    return ReimbursementClaim.fromJson(json['claim'] as Map<String, dynamic>);
  }

  /// Bills sent together, one claim per type (features.billAutofill). Kept
  /// bills go as refs; the rest go up as files. Returns the claims made.
  Future<List<ReimbursementClaim>> submitReimbursementBatch({
    required List<ClaimBatchPart> parts,
    String project = '',
    required String note,
    bool useRefs = true,
  }) async {
    final request =
        http.MultipartRequest(
            'POST',
            Uri.parse('$_baseUrl/reimbursements/batch'),
          )
          ..headers['Authorization'] = 'Bearer ${session.token}'
          ..fields.addAll({
            'claims': jsonEncode([
              for (final part in parts)
                {
                  'category': part.category.toLowerCase(),
                  'amount': part.amount,
                  if (part.project.trim().isNotEmpty)
                    'project': part.project.trim(),
                  'bills': [
                    for (final bill in part.bills)
                      {
                        if (bill.date != null) 'date': _dateOnly(bill.date!),
                        if (bill.amount != null) 'amount': bill.amount,
                        if (bill.vendor != null) 'vendor': bill.vendor,
                      },
                  ],
                  'receiptRefs': [
                    for (final ref in part.refs) useRefs ? ref : null,
                  ],
                },
            ]),
            'note': note,
            if (project.trim().isNotEmpty) 'project': project.trim(),
          })
          ..files.addAll([
            for (final part in parts)
              for (final (index, receipt) in part.receipts.indexed)
                if (!useRefs || part.refs[index] == null)
                  http.MultipartFile.fromBytes(
                    'receipts',
                    receipt.bytes,
                    filename: receipt.name,
                  ),
          ]);
    try {
      final json = await _send(request);
      return [
        for (final value in json['claims'] as List<dynamic>? ?? const [])
          ReimbursementClaim.fromJson(value as Map<String, dynamic>),
      ];
    } catch (error) {
      // A kept bill expired (the form was left open a day): send the files.
      if (!useRefs || !error.toString().contains('no longer kept')) rethrow;
      return submitReimbursementBatch(
        parts: parts,
        project: project,
        note: note,
        useRefs: false,
      );
    }
  }

  /// What they said they are into, from onboarding. The whole list is sent,
  /// so removing one is the same call as adding one.
  Future<void> updateInterests(List<String> interests) async {
    await _request(
      'PATCH',
      '/manager/interests',
      body: {'interests': interests},
    );
  }

  Future<String> updateProfilePhoto({
    required String path,
    required String filename,
  }) async {
    final request =
        http.MultipartRequest('PATCH', Uri.parse('$_baseUrl/manager/photo'))
          ..headers['Authorization'] = 'Bearer ${session.token}'
          ..files.add(
            await http.MultipartFile.fromPath(
              'photo',
              path,
              filename: filename,
            ),
          );
    final json = await _send(request);
    return json['photoUrl'] as String;
  }

  /// Whether the face check is on for the company, and whether this person has set it up.
  Future<FaceIdStatus> fetchFaceStatus() async =>
      FaceIdStatus.fromJson(await _face(_jsonRequest('GET', '/face/status')));

  /// What the phone measured on one face check try, pass or fail, for the
  /// server's log. Never throws: a log must not get in the way of a punch.
  Future<void> logFaceTry(String summary) async {
    try {
      await _request('POST', '/face/phone-log', body: {'summary': summary});
    } catch (_) {}
  }

  /// Setup: the front photo and the two turned ones, with the consented
  /// line's version, the challenge it answers and the front burst's face
  /// crops (the server re-reads them; it judges the front burst alone, so
  /// the turned bursts send only their readings). [onProgress] hears the
  /// share of the upload sent, 0 to 1; a slow connection has [enrolLimit]
  /// to carry it. Answers with the punch token the setup
  /// earns (it is that punch's face check). Throws with the server's reason
  /// (too dark, more than one face, …), the tries left and whether the
  /// manager fallback is open, in `details['face']`.
  Future<String?> enrolFace({
    required FaceBurst front,
    List<FaceBurst> turned = const [],
    required String consentVersion,
    String? challengeId,
    void Function(double sent)? onProgress,
  }) async {
    final request =
        http.MultipartRequest('POST', Uri.parse('$_baseUrl/face/enrol'))
          ..headers['Authorization'] = 'Bearer ${session.token}'
          ..fields['consent'] = 'true'
          ..fields['consentVersion'] = consentVersion
          ..files.add(
            http.MultipartFile.fromBytes(
              'photo',
              front.photo,
              filename: 'face.jpg',
            ),
          );
    for (var i = 0; i < turned.length && i < 2; i++) {
      request.files.add(
        http.MultipartFile.fromBytes(
          'photo${i + 2}',
          turned[i].photo,
          filename: 'face${i + 2}.jpg',
        ),
      );
    }
    _attachBurst(request, front, challengeId, more: turned);
    final json = await _face(
      onProgress == null ? request : ProgressRequest(request, onProgress),
      limit: enrolLimit,
      upload: true,
    );
    return json['token'] as String?;
  }

  /// A one-time id for the next selfie (three minutes, used once). Null
  /// when the server did not give one.
  Future<String?> startFaceChallenge() async {
    final json = await _face(_jsonRequest('POST', '/face/challenge'));
    final id = json['id'];
    return id is String && id.isNotEmpty ? id : null;
  }

  /// A selfie with its burst, or a finished Face Liveness session, checked
  /// by the server, which re-reads the burst's crops itself.
  Future<FaceCheckResult> verifyFace({
    FaceBurst? burst,
    String? challengeId,
    Uint8List? jpeg,
    String? livenessSessionId,
  }) async {
    final request = http.MultipartRequest(
      'POST',
      Uri.parse('$_baseUrl/face/verify'),
    )..headers['Authorization'] = 'Bearer ${session.token}';
    final photo = burst?.photo ?? jpeg;
    if (photo != null) {
      request.files.add(
        http.MultipartFile.fromBytes('photo', photo, filename: 'face.jpg'),
      );
    }
    if (livenessSessionId != null)
      request.fields['livenessSessionId'] = livenessSessionId;
    if (burst != null) _attachBurst(request, burst, challengeId);
    return FaceCheckResult.fromJson(
      await _face(request, limit: verifyLimit, upload: true),
    );
  }

  /// How long a setup's upload (three photos and eight crops, some 150 KB)
  /// and a check's (one photo and eight crops) may take before the phone
  /// gives up: long enough for a connection of a few KB a second.
  static const enrolLimit = Duration(seconds: 120);
  static const verifyLimit = Duration(seconds: 45);

  /// The challenge's id, the burst's face crops as `crop0`…, and the phone's
  /// own readings, which the server logs (the crops are what it judges). At
  /// setup the turned photos add their readings to `challenge`, not their
  /// crops: the server judges the front burst only, and on a slow
  /// connection sixteen more crops were what kept setup from finishing.
  void _attachBurst(
    http.MultipartRequest request,
    FaceBurst burst,
    String? challengeId, {
    List<FaceBurst> more = const [],
  }) {
    if (challengeId != null) request.fields['challengeId'] = challengeId;
    request.fields['challenge'] = [
      burst.report,
      for (final b in more) b.report,
    ].join(' || ');
    if (burst.spoofPhone != null)
      request.fields['spoofPhone'] = burst.spoofPhone!.toStringAsFixed(3);
    if (burst.motionMean != null)
      request.fields['motionMean'] = burst.motionMean!.toStringAsFixed(2);
    if (burst.motionRigid != null)
      request.fields['motionRigid'] = burst.motionRigid!.toStringAsFixed(2);
    for (var i = 0; i < burst.crops.length && i < 8; i++) {
      request.files.add(
        http.MultipartFile.fromBytes(
          'crop$i',
          burst.crops[i],
          filename: 'crop$i.jpg',
        ),
      );
    }
  }

  Future<FaceLivenessSession> startFaceLiveness() async =>
      FaceLivenessSession.fromJson(
        await _face(_jsonRequest('POST', '/face/liveness-session')),
      );

  /// Today's punch to the manager, once the face check has failed enough.
  Future<void> requestFaceFallback({
    String type = 'in',
    PunchReading? reading,
  }) async {
    await _face(
      _jsonRequest(
        'POST',
        '/face/fallback',
        body: {'type': type, ...?reading?.toJson()},
      ),
    );
  }

  http.Request _jsonRequest(
    String method,
    String path, {
    Map<String, dynamic>? body,
  }) {
    final request = http.Request(method, Uri.parse('$_baseUrl$path'))
      ..headers.addAll({
        'Authorization': 'Bearer ${session.token}',
        'Content-Type': 'application/json',
      });
    if (body != null) request.body = jsonEncode(body);
    return request;
  }

  /// A face call never hangs the punch: past [limit] it gives up. An
  /// [upload] (a setup or a check) that got no answer, past the limit or
  /// with the connection dropped, fails as `slow_connection`: the phone's
  /// connection, not the face service (a 503 from the server is
  /// `unavailable`), and not one of the day's tries. Anything else past the
  /// limit is the face service being unavailable.
  Future<Map<String, dynamic>> _face(
    http.BaseRequest request, {
    Duration limit = const Duration(seconds: 30),
    bool upload = false,
  }) async {
    try {
      return await _send(request).timeout(limit);
    } on TimeoutException {
      throw upload ? slowConnection : _faceUnavailable;
    } on ManagerApiException catch (error) {
      if (upload && error.offline) {
        throw slowConnection;
      }
      rethrow;
    } catch (error) {
      if (upload) throw slowConnection;
      rethrow;
    }
  }

  static const _faceUnavailable = ManagerApiException(
    "Face check isn't available right now. Try again in a minute.",
    details: {
      'face': {'reason': 'unavailable'},
    },
  );

  /// A face upload that got no answer from the server.
  static const slowConnection = ManagerApiException(
    'Your connection is slow. Try again on Wi-Fi or a stronger signal.',
    details: {
      'face': {'reason': 'slow_connection'},
    },
  );

  Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
  }) async {
    final replies = _replay;
    if (method == 'GET' && replies != null) {
      final hit = replies[path];
      if (hit != null) return hit;
      throw ManagerApiException('Not in the device copy: $path');
    }
    final request = http.Request(method, Uri.parse('$_baseUrl$path'))
      ..headers.addAll({
        'Authorization': 'Bearer ${session.token}',
        'Content-Type': 'application/json',
      });
    if (body != null) request.body = jsonEncode(body);

    final json = await _send(request, label: '$method $path');
    if (method == 'GET') _recording?[path] = json;
    return json;
  }

  Future<Map<String, dynamic>> _send(
    http.BaseRequest request, {
    String? label,
  }) async {
    final http.Response response;
    try {
      final streamed = await _client.send(request);
      response = await http.Response.fromStream(streamed);
    } catch (error) {
      // A request that never reached a server: the phone is offline, as far
      // as this app can tell, until one gets through.
      NetworkStatus.reportFailure(error, probe: Uri.parse('$_baseUrl/health'));
      if (NetworkStatus.isNetworkError(error)) {
        throw const ManagerApiException(
          'No internet connection',
          offline: true,
        );
      }
      rethrow;
    }
    NetworkStatus.reportSuccess();
    final json = response.body.isEmpty
        ? <String, dynamic>{}
        : jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final message = json['message'] as String? ?? 'Request failed';
      throw ManagerApiException(
        label == null ? message : '$label: $message',
        statusCode: response.statusCode,
        details: json['details'] as Map<String, dynamic>?,
      );
    }
    return json;
  }
}

List<LeaveRequest> _parseLeaves(Map<String, dynamic> json) {
  final values = json['leaves'] as List<dynamic>? ?? const [];
  return values
      .map((value) => LeaveRequest.fromJson(value as Map<String, dynamic>))
      .toList();
}

List<OvertimeRequest> _parseOvertime(Map<String, dynamic> json) {
  final values = json['overtime'] as List<dynamic>? ?? const [];
  return values
      .map((value) => OvertimeRequest.fromJson(value as Map<String, dynamic>))
      .toList();
}

/// The key the API takes. Callers pass the template's key already
/// (`ShiftPolicy.leaveKeyFor`); a display name from an older caller is mapped
/// to one of the original tokens.
String _leaveTypeToken(String label) {
  if (RegExp(r'^[a-z][a-z0-9_]*$').hasMatch(label)) return label;
  final lower = label.trim().toLowerCase();
  // Comp-off first: it is the one label that is not a single leading word.
  if (lower.startsWith('comp')) return 'comp_off';
  for (final token in const ['sick', 'casual', 'earned']) {
    if (lower.startsWith(token)) return token;
  }
  return lower;
}

String _dateOnly(DateTime value) {
  final date = DateTime(value.year, value.month, value.day);
  return '${date.year.toString().padLeft(4, '0')}-${date.month.toString().padLeft(2, '0')}-${date.day.toString().padLeft(2, '0')}';
}

class ManagerApiException implements Exception {
  const ManagerApiException(
    this.message, {
    this.statusCode,
    this.details,
    this.offline = false,
  });
  final String message;

  /// The request never reached a server. The banner says so; screens need
  /// not repeat it.
  final bool offline;

  /// The HTTP status, where the caller needs to tell one refusal from another
  /// — a punch outside the office reads differently from one with no fix.
  final int? statusCode;

  /// Anything the server sent alongside the message. A refused punch carries
  /// the office it was measured against and how far away the reading was.
  final Map<String, dynamic>? details;

  @override
  String toString() => message;
}

const List<AwardNomination> _awardDefinitions = <AwardNomination>[
  AwardNomination(
    key: 'artist',
    title: 'Best Artist',
    subtitle: 'Standout craft this month',
    icon: 'palette',
  ),
  AwardNomination(
    key: 'mentor',
    title: 'Best Mentor',
    subtitle: 'Lifted others up',
    icon: 'school',
  ),
  AwardNomination(
    key: 'culture',
    title: 'Culture Champion',
    subtitle: 'Lived the team values',
    icon: 'heart',
  ),
  AwardNomination(
    key: 'rising',
    title: 'Rising Star',
    subtitle: 'Fastest growth',
    icon: 'star',
  ),
];
