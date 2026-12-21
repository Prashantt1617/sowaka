import 'dart:async';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../support/support_launcher.dart';

import 'package:printing/printing.dart';
import 'package:url_launcher/url_launcher.dart' show LaunchMode, launchUrl;

import '../data/payslip_pdf.dart';

import 'package:flutter_svg/flutter_svg.dart';

import '../../attendance/data/punch_day.dart';
import '../../attendance/presentation/punch_screen.dart';
import '../../attendance/presentation/punch_out_gate.dart';
import '../../attendance/presentation/slide_to_punch.dart';
import '../../manager/bloc/manager_bloc.dart';
import '../../manager/data/manager_models.dart';
import '../../requests/presentation/request_summary.dart';
import '../../manager_shell/presentation/app_home_header.dart';
import '../../manager_shell/presentation/app_bottom_nav.dart';
import '../../lifecycle/offboarding/offboarding.dart'
    show OffboardingChrome, OffboardingPage, OffboardingStore, shortDay;
import '../../payroll/data/payroll_api_service.dart';
import '../../payroll/data/payroll_models.dart';
import '../../payroll/presentation/payroll_lock.dart';
import '../../placements/data/placements_api_service.dart';
import '../../placements/data/placements_models.dart';
import '../../policies/data/policies_api_service.dart';
import '../../policies/data/policies_models.dart';
import '../../policies/presentation/policies_ack_screen.dart';
import '../../policies/presentation/policy_body_view.dart';
import '../../shared/app_toast.dart';
import '../../shared/attachment_picker.dart';
import '../../shared/image_source_sheet.dart' show ImageSourceChoice;
import '../../shared/photo_viewer.dart' show showPhotoViewer;
import '../../support/presentation/support_desk_screen.dart';
import '../../lifecycle/onboarding/data/confirmation_api.dart'
    show ConfirmationKind;
import '../../lifecycle/onboarding/onboarding_launcher.dart';
import '../../app_tour/app_tour_anchor.dart';
import '../../face_id/face_check_screen.dart' show FaceCheckOutcome;

part 'bill_weeks.dart';
part 'placements_screen.dart';
part 'payroll_screen.dart';
part 'payroll_split.dart';
part 'payroll_proofs.dart';
part 'payroll_fbp.dart';
part 'payroll_epf.dart';
part 'payroll_earnings.dart';
part 'payroll_downloads.dart';
part 'payroll_tax.dart';
part 'payroll_home_v2.dart';
part 'payroll_salary.dart';
part 'payroll_payslips_v2.dart';
part 'payroll_missed_punches.dart';
part '../../placements/presentation/placements_style.dart';
part '../../placements/presentation/candidate_pages.dart';
part '../../placements/presentation/client_pages.dart';
part '../../placements/presentation/placement_form_page.dart';

class QuickActionsController extends ChangeNotifier {
  _QuickActionsScreenState? _state;

  bool get canGoBack => _state != null && _state!._page != _QuickPage.home;

  void handleBack() => _state?._back();

  /// Opens the leave list, for a surface outside this tab that offers leave as
  /// the alternative to punching in — someone who is not coming in at all.
  void openLeave() => _state?._open(_QuickPage.leave);

  /// The person's own overtime requests, for a notification about one.
  void openOvertime() => _state?._open(_QuickPage.overtime);

  /// The attendance calendar, for a notification about a punch or a
  /// correction of their own.
  void openCalendar() => _state?._open(_QuickPage.calendar);

  /// Payroll, for "Save your documents" (payslips and Form 16) elsewhere.
  void openPayroll() => _state?._open(_QuickPage.payroll);

  /// Action › Off-boarding (R3), for a push about it; [section] `handover`
  /// or `exit_interview` opens that screen over it.
  void openOffboarding({String? section}) =>
      _state?._openOffboarding(section: section);

  void _attach(_QuickActionsScreenState state) {
    _state = state;
    // A fresh tab starts on its home, so what Back may do has changed; told
    // after the frame, since this runs from the new screen's initState.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (identical(_state, state)) notifyListeners();
    });
  }

  void _detach(_QuickActionsScreenState state) {
    if (identical(_state, state)) _state = null;
  }

  void _navigationChanged() => notifyListeners();
}

enum _QuickPage {
  home,

  /// Payroll, with its own pages inside it ([PayrollScreen]).
  payroll,
  leave,
  applyLeave,
  overtime,
  applyOvertime,
  reimbursements,
  applyReimbursement,
  policies,
  policy,

  /// Placements, with its own pages inside it ([PlacementsScreen]).
  placements,
  calendar,
  wizard,
  success,
  submitted,
}

enum _QuickFlow { leave, overtime, reimbursement }

enum AttendanceFilter {
  missedPunch,
  present,
  late,
  halfDay,
  leave,

  /// Leave without pay: a heading of its own, never under Leave.
  leaveWithoutPay,
  holiday,
}

enum AttendanceKind {
  present,
  attention,
  weekoff,
  halfDay,
  leaveApproved,

  /// An approved day of a leave-without-pay type: off, and unpaid — its own
  /// day, neither leave nor absent.
  leaveWithoutPay,
  leavePending,
  holiday,
  future,
  regularizationPending,
}

class AttendanceDayView {
  const AttendanceDayView({
    required this.date,
    required this.kind,
    required this.title,
    required this.cellLabel,
    this.record,
    this.regularization,
    this.leave,
    this.holiday,
    this.late = false,
    this.earlyOut = false,
    this.needsCorrection = false,
    this.correctionPending = false,
    this.beforeJoining = false,
  });

  final DateTime date;
  final AttendanceKind kind;
  final String title;
  final String cellLabel;
  final AttendanceRecord? record;
  final AttendanceRegularization? regularization;
  final LeaveRequest? leave;
  final CompanyHoliday? holiday;

  /// Arrived after the shift start plus its grace, per the org's shift policy.
  final bool late;

  /// Left before the shift end less its grace.
  final bool earlyOut;

  /// HR allows a correction against this day and nobody has raised one yet.
  /// Drawn red whatever the day is marked as: a half day with a punch missing
  /// still needs someone to act on it, so it cannot look settled.
  final bool needsCorrection;

  /// A correction is with the manager. The day keeps whatever it already was —
  /// only the dashed border and the notice say a decision is outstanding.
  final bool correctionPending;

  /// Nobody has settled this day yet: either a correction is still open on it,
  /// or one has been raised and is waiting on a manager. Drawn red throughout,
  /// because asking is not the same as being answered — the day only stops
  /// being red once the correction is approved.
  bool get unresolved => needsCorrection || correctionPending;

  /// A day before this person joined: drawn blank like a day to come, but
  /// not theirs to record, correct or take leave on.
  final bool beforeJoining;

  AttendanceDayView copyWith({
    bool? needsCorrection,
    bool? correctionPending,
    AttendanceRegularization? regularization,
  }) => AttendanceDayView(
    date: date,
    kind: kind,
    title: title,
    cellLabel: cellLabel,
    record: record,
    regularization: regularization ?? this.regularization,
    leave: leave,
    holiday: holiday,
    late: late,
    earlyOut: earlyOut,
    needsCorrection: needsCorrection ?? this.needsCorrection,
    correctionPending: correctionPending ?? this.correctionPending,
    beforeJoining: beforeJoining,
  );
}

List<AttendanceDayView> buildAttendanceDays({
  required DateTime month,
  required List<AttendanceRecord> records,
  required List<AttendanceRegularization> regularizations,
  required List<LeaveRequest> leaves,
  required List<CompanyHoliday> holidays,
  required List<OvertimeRequest> overtime,
  required ShiftPolicy shift,

  /// The server's settled status per day, by YYYY-MM-DD. Where it has one,
  /// that is what the day is — see [_settledByServer].
  Map<String, ServerDayStatus> serverDays = const {},

  /// The day this person joined. The days before it are empty, not absent.
  DateTime? joinedOn,
}) {
  final recordsByDate = {
    for (final record in records)
      _QuickActionsScreenState._dateKey(record.workDate): record,
  };
  final requestsByDate = {
    for (final request in regularizations)
      _QuickActionsScreenState._dateKey(request.workDate): request,
  };
  final now = DateTime.now();
  final count = DateTime(month.year, month.month + 1, 0).day;
  return List.generate(count, (index) {
    final date = DateTime(month.year, month.month, index + 1);
    final key = _QuickActionsScreenState._dateKey(date);
    final record = recordsByDate[key];
    final regularization = requestsByDate[key];
    LeaveRequest? leave;
    for (final item in leaves) {
      if (!date.isBefore(_dateOnly(item.start)) &&
          !date.isAfter(_dateOnly(item.end))) {
        leave = item;
        break;
      }
    }
    CompanyHoliday? holiday;
    for (final item in holidays) {
      if (_sameDay(item.date, date)) {
        holiday = item;
        break;
      }
    }
    OvertimeRequest? overtimeItem;
    for (final item in overtime) {
      if (_sameDay(item.workDate, date)) {
        overtimeItem = item;
        break;
      }
    }
    final future = date.isAfter(_dateOnly(now));
    final weekoff = shift.isWeekOff(date);
    // What counts as a recorded day is the employee's own policy: one punch
    // makes the day on a single-punch shift, and there is nothing to measure.
    final complete = shift.dayIsComplete(
      punchIn: record?.punchIn,
      punchOut: record?.punchOut,
    );
    final duration = complete && record?.punchOut != null
        ? record!.punchOut!.difference(record.punchIn!)
        : null;
    final approvedRegularization =
        regularization?.status.toLowerCase() == 'approved';
    final pendingRegularization =
        regularization != null &&
        regularization.status.toLowerCase() == 'pending';
    final leaveStatus = leave?.decision;
    final overtimeSuffix = overtimeItem == null
        ? ''
        : ' · ${overtimeItem.decision == LeaveDecision.approved ? 'OT · Approved' : 'OT'}';

    // The day on its own terms. A request awaiting a decision does not
    // change any of this — see below.
    AttendanceDayView natural() {
      if (joinedOn != null && date.isBefore(_dateOnly(joinedOn))) {
        return AttendanceDayView(
          date: date,
          kind: AttendanceKind.future,
          title: 'Before joining',
          cellLabel: '',
          beforeJoining: true,
        );
      }
      if (holiday != null) {
        return AttendanceDayView(
          date: date,
          kind: AttendanceKind.holiday,
          title: holiday.name,
          cellLabel: 'Holiday',
          holiday: holiday,
          leave: leave,
          record: record,
        );
      }
      // A declined or cancelled leave left no mark on the day.
      if (leave != null &&
          leaveStatus != LeaveDecision.declined &&
          leaveStatus != LeaveDecision.cancelled) {
        final approved = leaveStatus == LeaveDecision.approved;
        if (approved && shift.isUnpaidLeave(leave.typeKey)) {
          return AttendanceDayView(
            date: date,
            kind: AttendanceKind.leaveWithoutPay,
            title: leave.halfDay
                ? 'Leave without pay · Half day'
                : 'Leave without pay',
            cellLabel: 'LWP',
            leave: leave,
            record: record,
          );
        }
        return AttendanceDayView(
          date: date,
          kind: approved
              ? AttendanceKind.leaveApproved
              : AttendanceKind.leavePending,
          title: 'Leave · ${approved ? 'Approved' : 'Pending'}',
          cellLabel: approved ? 'Approved' : 'Pending',
          leave: leave,
          record: record,
        );
      }
      if (approvedRegularization) {
        // The device record may not reflect the correction yet, so fall back
        // to the approved request's own requested times for display.
        final dayType = record?.dayType.isNotEmpty == true
            ? record!.dayType
            : regularization?.requestedDayType ?? '';
        // The hours the day type implies, for a day the server approved without
        // writing them — an approval taken on a build that predates day types
        // leaves the record blank, and the calendar then shows two dashes
        // against a day the manager has just confirmed was worked.
        final (plannedIn, plannedOut) = shift.punchWindowFor(dayType, date);
        final displayRecord = AttendanceRecord(
          workDate: date,
          punchIn:
              record?.punchIn ?? regularization?.requestedPunchIn ?? plannedIn,
          punchOut:
              record?.punchOut ??
              regularization?.requestedPunchOut ??
              plannedOut,
          dayType: dayType,
        );
        final punchIn = displayRecord.punchIn;
        final punchOut = displayRecord.punchOut;
        // A day corrected to leave is a leave day, and carries no punches by
        // design — calling it "Present" with two dashes was the calendar
        // reading a missing punch as a missing record.
        if (dayType == 'leave') {
          return AttendanceDayView(
            date: date,
            kind: AttendanceKind.leaveApproved,
            title: 'Leave (regularised)',
            cellLabel: 'Leave',
            record: displayRecord,
            regularization: regularization,
          );
        }
        return AttendanceDayView(
          date: date,
          kind: AttendanceKind.present,
          title: displayRecord.dayTypeLabel.isEmpty
              ? 'Present (regularised)'
              : '${displayRecord.dayTypeLabel} (regularised)',
          cellLabel: '',
          record: displayRecord,
          regularization: regularization,
          late: punchIn != null && shift.isLate(punchIn),
          earlyOut: punchOut != null && shift.isEarlyOut(punchOut),
        );
      }
      if (complete) {
        // Three bands, all from the shift HR configured: a full day, a half day,
        // and below that a day short enough to need a correction. With a single
        // punch there are no hours to band, so the punch alone makes the day.
        // The mark is the server's: the same four switchable rules, so this
        // calendar and the HR dashboard can never read one day two ways.
        final mark = shift.dayMark(record!.punchIn, record.punchOut, duration);
        final halfDay = mark == DayMark.halfDay;
        final short = mark == DayMark.absent;
        final late = shift.isLate(record!.punchIn!);
        final earlyOut =
            record.punchOut != null && shift.isEarlyOut(record.punchOut!);
        final flags = [if (late) 'Late', if (earlyOut) 'Early out'].join(' · ');
        final label = short
            ? 'Short day'
            : halfDay
            ? 'Half day'
            : 'Present';
        // Nothing to report the length of when only one punch is taken.
        final durationSuffix = duration == null
            ? ''
            : ' · ${_QuickActionsScreenState._duration(duration)}';
        return AttendanceDayView(
          date: date,
          kind: short
              ? AttendanceKind.attention
              : halfDay
              ? AttendanceKind.halfDay
              : AttendanceKind.present,
          title:
              '$label$durationSuffix'
              '${flags.isEmpty ? '' : ' · $flags'}$overtimeSuffix',
          cellLabel: short
              ? 'Short'
              : halfDay
              ? 'Half day'
              : (late ? 'Late' : (overtimeItem == null ? '' : 'OT')),
          record: record,
          late: late,
          earlyOut: earlyOut,
        );
      }
      // Nobody punches on an auto-punch policy, so a working day with no
      // record is a day present — not a day with something missing.
      if (shift.markedPresentAutomatically &&
          !future &&
          !weekoff &&
          holiday == null) {
        return AttendanceDayView(
          date: date,
          kind: AttendanceKind.present,
          title: 'Present',
          cellLabel: '',
          record: record,
        );
      }
      if (record != null || (!future && !weekoff)) {
        final missing = shift.singlePunchDay
            ? 'no punch recorded'
            : record?.punchIn == null
            ? 'missing punch-in'
            : 'missing punch-out';
        // How an incomplete day is recorded is HR's call, not the calendar's —
        // set under Shifts › Attendance correction. The missing punch is left
        // as a dash rather than filled in with a guess: the day is marked, no
        // time is invented for it.
        //
        // Only the month being worked is marked this way. Older months have
        // been through payroll, so re-grading them underneath a settled figure
        // would change history; those keep flagging for attention instead.
        final mark = shift.markFor(
          punchIn: record?.punchIn,
          punchOut: record?.punchOut,
        );
        // Whether HR lets this case be corrected at all, from Shifts ›
        // Attendance correction. A day that can still be corrected is drawn red
        // even when the mark above says half day.
        final correctable = shift.correction.allows(
          shift.triggerFor(
            punchIn: record?.punchIn,
            punchOut: record?.punchOut,
          ),
        );
        final activeMonth = date.year == now.year && date.month == now.month;
        if (activeMonth && (mark == 'Half Day' || mark == 'Present')) {
          final halfDay = mark == 'Half Day';
          return AttendanceDayView(
            date: date,
            kind: halfDay ? AttendanceKind.halfDay : AttendanceKind.present,
            title: '${halfDay ? 'Half day' : 'Present'} · $missing',
            cellLabel: halfDay ? 'Half day' : '',
            record: record,
            regularization: regularization,
            needsCorrection: correctable,
          );
        }
        return AttendanceDayView(
          date: date,
          kind: AttendanceKind.attention,
          title: activeMonth && mark == 'Absent'
              ? 'Absent · $missing'
              : 'Missed Punched · $missing',
          cellLabel: activeMonth && mark == 'Absent' ? 'Absent' : 'Missed',
          record: record,
          regularization: regularization,
          needsCorrection: correctable,
        );
      }
      if (weekoff) {
        return AttendanceDayView(
          date: date,
          kind: AttendanceKind.weekoff,
          title: 'Weekly off',
          cellLabel: 'Week off',
        );
      }
      return AttendanceDayView(
        date: date,
        kind: AttendanceKind.future,
        title: future ? 'Working day' : 'No record',
        cellLabel: '',
      );
    }

    final view = _settledByServer(natural(), serverDays[key]);
    // A correction raised but not yet decided leaves the day exactly as it
    // was. Repainting it the moment someone asks would show a half day as
    // settled on the strength of a request the manager has not looked at.
    // The dashed border says a decision is outstanding; the state follows
    // the decision, not the ask.
    if (pendingRegularization) {
      return view.copyWith(
        correctionPending: true,
        needsCorrection: false,
        regularization: regularization,
      );
    }
    return view;
  });
}

/// The day as the server settled it, keeping the app's own reading wherever
/// the two agree.
///
/// The server is the source of truth: it grades every day the same way for
/// payroll and the HR dashboard, and HR's marks come through it. The app still
/// grades on its own — for today, which is not settled until it is over, when
/// offline, and against a server that predates this — so its richer reading
/// (hours, late, early out, the correction prompt) is kept when it reaches the
/// same verdict, and replaced when it does not.
AttendanceDayView _settledByServer(
  AttendanceDayView local,
  ServerDayStatus? server,
) {
  if (server == null || !server.isFinal) return local;
  final (kind, cell, title) = switch (server.status) {
    'present' => (AttendanceKind.present, '', 'Present'),
    'half_day' => (AttendanceKind.halfDay, 'Half day', 'Half day'),
    'absent' => (AttendanceKind.attention, 'Absent', 'Absent'),
    'on_leave' => (AttendanceKind.leaveApproved, 'Leave', 'Leave'),
    // The server's reason already says it, half day and all.
    'unpaid_leave' => (
      AttendanceKind.leaveWithoutPay,
      'LWP',
      server.reason ?? 'Leave without pay',
    ),
    'week_off' => (AttendanceKind.weekoff, 'Week off', 'Weekly off'),
    'holiday' => (AttendanceKind.holiday, 'Holiday', server.label ?? 'Holiday'),
    // Not theirs yet: an empty day, like one still to come.
    'before_joining' => (AttendanceKind.future, '', 'Before joining'),
    'missed_punch' => switch (server.countsAs) {
      'Present' => (AttendanceKind.present, '', 'Present'),
      'Half Day' => (AttendanceKind.halfDay, 'Half day', 'Half day'),
      _ => (AttendanceKind.attention, 'Absent', 'Absent'),
    },
    _ => (local.kind, local.cellLabel, local.title),
  };
  final beforeJoining = server.status == 'before_joining';
  if (server.byHr) {
    // HR's word, whatever the punches said. Nothing left to correct.
    return AttendanceDayView(
      date: local.date,
      kind: kind,
      title: '$title · ${server.reason ?? 'Marked by HR'}',
      cellLabel: cell,
      record: local.record,
      regularization: local.regularization,
      leave: local.leave,
      holiday: local.holiday,
      beforeJoining: beforeJoining,
    );
  }
  // Same verdict: the app's reading says more (hours, late, early out).
  if (kind == local.kind) return local;
  // A day still open to correction stays flagged only while the server also
  // reads it as short of a full day.
  final stillShort =
      kind == AttendanceKind.attention || kind == AttendanceKind.halfDay;
  final reason = server.reason;
  return AttendanceDayView(
    date: local.date,
    kind: kind,
    title: reason == null || reason.isEmpty || reason == title
        ? title
        : '$title · $reason',
    cellLabel: cell,
    record: local.record,
    regularization: local.regularization,
    leave: local.leave,
    holiday: local.holiday,
    late: local.late,
    earlyOut: local.earlyOut,
    needsCorrection: stillShort && local.needsCorrection,
    beforeJoining: beforeJoining,
  );
}

const int _maxLeaveApplyDays = 30;

/// A page of the Actions tab opened on its own, over another screen (a new
/// joiner's onboarding task): the screen starts on it, and Back from it
/// leaves through [QuickActionsScreen.onExit] to where it was opened from.
enum QuickActionsEntry {
  leave,
  overtime,
  calendar,
  payroll,

  /// Payroll opened on Tax (an onboarding task, "Declare your tax and
  /// investments"): the regime, or the declaration on the old regime, over
  /// the Payroll home.
  payrollTax,

  /// The Actions home with Day 1's "Learn to punch in" spotlight on the
  /// Attendance card.
  punchTour,
}

class QuickActionsScreen extends StatefulWidget {
  const QuickActionsScreen({
    super.key,
    required this.bloc,
    required this.dashboard,
    required this.controller,
    required this.profileAction,
    required this.onNotifications,
    required this.onOpenComposer,
    this.policies,
    this.placements,
    this.payroll,
    this.pickPayrollFile,
    this.payrollLock,
    this.onPayrollSetUp,
    this.entry,
    this.onExit,
  });

  /// Opened on its own over another screen: the page it starts on.
  final QuickActionsEntry? entry;

  /// With [entry]: closes the screen (Back from the entry page, the
  /// spotlight's Later), back to where it was opened from.
  final VoidCallback? onExit;

  final ManagerBloc bloc;
  final ManagerDashboard dashboard;
  final QuickActionsController controller;
  final Widget profileAction;
  final VoidCallback onNotifications;
  final VoidCallback onOpenComposer;

  /// Where the company's own policies come from. Supplied by tests; the
  /// screen makes its own otherwise.
  final PoliciesApiService? policies;

  /// Where Placements are read and saved. Supplied by tests; the screen makes
  /// its own otherwise.
  final PlacementsApiService? placements;

  /// Where Payroll is read and saved. Supplied by tests; the screen makes its
  /// own otherwise.
  final PayrollApiService? payroll;

  /// Picks an investment proof. Supplied by tests; the system picker
  /// otherwise.
  final PayrollFilePicker? pickPayrollFile;

  /// The phone's lock Payroll opens behind; tests hand in their own (the app uses the system's).
  final DeviceLock? payrollLock;

  /// Payroll's "Add bank account", "Add PAN", "Link PF account": tests hand
  /// in their own; the app opens a joiner's onboarding forms
  /// ([openJoinerPayrollDetail]), and a ticket for anyone else.
  final PayrollSetUpOpener? onPayrollSetUp;

  @override
  State<QuickActionsScreen> createState() => _QuickActionsScreenState();
}

class _QuickActionsScreenState extends State<QuickActionsScreen> {
  late _QuickPage _page = switch (widget.entry) {
    QuickActionsEntry.leave => _QuickPage.leave,
    QuickActionsEntry.overtime => _QuickPage.overtime,
    QuickActionsEntry.calendar => _QuickPage.calendar,
    QuickActionsEntry.payroll ||
    QuickActionsEntry.payrollTax => _QuickPage.payroll,
    QuickActionsEntry.punchTour || null => _QuickPage.home,
  };

  /// The page Payroll opens on the first time; opened again later (Back to
  /// the Actions home, then Payroll) it is the home.
  late PayrollStartPage _payrollStart =
      widget.entry == QuickActionsEntry.payrollTax
      ? PayrollStartPage.taxDeclaration
      : PayrollStartPage.home;

  /// Opened on one page over another screen ([QuickActionsScreen.entry]):
  /// there is no Actions home under it, so what would go there leaves.
  bool get _leavesInsteadOfHome =>
      widget.onExit != null &&
      widget.entry != null &&
      widget.entry != QuickActionsEntry.punchTour;

  /// What the summary screen is showing, and where closing it returns to.
  RequestSummary? _submittedSummary;

  /// The leave a detail page shows, when it shows one: it offers Cancel
  /// Leave while the leave can still be taken back.
  String? _submittedLeaveId;
  _QuickPage _submittedReturnPage = _QuickPage.home;

  /// Where the leave form goes back to, and where its summary closes to: the
  /// calendar when a day there opened it, the Leave screen otherwise.
  _QuickPage _leaveFormReturnPage = _QuickPage.leave;

  /// False when the summary is being looked at later rather than just sent.
  bool _submittedSuccess = true;
  _QuickFlow _flow = _QuickFlow.leave;
  int _step = 0;
  String? _choice;
  DateTime _from = DateTime.now();
  DateTime _to = DateTime.now();
  DateTime? _leaveFrom;
  DateTime? _leaveTo;
  String? _leaveType;
  String _leaveDuration = 'Full Day';
  bool _leaveHistoryView = false;
  final _leaveReason = TextEditingController();
  String? _leaveAttachmentName;
  Uint8List? _leaveAttachmentBytes;
  bool _dateChosen = false;
  String? _uploadName;
  Uint8List? _uploadBytes;
  final _text = TextEditingController();
  final Map<String, String> _answers = {};
  _Policy? _policy;

  /// The company's own policies, from the server: null until known, empty
  /// when it has none. With none, the Policies page is the built-in one —
  /// [_policiesData], with the texts written from the shift rules — exactly
  /// as it was before policies lived on the server.
  List<PolicyDocument>? _companyPolicies;

  /// The company policy open on the policy page; null when it is a built-in
  /// one ([_policy]).
  PolicyDocument? _companyPolicy;

  /// Where leaving the policy page goes: the list, or the Leave screen whose
  /// link opened it.
  _QuickPage _policyReturnPage = _QuickPage.policies;
  late final PoliciesApiService _policiesApi =
      widget.policies ?? PoliciesApiService(session: widget.bloc.session);
  late final PlacementsApiService _placementsApi =
      widget.placements ?? PlacementsApiService(session: widget.bloc.session);

  /// Placements keeps its own pages; Back asks it first. A fresh key each
  /// time it opens, so one still fading out never shares it.
  var _placementsKey = GlobalKey<_PlacementsScreenState>();

  late final PayrollApiService _payrollApi =
      widget.payroll ?? PayrollApiService(session: widget.bloc.session);

  /// Payroll keeps its own pages too; a fresh key each time, as Placements.
  var _payrollKey = GlobalKey<_PayrollScreenState>();

  DateTime? _policiesFetchedAt;
  bool _policiesFetching = false;
  static const _policiesStale = Duration(minutes: 2);
  bool _submitting = false;

  /// The bloc keeps the month, and reads attendance for it whenever it reads
  /// attendance at all — so the calendar and the days under it cannot drift
  /// apart, whoever asked for the read.
  DateTime get _attendanceMonth => widget.bloc.attendanceMonth;
  AttendanceFilter? _attendanceFilter;
  AttendanceDayView? _selectedCalendarDay;
  bool _overtimeHistoryView = false;
  DateTime? _overtimeDate;

  /// 'Full day' or 'Half day' — the only two durations overtime is claimed as,
  /// matching what HR configured. The hours behind them come from the shift.
  String? _overtimeDuration;

  /// How the overtime is to be compensated (Figma 3205:39887): 'pay' through
  /// payroll, or 'comp_off' leave. Null until chosen — it has to be, to apply.
  String? _overtimeCompensation;

  /// The comp-off asked for (Figma 4453:64935): 1 for a full day, 0.5 for a
  /// half. Only meaningful when [_overtimeCompensation] is 'comp_off'.
  double _overtimeCompOffDays = 0;
  final _overtimeNote = TextEditingController();
  bool _reimbursementHistoryView = false;
  DateTime? _reimbursementDate;
  String? _reimbursementCategory;
  final _reimbursementAmount = TextEditingController();
  final _reimbursementDescription = TextEditingController();

  /// The receipts picked, in order (several where the company allows it).
  List<PickedAttachment> _reimbursementReceipts = const [];

  /// The project as typed (features.claimProjects); Suwi groups it on the server.
  final _reimbursementProject = TextEditingController();

  /// What the server read on each bill picked (features.billAutofill), by file.
  final Map<PickedAttachment, ClaimBillRead> _billReads = Map.identity();

  /// The bills being read right now.
  final Set<PickedAttachment> _billsReading = Set.identity();

  /// Each bill's own row (features.billAutofill): its date, shop and amount,
  /// read from the bill and the person's to change.
  final Map<PickedAttachment, _BillRow> _billRows = Map.identity();

  /// The values the bills last put in the form. A field still holding that
  /// value (or empty) keeps following the bills; one the person changed is
  /// theirs and is never written over.
  ({String? category, String amount, DateTime? date, String description})
  _billFilled = _noBillFill;
  static const _noBillFill = (
    category: null,
    amount: '',
    date: null,
    description: '',
  );

  @override
  void initState() {
    super.initState();
    widget.controller._attach(this);
    _companyPolicies = companyPoliciesFor(widget.bloc.session.user.id);
    // The Apply button is disabled until the form is complete, so typing has
    // to rebuild the header.
    _reimbursementAmount.addListener(_onReimbursementFieldChanged);
    _reimbursementDescription.addListener(_onReimbursementFieldChanged);
    _leaveReason.addListener(_onLeaveFieldChanged);
    _offboarding.addListener(_onOffboardingChanged);
    unawaited(_offboarding.revalidate());
    LifecycleMeStore.instance.addListener(_onLifecycleChanged);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _loadJoinerPolicies();
    });
    FirstPunchTour.requested.addListener(_onPunchTourRequested);
    if (FirstPunchTour.requested.value) {
      WidgetsBinding.instance.addPostFrameCallback(
        (_) => _onPunchTourRequested(),
      );
    }
  }

  /// The Onboarding tile comes and goes with what `/lifecycle/me` says; a
  /// joiner's Policies tile counts what is still to acknowledge.
  void _onLifecycleChanged() {
    if (!mounted) return;
    setState(() {});
    _loadJoinerPolicies();
  }

  void _loadJoinerPolicies() {
    if (LifecycleMeStore.instance.value.showsOnboarding)
      unawaited(_loadPolicies());
  }

  /// Day 1's "Learn to punch in" (the New joiner artifact): the Attendance
  /// card spotlit until Later, Try it now, a tap on the dim, or a punch.
  late bool _punchTour = widget.entry == QuickActionsEntry.punchTour;
  final _attendanceCardKey = GlobalKey();

  void _onPunchTourRequested() {
    if (!mounted || !FirstPunchTour.requested.value) return;
    FirstPunchTour.requested.value = false;
    setState(() => _punchTour = true);
  }

  /// The Off-boarding tile and page (R3), while someone is on notice.
  late final OffboardingStore _offboarding = OffboardingStore.of(
    widget.bloc.session,
  );

  void _onOffboardingChanged() {
    if (mounted) setState(() {});
  }

  /// R3, with the shell's header and tabs; "Save your documents" comes back
  /// here and opens Payroll, where the payslips and Form 16 are.
  void _openOffboarding({String? section}) {
    unawaited(
      Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (_) => OffboardingPage(
            store: _offboarding,
            openSection: section,
            chrome: OffboardingChrome(
              header: AppHomeHeader(
                profileAction: widget.profileAction,
                onNotifications: widget.onNotifications,
              ),
              bottomNav: AppBottomNav(
                tabs: visibleTabs(widget.bloc.session.user.enabledTabs),
                selected: widget.bloc.state.tab,
                onSelect: (tab) {
                  Navigator.of(context).popUntil((route) => route.isFirst);
                  widget.bloc.add(ChangeManagerTab(tab, fresh: true));
                },
              ),
              onOpenDocuments: () {
                Navigator.of(context).popUntil((route) => route.isFirst);
                _open(_QuickPage.payroll);
              },
            ),
          ),
        ),
      ),
    );
  }

  void _onLeaveFieldChanged() {
    if (_page == _QuickPage.applyLeave) setState(() {});
  }

  @override
  void dispose() {
    _offboarding.removeListener(_onOffboardingChanged);
    LifecycleMeStore.instance.removeListener(_onLifecycleChanged);
    FirstPunchTour.requested.removeListener(_onPunchTourRequested);
    widget.controller._detach(this);
    _text.dispose();
    _leaveReason.dispose();
    _overtimeNote.dispose();
    _reimbursementAmount.removeListener(_onReimbursementFieldChanged);
    _reimbursementDescription.removeListener(_onReimbursementFieldChanged);
    _leaveReason.removeListener(_onLeaveFieldChanged);
    _reimbursementAmount.dispose();
    _reimbursementDescription.dispose();
    _reimbursementProject.dispose();
    for (final row in _billRows.values) {
      row.dispose();
    }
    super.dispose();
  }

  void _onReimbursementFieldChanged() {
    if (_page == _QuickPage.applyReimbursement) setState(() {});
  }

  /// The types this org offers, from the dashboard payload.
  List<ReimbursementType> get _reimbursementTypes =>
      widget.dashboard.reimbursementTypes;

  /// A project field and several receipts, where the company has them.
  ClaimFormSettings get _claimForm => widget.dashboard.claimForm;

  /// The chosen type, or null before one is picked.
  ReimbursementType? get _pickedReimbursementType {
    for (final type in _reimbursementTypes) {
      if (type.name == _reimbursementCategory) return type;
    }
    return null;
  }

  /// Set when the amount is over the chosen type's cap — the server refuses
  /// this too, so catching it here saves a round trip and a rejected claim.
  String? get _reimbursementCapError {
    final type = _pickedReimbursementType;
    final amount = double.tryParse(_reimbursementAmount.text.trim());
    if (type == null || amount == null || amount <= 0) return null;
    if (type.allows(amount)) return null;
    return '${type.name} claims are capped at ₹${formatDays(type.maxLimit)}.';
  }

  /// Every field on the reimbursement form is required, and the amount has to
  /// sit under the cap on the type that was chosen.
  bool get _reimbursementComplete {
    final amount = double.tryParse(_reimbursementAmount.text.trim());
    return _reimbursementCategory != null &&
        _reimbursementDate != null &&
        amount != null &&
        amount > 0 &&
        _reimbursementCapError == null &&
        _reimbursementDescription.text.trim().isNotEmpty &&
        _reimbursementReceipts.isNotEmpty &&
        _billRowsComplete;
  }

  /// Actions › Policies (new-joiner canvas, "Policies · from Actions"): the
  /// company's own policies open the Policies screen with Acknowledge,
  /// Acknowledged or Updated on each, the same one onboarding's task opens. A
  /// company with none keeps the built-in page.
  Future<void> _openPoliciesScreen() async {
    var list = _companyPolicies;
    list ??= await _policiesApi.policiesFromCache().catchError((_) => null);
    var fresh = false;
    if (list == null) {
      try {
        list = await _policiesApi.policies();
        fresh = true;
        _policiesFetchedAt = DateTime.now();
      } catch (_) {
        // Offline with nothing kept: the built-in page, as before.
      }
    }
    if (!mounted) return;
    if (list != null) setState(() => _companyPolicies = list);
    if (list == null || list.isEmpty) {
      _openPage(_QuickPage.policies, refresh: !fresh);
      return;
    }
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) => PoliciesAckScreen(
          source: HttpPoliciesSource(_policiesApi),
          // The app's header and tabs around it, as the canvas draws it (Actions lit).
          shell: currentOnboardingShell(),
          // The company took all of its policies away meanwhile: the built-in page.
          onEmpty: () {
            if (!mounted) return;
            setState(() => _companyPolicies = const []);
            _openPage(_QuickPage.policies, refresh: false);
          },
        ),
      ),
    );
    if (mounted) unawaited(_loadPolicies());
  }

  void _open(_QuickPage page) {
    if (page == _QuickPage.policies) {
      unawaited(_openPoliciesScreen());
      return;
    }
    _openPage(page);
  }

  void _openPage(_QuickPage page, {bool refresh = true}) {
    if (page == _QuickPage.home && _leavesInsteadOfHome) {
      widget.onExit!();
      return;
    }
    if (page == _QuickPage.placements) {
      _placementsKey = GlobalKey<_PlacementsScreenState>();
    }
    if (page == _QuickPage.payroll) {
      _payrollKey = GlobalKey<_PayrollScreenState>();
      _payrollStart = PayrollStartPage.home;
    }
    setState(() => _page = page);
    widget.controller._navigationChanged();
    // Read again whenever the list is opened, so an edit shows the next time
    // anyone looks; the Leave screen only needs to know whether there is a
    // leave policy to link to.
    if (page == _QuickPage.policies) {
      if (refresh) unawaited(_loadPolicies(force: true));
    } else if (page == _QuickPage.leave) {
      unawaited(_loadPolicies());
    }
  }

  /// The company's own policies: the copy kept on the device at once, then
  /// the server's. Whatever fails leaves what was there, and with nothing
  /// there the page stays the built-in one.
  Future<void> _loadPolicies({bool force = false}) async {
    final fetched = _policiesFetchedAt;
    final due =
        !_policiesFetching &&
        (force ||
            fetched == null ||
            DateTime.now().difference(fetched) >= _policiesStale);
    // Until the first answer, with nothing kept either, the list waits
    // rather than showing the built-in policies and swapping them out.
    if (due && mounted) setState(() => _policiesFetching = true);
    try {
      if (_companyPolicies == null) {
        final kept = await _policiesApi.policiesFromCache();
        if (mounted && _companyPolicies == null && kept != null) {
          setState(() => _companyPolicies = kept);
        }
      }
      if (!due) return;
      final policies = await _policiesApi.policies();
      _policiesFetchedAt = DateTime.now();
      if (!mounted) return;
      setState(() {
        _companyPolicies = policies;
        // The page open stays open, in its newest words if it still exists.
        final open = _companyPolicy;
        if (open != null) {
          _companyPolicy =
              policies.where((policy) => policy.key == open.key).firstOrNull ??
              open;
        }
      });
    } catch (_) {
      // Offline, or a server error: keep what is shown — with nothing kept,
      // the built-in policies.
    } finally {
      if (due) {
        _policiesFetching = false;
        if (mounted) setState(() {});
      }
    }
  }

  /// The company's own policy under [key], if it has one.
  PolicyDocument? _companyPolicyFor(String key) =>
      _companyPolicies?.where((policy) => policy.key == key).firstOrNull;

  /// The Leave screen's "leave policy" link: the company's own leave policy
  /// when it has one, and the Policies list otherwise, as it always was.
  void _openLeavePolicy() {
    final leave = _companyPolicyFor('leave');
    if (leave == null) {
      _open(_QuickPage.policies);
      return;
    }
    setState(() {
      _companyPolicy = leave;
      _policy = null;
      _policyReturnPage = _QuickPage.leave;
      _page = _QuickPage.policy;
    });
    widget.controller._navigationChanged();
    unawaited(_loadPolicies(force: true));
  }

  void _back() {
    // Inside Placements, Back is its own until its hub.
    if (_page == _QuickPage.placements &&
        (_placementsKey.currentState?.back() ?? false)) {
      return;
    }
    if (_page == _QuickPage.payroll &&
        (_payrollKey.currentState?.back() ?? false)) {
      return;
    }
    // Out of a calendar paged to another month: the page underneath reads
    // today's punch from the same days, so this month comes back with it.
    final now = DateTime.now();
    if (_page == _QuickPage.calendar &&
        (_attendanceMonth.year != now.year ||
            _attendanceMonth.month != now.month)) {
      unawaited(widget.bloc.add(LoadAttendanceMonth(now)));
    }
    // Opened on its own page over another screen: Back from it goes there.
    final toHome = switch (_page) {
      _QuickPage.policy => _policyReturnPage == _QuickPage.home,
      _QuickPage.submitted => _submittedReturnPage == _QuickPage.home,
      _QuickPage.applyLeave ||
      _QuickPage.applyOvertime ||
      _QuickPage.applyReimbursement ||
      _QuickPage.wizard ||
      _QuickPage.success => false,
      _ => true,
    };
    if (toHome && _leavesInsteadOfHome) {
      widget.onExit!();
      return;
    }
    setState(() {
      if (_page == _QuickPage.policy) {
        _page = _policyReturnPage;
      } else if (_page == _QuickPage.applyLeave) {
        _page = _leaveFormReturnPage;
      } else if (_page == _QuickPage.applyOvertime) {
        _page = _QuickPage.overtime;
      } else if (_page == _QuickPage.applyReimbursement) {
        _page = _QuickPage.reimbursements;
      } else if (_page == _QuickPage.wizard && _step > 0) {
        _step--;
        _restoreStepInput(_stepsForCurrentFlow()[_step]);
      } else if (_page == _QuickPage.submitted) {
        _page = _submittedReturnPage;
        _submittedSummary = null;
      } else if (_page == _QuickPage.wizard || _page == _QuickPage.success) {
        _page = switch (_flow) {
          _QuickFlow.leave => _QuickPage.leave,
          _QuickFlow.overtime => _QuickPage.overtime,
          _QuickFlow.reimbursement => _QuickPage.reimbursements,
        };
      } else {
        _page = _QuickPage.home;
      }
    });
    widget.controller._navigationChanged();
  }

  void _restoreStepInput(_FlowStep step) {
    _choice = step.kind == _StepKind.choice || step.kind == _StepKind.dropdown
        ? _answers[step.label]
        : null;
    _text.text = step.kind == _StepKind.text
        ? (_answers[step.label] ?? '')
        : '';
    _dateChosen = step.kind == _StepKind.date || step.kind == _StepKind.dates;
    if (step.kind == _StepKind.upload) {
      _uploadName = _answers[step.label];
    }
  }

  void _backToEdit() {
    setState(() {
      _step--;
      _restoreStepInput(_stepsForCurrentFlow()[_step]);
    });
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 220),
      child: switch (_page) {
        _QuickPage.home => _homeWithPunchTour(),
        _QuickPage.leave => _leaveHub(),
        _QuickPage.applyLeave => _applyLeaveForm(),
        _QuickPage.overtime => _overtimeHub(),
        _QuickPage.applyOvertime => _applyOvertimeForm(),
        _QuickPage.reimbursements => _reimbursementHub(),
        // Payroll shows salary: it opens only after the phone's own lock (Face ID, fingerprint or passcode).
        _QuickPage.payroll => PayrollLockGate(
          key: const ValueKey('payroll-gate'),
          onClose: _back,
          lock: widget.payrollLock,
          enabled: widget.bloc.session.user.payrollLockEnabled,
          child: PayrollScreen(
            key: _payrollKey,
            api: _payrollApi,
            onClose: _back,
            profileAction: widget.profileAction,
            onNotifications: widget.onNotifications,
            onQuickCreate: _showQuickCreateComingSoon,
            onFixPunchDay: _fixPunchDay,
            onRaiseTicket: _openSupportDesk,
            pickFile: widget.pickPayrollFile,
            startPage: _payrollStart,
            onSetUpItem: widget.onPayrollSetUp ?? openJoinerPayrollDetail,
          ),
        ),
        _QuickPage.applyReimbursement =>
          _claimForm.billAutofill
              ? _billsClaimForm()
              : _applyReimbursementForm(),
        _QuickPage.policies => _policies(),
        _QuickPage.policy => _policyDetail(),
        _QuickPage.placements => PlacementsScreen(
          key: _placementsKey,
          api: _placementsApi,
          onClose: _back,
          profileAction: widget.profileAction,
          onNotifications: widget.onNotifications,
          onQuickCreate: _showQuickCreateComingSoon,
        ),
        _QuickPage.calendar => _calendar(),
        _QuickPage.wizard => _wizard(),
        _QuickPage.success => _success(),
        _QuickPage.submitted => _submittedPage(),
      },
    );
  }

  /// Opens the punch screen, and reloads the day once it closes.
  ///
  /// The punch screen owns the sequence — reading the location, being refused,
  /// offering somewhere to go next — so this only has to bring back whatever it
  /// settled on.
  Future<void> _startPunch(String type) async {
    // From the Day-1 spotlight (its slider or Try it now): "You're in!" after.
    final firstPunch = _punchTour && type == 'in';
    if (_punchTour) setState(() => _punchTour = false);
    final outcome = await Navigator.of(context).push<PunchOutcome>(
      MaterialPageRoute(
        builder: (_) => PunchScreen(
          api: widget.bloc.api,
          type: type,
          onRecorded: (record) => widget.bloc.add(PunchRecorded(record)),
          onRequestWfh: () => _open(_QuickPage.calendar),
          // Today's day is already with the manager: they may still punch, but
          // the screen stops offering a second request for the same day.
          alreadyRequestedToday: _requestedToday(),
          geofenced: widget.dashboard.shift.punchIsGeofenced,
          // The card's own slider has already been dragged.
          startImmediately: true,
        ),
      ),
    );
    if (firstPunch && outcome?.punched == true && mounted) {
      unawaited(widget.bloc.add(LoadAttendanceMonth(DateTime.now())));
      await openYoureIn(
        context,
        at: outcome?.at ?? DateTime.now(),
        faceRegistered:
            widget.bloc.session.user.faceIdEnrolled ||
            FaceCheckOutcome.enrolledThisRun,
      );
      return;
    }
    if (mounted) showPunchToast(context, outcome, type: type);
    if ((outcome?.punched == true || outcome?.requested == true) && mounted) {
      await widget.bloc.add(LoadAttendanceMonth(DateTime.now()));
    }
  }

  /// Whether a correction for today is already with the manager.
  bool _requestedToday() {
    final now = DateTime.now();
    return widget.dashboard.regularizations.any(
      (request) =>
          _sameDay(request.workDate, now) &&
          request.decision == LeaveDecision.pending,
    );
  }

  /// The home, with Day 1's spotlight on the Attendance card when asked for.
  Widget _homeWithPunchTour() => OnbSpotlight(
    key: const ValueKey('quick-home-spotlight'),
    show: _punchTour,
    target: _attendanceCardKey,
    radius: 24,
    onDismiss: () => setState(() => _punchTour = false),
    callout: PunchSpotlightCallout(
      onLater: () {
        setState(() => _punchTour = false);
        // Opened over the onboarding home: Later goes back to it as it was.
        final exit = widget.onExit;
        if (exit != null) {
          exit();
          return;
        }
        unawaited(openOnboardingHome(context));
      },
      onTry: () => unawaited(_startPunch('in')),
    ),
    child: _home(),
  );

  Widget _home() {
    final today = DateTime.now();
    final onboarding = LifecycleMeStore.instance.value;
    // The joiner's Onboarding tile (Final designs, AppActions): the server's
    // line and badge (`/lifecycle/me` onboarding.tile); on Day 1 it is ringed
    // and carries the "Day 1" pill.
    final joinerTile = onboarding.onboarding?.tile;
    final firstDay =
        onboarding.showsOnboarding &&
        (joinerTile?.badge ?? onboarding.onboarding?.dayLabel) == 'Day 1';
    // The day the server files a punch under (punch_day.dart).
    final card = punchCardDay(widget.dashboard.attendance, today);
    final todayRecord = card.record;
    final punchIn = todayRecord?.punchIn;
    final punchOut = todayRecord?.punchOut;
    // How long the shift runs, from the org's shift policy — never a fixed day.
    final standardShift = widget.dashboard.shift.window;
    final expectedOut = punchIn?.add(standardShift);

    final monthStart = DateTime(today.year, today.month, 1);
    final todayOnly = _dateOnly(today);
    final needsCorrection =
        widget.dashboard.attendance.any(
          (record) =>
              !record.workDate.isBefore(monthStart) &&
              record.workDate.isBefore(todayOnly) &&
              record.punchIn != null &&
              record.punchOut == null &&
              !widget.dashboard.shift.isWeekOff(record.workDate) &&
              !widget.dashboard.holidays.any(
                (holiday) => _sameDay(holiday.date, record.workDate),
              ),
        ) ||
        widget.dashboard.regularizations.any(
          (request) => request.decision == LeaveDecision.pending,
        );

    // Days this month already gone by with a punch missing. The banner counts
    // them rather than saying "some", because the number is what tells someone
    // whether this is one forgotten evening or a month that needs sorting out.
    final missedPunches = widget.dashboard.attendance
        .where(
          (record) =>
              !record.workDate.isBefore(monthStart) &&
              record.workDate.isBefore(todayOnly) &&
              (record.punchIn == null || record.punchOut == null) &&
              !widget.dashboard.shift.isWeekOff(record.workDate) &&
              !widget.dashboard.holidays.any(
                (holiday) => _sameDay(holiday.date, record.workDate),
              ),
        )
        .length;

    // Their day is recorded for them, so most of these actions have nothing
    // to act on.
    final autoPresent = widget.dashboard.shift.markedPresentAutomatically;

    // Leave without pay has no days to count: it is not in the total.
    final leaveDaysAvailable = _accruingLeaveLabels
        .where((label) => !_isUnpaidLeave(label))
        .fold<double>(
          0,
          (total, label) => total + _balanceFor(label)!.remaining,
        );

    // A new joiner (onboarding runs until probation ends, where the
    // lifecycle is on): the New joiner artifact's tiles, in its order.
    final joiner = onboarding.showsOnboarding;
    final onboardingTile = _HomeActionCard(
      key: const ValueKey('onboarding-card'),
      icon: Icons.waving_hand_rounded,
      color: const Color(0xFF0571A6),
      tint: const Color(0xFFE8F4FA),
      // Figma "Quick Action-Geotag" (4166:19856): Icon · Colour/waving-hand.
      imageAsset: 'assets/icons/action_card_onboarding_waving_hand.png',
      title: 'Onboarding',
      subtitle:
          joinerTile?.subtitle ??
          (firstDay
              ? 'Today is your first day'
              : onboardingTileSubtitle(onboarding)),
      onTap: () => openOnboardingHome(context),
      highlight: firstDay,
      badge: firstDay ? (joinerTile?.badge ?? 'Day 1') : null,
    );
    // A probation decision waiting on this person (`/lifecycle/me`
    // confirmations): the manager's confirmation review, the head of
    // department's approval. A card each, first, only while it waits; it opens
    // its own screen (there is no other team-side onboarding task in the app).
    final confirmationTiles = [
      for (final pending in onboarding.confirmations)
        _HomeActionCard(
          key: ValueKey('confirmation-card-${pending.journeyId}'),
          icon: pending.kind == ConfirmationKind.review
              ? Icons.rate_review_outlined
              : Icons.verified_user_outlined,
          color: const Color(0xFF0571A6),
          tint: const Color(0xFFE8F4FA),
          title: 'Confirmation',
          subtitle:
              '${pending.kind == ConfirmationKind.review ? 'Review' : 'Approve'} for ${pending.name.trim().split(RegExp(r'\s+')).first}',
          semanticLabel: pending.title,
          onTap: () => openPendingConfirmation(context, pending),
        ),
    ];
    // Someone marked present automatically has no attendance to manage: no
    // leave to balance against days worked, and no overtime to claim beyond
    // hours nobody records. What is left is what they can still act on.
    final leaveTile = autoPresent
        ? null
        : _HomeActionCard(
            icon: Icons.card_giftcard_rounded,
            color: const Color(0xFFBE5A36),
            tint: const Color(0xFFF6E5DB),
            title: 'Leave',
            // No balance, nothing to count down — so the card says what it
            // is for rather than a number that would be wrong for these
            // people.
            subtitle: widget.dashboard.shift.leaveBalanceTracked
                ? '${formatDays(leaveDaysAvailable)} days available'
                : 'Apply & view requests',
            onTap: () => _open(_QuickPage.leave),
            imageAsset: 'assets/icons/team/calendar.png',
          );
    final overtimeTile = autoPresent || !widget.dashboard.overtimeEnabled
        ? null
        : _HomeActionCard(
            icon: Icons.hourglass_bottom_rounded,
            color: const Color(0xFFC98A2E),
            tint: const Color(0xFFF4ECDD),
            title: 'Overtime',
            subtitle: 'Request & view hours',
            onTap: () => _open(_QuickPage.overtime),
            imageAsset: 'assets/icons/overtime_hourglass.png',
          );
    final reimbursementTile = _HomeActionCard(
      icon: Icons.payments_rounded,
      color: const Color(0xFF4F8C89),
      tint: const Color(0xFFDEEBE9),
      title: 'Reimbursement',
      subtitle: 'Track your claims',
      onTap: () => _open(_QuickPage.reimbursements),
      imageAsset: 'assets/icons/action_card_reimbursement_rupee.png',
      imageSize: 28,
    );
    // A recruitment company's clients, candidates and placements: only
    // where the server switched it on.
    final placementsTile = widget.bloc.session.user.placementsEnabled
        ? _HomeActionCard(
            key: const ValueKey('placements-card'),
            icon: Icons.work_rounded,
            color: const Color(0xFF0571A6),
            tint: const Color(0xFFE0F2FE),
            title: 'Placements',
            subtitle: 'Clients & candidates',
            onTap: () => _open(_QuickPage.placements),
            imageAsset: 'assets/icons/placements_briefcase.png',
          )
        : null;
    // Support desk (node 2896:32193): a concern raised to HR and the chat on
    // it. Its pages keep the tabs under them, as Leave and Overtime do.
    final supportTile = _HomeActionCard(
      key: const ValueKey('support-desk-card'),
      icon: Icons.support_agent_rounded,
      color: const Color(0xFF2F7FD9),
      tint: const Color(0xFFE3EEFB),
      title: 'Support Desk',
      subtitle: joiner ? 'Submit concern to HR.' : 'Raise a ticket',
      onTap: _openSupportDesk,
      imageAsset: 'assets/icons/support_headset.png',
    );
    // Payroll: the month's salary, what to fix before it runs, payslips, the
    // flexible split and the tax declaration.
    final payrollTile = _HomeActionCard(
      key: const ValueKey('payroll-card'),
      icon: Icons.account_balance_wallet_rounded,
      color: const Color(0xFF0571A6),
      tint: const Color(0xFFE0F2FE),
      title: 'Payroll',
      subtitle: 'Payslips, salary & tax',
      onTap: () => _open(_QuickPage.payroll),
      imageAsset: 'assets/icons/request_reimbursement_money.png',
    );
    // A joiner's Policies: how many are still to acknowledge, the same
    // count the Policies screen and onboarding's "Acknowledge policies" show
    // (policiesToAcknowledge over the server's list).
    final toAcknowledge = policiesToAcknowledge(_companyPolicies ?? const []);
    final policiesTile = _HomeActionCard(
      key: const ValueKey('policies-card'),
      icon: Icons.edit_note_rounded,
      color: const Color(0xFF8A6AA0),
      tint: const Color(0xFFEEE6F0),
      title: joiner ? 'Policies' : 'View Policies',
      subtitle: joiner && toAcknowledge > 0
          ? '$toAcknowledge to acknowledge'
          : 'Company guidelines',
      onTap: joiner && (_companyPolicies?.isNotEmpty ?? false)
          ? _openPoliciesToAcknowledge
          : () => _open(_QuickPage.policies),
      imageAsset: 'assets/icons/connect_icon_my_post_pencil.png',
    );

    return Column(
      key: const ValueKey('quick-home'),
      children: [
        AppHomeHeader(
          profileAction: widget.profileAction,
          onNotifications: widget.onNotifications,
          onQuickCreate: _showQuickCreateComingSoon,
        ),
        Expanded(
          child: ColoredBox(
            color: const Color(0xFFF7F7F9),
            child: ListView(
              padding: const EdgeInsets.fromLTRB(16, 17, 16, 24),
              children: [
                // The Sowaka tour's punch-in and punch-out stops.
                AppTourAnchor(
                  target: AppTourTarget.punchCard,
                  child: _HomeAttendanceCard(
                    key: _attendanceCardKey,
                    date: card.date,
                    punchIn: punchIn,
                    punchOut: punchOut,
                    expectedOut: expectedOut,
                    shiftLength: standardShift,
                    needsCorrection: needsCorrection,
                    onTap: () => _open(_QuickPage.calendar),
                    onPunch: widget.dashboard.shift.punchesFromApp
                        ? _startPunch
                        : null,
                    autoPresent:
                        widget.dashboard.shift.markedPresentAutomatically,
                    singlePunch: widget.dashboard.shift.singlePunchDay,
                  ),
                ),
                if (missedPunches > 0) ...[
                  const SizedBox(height: 14),
                  _MissedPunchBanner(
                    count: missedPunches,
                    onRegularize: () => _open(_QuickPage.calendar),
                  ),
                ],
                const SizedBox(height: 16),
                const _HomeSectionLabel('Actions'),
                const SizedBox(height: 12),
                // The Sowaka tour's "Your HR speed dial".
                AppTourAnchor(
                  target: AppTourTarget.actionTiles,
                  child: GridView(
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    // Without this the grid inherits MediaQuery.padding, which
                    // on a notched phone injected ~59px above the first row —
                    // the long-standing gap under the "Actions" label that never
                    // reproduced on desktop.
                    padding: EdgeInsets.zero,
                    // Fixed row height rather than an aspect ratio: the tiles hold
                    // a fixed-height icon plus two text lines, so deriving height
                    // from width overflows on narrow windows.
                    gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                      crossAxisCount: 2,
                      mainAxisSpacing: 12,
                      crossAxisSpacing: 12,
                      // The design's row (node 4166:19896): a 40 tile, 10, a 21
                      // title, 2 and a 16 subtitle inside 16 of padding, with
                      // the card stretched to the row.
                      mainAxisExtent: 123.185,
                    ),
                    children: [
                      ...confirmationTiles,
                      // A new joiner, while onboarding runs: the New joiner
                      // artifact's Actions (Onboarding, Policies, Leave,
                      // Overtime, Payroll, Reimbursement, Support Desk).
                      if (joiner) ...[
                        onboardingTile,
                        policiesTile,
                        ?leaveTile,
                        ?overtimeTile,
                        payrollTile,
                        reimbursementTile,
                        supportTile,
                        ?placementsTile,
                      ] else ...[
                        ?leaveTile,
                        ?overtimeTile,
                        reimbursementTile,
                        ?placementsTile,
                        supportTile,
                        payrollTile,
                        policiesTile,
                      ],
                      // Off-boarding (R3): someone serving notice, where the
                      // lifecycle is on. Last, and quiet.
                      if (_offboarding.showsOffboardingPage)
                        _HomeActionCard(
                          key: const ValueKey('offboarding-card'),
                          icon: Icons.door_front_door_outlined,
                          color: const Color(0xFF0571A6),
                          tint: const Color(0xFFEAF3F8),
                          title: 'Off-boarding',
                          subtitle: switch (_offboarding.me.offboarding?.tl) {
                            final tl? => 'Last day ${shortDay(tl)}',
                            null => 'Before you go',
                          },
                          onTap: _openOffboarding,
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  /// A joiner's Policies from Actions (the New joiner artifact's "Policies ·
  /// from Actions"): Acknowledge, Acknowledged or Updated on each; the
  /// tile's count is read again on the way back.
  Future<void> _openPoliciesToAcknowledge() async {
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) => PoliciesAckScreen(
          source: HttpPoliciesSource(_policiesApi),
          shell: currentOnboardingShell(),
        ),
      ),
    );
    if (mounted) await _loadPolicies(force: true);
  }

  /// The Support desk, with the shell's tabs under it; a pick comes back to
  /// the shell first, once anything unsent is let go.
  void _openSupportDesk() {
    unawaited(
      openSupportDesk(
        context,
        session: widget.bloc.session,
        profileAction: widget.profileAction,
        onNotifications: widget.onNotifications,
        tabs: visibleTabs(widget.bloc.session.user.enabledTabs),
        selectedTab: widget.bloc.state.tab,
        onSelectTab: (tab) {
          Navigator.of(context).popUntil((route) => route.isFirst);
          widget.bloc.add(ChangeManagerTab(tab, fresh: true));
        },
      ),
    );
  }

  /// A day of Payroll's Missed punches page: the correction the Attendance
  /// list opens for it, read from that month's attendance. A day that can be
  /// corrected goes straight to the form (the page already shows its
  /// punches); any other day opens its details, which say why not. The
  /// month the calendar was on comes back afterwards.
  Future<void> _fixPunchDay(MissingPunchDay punch) async {
    final date = _dateOnly(punch.date);
    final shown = _attendanceMonth;
    final otherMonth = date.year != shown.year || date.month != shown.month;
    if (otherMonth) {
      try {
        await widget.bloc.add(LoadAttendanceMonth(date));
      } catch (_) {
        if (mounted) {
          showAppToast(context, 'Could not read that month. Try again.');
        }
        return;
      }
    }
    try {
      if (!mounted) return;
      // The bloc has the month's days before this widget is rebuilt with them.
      final days = _attendanceDays(widget.bloc.state.dashboard);
      final day = days.where((day) => _sameDay(day.date, date)).firstOrNull;
      if (day == null) return;
      final correctable =
          _pendingNoticeFor(day) == null &&
          !(day.leave != null && _leaveCancellable(day.leave!)) &&
          _correctionBlockedReason(day) == null;
      if (correctable) {
        await _showRegularization(day);
      } else {
        await _showAttendanceDaySheet(day);
      }
    } finally {
      if (otherMonth && mounted) {
        unawaited(
          widget.bloc.add(LoadAttendanceMonth(shown)).catchError((_) => true),
        );
      }
    }
  }

  Widget _leaveHub() {
    final today = _dateOnly(DateTime.now());
    final requests = [...widget.dashboard.myLeaves]
      ..sort((a, b) => b.start.compareTo(a.start));
    final visible = requests
        .where(
          (item) => _leaveHistoryView
              ? _dateOnly(item.end).isBefore(today)
              : !_dateOnly(item.end).isBefore(today),
        )
        .toList();
    return _HubScaffold(
      key: const ValueKey('leave-hub'),
      title: 'Leave',
      onBack: _back,
      profileAction: widget.profileAction,
      onNotifications: widget.onNotifications,
      onQuickCreate: _showQuickCreateComingSoon,
      trailing: _LeaveHeaderButton(onTap: _openBlankLeaveForm),
      backgroundColor: const Color(0xFFF7F7F9),
      children: [
        // With no balance to count down, what matters is what has been asked
        // for and how it went (node 3464:64477); otherwise the balance strip
        // of node 3464:64024.
        if (!widget.dashboard.shift.leaveBalanceTracked) ...[
          const _HomeSectionLabel('This Year'),
          const SizedBox(height: 12),
          _LeaveYearCards(leaves: widget.dashboard.myLeaves),
        ] else ...[
          const _HomeSectionLabel('Leave Balance'),
          const SizedBox(height: 12),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.only(bottom: 4),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final (index, label) in _accruingLeaveLabels.indexed) ...[
                  if (index > 0) const SizedBox(width: 8),
                  _LeaveBalanceCard(label: label, item: _balanceFor(label)!),
                ],
              ],
            ),
          ),
        ],
        const SizedBox(height: 2),
        RichText(
          text: TextSpan(
            style: const TextStyle(
              fontFamily: 'Sora',
              color: Color(0xFF717171),
              fontSize: 10,
              height: 16.2 / 10,
              letterSpacing: -0.16,
            ),
            children: [
              const TextSpan(text: 'For more information check out our '),
              TextSpan(
                text: 'leave policy',
                style: const TextStyle(color: Color(0xFF0571A6)),
                recognizer: TapGestureRecognizer()..onTap = _openLeavePolicy,
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        LeaveViewSwitch(
          history: _leaveHistoryView,
          onChanged: (history) => setState(() => _leaveHistoryView = history),
        ),
        const SizedBox(height: 12),
        if (visible.isEmpty)
          _HubEmptyState(
            iconAsset: 'assets/icons/action_card_leave_calendar.png',
            text: _leaveHistoryView
                ? 'No past leave yet.'
                : 'You have no upcoming leave.\nApply here to request',
            buttonLabel: _leaveHistoryView ? null : 'Apply Leave',
            onTap: _openBlankLeaveForm,
          )
        else
          ...visible.map(
            (request) => Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: _LeaveRequestCard(
                request: request,
                label: _leaveLabelFor(request),
                onViewDetails: () => _showRequestDetail(
                  RequestSummary(
                    screenTitle: 'Leave',
                    successTitle: '',
                    successBody: '',
                    rows: [
                      SummaryRow('Leave Type', request.type),
                      SummaryRow('Start Date', _summaryDate(request.start)),
                      SummaryRow('End Date', _summaryDate(request.end)),
                      SummaryRow(
                        'Duration',
                        request.halfDay
                            ? 'Half Day'
                            : '${request.daysLabel} day'
                                  '${request.days == 1 ? '' : 's'}',
                      ),
                      SummaryRow(
                        'Applied On',
                        _summaryDate(request.requestedOn),
                      ),
                      SummaryRow('Status', _leaveStatusText(request)),
                      if (request.managerNote.isNotEmpty)
                        SummaryRow('Manager Note', request.managerNote),
                      if (request.decision == LeaveDecision.cancelled &&
                          request.cancelNote.isNotEmpty)
                        SummaryRow('Cancellation Note', request.cancelNote),
                    ],
                    reason: request.reason,
                    documentName: request.documentName,
                    documentUrl: request.documentUrl,
                  ),
                  leaveId: request.id,
                ),
              ),
            ),
          ),
      ],
    );
  }

  /// The leave types HR has left switched on, in the order the policy lists
  /// them. Switching a type off in the dashboard takes it out of the picker,
  /// the balance strip and the day counts here.
  List<String> get _leaveLabels => widget.dashboard.shift.applicableLeaveLabels;

  /// A request's type in full, as the policy names it — the server sends
  /// "Casual" for "Casual Leave". A type the policy no longer lists keeps the
  /// name it was filed under.
  String _leaveLabelFor(LeaveRequest request) => _leaveLabels.firstWhere(
    (label) =>
        label == request.type ||
        label.replaceAll(RegExp(r'\s+[Ll]eave$'), '').trim() == request.type,
    orElse: () => request.type,
  );

  /// Every type this employee has a balance for — including one that has run
  /// down to zero, which stays on show, and comp-off once overtime has
  /// credited any. A type with nothing to its name is left out. Leave without
  /// pay stays on show, as unlimited.
  List<String> get _accruingLeaveLabels => [
    for (final label in _leaveLabels)
      if ((_balanceFor(label)?.total ?? 0) > 0 ||
          (_balanceFor(label)?.unpaid ?? false) ||
          (_balanceFor(label)?.noBalanceYet ?? false))
        label,
  ];

  /// What the form may be filed under: the types with days left to spend. On
  /// unlimited leave every type is open, since nothing is being counted; leave
  /// without pay is always open, since it has no balance to run out.
  List<String> get _pickableLeaveLabels =>
      !widget.dashboard.shift.leaveBalanceTracked
      ? _leaveLabels
      : [
          for (final label in _leaveLabels)
            if (_isUnpaidLeave(label) ||
                (_balanceFor(label)?.noBalanceYet ?? false) ||
                (_balanceFor(label)?.remaining ?? 0) > 0)
              label,
        ];

  /// Leave without pay, as HR set it on the type (or as the balance says).
  bool _isUnpaidLeave(String label) =>
      widget.dashboard.shift.isUnpaidLeave(label) ||
      (_balanceFor(label)?.unpaid ?? false);

  /// The policy key behind a display name, so a type HR renames still finds
  /// its balance and its window.
  String _leaveKeyFor(String label) =>
      widget.dashboard.shift.leaveKeyFor(label);

  LeaveBalanceItem? _balanceFor(String label) =>
      widget.dashboard.leaveBalance.forKey(_leaveKeyFor(label));

  /// Days the form may spend on this type. Null when the shift does not track
  /// a balance: the server skips the check then, so the form must too, or a
  /// type with no accrual would read as "none left" on an unlimited policy.
  double? _spendableDays(String label) =>
      widget.dashboard.shift.leaveBalanceTracked &&
          !_isUnpaidLeave(label) &&
          !(_balanceFor(label)?.noBalanceYet ?? false)
      ? _balanceFor(label)?.remaining
      : null;

  Widget _applyLeaveForm() {
    final balanceItem = _leaveType == null ? null : _balanceFor(_leaveType!);
    final unpaid = _leaveType != null && _isUnpaidLeave(_leaveType!);
    final double? balanceForType = unpaid ? null : balanceItem?.remaining;
    return _HubScaffold(
      key: const ValueKey('apply-leave'),
      title: 'Leave',
      onBack: _back,
      profileAction: widget.profileAction,
      onNotifications: widget.onNotifications,
      onQuickCreate: _showQuickCreateComingSoon,
      // The button follows the form (node 691:19752): you read down to it.
      footer: _FormSubmitBar(
        label: 'Apply Leave',
        enabled: _leaveFormComplete && !_submitting,
        busy: _submitting,
        onTap: _submitLeaveApplication,
      ),
      backgroundColor: const Color(0xFFF7F7F9),
      children: [
        if (_leaveFormBlockedReason case final reason?) ...[
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: const Color(0xFFFEE2E2),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Text(
              reason,
              style: const TextStyle(
                color: Color(0xFFB3261E),
                fontSize: 12,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const SizedBox(height: 12),
        ],
        if (unpaid) ...[
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: const Color(0xFFFCE7F3),
              borderRadius: BorderRadius.circular(12),
            ),
            child: const Text(
              'Leave without pay: no balance to run out. Approved days are '
              'unpaid in payroll, half a day for a half day.',
              style: TextStyle(
                color: Color(0xFF9D174D),
                fontSize: 12,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const SizedBox(height: 12),
        ],
        if (balanceForType != null) ...[
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: const Color(0xFFDBEAFE),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Text(
              'Available balance: ${formatDays(balanceForType)} '
              '${_leaveKeyFor(_leaveType!) == 'comp_off' ? 'comp-off' : _shortLeaveLabel(_leaveType!).toLowerCase()} days'
              '${balanceItem?.monthly ?? false ? ' for ${balanceItem!.periodLabel}' : ''}',
              style: const TextStyle(
                color: Color(0xFF2563EB),
                fontSize: 12,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const SizedBox(height: 12),
        ],
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(16),
            boxShadow: [
              BoxShadow(
                color: Colors.black.withValues(alpha: .04),
                blurRadius: 2,
                offset: const Offset(0, 1),
              ),
            ],
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Unlimited leave has no types to choose between: there is
              // nothing to spend, so the request is dates and a reason.
              if (widget.dashboard.shift.leaveBalanceTracked) ...[
                _LeaveFieldLabel('Leave Type'),
                _LeaveDropdownField(
                  value: _leaveType ?? 'Select leave type',
                  filled: _leaveType != null,
                  onTap: _pickLeaveType,
                ),
                const SizedBox(height: 16),
              ],
              _LeaveFieldLabel('Start Date'),
              _LeaveDropdownField(
                value: _leaveFrom == null ? 'Select date' : _short(_leaveFrom!),
                filled: _leaveFrom != null,
                onTap: () => _pickLeaveFormDate(isStart: true),
              ),
              const SizedBox(height: 16),
              _LeaveFieldLabel('End Date'),
              _LeaveDropdownField(
                value: _leaveTo == null ? 'Select date' : _short(_leaveTo!),
                filled: _leaveTo != null,
                onTap: () => _pickLeaveFormDate(isStart: false),
              ),
              const SizedBox(height: 16),
              _LeaveFieldLabel('Duration'),
              _LeaveDropdownField(
                value: _leaveDurationLabel,
                filled: true,
                onTap: _pickLeaveDuration,
              ),
              const SizedBox(height: 16),
              _LeaveFieldLabel('Reason'),
              Container(
                decoration: BoxDecoration(
                  border: Border.all(color: const Color(0xFFE5E7EB)),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: TextField(
                  controller: _leaveReason,
                  maxLines: 3,
                  style: const TextStyle(
                    fontSize: 14,
                    color: Color(0xFF111827),
                  ),
                  decoration: const InputDecoration(
                    hintText: 'Add a reason...',
                    hintStyle: TextStyle(color: Color(0x80111827)),
                    filled: false,
                    border: InputBorder.none,
                    enabledBorder: InputBorder.none,
                    focusedBorder: InputBorder.none,
                    disabledBorder: InputBorder.none,
                    errorBorder: InputBorder.none,
                    focusedErrorBorder: InputBorder.none,
                    contentPadding: EdgeInsets.all(12),
                  ),
                ),
              ),
              const SizedBox(height: 16),
              _LeaveFieldLabel('Attachment (Optional)'),
              _LeaveAttachmentField(
                fileName: _leaveAttachmentName,
                onPicked: (file) => setState(() {
                  _leaveAttachmentName = file?.name;
                  _leaveAttachmentBytes = file?.bytes;
                }),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Future<void> _pickLeaveType() async {
    if (_pickableLeaveLabels.isEmpty) {
      showAppToast(context, 'No leave balance left to apply for this year.');
      return;
    }
    String left(LeaveBalanceItem item) =>
        '${formatDays(item.remaining)}/${formatDays(item.total)}';
    final picked = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (sheetContext) => _LeavePickerSheet(
        options: _pickableLeaveLabels,
        selected: _leaveType,
        unavailable: {
          if (_leaveFrom case final from?)
            for (final label in _pickableLeaveLabels)
              if (leaveRangeProblem(
                    policy: widget.dashboard.shift,
                    holidayDates: _holidayKeys,
                    typeLabel: label,
                    from: from,
                    to: _leaveTo ?? from,
                    today: DateTime.now(),
                    maxDays: _maxLeaveApplyDays,
                    availableDays: _spendableDays(label),
                  )
                  case final reason?)
                label: reason,
        },
        trailingLabels: {
          for (final label in _pickableLeaveLabels)
            if (_isUnpaidLeave(label))
              label: 'Unpaid'
            else if (_balanceFor(label) != null)
              label: left(_balanceFor(label)!),
        },
      ),
    );
    if (picked == null || !mounted) return;
    setState(() => _leaveType = picked);
  }

  Future<void> _pickLeaveDuration() async {
    // A half day only makes sense on a single date.
    if (!_isSingleDayLeave) {
      showAppToast(
        context,
        'A half day can only be applied for a single date.',
      );
      return;
    }
    final picked = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (sheetContext) => _LeavePickerSheet(
        options: const ['Full Day', 'Half Day'],
        selected: _leaveDuration,
      ),
    );
    if (picked == null || !mounted) return;
    setState(() => _leaveDuration = picked);
  }

  Future<void> _pickLeaveFormDate({required bool isStart}) async {
    final today = _dateOnly(DateTime.now());
    final initial = isStart
        ? (_leaveFrom ?? today)
        : (_leaveTo ?? _leaveFrom ?? today);
    final window = _leaveWindow;
    final first = window == null
        ? today
        : _dateOnly(window.earliestFrom(today));
    // Six months ahead at most — nobody books leave a year out, and an
    // endless calendar is a long way to page back from.
    final horizon = DateTime(today.year, today.month + 6, today.day);
    final policyEnd = window == null
        ? null
        : _dateOnly(window.latestFrom(today));
    final last = policyEnd == null || horizon.isBefore(policyEnd)
        ? horizon
        : policyEnd;
    final start = initial.isBefore(first)
        ? first
        : initial.isAfter(last)
        ? last
        : initial;
    final picked = await showDatePicker(
      context: context,
      initialDate: start,
      firstDate: first,
      lastDate: last,
      selectableDayPredicate: _canSelectLeaveDay,
      builder: _pickerTheme,
    );
    if (picked == null || !mounted) return;
    setState(() {
      if (isStart) {
        _leaveFrom = picked;
        if (_leaveTo != null && _leaveTo!.isBefore(picked)) _leaveTo = picked;
      } else {
        _leaveTo = picked;
        if (_leaveFrom != null && _leaveFrom!.isAfter(picked)) {
          _leaveFrom = picked;
        }
      }
      // Half day is single-date only, so a widened range drops back to a full
      // day rather than silently submitting an impossible combination.
      if (!_isSingleDayLeave) _leaveDuration = 'Full Day';
    });
  }

  /// "Full Day · 3 days" — the duration choice plus the days it will consume,
  /// so the count is visible before applying.
  String get _leaveDurationLabel {
    final from = _leaveFrom;
    if (from == null) return _leaveDuration;
    if (_leaveDuration == 'Half Day') return 'Half Day · 0.5 day';
    final days = _leaveDaysBetween(from, _leaveTo ?? from);
    return 'Full Day · $days ${days == 1 ? 'day' : 'days'}';
  }

  /// Every leave field except the attachment, which stays optional. The range
  /// must also cost at least one day — an all-week-off range is not a leave.
  bool get _leaveFormComplete {
    // On unlimited leave there is no type to pick, so the form is complete
    // without one.
    final needsType = widget.dashboard.shift.leaveBalanceTracked;
    if ((needsType && _leaveType == null) || _leaveFrom == null) return false;
    if (_leaveReason.text.trim().isEmpty) return false;
    // One rule, shared with every other apply-leave surface: the Apply button
    // is off for anything the server would refuse.
    return _leaveFormBlockedReason == null;
  }

  /// Why the leave form cannot be submitted yet, for the line at the top of
  /// the form. Null once everything is in order.
  String? get _leaveFormBlockedReason {
    final from = _leaveFrom;
    final type = _leaveType;
    if (type == null || from == null) return null;
    return leaveRangeProblem(
      policy: widget.dashboard.shift,
      holidayDates: _holidayKeys,
      typeLabel: type,
      from: from,
      to: _leaveTo ?? from,
      today: DateTime.now(),
      maxDays: _maxLeaveApplyDays,
      halfDay: _leaveDuration == 'Half Day',
      availableDays: _spendableDays(type),
    );
  }

  /// The company holidays this employee observes, as yyyy-mm-dd keys.
  Set<String> get _holidayKeys => {
    for (final holiday in widget.dashboard.holidays)
      '${holiday.date.year.toString().padLeft(4, '0')}-'
          '${holiday.date.month.toString().padLeft(2, '0')}-'
          '${holiday.date.day.toString().padLeft(2, '0')}',
  };

  /// True when the leave covers exactly one date — the only case where a half
  /// day can be applied.
  bool get _isSingleDayLeave {
    final from = _leaveFrom;
    if (from == null) return true;
    final to = _leaveTo ?? from;
    return _sameDay(from, to);
  }

  /// The leave types that would accept [date] — the windows differ per type,
  /// so a day can be too far ahead for casual and fine for earned.
  List<String> _leaveTypesFor(DateTime date) => [
    for (final label in _leaveLabels)
      if (leaveRangeProblem(
            policy: widget.dashboard.shift,
            holidayDates: _holidayKeys,
            typeLabel: label,
            from: _dateOnly(date),
            to: _dateOnly(date),
            today: DateTime.now(),
            maxDays: _maxLeaveApplyDays,
            availableDays: _spendableDays(label),
          ) ==
          null)
        label,
  ];

  /// Why leave cannot be applied for [date], or null when it can. Every type
  /// is tried: a day can be out of casual's window and inside earned's.
  ///
  /// When they all refuse, the reason quoted is the one from the type that
  /// reaches closest to the day. Reporting whichever type happened to be
  /// checked first named a narrower window than the org actually offers, and
  /// sent people looking for a setting they had already changed.
  String? _leaveBlockedReasonFor(DateTime date) {
    final labels = _leaveLabels;
    if (labels.isEmpty) return 'No leave types are set up.';
    final day = _dateOnly(date);
    final today = DateTime.now();
    String? closestReason;
    Duration? closestGap;
    for (final label in labels) {
      final reason = leaveRangeProblem(
        policy: widget.dashboard.shift,
        holidayDates: _holidayKeys,
        typeLabel: label,
        from: day,
        to: day,
        today: today,
        maxDays: _maxLeaveApplyDays,
        availableDays: _spendableDays(label),
      );
      if (reason == null) return null;
      final window = widget.dashboard.shift.windowForLeave(label);
      // A type with no window of its own can't be ranked, so it only stands in
      // until one that can is found.
      final gap = window == null
          ? const Duration(days: 1 << 20)
          : day.isBefore(_dateOnly(window.earliestFrom(today)))
          ? _dateOnly(window.earliestFrom(today)).difference(day)
          : day.difference(_dateOnly(window.latestFrom(today)));
      if (closestGap == null || gap < closestGap) {
        closestGap = gap;
        closestReason = reason;
      }
    }
    return closestReason;
  }

  void _applyLeaveFor(DateTime date) {
    // Opens on a type this day can be applied for. Landing on the form with
    // no type, then discovering casual does not reach the date, was the
    // long way round to the same answer.
    final types = _leaveTypesFor(date);
    setState(() {
      _leaveFrom = date;
      _leaveTo = date;
      _leaveType = types.length == 1 ? types.first : null;
      _leaveDuration = 'Full Day';
      _leaveReason.clear();
      _leaveAttachmentName = null;
      _leaveAttachmentBytes = null;
      _selectedCalendarDay = null;
      _leaveFormReturnPage = _page == _QuickPage.calendar
          ? _QuickPage.calendar
          : _QuickPage.leave;
      _page = _QuickPage.applyLeave;
    });
    widget.controller._navigationChanged();
  }

  void _showQuickCreateComingSoon() {
    widget.onOpenComposer();
  }

  void _openBlankLeaveForm() {
    setState(() {
      _leaveFrom = null;
      _leaveTo = null;
      _leaveType = null;
      _leaveDuration = 'Full Day';
      _leaveReason.clear();
      _leaveAttachmentName = null;
      _leaveAttachmentBytes = null;
      _leaveFormReturnPage = _QuickPage.leave;
      _page = _QuickPage.applyLeave;
    });
    widget.controller._navigationChanged();
  }

  Future<void> _submitLeaveApplication() async {
    // One tap files one request: a second while the first is still in
    // flight files a duplicate the manager then has to sort out.
    if (_submitting) return;
    setState(() => _submitting = true);
    try {
      if (!_leaveFormComplete) return;
      // The server still records a type, and casual is what an unlimited day is
      // taken as — the balance it would spend is simply never counted.
      final type = _leaveType ?? 'Casual Leave';
      final from = _leaveFrom!;
      final to = _leaveTo ?? from;
      final sent = await widget.bloc.add(
        SubmitLeaveApplication(
          type: type.replaceAll(' Leave', ''),
          startDate: from,
          endDate: to,
          reason: _leaveReason.text.trim(),
          halfDay: _leaveDuration == 'Half Day' && _isSingleDayLeave,
          documentName: _leaveAttachmentName,
          documentBytes: _leaveAttachmentBytes,
        ),
      );
      if (!mounted || !sent) return;
      _leaveHistoryView = false;
      _showSubmitted(
        RequestSummary(
          screenTitle: 'Leave',
          successTitle: 'Leave Applied',
          successBody: 'Leave has been sent to your manager for review',
          rows: [
            if (widget.dashboard.shift.leaveBalanceTracked)
              SummaryRow('Leave Type', type.replaceAll(' Leave', '')),
            SummaryRow('Start Date', _summaryDate(from)),
            SummaryRow('End Date', _summaryDate(to)),
            SummaryRow(
              'Duration',
              _leaveDuration == 'Half Day' && _isSingleDayLeave
                  ? 'Half Day'
                  : 'Full Day',
            ),
          ],
          reason: _leaveReason.text.trim(),
          documentName: _leaveAttachmentName,
        ),
        _leaveFormReturnPage,
      );
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  /// "Friday, 21 Aug" — the date format the summary screens use.
  static String _summaryDate(DateTime value) =>
      '${_fullWeekdayNames[value.weekday - 1]}, ${value.day} '
      '${_shortMonthNames[value.month - 1]}';

  static String _summaryClock(DateTime value) {
    final hour = value.hour % 12 == 0 ? 12 : value.hour % 12;
    return '$hour:${value.minute.toString().padLeft(2, '0')} '
        '${value.hour >= 12 ? 'PM' : 'AM'}';
  }

  Widget _overtimeHub() {
    final requests = widget.dashboard.myOvertime;
    // Summarises every request shown in the list below. Scoping this to the
    // current calendar month meant a pending request from an earlier month sat
    // in the list while the totals above it read zero.
    final thisMonth = requests;
    // Counted in the days the claims were made in, as comp-off is credited:
    // half a day or a whole one each.
    double days(bool Function(OvertimeRequest) counts) => thisMonth
        .where(counts)
        .fold<double>(0, (sum, request) => sum + _overtimeDays(request));
    final totalDays = days(
      (request) => request.decision != LeaveDecision.declined,
    );
    final approvedDays = days(
      (request) => request.decision == LeaveDecision.approved,
    );
    final pendingDays = days(
      (request) => request.decision == LeaveDecision.pending,
    );
    final visible = requests
        .where(
          (request) => _overtimeHistoryView
              ? request.decision != LeaveDecision.pending
              : request.decision == LeaveDecision.pending,
        )
        .toList();
    return _HubScaffold(
      key: const ValueKey('overtime-hub'),
      title: 'Overtime',
      onBack: _back,
      profileAction: widget.profileAction,
      onNotifications: widget.onNotifications,
      onQuickCreate: _showQuickCreateComingSoon,
      trailing: _LeaveHeaderButton(
        label: 'Apply Overtime',
        onTap: _openOvertimeForm,
      ),
      backgroundColor: const Color(0xFFF7F7F9),
      children: [
        _HubSummaryCard(
          label: 'Overview',
          total: _daysLabel(totalDays, capital: true),
          iconAsset: 'assets/icons/overtime_hourglass.png',
          approved: approvedDays,
          pending: pendingDays,
          approvedLabel: _daysLabel(approvedDays),
          approvedCaption: 'Approved',
          pendingLabel: _daysLabel(pendingDays),
        ),
        const SizedBox(height: 12),
        LeaveViewSwitch(
          history: _overtimeHistoryView,
          onChanged: (value) => setState(() => _overtimeHistoryView = value),
          firstLabel: 'Requests',
        ),
        const SizedBox(height: 12),
        if (visible.isEmpty)
          _HubEmptyState(
            iconAsset: 'assets/icons/action_card_overtime_hourglass.png',
            text: _overtimeHistoryView
                ? 'No past overtime yet.'
                : 'You have no requested overtime.\nApply here to request',
            buttonLabel: _overtimeHistoryView ? null : 'Apply Overtime',
            onTap: _openOvertimeForm,
          )
        else
          ...visible.map(
            (request) => Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: _HubRequestCard(
                iconAsset: request.halfDayClaim
                    ? 'assets/icons/overtime_half_day.png'
                    : 'assets/icons/overtime_full_day.png',
                title: request.halfDayClaim ? 'Half-day' : 'Full-day',
                date: _short(request.workDate),
                status: _decision(request.decision),
                statusColor: switch (request.decision) {
                  LeaveDecision.approved => const Color(0xFF16A34A),
                  _ => const Color(0xFFFB2C36),
                },
                footerIcon: _HubRequestCard.clockIcon,
                footerText: _hoursMinutesLabel(request.hours),
                onTap: () => _showRequestDetail(
                  RequestSummary(
                    screenTitle: 'Overtime',
                    successTitle: '',
                    successBody: '',
                    rows: [
                      SummaryRow('Work Date', _summaryDate(request.workDate)),
                      SummaryRow('Duration', request.hoursLabel),
                      // Overtime pay or comp-off, as they asked for it;
                      // nothing on a request from before there was a choice.
                      // Not where overtime is only ever paid: there is no
                      // preference to show.
                      if (request.preferenceLabel.isNotEmpty &&
                          widget.dashboard.shift.overtimePreferenceAsked)
                        SummaryRow('Preference', request.preferenceDetail),
                      // Once approved, what the manager decided — final.
                      if (request.hasCompensationDecision)
                        SummaryRow('Decision', request.decisionDetail),
                      SummaryRow('Time', request.timeRangeLabel),
                      SummaryRow(
                        'Applied On',
                        _summaryDate(request.requestedOn),
                      ),
                      SummaryRow('Status', _decision(request.decision)),
                      if (request.managerNote.isNotEmpty)
                        SummaryRow('Manager Note', request.managerNote),
                    ],
                    reason: request.note,
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }

  void _openOvertimeForm() {
    setState(() {
      _overtimeDate = null;
      _overtimeDuration = null;
      _overtimeCompensation = null;
      _overtimeCompOffDays = 0;
      _overtimeNote.clear();
      _page = _QuickPage.applyOvertime;
    });
    widget.controller._navigationChanged();
  }

  Widget _applyOvertimeForm() {
    return _HubScaffold(
      key: const ValueKey('apply-overtime'),
      title: 'Overtime',
      onBack: _back,
      profileAction: widget.profileAction,
      onNotifications: widget.onNotifications,
      onQuickCreate: _showQuickCreateComingSoon,
      footer: _FormSubmitBar(
        label: 'Apply Overtime',
        // Off until the date and duration are both valid for the policy and
        // the preference has been chosen.
        enabled: _overtimeFormComplete && !_submitting,
        busy: _submitting,
        onTap: _submitOvertimeApplication,
      ),
      backgroundColor: const Color(0xFFF7F7F9),
      children: [
        _FormCard(
          children: [
            _LeaveFieldLabel('Date'),
            _LeaveDropdownField(
              value: _overtimeDate == null
                  ? 'Select date'
                  : _short(_overtimeDate!),
              filled: _overtimeDate != null,
              onTap: _pickOvertimeDate,
            ),
            const SizedBox(height: 16),
            _LeaveFieldLabel('Duration'),
            _LeaveDropdownField(
              value: _overtimeDuration ?? 'Select duration',
              filled: _overtimeDuration != null,
              onTap: _pickOvertimeDuration,
            ),
            const SizedBox(height: 16),
            _LeaveFieldLabel('Reason'),
            _FormTextArea(controller: _overtimeNote, height: 85.6),
            // Overtime pay or comp-off, as the employee would prefer it
            // (Figma 3205:39887, 4453:64935); the manager makes the final
            // call on approval. Not asked where their overtime template
            // pays overtime only.
            if (widget.dashboard.shift.overtimePreferenceAsked) ...[
              const SizedBox(height: 16),
              _LeaveFieldLabel('Preference'),
              _LeaveDropdownField(
                key: const ValueKey('overtime-compensation'),
                value: _overtimeCompensationLabel ?? 'Select preference',
                filled: _overtimeCompensation != null,
                onTap: _pickOvertimeCompensation,
              ),
              if (_overtimeCompensation != null) ...[
                const SizedBox(height: 8),
                Text(
                  _overtimeCompensation == 'pay'
                      ? 'If approved as you prefer, it is paid with your salary. '
                            'Your manager makes the final call.'
                      : 'If approved as you prefer, '
                            '${formatDays(_overtimeCompOffDays)} '
                            '${_overtimeCompOffDays == 1 ? 'day is' : 'days are'} '
                            'added to your comp-off balance. Your manager makes '
                            'the final call.',
                  style: const TextStyle(
                    color: Color(0xFF717171),
                    fontSize: 13,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ],
            ],
          ],
        ),
      ],
    );
  }

  /// Overtime pay or comp-off as sent: always pay where the overtime
  /// template pays overtime only (no preference is asked).
  String? get _overtimeCompensationSent =>
      widget.dashboard.shift.overtimePreferenceAsked
      ? _overtimeCompensation
      : 'pay';

  /// The preference as the field reads it: "Overtime Pay", or
  /// "Leave (Comp-off) · Full day". Null until one is chosen.
  String? get _overtimeCompensationLabel => switch (_overtimeCompensation) {
    'pay' => 'Overtime Pay',
    'comp_off' =>
      'Leave (Comp-off) · ${_overtimeCompOffDays == 1 ? 'Full day' : 'Half day'}',
    _ => null,
  };

  Future<void> _pickOvertimeDuration() async {
    final picked = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (sheetContext) => _LeavePickerSheet(
        options: const ['Full day', 'Half day'],
        selected: _overtimeDuration,
      ),
    );
    if (picked == null || !mounted) return;
    // A full day is only claimable on a week-off or holiday, so a date already
    // chosen may no longer be valid for the new duration.
    setState(() {
      _overtimeDuration = picked;
      final date = _overtimeDate;
      if (date != null && !_canSelectOvertimeFormDay(date))
        _overtimeDate = null;
      // Comp-off follows the duration claimed: a full day of overtime earns
      // a full day off, a half day half.
      if (_overtimeCompensation == 'comp_off') {
        _overtimeCompOffDays = picked == 'Full day' ? 1 : 0.5;
      }
    });
  }

  /// Overtime pay or comp-off (Figma 3205:39887); comp-off then takes its
  /// days from the duration chosen, and asks for a full or a half day (Figma
  /// 4453:64935) only when no duration is chosen yet. Comp-off is greyed out, with the
  /// reason, where HR has no Comp-off leave type for this employee — the
  /// server would refuse it.
  Future<void> _pickOvertimeCompensation() async {
    const compOff = 'Leave (Comp-off)';
    const pay = 'Overtime Pay';
    final sheetShape = const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
    );
    final kind = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: Colors.white,
      shape: sheetShape,
      builder: (sheetContext) => _LeavePickerSheet(
        // Only what their overtime template offers: comp-off, pay, or both.
        options: widget.dashboard.shift.overtimeCompensation == 'comp_off'
            ? const [compOff]
            : const [compOff, pay],
        selected: switch (_overtimeCompensation) {
          'comp_off' => compOff,
          'pay' => pay,
          _ => null,
        },
        unavailable: widget.dashboard.shift.compOffSetUp
            ? const {}
            : const {compOff: "Comp-off isn't set up — ask HR"},
      ),
    );
    if (kind == null || !mounted) return;
    if (kind == pay) {
      setState(() {
        _overtimeCompensation = 'pay';
        _overtimeCompOffDays = 0;
      });
      return;
    }
    // The duration already says how much: a full day of overtime is +1
    // comp-off, a half day +0.5, without asking again.
    final duration = _overtimeDuration;
    if (duration != null) {
      setState(() {
        _overtimeCompensation = 'comp_off';
        _overtimeCompOffDays = duration == 'Full day' ? 1 : 0.5;
      });
      return;
    }
    final days = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: Colors.white,
      shape: sheetShape,
      builder: (sheetContext) => _LeavePickerSheet(
        options: const ['Full day', 'Half day'],
        selected: _overtimeCompensation == 'comp_off'
            ? (_overtimeCompOffDays == 1 ? 'Full day' : 'Half day')
            : null,
        trailingLabels: const {
          'Full day': '+1 Comp-off',
          'Half day': '+0.5 Comp-off',
        },
        // As much comp-off as the overtime claimed, never more.
        unavailable: _overtimeDuration == 'Half day'
            ? const {'Full day': 'Needs a full day of overtime'}
            : const {},
      ),
    );
    if (days == null || !mounted) return;
    setState(() {
      _overtimeCompensation = 'comp_off';
      _overtimeCompOffDays = days == 'Full day' ? 1 : 0.5;
    });
  }

  Future<void> _pickOvertimeDate() async {
    final today = _dateOnly(DateTime.now());
    // Today is claimable: a day worked today is overtime like any other.
    final lastSelectable = today;
    final initial = _overtimeDate ?? lastSelectable;
    final picked = await showDatePicker(
      context: context,
      initialDate: initial.isAfter(lastSelectable) ? lastSelectable : initial,
      firstDate: today.subtract(const Duration(days: 365)),
      lastDate: lastSelectable,
      selectableDayPredicate: _canSelectOvertimeFormDay,
      builder: _pickerTheme,
    );
    if (picked == null || !mounted) return;
    setState(() => _overtimeDate = picked);
  }

  /// The hours a duration is worth, from the shift the employee is on — never
  /// a fixed eight.
  Duration get _overtimeWorked => _overtimeDuration == 'Full day'
      ? widget.dashboard.shift.minFullDay
      : widget.dashboard.shift.minHalfDay;

  bool _canSelectOvertimeFormDay(DateTime day) {
    final today = _dateOnly(DateTime.now());
    // Today counts — only a future day is out. How far back is the policy's.
    if (day.isAfter(today)) return false;
    return !day.isBefore(_overtimeWindowStart);
  }

  /// Whether the overtime form holds something the server would accept: a
  /// duration, a date inside the backdating window, and a preference.
  bool get _overtimeFormComplete {
    final date = _overtimeDate;
    if (date == null || _overtimeDuration == null) return false;
    if (_overtimeCompensationSent == null) return false;
    return _canSelectOvertimeFormDay(date);
  }

  Future<void> _submitOvertimeApplication() async {
    // One tap files one request: a second while the first is still in
    // flight files a duplicate the manager then has to sort out.
    if (_submitting) return;
    setState(() => _submitting = true);
    try {
      final date = _overtimeDate;
      final duration = _overtimeDuration;
      final compensation = _overtimeCompensationSent;
      final asked = widget.dashboard.shift.overtimePreferenceAsked;
      final compensationLabel = _overtimeCompensationLabel;
      if (date == null ||
          duration == null ||
          compensation == null ||
          (asked && compensationLabel == null)) {
        showAppToast(
          context,
          'Pick a date, a duration and a preference to continue.',
        );
        return;
      }
      // The claim is the half or full day they picked. The times sent with it
      // are what that day is worth on this employee's own shift, for the record.
      final worked = _overtimeWorked;
      final start = widget.dashboard.shift.startMinutes ?? 9 * 60;
      final startDateTime = DateTime(
        date.year,
        date.month,
        date.day,
        start ~/ 60,
        start % 60,
      );
      final sent = await widget.bloc.add(
        SubmitOvertimeApplication(
          workDate: date,
          startTime: startDateTime,
          endTime: startDateTime.add(worked),
          duration: duration == 'Full day' ? 'full_day' : 'half_day',
          note: _overtimeNote.text.trim(),
          compensation: compensation == 'comp_off'
              ? {'kind': 'comp_off', 'days': _overtimeCompOffDays}
              : const {'kind': 'pay'},
        ),
      );
      if (!mounted || !sent) return;
      _showSubmitted(
        RequestSummary(
          screenTitle: 'Overtime',
          successTitle: 'Overtime Applied',
          successBody: 'Overtime has been sent to your manager for review',
          rows: [
            SummaryRow('Date', _summaryDate(date)),
            SummaryRow('Start Time', _summaryClock(startDateTime)),
            SummaryRow('End Time', _summaryClock(startDateTime.add(worked))),
            if (asked && compensationLabel != null)
              SummaryRow('Preference', compensationLabel),
          ],
          reason: _overtimeNote.text.trim(),
        ),
        _QuickPage.overtime,
      );
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Widget _reimbursementHub() {
    final claims = widget.dashboard.myReimbursements;
    // Every claim in the list below, for the same reason as overtime.
    final thisMonth = claims;
    final claimed = thisMonth.fold<double>(
      0,
      (sum, claim) => sum + claim.amount,
    );
    // Approved counts as reimbursed here: it has cleared review and is no
    // longer pending, and the card only has the two buckets. Counting only
    // 'Paid' meant approved claims fell out of both and read as zero.
    final reimbursed = thisMonth
        .where((claim) => claim.status == 'Paid' || claim.status == 'Approved')
        .fold<double>(0, (sum, claim) => sum + claim.amount);
    final pending = thisMonth
        .where((claim) => claim.status == 'Pending')
        .fold<double>(0, (sum, claim) => sum + claim.amount);
    final visible = claims
        .where(
          (claim) => _reimbursementHistoryView
              ? claim.status != 'Pending'
              : claim.status == 'Pending',
        )
        .toList();
    return _HubScaffold(
      key: const ValueKey('reimbursement-hub'),
      title: 'Reimbursement',
      onBack: _back,
      profileAction: widget.profileAction,
      onNotifications: widget.onNotifications,
      onQuickCreate: _showQuickCreateComingSoon,
      trailing: _LeaveHeaderButton(
        label: 'Apply',
        onTap: _openReimbursementForm,
      ),
      backgroundColor: const Color(0xFFF7F7F9),
      children: [
        _HubSummaryCard(
          label: 'Overview',
          total: _money(claimed),
          iconAsset: 'assets/icons/request_reimbursement_money.png',
          approved: reimbursed,
          pending: pending,
          approvedLabel: _money(reimbursed),
          approvedCaption: 'Reimbursed',
          pendingLabel: _money(pending),
        ),
        const SizedBox(height: 12),
        LeaveViewSwitch(
          history: _reimbursementHistoryView,
          onChanged: (value) =>
              setState(() => _reimbursementHistoryView = value),
          firstLabel: 'Claims',
        ),
        const SizedBox(height: 12),
        if (visible.isEmpty)
          _HubEmptyState(
            iconAsset: 'assets/icons/action_card_reimbursement_money.png',
            text: _reimbursementHistoryView
                ? 'No past claims yet.'
                : 'You have no requested reimbursement.\nApply here to request',
            buttonLabel: _reimbursementHistoryView
                ? null
                : 'Apply Reimbursement',
            onTap: _openReimbursementForm,
          )
        else
          ...visible.map(
            (claim) => Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: _HubRequestCard(
                iconAsset: _claimCategoryIcon(claim.category),
                iconSize: 20,
                title: claim.category,
                date: _short(claim.expenseDate),
                status: claim.statusLabel,
                statusColor: switch (claim.status) {
                  'Paid' || 'Approved' => const Color(0xFF16A34A),
                  _ => const Color(0xFFFF383C),
                },
                footerIcon: _HubRequestCard.walletIcon,
                footerText: _money(claim.amount),
                onTap: () => _showRequestDetail(
                  RequestSummary(
                    screenTitle: 'Reimbursement',
                    successTitle: '',
                    successBody: '',
                    rows: [
                      SummaryRow('Category', claim.category),
                      if (claim.project.isNotEmpty)
                        SummaryRow('Project', claim.project),
                      SummaryRow('Amount', _money(claim.amount)),
                      if (claim.bills.isEmpty)
                        SummaryRow(
                          'Expense Date',
                          _summaryDate(claim.expenseDate),
                        )
                      else
                        for (final (index, bill) in claim.bills.indexed)
                          SummaryRow(
                            bill.vendor ?? 'Bill ${index + 1}',
                            [
                              if (bill.date != null) _short(bill.date!),
                              if (bill.amount != null) _money(bill.amount!),
                            ].join(' · '),
                          ),
                      SummaryRow('Claimed On', _summaryDate(claim.createdAt)),
                      SummaryRow('Status', claim.statusLabel),
                      if (claim.managerNote.isNotEmpty)
                        SummaryRow('HR Note', claim.managerNote),
                    ],
                    reason: claim.note,
                    documentName: claim.receiptName.isEmpty
                        ? null
                        : claim.receiptName,
                    documentUrl: claim.receiptUrl,
                    moreDocuments: claim.receipts.skip(1).toList(),
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }

  /// Where bills fill the form (features.billAutofill) the bills come first:
  /// the picker opens straight away, and backing out of it stays on the list.
  Future<void> _openReimbursementForm() async {
    // Where bills are read, the form opens on the bills page: how to take
    // them, and the button that picks them.
    const bills = <PickedAttachment>[];
    setState(() {
      _reimbursementDate = null;
      _reimbursementCategory = null;
      _reimbursementAmount.clear();
      _reimbursementDescription.clear();
      _reimbursementProject.clear();
      _reimbursementReceipts = bills;
      _billReads.clear();
      _billsReading.clear();
      _syncBillRows(bills);
      _billFilled = _noBillFill;
      _openSections.clear();
      _page = _QuickPage.applyReimbursement;
    });
    widget.controller._navigationChanged();
  }

  /// The bills page's Upload: the three ways to pick, then the form.
  Future<void> _uploadFirstBills() async {
    final bills = await pickAttachments(
      context,
      limit: _claimForm.maxReceipts,
      photoSide: billPhotoSide,
      photoQuality: billPhotoQuality,
    );
    if (bills.isEmpty || !mounted) return;
    _onReceiptsChanged(bills);
  }

  /// A bill whole: a photo full screen, a PDF in the phone's viewer.
  Future<void> _viewBill(PickedAttachment file) async {
    final row = _billRows[file];
    if (_isPdfBill(file)) {
      await Printing.sharePdf(bytes: file.bytes, filename: file.name);
      return;
    }
    await showPhotoViewer(
      context,
      image: MemoryImage(file.bytes),
      label: row?.vendor ?? file.name,
    );
  }

  /// The bills by week of their date, oldest week first; the bills with no
  /// date yet last.
  List<_BillWeek> get _billWeeks {
    final byWeek = <DateTime?, List<_Bill>>{};
    for (final (index, file) in _reimbursementReceipts.indexed) {
      final row = _billRows[file];
      if (row == null || _billsReading.contains(file)) continue;
      final date = row.date;
      byWeek.putIfAbsent(date == null ? null : _weekStart(date), () => []).add((
        index,
        file,
        row,
      ));
    }
    final starts = [for (final k in byWeek.keys) ?k]..sort();
    int order(_Bill a, _Bill b) {
      final x = a.$3.date, y = b.$3.date;
      if (x == null || y == null) return a.$1 - b.$1;
      final c = x.compareTo(y);
      return c != 0 ? c : a.$1 - b.$1;
    }

    return [
      for (final start in starts) _BillWeek(start, byWeek[start]!..sort(order)),
      if (byWeek[null] case final bills?) _BillWeek(null, bills),
    ];
  }

  /// One claim per week, project and type, each cut to its type's cap.
  List<_BillClaim> _claimsOf(_BillWeek week) {
    final start = week.start;
    if (start == null) return const [];
    final today = _dateOnly(DateTime.now());
    final groups = <(String, String), List<_Bill>>{};
    for (final bill in week.bills) {
      final type = bill.$3.type;
      if (type == null || !_reimbursementTypes.any((t) => t.name == type)) {
        continue;
      }
      final project = _claimForm.projects ? (bill.$3.project ?? '') : '';
      groups.putIfAbsent((project, type), () => []).add(bill);
    }
    return [
      for (final MapEntry(key: (project, typeName), value: bills)
          in groups.entries)
        _BillClaim(
          start,
          project,
          _BillSection.of(
            _reimbursementTypes.firstWhere((t) => t.name == typeName),
            bills,
            today,
          ),
        ),
    ];
  }

  List<_BillClaim> get _billClaims => [
    for (final week in _billWeeks) ..._claimsOf(week),
  ];

  /// What is wrong with a week's claims: over a cap, or older than its type
  /// reaches.
  List<String> _weekWarnings(_BillWeek week) => [
    for (final claim in _claimsOf(week)) ...[
      if (claim.section.over)
        '${claim.section.type!.name}${claim.project.isEmpty ? '' : ' · ${claim.project}'}: '
            '${_money(claim.section.total)}, cut to the '
            '${_money(claim.section.type!.maxLimit)} cap',
      ?claim.section.windowError,
    ],
  ];

  /// Add a project to a week, or change or remove one.
  Future<void> _editWeekProject(_BillWeek week, {String? current}) async {
    final start = week.start;
    if (start == null) return;
    final others = <String>[];
    for (final w in _billWeeks) {
      for (final name in w.projects) {
        if (!others.contains(name)) others.add(name);
      }
    }
    final pick = await showModalBottomSheet<_ProjectPick>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (_) => _WeekProjectSheet(
        weekLabel: _weekLabel(start),
        bills: week.bills,
        suggestions: [
          for (final n in others)
            if (!week.projects.contains(n)) n,
        ],
        current: current,
        onView: _viewBill,
      ),
    );
    if (pick == null || !mounted) return;
    setState(() {
      for (final bill in week.bills) {
        final row = bill.$3;
        if (pick.remove) {
          if (row.project == pick.name) row.project = null;
          continue;
        }
        if (pick.bills.contains(bill.$1)) {
          row.project = pick.name;
        } else if (row.project == current || row.project == pick.name) {
          row.project = null;
        }
      }
    });
  }

  /// The receipts changed on the form: new ones are read, and the form follows
  /// what is left.
  void _onReceiptsChanged(List<PickedAttachment> files) {
    setState(() {
      _reimbursementReceipts = files;
      if (_claimForm.billAutofill) _syncBillRows(files);
    });
    if (!_claimForm.billAutofill) return;
    final fresh = [
      for (final file in files)
        if (!_billReads.containsKey(file) && !_billsReading.contains(file))
          file,
    ];
    if (fresh.isNotEmpty) _readBills(fresh);
    _applyBillReads();
  }

  /// Reads the bills five at a time, three requests at once, so up to 50 are
  /// read quickly and each row fills in as its bill is read.
  Future<void> _readBills(List<PickedAttachment> files) async {
    setState(() => _billsReading.addAll(files));
    final chunks = [
      for (var i = 0; i < files.length; i += 5)
        files.sublist(i, i + 5 > files.length ? files.length : i + 5),
    ];
    var next = 0;
    Future<void> worker() async {
      while (next < chunks.length) {
        final chunk = chunks[next++];
        try {
          final reads = await widget.bloc.api.readClaimBills([
            for (final file in chunk) (name: file.name, bytes: file.bytes),
          ]);
          _takeBillReads(chunk, reads);
        } catch (_) {
          // Not read (offline, switched off, Suwi's budget used): the person
          // fills these rows in.
        } finally {
          if (mounted) setState(() => _billsReading.removeAll(chunk));
        }
      }
    }

    await Future.wait([worker(), worker(), worker()]);
    if (mounted && _page == _QuickPage.applyReimbursement) _applyBillReads();
  }

  void _takeBillReads(List<PickedAttachment> files, List<ClaimBillRead> reads) {
    final today = _dateOnly(DateTime.now());
    for (final (index, file) in files.indexed) {
      if (index >= reads.length) continue;
      final read = reads[index];
      _billReads[file] = read;
      final row = _billRows[file];
      if (row == null) continue;
      row.vendor ??= read.vendor;
      if (row.date == null && read.date != null && !read.date!.isAfter(today)) {
        row.date = read.date;
      }
      if (!row.typeByPerson) {
        row.type = null;
        for (final type in _reimbursementTypes) {
          if (type.name == read.category) row.type = type.name;
        }
      }
      final amount = read.amount;
      if (row.amount.text.trim().isEmpty && amount != null) {
        row.amount.text = _amountText(amount);
      }
    }
  }

  /// The description follows the bills' shops until the person changes it.
  void _applyBillReads() {
    final rows = [
      for (final file in _reimbursementReceipts)
        if (_billRows[file] != null) _billRows[file]!,
    ];
    final was = _billFilled;
    var description = was.description;
    final descriptionNow = _reimbursementDescription.text.trim();
    if (descriptionNow.isEmpty || descriptionNow == was.description) {
      final vendors = <String>[];
      for (final row in rows) {
        final vendor = row.vendor;
        if (vendor != null &&
            !vendors.any((v) => v.toLowerCase() == vendor.toLowerCase())) {
          vendors.add(vendor);
        }
      }
      description = vendors.take(8).join(', ');
      if (vendors.length > 8) description += ' +${vendors.length - 8} more';
      if (_reimbursementDescription.text != description) {
        _reimbursementDescription.text = description;
      }
    }
    setState(
      () => _billFilled = (
        category: null,
        amount: '',
        date: null,
        description: description,
      ),
    );
  }

  /// Rows for the bills now attached: a new one for each new bill, and the
  /// rows of bills taken off dropped.
  void _syncBillRows(List<PickedAttachment> files) {
    final keep = Set<PickedAttachment>.identity()..addAll(files);
    for (final file in [..._billRows.keys]) {
      if (!keep.contains(file)) _billRows.remove(file)!.dispose();
    }
    for (final file in files) {
      _billRows.putIfAbsent(file, () => _BillRow(_onBillRowChanged));
    }
  }

  void _onBillRowChanged() {
    if (_page == _QuickPage.applyReimbursement) _applyBillReads();
  }

  Future<void> _pickBillDate(_BillRow row) async {
    final today = _dateOnly(DateTime.now());
    final picked = await showDatePicker(
      context: context,
      initialDate: row.date ?? today,
      firstDate: today.subtract(const Duration(days: 365)),
      lastDate: today,
      builder: _pickerTheme,
    );
    if (picked == null || !mounted) return;
    row.date = picked;
    _applyBillReads();
  }

  static String _amountText(double amount) =>
      amount.toStringAsFixed(amount == amount.roundToDouble() ? 0 : 2);

  /// "28 Nov – 20 Dec" across these dates, or the one day they share.
  String? _spanOf(Iterable<DateTime?> dates) {
    final sorted = [for (final d in dates) ?d]..sort();
    if (sorted.isEmpty) return null;
    return sorted.first == sorted.last
        ? _short(sorted.first)
        : '${_short(sorted.first)} – ${_short(sorted.last)}';
  }

  /// Every bill has its type, date and amount, each type's bills are within
  /// how far back it reaches, nothing is being read, and there's a
  /// description.
  bool get _billsComplete {
    if (_reimbursementReceipts.isEmpty || _billsReading.isNotEmpty) {
      return false;
    }
    final weeks = _billWeeks;
    final typeNames = {for (final t in _reimbursementTypes) t.name};
    return weeks.every(
          (week) =>
              week.start != null &&
              week.bills.every(
                (bill) =>
                    bill.$3.value != null && typeNames.contains(bill.$3.type),
              ),
        ) &&
        _billClaims.every((claim) => claim.section.windowError == null) &&
        _reimbursementDescription.text.trim().isNotEmpty;
  }

  /// Every bill row has its date and amount.
  bool get _billRowsComplete =>
      !_claimForm.billAutofill ||
      _reimbursementReceipts.every((file) {
        final row = _billRows[file];
        return row != null && row.date != null && row.value != null;
      });

  /// A bill's own sheet: the type it goes under, its shop name, or remove it.
  Future<void> _openBillSheet(PickedAttachment file, _BillRow row) async {
    final picked = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (sheetContext) => _BillSheet(
        title: [
          row.vendor ?? 'This bill',
          if (row.value != null) '₹${_amountText(row.value!)}',
          if (row.date != null) _short(row.date!),
        ].join(' · '),
        types: _reimbursementTypes,
        selected: row.type,
      ),
    );
    if (picked == null || !mounted) return;
    if (picked == _BillSheet.remove) {
      _onReceiptsChanged([
        for (final other in _reimbursementReceipts)
          if (!identical(other, file)) other,
      ]);
      return;
    }
    if (picked == _BillSheet.rename) {
      final name = await _askShopName(row.vendor ?? '');
      if (name == null || !mounted) return;
      setState(() => row.vendor = name.isEmpty ? null : name);
      _applyBillReads();
      return;
    }
    setState(() {
      row.type = picked;
      row.typeByPerson = true;
    });
  }

  Future<String?> _askShopName(String current) => showDialog<String>(
    context: context,
    builder: (_) => _ShopNameDialog(current: current),
  );

  /// More bills, up to the most one upload takes.
  Future<void> _addMoreBills() async {
    final room = _claimForm.maxReceipts - _reimbursementReceipts.length;
    if (room <= 0) return;
    final picked = await pickAttachments(
      context,
      limit: room,
      photoSide: billPhotoSide,
      photoQuality: billPhotoQuality,
    );
    if (picked.isEmpty || !mounted) return;
    _onReceiptsChanged([..._reimbursementReceipts, ...picked]);
  }

  /// Types whose bills are all shown (the rest show their first four).
  final Set<String> _openSections = {};

  /// The claim form where bills are read (features.billAutofill): the bills
  /// by type, each type with its total, cap and dates, one claim per type.
  Widget _billsClaimForm() {
    if (_reimbursementReceipts.isEmpty) {
      return _HubScaffold(
        key: const ValueKey('apply-reimbursement'),
        title: 'Reimbursement',
        onBack: _back,
        profileAction: widget.profileAction,
        onNotifications: widget.onNotifications,
        onQuickCreate: _showQuickCreateComingSoon,
        backgroundColor: const Color(0xFFF7F7F9),
        children: [
          _BillsIntro(
            most: _claimForm.maxReceipts,
            onUpload: _uploadFirstBills,
          ),
        ],
      );
    }
    final weeks = _billWeeks;
    final claims = _billClaims;
    final typeNames = {for (final t in _reimbursementTypes) t.name};
    final needType = weeks.fold(
      0,
      (n, week) =>
          n + week.bills.where((b) => !typeNames.contains(b.$3.type)).length,
    );
    final total = claims.fold(0.0, (sum, claim) => sum + claim.section.claimed);
    final reading = _billsReading.length;
    final count = _reimbursementReceipts.length;
    final label = reading > 0
        ? 'Reading bills…'
        : needType > 0
        ? 'Pick a type for $needType bill${needType == 1 ? '' : 's'}'
        : claims.length > 1
        ? 'Apply · ${claims.length} claims'
        : 'Apply Reimbursement';
    return _HubScaffold(
      key: const ValueKey('apply-reimbursement'),
      title: 'Reimbursement',
      onBack: _back,
      profileAction: widget.profileAction,
      onNotifications: widget.onNotifications,
      onQuickCreate: _showQuickCreateComingSoon,
      footer: _FormSubmitBar(
        label: label,
        enabled: _billsComplete && !_submitting,
        busy: _submitting,
        onTap: _submitBills,
      ),
      backgroundColor: const Color(0xFFF7F7F9),
      children: [
        _FormCard(
          children: [
            _BillsSummary(
              key: const ValueKey('bills-summary'),
              count: count,
              span: _spanOf([
                for (final file in _reimbursementReceipts)
                  _billRows[file]?.date,
              ]),
              total: total,
              claims: claims.length,
              needType: needType,
              reading: reading,
              canAdd: count < _claimForm.maxReceipts,
              most: _claimForm.maxReceipts,
              onAdd: _addMoreBills,
            ),
          ],
        ),
        for (final week in weeks)
          Padding(
            padding: const EdgeInsets.only(top: 10),
            child: _BillWeekCard(
              key: ValueKey(
                'bill-week-${week.start?.toIso8601String() ?? 'none'}',
              ),
              week: week,
              warnings: _weekWarnings(week),
              projectsOn: _claimForm.projects,
              open: _openSections.contains(week.start?.toIso8601String() ?? ''),
              onOpen: () => setState(
                () => _openSections.add(week.start?.toIso8601String() ?? ''),
              ),
              onAddProject: () => _editWeekProject(week),
              onEditProject: (name) => _editWeekProject(week, current: name),
              rowFor: (bill) => _BillRowTile(
                key: ValueKey('bill-row-${bill.$1}'),
                number: bill.$1 + 1,
                row: bill.$3,
                reading: _billsReading.contains(bill.$2),
                dateLabel: bill.$3.date == null ? null : _short(bill.$3.date!),
                onPickDate: () => _pickBillDate(bill.$3),
                onTapName: () => _openBillSheet(bill.$2, bill.$3),
                needsType: !typeNames.contains(bill.$3.type),
                leading: _BillThumb(
                  key: ValueKey('bill-thumb-${bill.$1}'),
                  file: bill.$2,
                  onTap: () => _viewBill(bill.$2),
                ),
                detail: [
                  ?bill.$3.type,
                  if (_claimForm.projects) ?bill.$3.project,
                ].join(' · '),
              ),
            ),
          ),
        const SizedBox(height: 10),
        _FormCard(
          children: [
            _LeaveFieldLabel('Description'),
            _FormTextArea(
              controller: _reimbursementDescription,
              height: 65.6,
              hintText: 'Brief description...',
            ),
          ],
        ),
      ],
    );
  }

  Future<void> _submitBills() async {
    if (_submitting || !_billsComplete) return;
    setState(() => _submitting = true);
    try {
      final claims = _billClaims;
      final sent = await widget.bloc.add(
        SubmitReimbursementBatch(
          parts: [
            for (final claim in claims)
              ClaimBatchPart(
                category: claim.section.type!.name,
                amount: double.parse(claim.section.total.toStringAsFixed(2)),
                project: claim.project,
                bills: [
                  for (final bill in claim.section.bills)
                    (
                      date: bill.$3.date,
                      amount: bill.$3.value,
                      vendor: bill.$3.vendor,
                    ),
                ],
                receipts: [
                  for (final bill in claim.section.bills)
                    (name: bill.$2.name, bytes: bill.$2.bytes),
                ],
                refs: [
                  for (final bill in claim.section.bills)
                    _billReads[bill.$2]?.ref,
                ],
              ),
          ],
          note: _reimbursementDescription.text.trim(),
        ),
      );
      if (!mounted || !sent) return;
      final count = _reimbursementReceipts.length;
      final all = _spanOf([
        for (final file in _reimbursementReceipts) _billRows[file]?.date,
      ]);
      final total = claims.fold(0.0, (sum, c) => sum + c.section.claimed);
      _showSubmitted(
        RequestSummary(
          screenTitle: 'Reimbursement',
          successTitle: 'Sent for approval',
          successBody:
              '$count bill${count == 1 ? '' : 's'}${all == null ? '' : ' · $all'} · ${_money(total)}',
          rows: [
            for (final claim in claims)
              SummaryRow(
                '${_weekLabel(claim.week)} · ${claim.section.type!.name}',
                [
                  _money(claim.section.claimed),
                  if (claim.project.isNotEmpty) claim.project,
                  '${claim.section.bills.length} bill${claim.section.bills.length == 1 ? '' : 's'}',
                ].join(' · '),
              ),
          ],
          reason: _reimbursementDescription.text.trim(),
        ),
        _QuickPage.reimbursements,
      );
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Widget _applyReimbursementForm() {
    return _HubScaffold(
      key: const ValueKey('apply-reimbursement'),
      title: 'Reimbursement',
      onBack: _back,
      profileAction: widget.profileAction,
      onNotifications: widget.onNotifications,
      onQuickCreate: _showQuickCreateComingSoon,
      footer: _FormSubmitBar(
        label: 'Apply Reimbursement',
        enabled:
            _reimbursementComplete && !_submitting && _billsReading.isEmpty,
        busy: _submitting,
        onTap: _submitReimbursementApplication,
      ),
      backgroundColor: const Color(0xFFF7F7F9),
      children: [
        _FormCard(
          children: [
            _LeaveFieldLabel('Expense Category'),
            _LeaveDropdownField(
              value: _reimbursementCategory ?? 'Select category',
              filled: _reimbursementCategory != null,
              onTap: _pickReimbursementCategory,
            ),
            if (_claimForm.projects) ...[
              const SizedBox(height: 16),
              const _OptionalFieldLabel('Project name'),
              _FormTextField(
                key: const ValueKey('reimbursement-project'),
                controller: _reimbursementProject,
                hintText: 'e.g. Mumbai client demo',
              ),
            ],
            const SizedBox(height: 16),
            _LeaveFieldLabel(
              _claimForm.maxReceipts > 1 ? 'Total amount (₹)' : 'Amount (₹)',
            ),
            _FormTextField(
              controller: _reimbursementAmount,
              hintText: 'Enter amount',
              keyboardType: const TextInputType.numberWithOptions(
                decimal: true,
              ),
            ),
            if (_reimbursementCapError != null) ...[
              const SizedBox(height: 8),
              Text(
                _reimbursementCapError!,
                style: const TextStyle(
                  color: Color(0xFFC4382E),
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
            const SizedBox(height: 16),
            _LeaveFieldLabel('Date'),
            _LeaveDropdownField(
              value: _reimbursementDate == null
                  ? 'Select date'
                  : _short(_reimbursementDate!),
              filled: _reimbursementDate != null,
              onTap: _pickReimbursementDate,
            ),
            const SizedBox(height: 16),
            _LeaveFieldLabel('Description'),
            _FormTextArea(
              controller: _reimbursementDescription,
              height: 65.6,
              hintText: 'Brief description...',
            ),
            const SizedBox(height: 16),
            ..._reimbursementReceiptsBlock(),
          ],
        ),
      ],
    );
  }

  /// The receipts: a grid of several where the company allows it, else one.
  List<Widget> _reimbursementReceiptsBlock() => [
    if (_claimForm.maxReceipts > 1) ...[
      _OptionalFieldLabel(
        'Receipts',
        trailing: _reimbursementReceipts.isEmpty
            ? 'up to ${_claimForm.maxReceipts}'
            : '${_reimbursementReceipts.length} added',
      ),
      _ReceiptsField(
        files: _reimbursementReceipts,
        limit: _claimForm.maxReceipts,
        onChanged: _onReceiptsChanged,
        smallPhotos: _claimForm.billAutofill,
      ),
    ] else ...[
      _LeaveFieldLabel('Receipt'),
      _ReceiptUploadField(
        fileName: _reimbursementReceipts.isEmpty
            ? null
            : _reimbursementReceipts.first.name,
        onPicked: (file) =>
            _onReceiptsChanged(file == null ? const [] : [file]),
        smallPhotos: _claimForm.billAutofill,
      ),
    ],
    if (_claimForm.billAutofill)
      for (final (index, file) in _reimbursementReceipts.indexed)
        if (_billRows[file] case final row?)
          _BillRowTile(
            key: ValueKey('bill-row-$index'),
            number: index + 1,
            row: row,
            reading: _billsReading.contains(file),
            dateLabel: row.date == null ? null : _short(row.date!),
            onPickDate: () => _pickBillDate(row),
          ),
  ];

  Future<void> _pickReimbursementCategory() async {
    final picked = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (sheetContext) => _LeavePickerSheet(
        options: _reimbursementTypes.map((type) => type.name).toList(),
        selected: _reimbursementCategory,
        trailingLabels: {
          for (final type in _reimbursementTypes)
            type.name: [
              if (type.maxLimit > 0) 'up to ₹${formatDays(type.maxLimit)}',
              type.backdateDays == 0
                  ? 'today only'
                  : '${type.backdateDays}d back',
            ].join(' · '),
        },
      ),
    );
    if (picked == null || !mounted) return;
    setState(() {
      _reimbursementCategory = picked;
      // The new type may not reach back as far as the date already chosen.
      final date = _reimbursementDate;
      final type = _pickedReimbursementType;
      if (!_claimForm.billAutofill &&
          date != null &&
          type != null &&
          date.isBefore(
            type.earliestClaimableFrom(_dateOnly(DateTime.now())),
          )) {
        _reimbursementDate = null;
      }
    });
  }

  Future<void> _pickReimbursementDate() async {
    final today = _dateOnly(DateTime.now());
    final initial = _reimbursementDate ?? today;
    // Only as far back as this type allows — the server refuses anything older.
    final earliest =
        _pickedReimbursementType?.earliestClaimableFrom(today) ??
        today.subtract(const Duration(days: 365));
    final picked = await showDatePicker(
      context: context,
      initialDate: initial.isAfter(today) || initial.isBefore(earliest)
          ? today
          : initial,
      firstDate: earliest,
      lastDate: today,
      builder: _pickerTheme,
    );
    if (picked == null || !mounted) return;
    setState(() => _reimbursementDate = picked);
  }

  Future<void> _submitReimbursementApplication() async {
    // One tap files one request: a second while the first is still in
    // flight files a duplicate the manager then has to sort out.
    if (_submitting) return;
    setState(() => _submitting = true);
    try {
      if (!_reimbursementComplete) return;
      final date = _reimbursementDate!;
      final category = _reimbursementCategory!;
      final amount = double.parse(_reimbursementAmount.text.trim());
      final sent = await widget.bloc.add(
        SubmitReimbursementApplication(
          expenseDate: date,
          amount: amount.toStringAsFixed(2),
          category: category,
          receipts: [
            for (final file in _reimbursementReceipts)
              (name: file.name, bytes: file.bytes),
          ],
          project: _claimForm.projects ? _reimbursementProject.text.trim() : '',
          note: _reimbursementDescription.text.trim(),
          bills: _claimForm.billAutofill
              ? [
                  for (final file in _reimbursementReceipts)
                    (
                      date: _billRows[file]?.date,
                      amount: _billRows[file]?.value,
                      vendor: _billRows[file]?.vendor,
                    ),
                ]
              : const [],
          receiptRefs: _claimForm.billAutofill
              ? [
                  for (final file in _reimbursementReceipts)
                    _billReads[file]?.ref,
                ]
              : const [],
        ),
      );
      if (!mounted || !sent) return;
      _showSubmitted(
        RequestSummary(
          screenTitle: 'Reimbursement',
          successTitle: 'Reimbursement Applied',
          successBody: 'Your claim has been sent for review',
          rows: [
            SummaryRow('Category', category),
            if (_claimForm.projects &&
                _reimbursementProject.text.trim().isNotEmpty)
              SummaryRow('Project', _reimbursementProject.text.trim()),
            SummaryRow('Expense Date', _summaryDate(date)),
            SummaryRow('Amount', _money(amount)),
          ],
          reason: _reimbursementDescription.text.trim(),
          documentName: _reimbursementReceipts.isEmpty
              ? null
              : _reimbursementReceipts.first.name,
          moreDocuments: [
            for (final file in _reimbursementReceipts.skip(1))
              (name: file.name, url: null),
          ],
        ),
        _QuickPage.reimbursements,
      );
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Widget _policies() {
    final companyPolicies = _companyPolicies ?? const <PolicyDocument>[];
    return _HubScaffold(
      key: const ValueKey('policies'),
      title: 'Policies',
      onBack: _back,
      profileAction: widget.profileAction,
      onNotifications: widget.onNotifications,
      onQuickCreate: _showQuickCreateComingSoon,
      backgroundColor: const Color(0xFFF7F7F9),
      children: [
        // One list, one treatment — the coloured icon tiles made four policies
        // read as four unrelated products.
        // The company's own policies when it has any; the built-in ones,
        // written from its rules, when it has none.
        if (_companyPolicies == null && _policiesFetching)
          const Padding(
            key: ValueKey('policies-loading'),
            padding: EdgeInsets.symmetric(vertical: 48),
            child: Center(child: CircularProgressIndicator(strokeWidth: 2.5)),
          )
        else if (companyPolicies.isNotEmpty)
          ...companyPolicies.map(
            (policy) => Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: _PolicyRow(
                key: ValueKey('policy-row-${policy.key}'),
                label: policyHeading(policy.title),
                subtitle: policy.summary,
                onTap: () => setState(() {
                  _companyPolicy = policy;
                  _policy = null;
                  _policyReturnPage = _QuickPage.policies;
                  _page = _QuickPage.policy;
                }),
              ),
            ),
          )
        else
          ..._policiesData.map(
            (policy) => Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: _PolicyRow(
                label: '${policy.title} policy',
                onTap: () => setState(() {
                  _policy = policy;
                  _companyPolicy = null;
                  _policyReturnPage = _QuickPage.policies;
                  _page = _QuickPage.policy;
                }),
              ),
            ),
          ),
      ],
    );
  }

  /// One of the company's own policies, in its own words.
  Widget _companyPolicyDetail(PolicyDocument policy) {
    final updatedAt = policy.updatedAt;
    return _HubScaffold(
      key: ValueKey('company-policy-${policy.key}'),
      title: policyHeading(policy.title),
      onBack: _back,
      profileAction: widget.profileAction,
      onNotifications: widget.onNotifications,
      onQuickCreate: _showQuickCreateComingSoon,
      backgroundColor: const Color(0xFFF7F7F9),
      children: [
        Text(policy.title, style: _QText.heroSmall),
        if (policy.summary.isNotEmpty) ...[
          const SizedBox(height: 6),
          Text(
            policy.summary,
            style: const TextStyle(color: _Q.inkSoft, fontSize: 13),
          ),
        ],
        if (updatedAt != null) ...[
          const SizedBox(height: 4),
          Text(
            policyUpdatedLabel(updatedAt),
            style: const TextStyle(color: _Q.inkFaint, fontSize: 12),
          ),
        ],
        const SizedBox(height: 16),
        PolicyBodyView(body: policy.body),
      ],
    );
  }

  Widget _policyDetail() {
    final companyPolicy = _companyPolicy;
    if (companyPolicy != null) return _companyPolicyDetail(companyPolicy);
    final policy = _policy!;
    // Written from what HR saved, so the app never states a rule the policy
    // does not. Paragraphs are separated by blank lines in the source text.
    final body = switch (policy.title) {
      'Leave' => _leavePolicyText(),
      'Attendance' => _attendancePolicyText(),
      'Overtime' => _overtimePolicyText(),
      'Reimbursement' || 'Claims' => _claimsPolicyText(),
      _ => policy.body,
    };
    final paragraphs = body
        .split('\n\n')
        .map((part) => part.trim())
        .where((part) => part.isNotEmpty)
        .toList();
    return _HubScaffold(
      key: ValueKey('policy-${policy.title}'),
      title: '${policy.title} policy',
      onBack: _back,
      profileAction: widget.profileAction,
      onNotifications: widget.onNotifications,
      onQuickCreate: _showQuickCreateComingSoon,
      backgroundColor: const Color(0xFFF7F7F9),
      children: [
        Text(policy.title, style: _QText.heroSmall),
        const SizedBox(height: 6),
        const Text(
          'As your company has it set up today.',
          style: TextStyle(color: _Q.inkSoft, fontSize: 13),
        ),
        const SizedBox(height: 16),
        for (final paragraph in paragraphs) ...[
          _FormCard(
            children: [
              Text(
                paragraph,
                style: const TextStyle(
                  color: Color(0xFF2A2A2A),
                  fontSize: 14.5,
                  height: 1.6,
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
        ],
        // "Speak to HR": a question about the policy goes to the Support Desk.
        RaiseTicketLink(
          label: 'Ask HR about this policy',
          about: 'A question about the ${policy.title} policy:',
        ),
      ],
    );
  }

  /// The leave policy in words, from the types HR runs and the windows set.
  String _leavePolicyText() {
    final types = widget.dashboard.shift.leaveTypes;
    if (types.isEmpty) {
      return 'Your leave types and balances are set by HR. Check the Leave '
          'screen for what you have left this year.';
    }
    final lines = <String>[];
    for (final type in types) {
      final balance = _balanceFor(type.name);
      final allowance = type.unpaid
          ? '${type.name} — unpaid: each day of it is taken off your pay'
          : balance == null
          ? type.name
          : '${type.name} — ${formatDays(balance.total)} days a year, '
                '${formatDays(balance.remaining)} left';
      final window = type.allowBackdated && type.backdatedDays > 0
          ? 'Can be applied up to ${type.advanceDays} days ahead, or up to '
                '${type.backdatedDays} days after the fact.'
          : 'Can be applied up to ${type.advanceDays} days ahead, and not for '
                'a day already past.';
      lines.add('$allowance.\n$window');
    }
    return '${lines.join('\n\n')}\n\nWeek-offs and company holidays inside a '
        'leave range are not counted against your balance.';
  }

  /// Attendance in words, from the shift HR saved for this employee.
  String _attendancePolicyText() {
    final shift = widget.dashboard.shift;
    final correction = shift.correction;
    final days = <String>[
      for (var index = 0; index < 7; index++)
        if (shift.isWeekOffWeekday(index)) _fullWeekdayNames[index],
    ];
    return [
      if (shift.startTime.isNotEmpty && shift.endTime.isNotEmpty)
        'Your shift runs ${shift.startTime}–${shift.endTime}'
            '${shift.name.isEmpty ? '' : ' (${shift.name})'}.',
      'A day counts as a full day at ${formatDays(shift.minFullDayHours)} '
          'hours and as a half day at ${formatDays(shift.minHalfDayHours)}.',
      switch ((shift.lateMarkingEnabled, shift.earlyMarkingEnabled)) {
        (true, true) =>
          'You are marked late after ${shift.lateGraceMinutes} minutes past '
              'the start, and as an early-out if you leave more than '
              '${shift.earlyOutGraceMinutes} minutes before the end.',
        (true, false) =>
          'You are marked late after ${shift.lateGraceMinutes} minutes past '
              'the start. Leaving early is not marked.',
        (false, true) =>
          'You are marked as an early-out if you leave more than '
              '${shift.earlyOutGraceMinutes} minutes before the end. Arriving '
              'late is not marked.',
        (false, false) => 'Arriving late or leaving early is not marked.',
      },
      if (days.isNotEmpty) 'Week-offs: ${days.join(', ')}.',
      if (correction.punchFormat.isNotEmpty)
        'Punches are captured by ${correction.punchFormat}.',
      if (correction.triggers.isNotEmpty)
        'A correction can be raised for: '
            '${correction.triggers.join(', ').toLowerCase()} — up to '
            '${correction.backdateDays} days back.',
      'Week-offs and company holidays are not up for correction; claim '
          'overtime if you worked one.',
    ].join('\n\n');
  }

  /// Overtime in words: whether it is open to this employee, what each
  /// duration is worth as comp-off, and how far back it may go.
  String _overtimePolicyText() {
    final shift = widget.dashboard.shift;
    if (!widget.dashboard.overtimeEnabled) {
      return 'Overtime is not enabled for your team. If you think it should '
          'be, ask HR through the Support Desk below.';
    }
    return [
      'Overtime is claimed as a full day or a half day, and needs your '
          "manager's approval.",
      'A full day is ${formatDays(shift.minFullDayHours)} hours and a half '
          'day ${formatDays(shift.minHalfDayHours)}.',
      'You choose how it is compensated: overtime pay with your salary, or '
          'comp-off leave — 1 day for a full day, 0.5 for a half day.',
      'Claims reach back up to ${shift.overtimeBackdateDays} days.',
    ].join('\n\n');
  }

  /// Claims in words, from the reimbursement types HR set up.
  String _claimsPolicyText() {
    final types = widget.dashboard.reimbursementTypes;
    if (types.isEmpty) {
      return 'Your company has not set up reimbursement types yet.';
    }
    return [
      for (final type in types)
        [
          type.name,
          if (type.description.isNotEmpty) type.description,
          type.maxLimit > 0
              ? 'Capped at ${_money(type.maxLimit)} per claim.'
              : 'No cap per claim.',
          type.backdateDays > 0
              ? 'Can be claimed up to ${type.backdateDays} days after the '
                    'expense.'
              : 'Must be claimed on the day of the expense.',
        ].join(' — '),
    ].join('\n\n');
  }

  Widget _calendar() {
    final days = _attendanceDays();
    return _HubScaffold(
      key: const ValueKey('calendar'),
      title: 'Attendance',
      onBack: _back,
      profileAction: widget.profileAction,
      onNotifications: widget.onNotifications,
      onQuickCreate: _showQuickCreateComingSoon,
      backgroundColor: const Color(0xFFF7F7F9),
      children: [
        Row(
          children: [
            AttendanceCalendarArrow(
              onPressed: () => _changeAttendanceMonth(-1),
              asset: 'assets/icons/calendar_chevron_prev.svg',
            ),
            Expanded(
              // Tapping the month name is how you back out of a filtered
              // list — the same gesture that opened it, in reverse.
              child: GestureDetector(
                onTap: () => setState(() {
                  _attendanceFilter = null;
                  _selectedCalendarDay = null;
                }),
                behavior: HitTestBehavior.opaque,
                child: Text(
                  '${_monthName(_attendanceMonth.month)} ${_attendanceMonth.year}',
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    color: Color(0xFF2A2A2A),
                    fontSize: 16,
                    fontWeight: FontWeight.w400,
                  ),
                ),
              ),
            ),
            Opacity(
              opacity: _canPageAttendanceForward ? 1 : .3,
              child: AttendanceCalendarArrow(
                onPressed: _canPageAttendanceForward
                    ? () => _changeAttendanceMonth(1)
                    : null,
                asset: 'assets/icons/calendar_chevron_next.svg',
              ),
            ),
          ],
        ),
        const SizedBox(height: 24),
        AttendanceFilterChips(
          selected: _attendanceFilter,
          counts: {
            for (final filter in AttendanceFilter.values)
              filter: days
                  .where((day) => matchesAttendanceFilter(day, filter))
                  .length,
          },
          // A new filter is a new question, so the day opened under the last
          // one closes with it rather than following the list around.
          onChanged: (filter) => setState(() {
            _attendanceFilter = filter;
            _selectedCalendarDay = null;
          }),
        ),
        const SizedBox(height: 16),
        if (_attendanceFilter != null) ...[
          // A heading opens the days it covers (node 3214:40887): each with
          // its punches, and a tap opens the day's details in a sheet.
          if (!days.any(
            (day) => matchesAttendanceFilter(day, _attendanceFilter),
          ))
            const _HubEmptyState(
              iconAsset: 'assets/icons/action_card_leave_calendar.png',
              text: 'Nothing under this heading this month.',
            ),
          ...days
              .where((day) => matchesAttendanceFilter(day, _attendanceFilter))
              .map(
                (day) => Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: AttendanceListCard(
                    day: day,
                    today: _sameDay(day.date, DateTime.now()),
                    pendingNotice: _pendingNoticeFor(day),
                    singlePunch: widget.dashboard.shift.singlePunchDay,
                    autoPresent:
                        widget.dashboard.shift.markedPresentAutomatically,
                    onTap: () => _showAttendanceDaySheet(day),
                  ),
                ),
              ),
        ] else ...[
          AttendanceMonthGrid(
            month: _attendanceMonth,
            days: days,
            filter: _attendanceFilter,
            selectedDate: _selectedCalendarDay?.date,
            onTap: _openAttendanceDay,
          ),
          if (_calendarDetailDay(days) case final detail?) ...[
            const SizedBox(height: 16),
            AttendanceDayDetail(
              day: detail,
              actions: _actionsForDay(detail),
              pendingNotice: _pendingNoticeFor(detail),
              blockedReason: _correctionBlockedReason(detail),
              singlePunch: widget.dashboard.shift.singlePunchDay,
              autoPresent: widget.dashboard.shift.markedPresentAutomatically,
            ),
          ],
        ],
      ],
    );
  }

  /// Day shown in the detail strip under the grid: the tapped day when one is
  /// selected, otherwise today (only when today falls in the shown month).
  ///
  /// [todayFallback] is off for the filtered list, which shows a day only
  /// once it has been tapped.
  AttendanceDayView? _calendarDetailDay(
    List<AttendanceDayView> days, {
    bool todayFallback = true,
  }) {
    if (_selectedCalendarDay case final selected?) {
      return days
              .where((day) => _sameDay(day.date, selected.date))
              .firstOrNull ??
          selected;
    }
    if (!todayFallback) return null;
    final now = DateTime.now();
    if (_attendanceMonth.year != now.year ||
        _attendanceMonth.month != now.month) {
      return null;
    }
    return days.where((day) => _sameDay(day.date, now)).firstOrNull;
  }

  /// The shown month's days, from [data] when given (the bloc's, newer
  /// than this widget's while a rebuild is on its way).
  List<AttendanceDayView> _attendanceDays([ManagerDashboard? data]) {
    final dashboard = data ?? widget.dashboard;
    return buildAttendanceDays(
      month: _attendanceMonth,
      records: dashboard.attendance,
      serverDays: dashboard.serverDays,
      regularizations: dashboard.regularizations,
      leaves: dashboard.myLeaves,
      holidays: dashboard.holidays,
      overtime: dashboard.myOvertime,
      shift: dashboard.shift,
      joinedOn: DateTime.tryParse(widget.bloc.session.user.joiningDate ?? ''),
    );
  }

  /// How far ahead attendance can be paged. There is nothing recorded in the
  /// future, and the arrows used to run on for ever.
  static const _attendanceMonthsAhead = 6;

  bool get _canPageAttendanceForward {
    final now = DateTime.now();
    final furthest = DateTime(now.year, now.month + _attendanceMonthsAhead);
    return DateTime(
      _attendanceMonth.year,
      _attendanceMonth.month + 1,
    ).isBefore(DateTime(furthest.year, furthest.month + 1));
  }

  Future<void> _changeAttendanceMonth(int delta) async {
    final month = DateTime(
      _attendanceMonth.year,
      _attendanceMonth.month + delta,
    );
    final now = DateTime.now();
    final furthest = DateTime(now.year, now.month + _attendanceMonthsAhead);
    if (month.isAfter(furthest)) return;
    // The bloc turns to the month as the read starts, before this rebuild.
    final load = widget.bloc.add(LoadAttendanceMonth(month));
    setState(() => _selectedCalendarDay = null);
    await load;
  }

  /// Tapping a day selects it; the detail strip below the grid then shows its
  /// punches and, when a correction is possible, the link that opens the form.
  /// A day from a heading's list, opened in a sheet (node 3214:40887) rather
  /// than at the foot of the list, so the list stays where it was.
  Future<void> _showAttendanceDaySheet(AttendanceDayView day) async {
    await showModalBottomSheet<void>(
      context: context,
      backgroundColor: const Color(0xFFF7F7F9),
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      builder: (sheetContext) => SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: const Color(0xFFE5E7EB),
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
              const SizedBox(height: 20),
              AttendanceDayDetail(
                day: day,
                // An action closes this sheet first: the correction form is
                // a sheet of its own, and two stacked read as one jammed.
                actions: [
                  for (final action in _actionsForDay(day))
                    AttendanceDayAction(
                      label: action.label,
                      onTap: () {
                        Navigator.of(sheetContext).pop();
                        action.onTap();
                      },
                    ),
                ],
                pendingNotice: _pendingNoticeFor(day),
                blockedReason: _correctionBlockedReason(day),
                singlePunch: widget.dashboard.shift.singlePunchDay,
                autoPresent: widget.dashboard.shift.markedPresentAutomatically,
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _openAttendanceDay(AttendanceDayView day) {
    setState(() {
      if (day.kind == AttendanceKind.attention) {
        _selectedCalendarDay = day;
        return;
      }
      _selectedCalendarDay = _sameDay(_selectedCalendarDay?.date, day.date)
          ? null
          : day;
    });
  }

  /// Why this day cannot be regularised, or null when it can. Everything here
  /// mirrors what the server enforces, so the button is never a dead end: HR
  /// chooses which of the four cases may be corrected and how far back a
  /// request may reach, both under Shifts › Attendance correction.
  /// What the tapped day lets you do, in the order they are offered. Each
  /// entry is gated by the same policy the server enforces, so a button never
  /// opens a form that the request would be refused from.
  List<AttendanceDayAction> _actionsForDay(AttendanceDayView day) {
    // A request already with the manager replaces every action.
    if (_pendingNoticeFor(day) != null) return const [];
    // A leave can be taken back from its day as far back as its type can be
    // applied for: a pending one is withdrawn, an approved one is asked of
    // the manager. Further back it is HR's to undo.
    if (day.leave case final leave? when _leaveCancellable(leave)) {
      return [
        // Node 2112:69218: the same outlined button as Apply leave.
        AttendanceDayAction(
          label: _cancelActionLabel(leave),
          onTap: () => _cancelLeave(day),
        ),
      ];
    }
    // A day that can be corrected offers only that. Leave is what you do with
    // a day that has nothing to fix — a future date, mainly — so offering both
    // at once asks the wrong question of a day that has already gone wrong.
    if (_correctionBlockedReason(day) == null) {
      return [
        AttendanceDayAction(
          label: 'Request Correction',
          onTap: () => _showRegularization(day),
        ),
      ];
    }
    return [
      if (_leaveApplicable(day))
        AttendanceDayAction(
          label: 'Apply Leave',
          onTap: () => _applyLeaveFor(day.date),
        ),
    ];
  }

  /// Whether a leave can be taken back now, as the server rules it: a
  /// pending or an approved one (not one whose cancellation is already with
  /// the manager), as far back as its type can be applied for. Its own first
  /// day and later always (plans change in the morning); an earlier start
  /// only inside the type's backdating window. A month whose payroll has run
  /// is refused by the server, which says so.
  bool _leaveCancellable(LeaveRequest leave) {
    if (leave.decision != LeaveDecision.pending &&
        leave.decision != LeaveDecision.approved) {
      return false;
    }
    if (leave.cancellationPending) return false;
    final today = _dateOnly(DateTime.now());
    final start = _dateOnly(leave.start);
    if (!start.isBefore(today)) return true;
    LeaveTypeWindow? type;
    for (final item in widget.dashboard.shift.leaveTypes) {
      if (item.key == leave.typeKey) type = item;
    }
    if (type == null || !type.allowBackdated) return false;
    // Whole days between two local midnights, a DST hour either way.
    final daysAgo = (today.difference(start).inHours / 24).round();
    return daysAgo <= type.backdatedDays;
  }

  /// A pending leave is cancelled outright; an approved one is asked of the
  /// manager.
  String _cancelActionLabel(LeaveRequest leave) =>
      leave.decision == LeaveDecision.approved
      ? 'Request cancellation'
      : 'Cancel Leave';

  /// What the employee hears once the server has taken the cancel: a pending
  /// leave is gone; an approved one waits on the manager.
  String _cancelToast(LeaveRequest leave) =>
      leave.decision == LeaveDecision.approved
      ? 'Cancellation sent to your manager'
      : 'Leave successfully canceled';

  /// Takes a leave back from its day: a note for the manager, then the
  /// request; the day is plain again once the server agrees, and a toast says
  /// so (nodes 2112:69787 and 2112:69226). An approved leave stays on the day
  /// until the manager agrees.
  Future<void> _cancelLeave(AttendanceDayView day) async {
    final leave = day.leave;
    if (leave == null) return;
    final done = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (sheetContext) => _CancelLeaveSheet(
        day: _dateOnly(day.date),
        requestOnly: leave.decision == LeaveDecision.approved,
        onSubmit: (note) => widget.bloc.add(CancelLeave(leave.id, note: note)),
      ),
    );
    if (!mounted || done != true) return;
    showAppToast(context, _cancelToast(leave));
  }

  /// Whether this day is one a leave request can still be made for.
  bool _leaveApplicable(AttendanceDayView day) {
    if (day.beforeJoining) return false;
    switch (day.kind) {
      // A day already worked is not one to take leave on.
      case AttendanceKind.present:
      case AttendanceKind.halfDay:
      case AttendanceKind.leaveApproved:
      case AttendanceKind.leaveWithoutPay:
      case AttendanceKind.leavePending:
      case AttendanceKind.holiday:
      case AttendanceKind.weekoff:
        return false;
      default:
        break;
    }
    // The windows HR set per type decide the rest, so a date outside every
    // one of them offers nothing rather than opening a form that would be
    // refused.
    return _leaveTypesFor(day.date).isNotEmpty;
  }

  /// The amber line shown while a request for this day is with the manager.
  String? _pendingNoticeFor(AttendanceDayView day) {
    if (day.leave?.cancellationPending ?? false) {
      return 'Cancellation requested. Your manager will decide; the leave '
          'stays approved until then.';
    }
    if (day.correctionPending) {
      return 'Your missed punched request is currently under review by your '
          'manager for this day.';
    }
    // A leave still with the manager and yet to begin is not a notice: the
    // day wears its "Leave Applied" tag and offers to take it back (node
    // 2112:69787). Once it has begun there is nothing to do but wait.
    if (day.kind == AttendanceKind.leavePending &&
        !(day.leave != null && _leaveCancellable(day.leave!))) {
      return 'Your leave request is currently under review by your manager '
          'for this day.';
    }
    return null;
  }

  String? _correctionBlockedReason(AttendanceDayView day) {
    final rules = widget.dashboard.shift.correction;
    final today = _dateOnly(DateTime.now());
    final date = _dateOnly(day.date);

    // Not theirs yet: nothing was due, so there is nothing to put right.
    if (day.beforeJoining) {
      return 'Before your joining date — there is nothing to record or '
          'correct.';
    }
    if (date.isAfter(today)) return 'A future day cannot be regularised.';
    if (day.correctionPending) {
      return 'A correction for this day is already with your manager.';
    }
    if (day.regularization?.status.toLowerCase() == 'approved') {
      return 'This day has already been corrected.';
    }
    // Nothing to correct on a day nobody was due to work. Overtime is the
    // route for a week-off or holiday that was actually worked.
    if (day.kind == AttendanceKind.weekoff) {
      return 'This is a week-off — claim overtime if you worked it.';
    }
    if (day.kind == AttendanceKind.holiday) {
      return 'This is a company holiday — claim overtime if you worked it.';
    }
    if (day.kind == AttendanceKind.leaveApproved ||
        day.kind == AttendanceKind.leavePending) {
      return 'This day is booked as leave.';
    }
    if (day.kind == AttendanceKind.leaveWithoutPay) {
      return 'This day is booked as leave without pay.';
    }
    if (date.isBefore(rules.earliestFrom(today))) {
      return 'Corrections can only be raised up to '
          '${rules.backdateDays} days back.';
    }
    // Nobody punches on auto punch, so there is no missing punch to put
    // right: the day is present by the shift's own rule.
    if (widget.dashboard.shift.markedPresentAutomatically) {
      return 'This day is marked present by your shift — there is nothing '
          'to correct.';
    }
    // One punch makes the day on a single-punch shift: with it taken there
    // is no punch-out to be missing, and the day is as complete as it gets.
    final singlePunchDone =
        widget.dashboard.shift.singlePunchDay && day.record?.punchIn != null;
    final trigger = widget.dashboard.shift.triggerFor(
      punchIn: day.record?.punchIn,
      punchOut: day.record?.punchOut,
    );
    if (!rules.allows(trigger)) {
      return trigger == 'Both punches present'
          ? singlePunchDone
                ? 'Your punch is recorded — your company does not allow a '
                      'correction for a complete day.'
                : 'Both punches are recorded — your company does not allow a '
                      'correction for a complete day.'
          : '$trigger cannot be corrected under your company policy.';
    }
    return null;
  }

  /// Correction request: the employee supplies the punch times they believe
  /// should be recorded. At least one of the two is required. Routed to their
  /// manager for approval by the backend.
  /// Opens the correction sheet for [dayView].
  ///
  /// The sheet owns its own controller — building it inline meant disposing the
  /// controller the moment the future completed, while the sheet was still
  /// animating out and its field still mounted, which tripped a framework
  /// assertion and put a red screen over the app.
  Future<void> _showRegularization(AttendanceDayView dayView) async {
    final day = _dateOnly(dayView.date);
    final result = await showModalBottomSheet<_CorrectionOutcome>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (dialogContext) => _CorrectionSheet(
        day: day,
        dayView: dayView,
        shift: widget.dashboard.shift,
        leaveBlockedReason: _leaveBlockedReasonFor(day),
        takesTimes: widget.bloc.session.user.correctionTimesEnabled,
        onSubmit: (dayType, note, punchIn, punchOut) => widget.bloc.add(
          SubmitAttendanceRegularization(
            workDate: day,
            dayType: dayType,
            note: note,
            punchIn: punchIn,
            punchOut: punchOut,
          ),
        ),
      ),
    );
    if (result == _CorrectionOutcome.openLeaveForm) _applyLeaveFor(day);
  }

  static String _dateKey(DateTime value) =>
      '${value.year.toString().padLeft(4, '0')}-${value.month.toString().padLeft(2, '0')}-${value.day.toString().padLeft(2, '0')}';
  static String _duration(Duration value) {
    final hours = value.inHours;
    final minutes = value.inMinutes.remainder(60);
    return minutes == 0 ? '${hours}h' : '${hours}h ${minutes}m';
  }

  static String _monthName(int month) => const [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ][month - 1];

  Widget _wizard() {
    final steps = _stepsForCurrentFlow();
    final review = _step == steps.length;
    final step = review ? null : steps[_step];
    final color = _flowColor(_flow);
    return _HubScaffold(
      key: ValueKey('wizard-${_flow.name}-$_step'),
      title: _flowTitle(_flow),
      onBack: _back,
      profileAction: widget.profileAction,
      onNotifications: widget.onNotifications,
      onQuickCreate: _showQuickCreateComingSoon,
      footer: _WizardFooter(
        color: color,
        label: _submitting
            ? 'Submitting…'
            : review
            ? _flowCta(_flow)
            : step!.optional && !_hasStepValue(step)
            ? 'Skip'
            : _step == steps.length - 1
            ? 'Review'
            : 'Continue',
        secondary: review
            ? 'Back to edit'
            : _step > 0
            ? 'Back'
            : null,
        onSecondary: review
            ? _backToEdit
            : _step > 0
            ? _back
            : null,
        secondaryAfter: review || _step > 0,
        onTap: !_submitting && (review || _canContinue(step!))
            ? () => _advance(step)
            : null,
      ),
      children: [
        Row(
          children: List.generate(
            steps.length + 1,
            (index) => Expanded(
              child: Container(
                height: 4,
                margin: EdgeInsets.only(right: index == steps.length ? 0 : 5),
                decoration: BoxDecoration(
                  color: index <= _step ? color : _Q.line,
                  borderRadius: BorderRadius.circular(99),
                ),
              ),
            ),
          ),
        ),
        const SizedBox(height: 28),
        if (review) ...[
          const Text('Review & confirm', style: _QText.heroSmall),
          const SizedBox(height: 6),
          const Text(
            'Check the details below before sending.',
            style: _QText.subtitle,
          ),
          const SizedBox(height: 20),
          _reviewCard(),
          const SizedBox(height: 14),
          _InfoCard(
            "You'll be able to track this under ${_trackLabel(_flow)}.",
          ),
        ] else ...[
          Text(step!.question, style: _QText.heroSmall),
          const SizedBox(height: 6),
          Text(step.subtitle, style: _QText.subtitle),
          const SizedBox(height: 24),
          _stepInput(step, color),
        ],
      ],
    );
  }

  bool _canContinue(_FlowStep step) {
    return switch (step.kind) {
      _StepKind.choice || _StepKind.dropdown => _choice != null,
      _StepKind.text when step.money => _wizardAmountAllowed(),
      _StepKind.text => _text.text.trim().isNotEmpty || step.optional,
      _StepKind.dates => _dateChosen && _wizardLeaveDatesAllowed,
      _StepKind.date => _dateChosen && _wizardSingleDateAllowed,
      _StepKind.upload => true,
    };
  }

  /// A leave range the policy would accept: the right type, inside its window,
  /// and with at least one day that actually costs leave.
  bool get _wizardLeaveDatesAllowed {
    if (_flow != _QuickFlow.leave) return true;
    final type = _answers['Type'] ?? _choice;
    if (type == null) return false;
    return leaveRangeProblem(
          policy: widget.dashboard.shift,
          holidayDates: _holidayKeys,
          typeLabel: type,
          from: _from,
          to: _to,
          today: DateTime.now(),
          maxDays: _maxLeaveApplyDays,
          availableDays: _spendableDays(type),
        ) ==
        null;
  }

  /// The single date an overtime claim or a reimbursement is for.
  bool get _wizardSingleDateAllowed => switch (_flow) {
    _QuickFlow.overtime => _canSelectOvertimeDay(_from),
    _QuickFlow.reimbursement =>
      _wizardReimbursementType == null ||
          !_from.isBefore(
            _dateOnly(
              _wizardReimbursementType!.earliestClaimableFrom(
                _dateOnly(DateTime.now()),
              ),
            ),
          ),
    _ => true,
  };

  /// The reimbursement type picked on the wizard's first step, if any.
  ReimbursementType? get _wizardReimbursementType {
    final name = _answers['Type'] ?? _choice;
    for (final type in _reimbursementTypes) {
      if (type.name == name) return type;
    }
    return null;
  }

  /// A money step is complete when it parses and, for a reimbursement, sits
  /// under the cap on the type that was chosen.
  bool _wizardAmountAllowed() {
    final amount = double.tryParse(_text.text.replaceAll(',', '').trim()) ?? 0;
    if (amount <= 0) return false;
    if (_flow != _QuickFlow.reimbursement) return true;
    return _wizardReimbursementType?.allows(amount) ?? true;
  }

  bool _hasStepValue(_FlowStep step) {
    return switch (step.kind) {
      _StepKind.upload => _uploadBytes != null && _uploadName != null,
      _StepKind.text => _text.text.trim().isNotEmpty,
      _StepKind.choice || _StepKind.dropdown => _choice != null,
      _StepKind.dates || _StepKind.date => _dateChosen,
    };
  }

  Future<void> _advance(_FlowStep? step, {bool skip = false}) async {
    final steps = _stepsForCurrentFlow();
    if (step == null) {
      setState(() => _submitting = true);
      bool submitted;
      if (_flow == _QuickFlow.leave) {
        submitted = await widget.bloc.add(
          SubmitLeaveApplication(
            type: _answers['Type'] ?? 'Casual',
            startDate: _from,
            endDate: _to,
            reason: _answers['Note'] ?? '',
          ),
        );
      } else if (_flow == _QuickFlow.overtime) {
        // The claim has to carry the duration that was chosen — a full day
        // submitted as a half day is filed, and paid back, as the wrong thing.
        // The hours come from the org's shift policy, never a fixed day.
        final shift = widget.dashboard.shift;
        final fullDay = (_answers['Duration'] ?? _choice) == 'Full day';
        final worked = fullDay ? shift.minFullDay : shift.minHalfDay;
        submitted = await widget.bloc.add(
          SubmitOvertimeApplication(
            workDate: _from,
            startTime: _from,
            endTime: _from.add(worked),
            duration: fullDay ? 'full_day' : 'half_day',
            note: _answers['Note'] ?? '',
          ),
        );
      } else {
        submitted = await widget.bloc.add(
          SubmitReimbursementApplication(
            expenseDate: _from,
            amount: _answers['Amount'] ?? '',
            category: _answers['Type'] ?? '',
            receipts: [
              if (_uploadBytes case final bytes?)
                (name: _answers['Bill'] ?? 'receipt', bytes: bytes),
            ],
            note: _answers['Note'] ?? '',
          ),
        );
      }
      if (!mounted) return;
      setState(() {
        _submitting = false;
        if (submitted) _page = _QuickPage.success;
      });
      if (submitted) widget.controller._navigationChanged();
      return;
    }
    if (!skip) {
      switch (step.kind) {
        case _StepKind.choice:
        case _StepKind.dropdown:
          _answers[step.label] = _choice!;
        case _StepKind.text:
          _answers[step.label] = _text.text.trim();
        case _StepKind.dates:
          _answers[step.label] = '${_short(_from)}–${_short(_to)}';
        case _StepKind.date:
          _answers[step.label] = _short(_from);
        case _StepKind.upload:
          _answers[step.label] = _uploadName ?? '';
      }
    }
    setState(() {
      _step = (_step + 1).clamp(0, steps.length);
      _choice = null;
      _text.clear();
      _dateChosen = false;
    });
  }

  Widget _stepInput(_FlowStep step, Color color) {
    return switch (step.kind) {
      _StepKind.choice => Column(
        children: step.options!
            .map(
              (option) => Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: _ChoiceCard(
                  option: option,
                  selected: _choice == option.label,
                  color: color,
                  onTap: () {
                    setState(() => _choice = option.label);
                    Future<void>.delayed(const Duration(milliseconds: 160), () {
                      if (mounted && _choice == option.label) _advance(step);
                    });
                  },
                ),
              ),
            )
            .toList(),
      ),
      _StepKind.dropdown => Container(
        padding: const EdgeInsets.symmetric(horizontal: 16),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: const Color(0xFFE6E6EA)),
        ),
        child: DropdownButtonHideUnderline(
          child: DropdownButton<String>(
            value: _choice,
            isExpanded: true,
            hint: const Text('Select'),
            borderRadius: BorderRadius.circular(14),
            items: step.options!
                .map(
                  (option) => DropdownMenuItem(
                    value: option.label,
                    child: Text(
                      option.label,
                      style: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w600,
                        color: Color(0xFF1A1A1A),
                      ),
                    ),
                  ),
                )
                .toList(),
            onChanged: (value) => setState(() => _choice = value),
          ),
        ),
      ),
      _StepKind.text => TextField(
        controller: _text,
        autofocus: true,
        onChanged: (_) => setState(() {}),
        keyboardType: step.money ? TextInputType.number : TextInputType.text,
        maxLines: step.money ? 1 : 4,
        decoration: InputDecoration(
          prefixText: step.money ? '₹  ' : null,
          hintText: step.placeholder,
          fillColor: Colors.white,
        ),
      ),
      _StepKind.dates => _PaperCard(
        child: _MonthCalendar(
          from: _dateChosen ? _from : null,
          to: _dateChosen ? _to : null,
          firstDate: _leaveWindowStart,
          lastDate: _leaveWindowEnd,
          selectableDayPredicate: _canSelectLeaveDay,
          onPick: (day) => setState(() {
            if (!_dateChosen || !_sameDay(_from, _to)) {
              _from = day;
              _to = day;
              _dateChosen = true;
            } else if (day.isBefore(_from)) {
              _from = day;
            } else {
              final span = day.difference(_from).inDays + 1;
              if (span > _maxLeaveApplyDays) {
                _from = day;
                _to = day;
                return;
              }
              _to = day;
            }
          }),
          selectionLabel: _dateChosen ? _rangeLabel(_from, _to) : null,
        ),
      ),
      _StepKind.date => _PaperCard(
        child: _MonthCalendar(
          from: _dateChosen ? _from : null,
          firstDate: switch (_flow) {
            _QuickFlow.overtime => _overtimeWindowStart,
            _QuickFlow.reimbursement => _reimbursementWindowStart,
            _ => null,
          },
          lastDate: switch (_flow) {
            _QuickFlow.overtime ||
            _QuickFlow.reimbursement => _dateOnly(DateTime.now()),
            _ => null,
          },
          selectableDayPredicate: _flow == _QuickFlow.overtime
              ? _canSelectOvertimeDay
              : _flow == _QuickFlow.reimbursement
              ? (day) {
                  final today = _dateOnly(DateTime.now());
                  if (day.isAfter(today)) return false;
                  // Only as far back as this type allows.
                  final type = _wizardReimbursementType;
                  if (type == null) return true;
                  return !day.isBefore(type.earliestClaimableFrom(today));
                }
              : null,
          onPick: (day) => setState(() {
            _from = day;
            _to = day;
            _dateChosen = true;
          }),
          selectionLabel: _dateChosen
              ? '${_short(_from)} · ${_weekday(_from.weekday)}'
              : null,
        ),
      ),
      _StepKind.upload => _UploadCard(
        color: color,
        tint: _Q.tealTint,
        value: _uploadName,
        bytes: _uploadBytes,
        onChanged: (file) => setState(() {
          _uploadName = file?.name;
          _uploadBytes = file?.bytes;
        }),
      ),
    };
  }

  bool get _hasBillPreview =>
      _flow == _QuickFlow.reimbursement &&
      _uploadBytes != null &&
      _uploadName != null;

  bool get _billIsImage {
    final n = (_uploadName ?? '').toLowerCase();
    return n.endsWith('.jpg') || n.endsWith('.jpeg') || n.endsWith('.png');
  }

  /// Formats a review value — reimbursement amounts get an "Rs." prefix.
  String _reviewValue(String key, String value) {
    if (value.isEmpty) return '—';
    if (key == 'Amount' && _flow == _QuickFlow.reimbursement) {
      return 'Rs. $value';
    }
    return value;
  }

  Widget _reviewCard() {
    // The Bill row is rendered separately as a viewable preview.
    final entries = <MapEntry<String, String>>[
      ..._answers.entries.where((e) => !(_hasBillPreview && e.key == 'Bill')),
      if (_flow == _QuickFlow.leave)
        MapEntry('Approver', widget.dashboard.approverName),
      if (_flow == _QuickFlow.overtime)
        MapEntry('Approver', widget.dashboard.approverName),
    ];
    return _PaperCard(
      child: Column(
        children: [
          ...entries.indexed.map((entry) {
            final isLast = entry.$1 == entries.length - 1 && !_hasBillPreview;
            return Container(
              padding: const EdgeInsets.symmetric(vertical: 12),
              decoration: BoxDecoration(
                border: isLast
                    ? null
                    : const Border(bottom: BorderSide(color: _Q.line)),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: 88,
                    child: Text(entry.$2.key, style: _QText.mini),
                  ),
                  Expanded(
                    child: Text(
                      _reviewValue(entry.$2.key, entry.$2.value),
                      textAlign: TextAlign.right,
                      style: const TextStyle(
                        color: _Q.ink,
                        fontSize: 13.5,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ],
              ),
            );
          }),
          if (_hasBillPreview) _billReviewRow(),
        ],
      ),
    );
  }

  Widget _billReviewRow() {
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Bill', style: _QText.mini),
          const SizedBox(height: 8),
          GestureDetector(
            onTap: _showBillPreview,
            child: Container(
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: _Q.line),
              ),
              clipBehavior: Clip.antiAlias,
              child: _billIsImage
                  ? Column(
                      children: [
                        ConstrainedBox(
                          constraints: const BoxConstraints(maxHeight: 200),
                          child: Image.memory(
                            Uint8List.fromList(_uploadBytes!),
                            width: double.infinity,
                            fit: BoxFit.cover,
                          ),
                        ),
                        _billCaption(
                          Icons.zoom_out_map_rounded,
                          'Tap to view full bill',
                        ),
                      ],
                    )
                  : _billCaption(
                      Icons.picture_as_pdf_rounded,
                      _uploadName ?? 'Bill.pdf',
                    ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _billCaption(IconData icon, String label) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 11),
      child: Row(
        children: [
          Icon(icon, size: 18, color: _Q.inkFaint),
          const SizedBox(width: 9),
          Expanded(
            child: Text(
              label,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                color: _Q.inkSoft,
                fontSize: 12.5,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _showBillPreview() {
    if (_uploadBytes == null) return;
    showDialog<void>(
      context: context,
      barrierColor: Colors.black.withValues(alpha: 0.82),
      builder: (context) => GestureDetector(
        onTap: () => Navigator.of(context).pop(),
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Center(
            child: _billIsImage
                ? InteractiveViewer(
                    child: Image.memory(
                      Uint8List.fromList(_uploadBytes!),
                      fit: BoxFit.contain,
                    ),
                  )
                : Container(
                    padding: const EdgeInsets.all(28),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(
                          Icons.picture_as_pdf_rounded,
                          size: 48,
                          color: _Q.ink,
                        ),
                        const SizedBox(height: 12),
                        Text(
                          _uploadName ?? 'Bill.pdf',
                          style: const TextStyle(
                            color: _Q.ink,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        const SizedBox(height: 6),
                        const Text(
                          'PDF preview opens after submission',
                          style: TextStyle(color: _Q.inkSoft, fontSize: 12),
                        ),
                      ],
                    ),
                  ),
          ),
        ),
      ),
    );
  }

  /// The screen a request lands on once it is sent: what was asked for, and
  /// confirmation that it went to the right person.
  Widget _submittedPage() {
    final summary = _submittedSummary;
    if (summary == null) return const SizedBox.shrink();
    return _HubScaffold(
      key: const ValueKey('submitted'),
      title: summary.screenTitle,
      onBack: _back,
      // An X closes the moment a request was sent; a request being looked at
      // later is a page you came from somewhere, so it gets an arrow.
      closeIcon: _submittedSuccess,
      profileAction: widget.profileAction,
      onNotifications: widget.onNotifications,
      onQuickCreate: _showQuickCreateComingSoon,
      backgroundColor: const Color(0xFFF7F7F9),
      children: [
        RequestSummaryBody(summary: summary, showSuccess: _submittedSuccess),
        // Where a request to cancel it stands: with the manager, or declined
        // with their note.
        if (!_submittedSuccess)
          if (_submittedLeave case final leave?
              when leave.decision == LeaveDecision.approved &&
                  leave.cancelRequest != null) ...[
            const SizedBox(height: 16),
            _LeaveCancellationStatus(leave: leave),
          ],
        // A leave looked at later can be taken back here too, as from its
        // calendar day: a pending one cancelled, an approved one requested.
        if (!_submittedSuccess)
          if (_submittedLeave case final leave?
              when _leaveCancellable(leave)) ...[
            const SizedBox(height: 24),
            _AttendanceDayActionButton(
              key: const ValueKey('leave-detail-cancel'),
              action: AttendanceDayAction(
                label: _cancelActionLabel(leave),
                onTap: () => _cancelLeaveFromDetail(leave),
              ),
            ),
          ],
      ],
    );
  }

  /// The leave on the detail page as it stands now (it may have changed).
  LeaveRequest? get _submittedLeave {
    final id = _submittedLeaveId;
    if (id == null) return null;
    for (final leave in widget.dashboard.myLeaves) {
      if (leave.id == id) return leave;
    }
    return null;
  }

  /// The calendar's Cancel Leave, from a leave's detail page: the note sheet,
  /// the request, a toast, and back to the list it was opened from.
  Future<void> _cancelLeaveFromDetail(LeaveRequest leave) async {
    final done = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (sheetContext) => _CancelLeaveSheet(
        day: _dateOnly(leave.start),
        requestOnly: leave.decision == LeaveDecision.approved,
        onSubmit: (note) => widget.bloc.add(CancelLeave(leave.id, note: note)),
      ),
    );
    if (!mounted || done != true) return;
    showAppToast(context, _cancelToast(leave));
    _back();
  }

  void _showSubmitted(RequestSummary summary, _QuickPage returnTo) {
    setState(() {
      _submittedSummary = summary;
      _submittedLeaveId = null;
      _submittedReturnPage = returnTo;
      _submittedSuccess = true;
      _page = _QuickPage.submitted;
    });
    widget.controller._navigationChanged();
  }

  /// A request that was sent earlier, on the same screen it was sent from —
  /// minus the success header, which belongs to the moment it was submitted.
  void _showRequestDetail(RequestSummary summary, {String? leaveId}) {
    setState(() {
      _submittedSummary = summary;
      _submittedLeaveId = leaveId;
      _submittedReturnPage = _page;
      _submittedSuccess = false;
      _page = _QuickPage.submitted;
    });
    widget.controller._navigationChanged();
  }

  Widget _success() {
    return Center(
      key: ValueKey('success-${_flow.name}'),
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 88,
              height: 88,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: _flow == _QuickFlow.leave
                    ? _Q.terraTint
                    : _flow == _QuickFlow.overtime
                    ? _Q.goldTint
                    : _Q.tealTint,
              ),
              child: Icon(
                Icons.check_circle_rounded,
                color: _flowColor(_flow),
                size: 52,
              ),
            ),
            const SizedBox(height: 24),
            const Text('Request sent!', style: _QText.heroSmall),
            const SizedBox(height: 10),
            Text(
              _flow == _QuickFlow.reimbursement
                  ? "Sent to finance. You'll get a notification when it's actioned."
                  : "Sent to ${widget.dashboard.approverName}. You'll get a notification when it's actioned.",
              textAlign: TextAlign.center,
              style: _QText.subtitle,
            ),
            const SizedBox(height: 20),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
              decoration: BoxDecoration(
                color: Colors.white,
                border: Border.all(color: _Q.line),
                borderRadius: BorderRadius.circular(14),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    Icons.location_on_outlined,
                    color: _flowColor(_flow),
                    size: 18,
                  ),
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      'Track it under ${_trackLabel(_flow)}',
                      style: const TextStyle(color: _Q.ink, fontSize: 13),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 26),
            SizedBox(
              width: double.infinity,
              child: FilledButton(
                style: FilledButton.styleFrom(
                  backgroundColor: _flowColor(_flow),
                  padding: const EdgeInsets.symmetric(vertical: 15),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(14),
                  ),
                ),
                onPressed: _back,
                child: const Text(
                  'View my requests',
                  style: TextStyle(fontWeight: FontWeight.w800),
                ),
              ),
            ),
            TextButton(
              onPressed: () => _open(_QuickPage.home),
              child: const Text('Back to dashboard'),
            ),
          ],
        ),
      ),
    );
  }

  List<_FlowStep> _stepsForCurrentFlow() {
    if (_flow == _QuickFlow.reimbursement) {
      final steps = _flowSteps[_QuickFlow.reimbursement]!;
      // The expense types are HR's list, not a fixed four. Each option carries
      // its cap and its backdating window, and the two steps that follow say
      // what the chosen one allows rather than making people find out on
      // submit.
      final chosen = _wizardReimbursementType;
      return [
        for (final step in steps)
          if (step.label == 'Type')
            _FlowStep(
              label: step.label,
              kind: step.kind,
              question: step.question,
              subtitle: _reimbursementTypes.isEmpty
                  ? 'No expense types are configured yet.'
                  : 'Pick a category.',
              options: [
                for (final type in _reimbursementTypes)
                  _FlowOption(
                    type.name,
                    Icons.receipt_long_rounded,
                    [
                      if (type.maxLimit > 0)
                        'up to ₹${formatDays(type.maxLimit)}',
                      type.backdateDays == 0
                          ? 'today only'
                          : '${type.backdateDays}d back',
                    ].join(' · '),
                  ),
              ],
            )
          else if (step.label == 'Date' && chosen != null)
            _FlowStep(
              label: step.label,
              kind: step.kind,
              question: step.question,
              subtitle: chosen.backdateDays == 0
                  ? '${chosen.name} can only be claimed for today.'
                  : '${chosen.name} can be claimed up to ${chosen.backdateDays} days back.',
            )
          else if (step.label == 'Amount' &&
              chosen != null &&
              chosen.maxLimit > 0)
            _FlowStep(
              label: step.label,
              kind: step.kind,
              question: step.question,
              subtitle:
                  '${chosen.name} is capped at ₹${formatDays(chosen.maxLimit)}.',
              money: true,
            )
          else
            step,
      ];
    }
    if (_flow != _QuickFlow.leave) return _flowSteps[_flow]!;
    final leaveSteps = _flowSteps[_QuickFlow.leave]!;
    return [
      _FlowStep(
        label: leaveSteps.first.label,
        kind: leaveSteps.first.kind,
        question: leaveSteps.first.question,
        subtitle: leaveSteps.first.subtitle,
        // Straight from the policy: a type HR switched off — or dropped
        // entirely — never reaches the app, so it is not offered here.
        options: [
          for (final label in _leaveLabels)
            _FlowOption(_shortLeaveLabel(label), _leaveIcon(label)),
        ],
      ),
      ...leaveSteps.skip(1),
    ];
  }

  /// 'Casual Leave' reads as 'Casual' in the wizard, where 'leave' is already
  /// the question. Anything HR names differently is shown as they named it.
  static String _shortLeaveLabel(String label) {
    const known = {
      'Casual Leave': 'Casual',
      'Sick Leave': 'Sick',
      'Earned Leave': 'Earned',
    };
    return known[label] ?? label.replaceAll(RegExp(r'\s+[Ll]eave$'), '');
  }

  static IconData _leaveIcon(String label) => switch (label) {
    'Sick Leave' => Icons.thermostat_rounded,
    'Casual Leave' => Icons.coffee_rounded,
    'Earned Leave' => Icons.flight_takeoff_rounded,
    'Comp-off' => Icons.swap_horiz_rounded,
    _ when label.toLowerCase().contains('emergency') =>
      Icons.emergency_outlined,
    _ => Icons.event_available_rounded,
  };

  /// The first and last day the chosen leave type can be applied for.
  DateTime? get _leaveWindowStart {
    final window = _leaveWindow;
    final today = _dateOnly(DateTime.now());
    return window == null ? today : _dateOnly(window.earliestFrom(today));
  }

  DateTime? get _leaveWindowEnd {
    final window = _leaveWindow;
    return window == null
        ? null
        : _dateOnly(window.latestFrom(_dateOnly(DateTime.now())));
  }

  /// Overtime is claimed for a day already worked, so the window runs back
  /// from today by however many days the policy allows.
  DateTime get _overtimeWindowStart {
    final today = _dateOnly(DateTime.now());
    return today.subtract(
      Duration(days: widget.dashboard.shift.overtimeBackdateDays),
    );
  }

  /// The same for a claim, from the type's own backdating window.
  DateTime? get _reimbursementWindowStart {
    final today = _dateOnly(DateTime.now());
    final type = _wizardReimbursementType;
    return type == null ? null : _dateOnly(type.earliestClaimableFrom(today));
  }

  LeaveTypeWindow? get _leaveWindow {
    final label = _leaveType ?? _answers['Type'] ?? _choice;
    return label == null ? null : widget.dashboard.shift.windowForLeave(label);
  }

  /// Applying is bounded by what HR configured for that type — how far ahead,
  /// and whether it can be backdated at all. Without this the form accepted
  /// dates the server then refused.
  bool _canSelectLeaveDay(DateTime day) {
    final today = _dateOnly(DateTime.now());
    final window = _leaveWindow;
    if (window == null) return !day.isBefore(today);
    return !day.isBefore(_dateOnly(window.earliestFrom(today))) &&
        !day.isAfter(_dateOnly(window.latestFrom(today)));
  }

  /// Calendar days in the range, less the company's week-off days (Sunday by
  /// default) and company holidays — neither is charged as leave.
  int _leaveDaysBetween(DateTime from, DateTime to) {
    var days = 0;
    for (
      var day = from;
      !day.isAfter(to);
      day = day.add(const Duration(days: 1))
    ) {
      if (_isWeekoffDay(day) || _isCompanyHoliday(day)) continue;
      days += 1;
    }
    return days;
  }

  bool _isCompanyHoliday(DateTime day) {
    return widget.dashboard.holidays.any(
      (holiday) => _sameDay(holiday.date, day),
    );
  }

  /// A week-off, from the grid HR set under Shifts › Policies. Per week of the
  /// month, so the 2nd Saturday can be off while the 1st is not.
  bool _isWeekoffDay(DateTime day) => widget.dashboard.shift.isWeekOff(day);

  /// Overtime day rule: any day from the start of the backdating window up to
  /// and including today. Length no longer narrows this — a full day's worth
  /// used to be refused unless the day was a week-off or a holiday.
  bool _canSelectOvertimeDay(DateTime day) {
    final today = _dateOnly(DateTime.now());
    // Today counts: a week-off worked today is overtime like any other. Only
    // a future day is out.
    if (day.isAfter(today)) return false;
    return !day.isBefore(_overtimeWindowStart);
  }

  /// Whether the window holds any day at all that can be claimed for.
  bool get _overtimeWindowHasADay {
    final today = _dateOnly(DateTime.now());
    for (
      var day = _overtimeWindowStart;
      !day.isAfter(today);
      day = day.add(const Duration(days: 1))
    ) {
      if (_canSelectOvertimeDay(day)) return true;
    }
    return false;
  }
}

class AttendanceCalendarArrow extends StatelessWidget {
  const AttendanceCalendarArrow({required this.onPressed, required this.asset});

  /// Null where there is nothing further to page to.
  final VoidCallback? onPressed;
  final String asset;

  @override
  Widget build(BuildContext context) => Material(
    color: Colors.transparent,
    child: InkWell(
      onTap: onPressed,
      borderRadius: BorderRadius.circular(99),
      child: SizedBox(
        width: 32,
        height: 32,
        child: Center(child: SvgPicture.asset(asset, width: 20, height: 20)),
      ),
    ),
  );
}

class AttendanceFilterChips extends StatelessWidget {
  const AttendanceFilterChips({
    required this.selected,
    required this.onChanged,
    this.counts = const {},
    this.missedPunchLabel = 'Missed Punch',
  });

  final AttendanceFilter? selected;

  /// The red heading's name: "Unpaid days" when Payroll opened the list.
  final String missedPunchLabel;
  final ValueChanged<AttendanceFilter?> onChanged;

  /// How many days of the month each heading covers, shown in its badge.
  final Map<AttendanceFilter, int> counts;

  @override
  Widget build(BuildContext context) {
    void toggle(AttendanceFilter filter) =>
        onChanged(selected == filter ? null : filter);

    final order = [
      (AttendanceFilter.missedPunch, missedPunchLabel),
      (AttendanceFilter.present, 'Present'),
      (AttendanceFilter.late, 'Late'),
      (AttendanceFilter.halfDay, 'Half-day'),
      (AttendanceFilter.leave, 'Leave'),
      (AttendanceFilter.leaveWithoutPay, 'Leave Without Pay'),
      (AttendanceFilter.holiday, 'Holiday'),
    ];
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      clipBehavior: Clip.none,
      child: Row(
        children: [
          for (final (filter, label) in order)
            // Most people never take leave without pay; its heading only
            // shows in a month that has some.
            if (filter != AttendanceFilter.leaveWithoutPay ||
                (counts[filter] ?? 0) > 0) ...[
              _AttendanceFilterChip(
                label: label,
                count: counts[filter] ?? 0,
                selected: selected == filter,
                tone: _attendanceFilterTone(filter),
                onTap: () => toggle(filter),
              ),
              if (filter != AttendanceFilter.holiday) const SizedBox(width: 8),
            ],
        ],
      ),
    );
  }
}

/// The colour a heading takes when it is open: red for what needs fixing,
/// green for days that went right, blue for the rest.
(Color, Color) _attendanceFilterTone(AttendanceFilter filter) =>
    switch (filter) {
      AttendanceFilter.missedPunch => (
        const Color(0xFFFFE6E7),
        const Color(0xFFFF383C),
      ),
      AttendanceFilter.present || AttendanceFilter.halfDay => (
        const Color(0xFFEAFFE6),
        const Color(0xFF34C759),
      ),
      AttendanceFilter.leaveWithoutPay => (
        const Color(0xFFFCE7F3),
        const Color(0xFF9D174D),
      ),
      _ => (const Color(0xFFE3F0F7), const Color(0xFF0571A6)),
    };

/// One heading pill (node 2112:68119): the label and, in its own badge, how
/// many days it covers. Open, it takes its own colour rather than inverting.
class _AttendanceFilterChip extends StatelessWidget {
  const _AttendanceFilterChip({
    required this.label,
    required this.count,
    required this.selected,
    required this.tone,
    required this.onTap,
  });

  final String label;
  final int count;
  final bool selected;
  final (Color, Color) tone;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final (background, foreground) = tone;
    final ink = selected ? foreground : const Color(0xFF6B7280);
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(999),
      child: Container(
        height: 36,
        padding: const EdgeInsets.symmetric(horizontal: 16),
        decoration: BoxDecoration(
          color: selected ? background : Colors.white,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(
            color: selected ? foreground : const Color(0xFFE5E7EB),
            width: .8,
          ),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              label,
              style: TextStyle(
                color: ink,
                fontSize: 12,
                height: 16 / 12,
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(width: 8),
            Container(
              height: 20,
              padding: const EdgeInsets.symmetric(horizontal: 8),
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: selected ? background : const Color(0xFFF3F4F6),
                borderRadius: BorderRadius.circular(999),
                border: Border.all(
                  color: selected ? foreground : const Color(0xFFE5E7EB),
                ),
              ),
              child: Text(
                '$count',
                style: TextStyle(
                  color: ink,
                  fontSize: 10,
                  height: 12 / 10,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _AttendanceCellStyle {
  const _AttendanceCellStyle({
    required this.color,
    this.bold = true,
    this.dashedBorder,
    this.fill,
  });
  final Color color;
  final bool bold;
  final Color? dashedBorder;
  final Color? fill;
}

_AttendanceCellStyle _attendanceGridCellStyle(AttendanceKind kind) =>
    switch (kind) {
      AttendanceKind.present => const _AttendanceCellStyle(
        color: Color(0xFF28CA08),
      ),
      AttendanceKind.halfDay => const _AttendanceCellStyle(
        color: Color(0xFF34C759),
      ),
      AttendanceKind.weekoff => const _AttendanceCellStyle(
        color: Color(0xFF6A6A6A),
        bold: false,
        fill: Color(0xFFF2F2F2),
      ),
      AttendanceKind.holiday => const _AttendanceCellStyle(
        color: Color(0xFF717171),
        bold: false,
        fill: Color(0xFFF2F2F2),
      ),
      // "Missed Punched" — a punch is missing and nobody has raised it yet.
      AttendanceKind.attention => const _AttendanceCellStyle(
        color: Color(0xFFFF383C),
      ),
      // "Correction Awaits" — already requested, pending manager decision.
      AttendanceKind.regularizationPending => const _AttendanceCellStyle(
        color: Color(0xFFFF1400),
        dashedBorder: Color(0xFF0571A6),
      ),
      AttendanceKind.leaveApproved => const _AttendanceCellStyle(
        color: Color(0xFF0571A6),
      ),
      // Leave without pay: off like leave, but its own colour, since it is
      // unpaid — the same rose the HR dashboard draws it in.
      AttendanceKind.leaveWithoutPay => const _AttendanceCellStyle(
        color: Color(0xFF9D174D),
        fill: Color(0xFFFCE7F3),
      ),
      AttendanceKind.leavePending => const _AttendanceCellStyle(
        color: Color(0xFF0571A6),
        dashedBorder: Color(0xFF0571A6),
      ),
      AttendanceKind.future => const _AttendanceCellStyle(
        color: Color(0xFF2A2A2A),
        bold: false,
      ),
    };

Color _attendanceListRowColor(AttendanceKind kind) => switch (kind) {
  AttendanceKind.present || AttendanceKind.halfDay => const Color(0xFF34C759),
  AttendanceKind.weekoff || AttendanceKind.holiday => const Color(0xFF717171),
  AttendanceKind.attention ||
  AttendanceKind.regularizationPending => const Color(0xFFFF383C),
  AttendanceKind.leaveApproved ||
  AttendanceKind.leavePending => const Color(0xFF0571A6),
  AttendanceKind.leaveWithoutPay => const Color(0xFF9D174D),
  AttendanceKind.future => const Color(0xFF2A2A2A),
};

Color _attendanceListRowBackground(AttendanceKind kind) => switch (kind) {
  AttendanceKind.weekoff || AttendanceKind.holiday => const Color(0xFFF2F2F2),
  AttendanceKind.future ||
  AttendanceKind.leavePending => const Color(0xFFFAFAFA),
  _ => Colors.white,
};

bool _attendanceListShowsChevron(AttendanceKind kind) =>
    kind != AttendanceKind.weekoff &&
    kind != AttendanceKind.holiday &&
    kind != AttendanceKind.future;

/// One day under an open heading (node 3214:40887): the weekday and date,
/// the check-in and check-out it recorded, and a chevron to its details. A
/// day with a correction already with the manager says so under its times.
class AttendanceListCard extends StatelessWidget {
  const AttendanceListCard({
    required this.day,
    required this.today,
    required this.onTap,
    this.pendingNotice,
    this.singlePunch = false,
    this.autoPresent = false,
    this.dimmed = false,
    this.selected = false,
  });
  final AttendanceDayView day;
  final bool today;
  final VoidCallback onTap;
  final String? pendingNotice;

  /// Present without punching: there are no times to show.
  final bool autoPresent;

  final bool singlePunch;
  final bool dimmed;
  final bool selected;

  static String _clock(DateTime at) {
    final hour = at.hour % 12 == 0 ? 12 : at.hour % 12;
    return '$hour:${at.minute.toString().padLeft(2, '0')} '
        '${at.hour >= 12 ? 'PM' : 'AM'}';
  }

  @override
  Widget build(BuildContext context) {
    final punchIn = day.record?.punchIn;
    final punchOut = day.record?.punchOut;
    // Days that never had punches — leave, a holiday, a week-off — say what
    // they were instead of two blank times.
    final hasTimes =
        !autoPresent &&
        switch (day.kind) {
          AttendanceKind.present ||
          AttendanceKind.halfDay ||
          AttendanceKind.attention ||
          AttendanceKind.regularizationPending => true,
          _ => false,
        };
    final ink = dimmed ? _Q.inkFaint : const Color(0xFF222222);
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: Container(
          decoration: (selected || today)
              ? BoxDecoration(
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(
                    color: const Color(0xFF0571A6),
                    width: selected ? 1.4 : 1,
                  ),
                )
              : null,
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  SizedBox(
                    width: 40,
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          _weekday(day.date.weekday).substring(0, 3),
                          style: TextStyle(
                            color: ink,
                            fontSize: 10,
                            height: 15 / 10,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        Text(
                          '${day.date.day}',
                          style: TextStyle(
                            color: ink,
                            fontSize: 18,
                            height: 22.5 / 18,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: hasTimes
                        ? Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 16,
                              vertical: 2,
                            ),
                            child: Row(
                              children: [
                                Expanded(
                                  child: _AttendanceListTime(
                                    label: 'Check-in',
                                    at: punchIn,
                                  ),
                                ),
                                Container(
                                  width: 1,
                                  height: 43,
                                  color: const Color(0xFFDDDDDD),
                                ),
                                const SizedBox(width: 28),
                                Expanded(
                                  child: _AttendanceListTime(
                                    label: 'Check-out',
                                    at: punchOut,
                                    // A one-punch day has no second time to
                                    // be missing.
                                    missing: singlePunch ? '—' : 'NA',
                                  ),
                                ),
                              ],
                            ),
                          )
                        : Text(
                            day.title,
                            style: TextStyle(
                              color: dimmed
                                  ? _Q.inkFaint
                                  : _attendanceListRowColor(day.kind),
                              fontSize: 14,
                              height: 1.25,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                  ),
                  const SizedBox(width: 12),
                  const Icon(
                    Icons.chevron_right_rounded,
                    size: 16,
                    color: Color(0xFF9197A2),
                  ),
                ],
              ),
              if (pendingNotice case final notice?) ...[
                const SizedBox(height: 12),
                _AttendancePendingNotice(text: notice),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _AttendanceListTime extends StatelessWidget {
  const _AttendanceListTime({
    required this.label,
    required this.at,
    this.missing = 'NA',
  });

  final String label;
  final DateTime? at;
  final String missing;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    mainAxisSize: MainAxisSize.min,
    children: [
      Text(
        label,
        style: const TextStyle(
          color: Color(0xFF929292),
          fontSize: 10,
          height: 12.6 / 10,
          fontWeight: FontWeight.w400,
        ),
      ),
      const SizedBox(height: 4),
      Text(
        at == null ? missing : AttendanceListCard._clock(at!),
        style: TextStyle(
          color: at == null && missing == 'NA'
              ? const Color(0xFFFF383C)
              : const Color(0xFF2A2A2A),
          fontSize: 16,
          height: 20.2 / 16,
          fontWeight: FontWeight.w600,
        ),
      ),
    ],
  );
}

class AttendanceMonthGrid extends StatelessWidget {
  const AttendanceMonthGrid({
    required this.month,
    required this.days,
    required this.onTap,
    this.filter,
    this.selectedDate,
  });
  final DateTime month;
  final List<AttendanceDayView> days;
  final ValueChanged<AttendanceDayView> onTap;
  final AttendanceFilter? filter;
  final DateTime? selectedDate;

  @override
  Widget build(BuildContext context) {
    final leading = (DateTime(month.year, month.month, 1).weekday - 1) % 7;
    return Column(
      children: [
        Row(
          children: List.generate(7, (index) {
            final isWeekend = index >= 5;
            return Expanded(
              child: Text(
                const ['M', 'T', 'W', 'T', 'F', 'S', 'S'][index],
                textAlign: TextAlign.center,
                style: TextStyle(
                  color: isWeekend
                      ? const Color(0xFFDDDDDD)
                      : const Color(0xFF6A6A6A),
                  fontSize: 11,
                  fontWeight: FontWeight.w400,
                ),
              ),
            );
          }),
        ),
        const SizedBox(height: 6),
        GridView.builder(
          shrinkWrap: true,
          // Nested in a scroll view, a grid would otherwise take the
          // screen's own safe-area padding and open with a blank row.
          padding: EdgeInsets.zero,
          physics: const NeverScrollableScrollPhysics(),
          gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: 7,
            mainAxisSpacing: 4,
            crossAxisSpacing: 4,
            childAspectRatio: 1,
          ),
          itemCount: leading + days.length,
          itemBuilder: (context, index) {
            if (index < leading) return const SizedBox.shrink();
            final day = days[index - leading];
            return _AttendanceMonthCell(
              day: day,
              today: _sameDay(day.date, DateTime.now()),
              dimmed: !matchesAttendanceFilter(day, filter),
              selected: _sameDay(day.date, selectedDate),
              onTap: () => onTap(day),
            );
          },
        ),
      ],
    );
  }
}

class _AttendanceMonthCell extends StatelessWidget {
  const _AttendanceMonthCell({
    required this.day,
    required this.today,
    required this.onTap,
    this.dimmed = false,
    this.selected = false,
  });
  final AttendanceDayView day;
  final bool today;
  final VoidCallback onTap;
  final bool dimmed;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    final base = dimmed
        ? const _AttendanceCellStyle(color: _Q.inkFaint, bold: false)
        : day.unresolved
        // A day still open for correction reads red even when the policy
        // marks it a half day — settled green would hide that it needs
        // someone to act.
        ? _attendanceGridCellStyle(AttendanceKind.attention)
        : _attendanceGridCellStyle(day.kind);
    // A request with the manager keeps the day's own colour and only borrows
    // the dashed outline, so the state still reads as whatever it is today.
    final style = day.correctionPending
        ? _AttendanceCellStyle(
            color: base.color,
            bold: base.bold,
            dashedBorder: const Color(0xFF0571A6),
            fill: base.fill,
          )
        : base;
    final isHalfDay = !dimmed && day.kind == AttendanceKind.halfDay;
    final dashedColor = (today || selected) ? null : style.dashedBorder;
    final content = Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(8),
        child: Container(
          decoration: BoxDecoration(
            color: selected ? const Color(0xFFDBEAFE) : style.fill,
            borderRadius: BorderRadius.circular(8),
            border: (today || selected)
                ? Border.all(color: const Color(0xFF0571A6), width: 1.6)
                : null,
          ),
          alignment: Alignment.center,
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                '${day.date.day}',
                style: TextStyle(
                  color: style.color,
                  fontSize: 13,
                  height: 1,
                  fontWeight: style.bold ? FontWeight.w600 : FontWeight.w400,
                ),
              ),
              if (isHalfDay) ...[
                const SizedBox(height: 1),
                Text(
                  '½',
                  style: TextStyle(
                    color: style.color,
                    fontSize: 9,
                    fontWeight: FontWeight.w700,
                    height: 1,
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
    return dashedColor != null
        ? CustomPaint(
            foregroundPainter: _DashedRoundRectPainter(
              color: dashedColor,
              radius: 8,
            ),
            child: content,
          )
        : content;
  }
}

const _shortMonthNames = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const _fullWeekdayNames = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

String _hoursMinutesLabel(double hours) {
  final totalMinutes = (hours * 60).round();
  final h = totalMinutes ~/ 60;
  final m = totalMinutes % 60;
  return m == 0 ? '${h}h' : '${h}h ${m}m';
}

Widget _pickerTheme(BuildContext context, Widget? child) {
  final base = Theme.of(context);
  final colorScheme = ColorScheme.fromSeed(
    seedColor: const Color(0xFF0571A6),
    brightness: Brightness.light,
  ).copyWith(surface: Colors.white, onSurface: const Color(0xFF111827));
  return Theme(
    data: base.copyWith(
      colorScheme: colorScheme,
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(foregroundColor: const Color(0xFF0571A6)),
      ),
    ),
    child: child!,
  );
}

typedef AttendanceTagStyle = ({Color bg, Color fg, String label});

AttendanceTagStyle attendanceTagStyle(AttendanceKind kind) => switch (kind) {
  AttendanceKind.present => (
    bg: const Color(0xFFDCFCE7),
    fg: const Color(0xFF28CA08),
    label: 'Present',
  ),
  AttendanceKind.halfDay => (
    bg: const Color(0xFFDCFCE7),
    fg: const Color(0xFF34C759),
    label: 'Half day',
  ),
  AttendanceKind.weekoff => (
    bg: const Color(0xFFF2F2F2),
    fg: const Color(0xFF6A6A6A),
    label: 'Weekly off',
  ),
  AttendanceKind.holiday => (
    bg: const Color(0xFFF2F2F2),
    fg: const Color(0xFF717171),
    label: 'Holiday',
  ),
  AttendanceKind.attention => (
    bg: const Color(0xFFFEE0E0),
    fg: const Color(0xFFFF383C),
    label: 'Missed Punched',
  ),
  AttendanceKind.regularizationPending => (
    bg: const Color(0xFFFEE0E0),
    fg: const Color(0xFFFF383C),
    label: 'Correction Awaits',
  ),
  AttendanceKind.leaveApproved => (
    bg: const Color(0xFFDBEAFE),
    fg: const Color(0xFF0571A6),
    label: 'On Leave',
  ),
  AttendanceKind.leaveWithoutPay => (
    bg: const Color(0xFFFCE7F3),
    fg: const Color(0xFF9D174D),
    label: 'Leave Without Pay',
  ),
  AttendanceKind.leavePending => (
    // Node 1236:14766, the "Leave applied" tag.
    bg: const Color(0xFFEAE5FF),
    fg: const Color(0xFF0571A6),
    label: 'Leave Applied',
  ),
  AttendanceKind.future => (
    bg: const Color(0xFFF2F2F2),
    fg: const Color(0xFF2A2A2A),
    label: 'Upcoming',
  ),
};

/// Punch clock label. Punch data is imported from the attendance hardware via
/// the SQL bridge, so a day with no imported record renders as an em dash.
String attendancePunchClock(DateTime? value) => value == null
    ? '—'
    : '${value.hour % 12 == 0 ? 12 : value.hour % 12}:${value.minute.toString().padLeft(2, '0')} ${value.hour >= 12 ? 'PM' : 'AM'}';

/// Read-only detail for one calendar day: date, status tag and the punch-in /
/// punch-out pair. Shared by the employee's own calendar and the manager's
/// read-only view of a team member's calendar.
/// One thing the selected day lets you do. The calendar no longer carries a
/// button per action in its header — the day decides what is on offer, so an
/// action only appears when the policy would actually accept it.
/// The day types a correction may ask for, in the order the sheet lists them.
class _CorrectionDayType {
  const _CorrectionDayType(this.value, this.label, this.dotColor);

  final String value;
  final String label;
  final Color dotColor;
}

/// Only what a day can *become*. Working from home is why a day should count,
/// not what it counts as — it belongs in the reason, and HR's list under
/// Shifts › Attendance correction holds these three.
const _correctionDayTypes = <_CorrectionDayType>[
  _CorrectionDayType('full_day', 'Full Day', Color(0xFF34A853)),
  _CorrectionDayType('half_day', 'Half Day', Color(0xFF34A853)),
  // Leave is the odd one out: it spends a balance rather than recording work.
  _CorrectionDayType('leave', 'Leave', Color(0xFF2F7FE4)),
];

/// What the correction sheet asks the caller to do once it closes.
enum _CorrectionOutcome { submitted, openLeaveForm }

/// Takes a leave back: the day, a note for the manager, one button. Pops
/// `true` once the server has taken it (node 2112:69976). [requestOnly] is an
/// approved leave: the sheet asks the manager to cancel it rather than
/// cancelling it.
class _CancelLeaveSheet extends StatefulWidget {
  const _CancelLeaveSheet({
    required this.day,
    required this.onSubmit,
    this.requestOnly = false,
  });

  final DateTime day;
  final Future<bool> Function(String note) onSubmit;
  final bool requestOnly;

  @override
  State<_CancelLeaveSheet> createState() => _CancelLeaveSheetState();
}

class _CancelLeaveSheetState extends State<_CancelLeaveSheet> {
  final _note = TextEditingController();
  var _busy = false;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final day = widget.day;
    return Container(
      padding: EdgeInsets.fromLTRB(
        16,
        12,
        16,
        24 + MediaQuery.viewInsetsOf(context).bottom,
      ),
      decoration: const BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const _SheetHandle(),
            const SizedBox(height: 12),
            Text(
              widget.requestOnly ? 'Request cancellation' : 'Cancel Leave',
              style: const TextStyle(
                color: Color(0xFF2A2A2A),
                fontSize: 16,
                fontWeight: FontWeight.w600,
              ),
            ),
            if (widget.requestOnly) ...[
              const SizedBox(height: 6),
              const Text(
                'Leave is cancelled once the manager approves the cancellation request.',
                style: TextStyle(
                  color: Color(0xFF6A6A6A),
                  fontSize: 12.5,
                  height: 1.4,
                ),
              ),
            ],
            const SizedBox(height: 20),
            Text(
              '${_fullWeekdayNames[day.weekday - 1]}, ${day.day} ${_monthName(day.month)}',
              style: const TextStyle(color: Color(0xFF6A6A6A), fontSize: 14),
            ),
            const SizedBox(height: 16),
            const Row(
              children: [
                Text(
                  'Notes ',
                  style: TextStyle(
                    color: Color(0xFF2A2A2A),
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                Text(
                  '(optional)',
                  style: TextStyle(color: Color(0xFF929292), fontSize: 12),
                ),
              ],
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _note,
              minLines: 3,
              maxLines: 3,
              maxLength: 500,
              buildCounter:
                  (
                    _, {
                    required currentLength,
                    required isFocused,
                    maxLength,
                  }) => null,
              style: const TextStyle(fontSize: 13, color: Color(0xFF2A2A2A)),
              decoration: InputDecoration(
                hintText: 'Add a note for your manager...',
                hintStyle: const TextStyle(
                  color: Color(0xFF929292),
                  fontSize: 13,
                ),
                filled: true,
                fillColor: Colors.white,
                contentPadding: const EdgeInsets.symmetric(
                  horizontal: 15,
                  vertical: 13,
                ),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(10),
                  borderSide: const BorderSide(color: Color(0xFFDDDDDD)),
                ),
                enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(10),
                  borderSide: const BorderSide(color: Color(0xFFDDDDDD)),
                ),
                focusedBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(10),
                  borderSide: const BorderSide(
                    color: Color(0xFF0571A6),
                    width: 1.5,
                  ),
                ),
              ),
            ),
            const SizedBox(height: 26),
            _SheetPrimaryButton(
              label: widget.requestOnly
                  ? 'Request cancellation'
                  : 'Cancel Leave',
              color: const Color(0xFF0571A6),
              onPressed: _busy
                  ? null
                  : () async {
                      // Captured before the await: the sheet may be gone by
                      // the time the request comes back.
                      final navigator = Navigator.of(context);
                      setState(() => _busy = true);
                      final ok = await widget.onSubmit(_note.text.trim());
                      if (!mounted) return;
                      if (ok) {
                        navigator.pop(true);
                      } else {
                        setState(() => _busy = false);
                      }
                    },
            ),
          ],
        ),
      ),
    );
  }
}

/// The correction sheet on its own, for the screenshot test of the flow.
@visibleForTesting
Widget correctionSheetForTest({
  required DateTime day,
  required AttendanceDayView dayView,
  required ShiftPolicy shift,
  bool takesTimes = true,
  Future<bool> Function(String, String, DateTime?, DateTime?)? onSubmit,
}) => _CorrectionSheet(
  day: day,
  dayView: dayView,
  shift: shift,
  leaveBlockedReason: null,
  takesTimes: takesTimes,
  onSubmit: onSubmit ?? (_, _, _, _) async => true,
);

class _CorrectionSheet extends StatefulWidget {
  const _CorrectionSheet({
    required this.day,
    required this.dayView,
    required this.shift,
    required this.leaveBlockedReason,
    required this.onSubmit,
    this.takesTimes = false,
  });

  final DateTime day;
  final AttendanceDayView dayView;
  final ShiftPolicy shift;

  /// Why leave cannot be applied for this day, or null when it can.
  final String? leaveBlockedReason;

  /// The company takes the punch times worked with a correction
  /// (`features.correctionTimes`).
  final bool takesTimes;
  final Future<bool> Function(
    String dayType,
    String note,
    DateTime? punchIn,
    DateTime? punchOut,
  )
  onSubmit;

  @override
  State<_CorrectionSheet> createState() => _CorrectionSheetState();
}

class _CorrectionSheetState extends State<_CorrectionSheet> {
  final _note = TextEditingController();
  String? _dayType;
  var _busy = false;

  /// The times worked, as picked on the clock; the day decides the date.
  TimeOfDay? _inTime;
  TimeOfDay? _outTime;

  /// The times are asked from the start, not only once a day type is picked.
  bool get _asksTimes => widget.takesTimes && _dayType != 'leave';

  /// The person picked the day type themselves; until then the times pick it.
  var _dayPicked = false;

  /// Full day or half day by the hours worked (the shift's own hours), while
  /// the person hasn't picked one; nothing when the hours reach neither.
  void _dayTypeFromTimes() {
    if (_dayPicked) return;
    final inAt = _punchIn ?? widget.dayView.record?.punchIn;
    final outAt = _punchOut ?? widget.dayView.record?.punchOut;
    if (inAt == null || outAt == null || !outAt.isAfter(inAt)) return;
    final worked = outAt.difference(inAt);
    final allowed = {for (final option in _options) option.value};
    _dayType = worked >= widget.shift.minFullDay && allowed.contains('full_day')
        ? 'full_day'
        : worked >= widget.shift.minHalfDay && allowed.contains('half_day')
        ? 'half_day'
        : null;
  }

  DateTime? get _punchIn => _inTime == null
      ? null
      : DateTime(
          widget.day.year,
          widget.day.month,
          widget.day.day,
          _inTime!.hour,
          _inTime!.minute,
        );

  /// A punch-out earlier on the clock than the punch-in (given or recorded),
  /// or before the shift starts when there is none, is the next morning's.
  DateTime? get _punchOut {
    final out = _outTime;
    if (out == null) return null;
    final minutes = out.hour * 60 + out.minute;
    final inAt = _punchIn ?? widget.dayView.record?.punchIn;
    final from = inAt != null
        ? inAt.hour * 60 + inAt.minute
        : widget.shift.startMinutes;
    final nextDay = from != null && minutes <= from;
    return DateTime(
      widget.day.year,
      widget.day.month,
      widget.day.day + (nextDay ? 1 : 0),
      out.hour,
      out.minute,
    );
  }

  Future<void> _pickTime(bool punchIn) async {
    final recorded = punchIn
        ? widget.dayView.record?.punchIn
        : widget.dayView.record?.punchOut;
    final picked = await showTimePicker(
      context: context,
      initialTime:
          (punchIn ? _inTime : _outTime) ??
          (recorded != null
              ? TimeOfDay.fromDateTime(recorded)
              : TimeOfDay.now()),
    );
    if (picked == null || !mounted) return;
    setState(() {
      punchIn ? _inTime = picked : _outTime = picked;
      _dayTypeFromTimes();
    });
  }

  /// What this day may be corrected to, as HR configured it.
  ///
  /// A day already marked as a half day is only ever disputed one way: the
  /// person says they worked the whole day. Offering half day again asks them
  /// to confirm what the day already is. What an absent day may become is
  /// HR's to choose, and the server refuses anything outside that list, so the
  /// sheet asks the policy rather than deciding for itself.
  List<_CorrectionDayType> get _options {
    final mark = switch (widget.dayView.kind) {
      AttendanceKind.halfDay => 'Half Day',
      AttendanceKind.present => 'Present',
      _ => 'Absent',
    };
    final allowed = widget.shift.correction.outcomesForMark(mark);
    return _correctionDayTypes
        .where((option) => allowed.contains(option.value))
        .toList();
  }

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final day = widget.day;
    final record = widget.dayView.record;
    return Container(
      padding: EdgeInsets.fromLTRB(
        16,
        12,
        16,
        24 + MediaQuery.viewInsetsOf(context).bottom,
      ),
      decoration: const BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const _SheetHandle(),
            const SizedBox(height: 12),
            const Text(
              'Request Correction',
              style: TextStyle(
                color: Color(0xFF2A2A2A),
                fontSize: 16,
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 16),
            Text(
              '${_fullWeekdayNames[day.weekday - 1]}, ${day.day} ${_monthName(day.month)}',
              style: const TextStyle(color: Color(0xFF6A6A6A), fontSize: 14),
            ),
            const SizedBox(height: 20),
            if (_asksTimes) ...[
              Row(
                children: [
                  Expanded(
                    child: _CorrectionTimeField(
                      label: 'Punch in',
                      value: _inTime,
                      recorded: record?.punchIn,
                      onTap: () => _pickTime(true),
                      onClear: () => setState(() {
                        _inTime = null;
                        _dayTypeFromTimes();
                      }),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: _CorrectionTimeField(
                      label: 'Punch out',
                      value: _outTime,
                      recorded: record?.punchOut,
                      onTap: () => _pickTime(false),
                      onClear: () => setState(() {
                        _outTime = null;
                        _dayTypeFromTimes();
                      }),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),
            ],
            const Text(
              'What should this day be?',
              style: TextStyle(
                color: Color(0xFF2A2A2A),
                fontSize: 12,
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 8),
            Container(
              decoration: BoxDecoration(
                border: Border.all(color: const Color(0xFFE6E6E6)),
                borderRadius: BorderRadius.circular(12),
              ),
              clipBehavior: Clip.antiAlias,
              child: Column(
                children: [
                  for (final (index, option) in _options.indexed) ...[
                    if (index > 0)
                      const Divider(
                        height: 1,
                        thickness: 1,
                        color: Color(0xFFF0F0F0),
                      ),
                    _CorrectionDayTypeRow(
                      label: option.label,
                      dotColor: option.dotColor,
                      selected: _dayType == option.value,
                      // Leave spends a balance rather than recording work, so
                      // it hands over to the leave form instead of being
                      // submitted as a correction.
                      disabledReason: option.value == 'leave'
                          ? widget.leaveBlockedReason
                          : null,
                      onTap: () {
                        if (option.value == 'leave') {
                          Navigator.pop(
                            context,
                            _CorrectionOutcome.openLeaveForm,
                          );
                          return;
                        }
                        setState(() {
                          _dayType = option.value;
                          _dayPicked = true;
                        });
                      },
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 16),
            const Row(
              children: [
                Text(
                  'Notes ',
                  style: TextStyle(
                    color: Color(0xFF2A2A2A),
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                Text(
                  '(optional)',
                  style: TextStyle(color: Color(0xFF929292), fontSize: 12),
                ),
              ],
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _note,
              minLines: 3,
              maxLines: 3,
              style: const TextStyle(fontSize: 13, color: Color(0xFF2A2A2A)),
              decoration: InputDecoration(
                hintText: 'Add a note for your manager...',
                hintStyle: const TextStyle(
                  color: Color(0xFF929292),
                  fontSize: 13,
                ),
                filled: true,
                fillColor: Colors.white,
                contentPadding: const EdgeInsets.symmetric(
                  horizontal: 15,
                  vertical: 13,
                ),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(10),
                  borderSide: const BorderSide(color: Color(0xFFDDDDDD)),
                ),
                enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(10),
                  borderSide: const BorderSide(color: Color(0xFFDDDDDD)),
                ),
                focusedBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(10),
                  borderSide: const BorderSide(
                    color: Color(0xFF0571A6),
                    width: 1.5,
                  ),
                ),
              ),
            ),
            const SizedBox(height: 26),
            _SheetPrimaryButton(
              label: 'Submit for review',
              color: const Color(0xFF0571A6),
              // A day type is the whole request, so there is nothing to send
              // until one is picked.
              onPressed: _dayType == null || _busy
                  ? null
                  : () async {
                      // Captured before the await: the sheet may be gone by
                      // the time the request comes back.
                      final navigator = Navigator.of(context);
                      setState(() => _busy = true);
                      final ok = await widget.onSubmit(
                        _dayType!,
                        _note.text.trim(),
                        _asksTimes ? _punchIn : null,
                        _asksTimes ? _punchOut : null,
                      );
                      if (!mounted) return;
                      if (ok) {
                        navigator.pop(_CorrectionOutcome.submitted);
                      } else {
                        setState(() => _busy = false);
                      }
                    },
            ),
          ],
        ),
      ),
    );
  }
}

/// One of the two times on a correction: the time picked, else the punch the
/// day already has (greyed), else a dash.
class _CorrectionTimeField extends StatelessWidget {
  const _CorrectionTimeField({
    required this.label,
    required this.value,
    required this.recorded,
    required this.onTap,
    required this.onClear,
  });

  final String label;
  final TimeOfDay? value;
  final DateTime? recorded;
  final VoidCallback onTap;
  final VoidCallback onClear;

  static String _clock(int hour, int minute) =>
      '${hour % 12 == 0 ? 12 : hour % 12}:${minute.toString().padLeft(2, '0')} '
      '${hour >= 12 ? 'PM' : 'AM'}';

  @override
  Widget build(BuildContext context) {
    final picked = value;
    final before = recorded;
    final shown = picked != null
        ? _clock(picked.hour, picked.minute)
        : before != null
        ? _clock(before.hour, before.minute)
        : '—';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: const TextStyle(
            color: Color(0xFF2A2A2A),
            fontSize: 12,
            fontWeight: FontWeight.w600,
          ),
        ),
        const SizedBox(height: 8),
        InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(10),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            decoration: BoxDecoration(
              border: Border.all(
                color: picked != null
                    ? const Color(0xFF0571A6)
                    : const Color(0xFFDDDDDD),
              ),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Row(
              children: [
                const Icon(
                  Icons.schedule_rounded,
                  size: 16,
                  color: Color(0xFF6A6A6A),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    shown,
                    style: TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                      color: picked != null
                          ? const Color(0xFF2A2A2A)
                          : const Color(0xFF9A9A9A),
                    ),
                  ),
                ),
                if (picked != null)
                  GestureDetector(
                    onTap: onClear,
                    child: const Icon(
                      Icons.close_rounded,
                      size: 16,
                      color: Color(0xFF6A6A6A),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

class _CorrectionDayTypeRow extends StatelessWidget {
  const _CorrectionDayTypeRow({
    required this.label,
    required this.dotColor,
    required this.selected,
    required this.onTap,
    this.disabledReason,
  });

  final String label;
  final Color dotColor;
  final bool selected;
  final VoidCallback onTap;

  /// Why this option cannot be chosen. Shown under the label rather than in a
  /// snackbar, which a modal sheet would cover.
  final String? disabledReason;

  @override
  Widget build(BuildContext context) {
    final blocked = disabledReason != null;
    return InkWell(
      onTap: blocked ? null : onTap,
      child: Container(
        color: selected ? const Color(0xFFE7F6EA) : Colors.white,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 15),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 5),
              child: Container(
                width: 8,
                height: 8,
                decoration: BoxDecoration(
                  color: blocked ? const Color(0xFFC9C9C9) : dotColor,
                  shape: BoxShape.circle,
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    label,
                    style: TextStyle(
                      color: blocked
                          ? const Color(0xFF9A9A9A)
                          : selected
                          ? const Color(0xFF1F7A3D)
                          : const Color(0xFF2A2A2A),
                      fontSize: 14,
                      fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                    ),
                  ),
                  if (blocked) ...[
                    const SizedBox(height: 3),
                    Text(
                      disabledReason!,
                      style: const TextStyle(
                        color: Color(0xFF9A9A9A),
                        fontSize: 11.5,
                        height: 1.35,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class AttendanceDayAction {
  const AttendanceDayAction({required this.label, required this.onTap});

  final String label;
  final VoidCallback onTap;
}

class AttendanceDayDetail extends StatelessWidget {
  const AttendanceDayDetail({
    super.key,
    required this.day,
    this.actions = const [],
    this.pendingNotice,
    this.blockedReason,
    this.singlePunch = false,
    this.autoPresent = false,
  });

  final AttendanceDayView day;

  /// This employee's day is one punch, so there is no punch-out to show — an
  /// empty second cell reads as a day that went wrong rather than one that
  /// never had a second punch.
  /// Present without punching: the punch box would show a day gone wrong.
  final bool autoPresent;

  final bool singlePunch;

  /// What can be done with this day, in the order they should be offered.
  final List<AttendanceDayAction> actions;

  /// Set while a request for this day is with the manager. It replaces the
  /// punch card and every action: there is nothing to do but wait, and
  /// offering a second request would only create a duplicate.
  final String? pendingNotice;

  /// Why nothing is on offer — outside the backdating window, a case HR does
  /// not allow. Shown quietly, so the answer is on the day itself rather than
  /// at the end of a form.
  final String? blockedReason;

  @override
  Widget build(BuildContext context) {
    final pending = pendingNotice;
    final kindTag = attendanceTagStyle(day.kind);
    // Drawn like a day to come, but it is not one: it says what it is.
    final base = day.beforeJoining
        ? (bg: kindTag.bg, fg: kindTag.fg, label: 'Before joining')
        : kindTag;
    // Red on any day a correction is still open against, so the list agrees
    // with the grid rather than showing a settled-looking half day.
    final tag = day.unresolved
        ? (
            bg: attendanceTagStyle(AttendanceKind.attention).bg,
            fg: attendanceTagStyle(AttendanceKind.attention).fg,
            label: base.label,
          )
        : base;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Text(
                '${_fullWeekdayNames[day.date.weekday - 1]}, ${day.date.day} ${_monthName(day.date.month)}',
                style: const TextStyle(
                  color: Color(0xFF2A2A2A),
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            if (pending == null) ...[
              const SizedBox(width: 8),
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 4,
                ),
                decoration: BoxDecoration(
                  color: tag.bg,
                  borderRadius: BorderRadius.circular(9999),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: 4,
                      height: 4,
                      decoration: BoxDecoration(
                        color: tag.fg,
                        shape: BoxShape.circle,
                      ),
                    ),
                    const SizedBox(width: 6),
                    Text(
                      tag.label,
                      style: TextStyle(
                        color: tag.fg,
                        fontSize: 10,
                        fontWeight: FontWeight.w400,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ],
        ),
        if (pending != null) ...[
          const SizedBox(height: 16),
          _AttendancePendingNotice(text: pending),
        ] else ...[
          // No punches were due before joining: dashes would read as missed.
          if (!autoPresent && !day.beforeJoining) ...[
            const SizedBox(height: 16),
            Container(
              height: 71,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Expanded(
                    child: _AttendancePunchCell(
                      label: 'Punch-in',
                      value: attendancePunchClock(day.record?.punchIn),
                      alignEnd: false,
                    ),
                  ),
                  Container(width: 1, color: const Color(0xFFDDDDDD)),
                  Expanded(
                    child: _AttendancePunchCell(
                      label: 'Punch-out',
                      // Not required where HR's shift asks for one punch.
                      value: singlePunch
                          ? 'NR'
                          : attendancePunchClock(day.record?.punchOut),
                      alignEnd: true,
                    ),
                  ),
                ],
              ),
            ),
          ],
          for (final action in actions) ...[
            const SizedBox(height: 16),
            _AttendanceDayActionButton(action: action),
          ],
          if (actions.isEmpty && blockedReason != null) ...[
            const SizedBox(height: 12),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Icon(
                  Icons.lock_outline_rounded,
                  size: 13,
                  color: Color(0xFF929292),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    blockedReason!,
                    style: const TextStyle(
                      color: Color(0xFF929292),
                      fontSize: 12,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
              ],
            ),
          ],
        ],
      ],
    );
  }
}

class _AttendanceDayActionButton extends StatelessWidget {
  const _AttendanceDayActionButton({super.key, required this.action});

  final AttendanceDayAction action;

  @override
  Widget build(BuildContext context) {
    // Nodes 2112:69218 / 2112:69404 — a hairline outline with no fill, on the
    // page's own grey: the action is offered, not urged. 12 + 20 + 12 plus
    // the 1.4 border top and bottom.
    return SizedBox(
      height: 46,
      child: OutlinedButton(
        style: OutlinedButton.styleFrom(
          backgroundColor: Colors.transparent,
          foregroundColor: const Color(0xFF222222),
          side: const BorderSide(color: Color(0xFFEBEBEB), width: 1.4),
          padding: const EdgeInsets.symmetric(vertical: 12),
          textStyle: const TextStyle(
            fontFamily: 'Sora',
            fontSize: 14,
            height: 20 / 14,
            fontWeight: FontWeight.w600,
          ),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
        ),
        onPressed: action.onTap,
        child: Text(action.label),
      ),
    );
  }
}

/// The amber "already with your manager" strip.
class _AttendancePendingNotice extends StatelessWidget {
  const _AttendancePendingNotice({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0x4DFFB000),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFFEBEBEB)),
      ),
      child: Row(
        children: [
          // The clock with its turning arrow: a request going round for review
          // (node 3198:21537).
          Image.asset(
            'assets/icons/attendance_review_clock.png',
            width: 30,
            height: 30,
            fit: BoxFit.cover,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text,
              style: const TextStyle(
                color: Color(0xFF484848),
                fontSize: 10,
                height: 16.2 / 10,
                letterSpacing: -0.16,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _AttendancePunchCell extends StatelessWidget {
  const _AttendancePunchCell({
    required this.label,
    required this.value,
    required this.alignEnd,
  });

  final String label;
  final String value;
  final bool alignEnd;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: alignEnd
        ? CrossAxisAlignment.end
        : CrossAxisAlignment.start,
    mainAxisSize: MainAxisSize.min,
    children: [
      Text(
        label,
        style: const TextStyle(
          color: Color(0xFF929292),
          fontSize: 10,
          fontWeight: FontWeight.w400,
        ),
      ),
      const SizedBox(height: 4),
      Text(
        value,
        style: const TextStyle(
          color: Color(0xFF2A2A2A),
          fontSize: 16,
          fontWeight: FontWeight.w600,
        ),
      ),
    ],
  );
}

class _DashedRoundRectPainter extends CustomPainter {
  const _DashedRoundRectPainter({required this.color, required this.radius});
  final Color color;
  final double radius;

  @override
  void paint(Canvas canvas, Size size) {
    final path = Path()
      ..addRRect(
        RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(radius)),
      );
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2;
    for (final metric in path.computeMetrics()) {
      for (double distance = 0; distance < metric.length; distance += 8) {
        canvas.drawPath(metric.extractPath(distance, distance + 4), paint);
      }
    }
  }

  @override
  bool shouldRepaint(covariant _DashedRoundRectPainter oldDelegate) =>
      oldDelegate.color != color || oldDelegate.radius != radius;
}

class _SheetHandle extends StatelessWidget {
  const _SheetHandle();
  @override
  Widget build(BuildContext context) => Center(
    child: Container(
      width: 44,
      height: 5,
      decoration: BoxDecoration(
        color: const Color(0xFFE9E2D8),
        borderRadius: BorderRadius.circular(4),
      ),
    ),
  );
}

class _SheetPrimaryButton extends StatelessWidget {
  const _SheetPrimaryButton({
    required this.label,
    required this.onPressed,
    this.color = const Color(0xFFC75C36),
  });
  final String label;

  /// Null disables the button — used while a required choice is unmade.
  final VoidCallback? onPressed;
  final Color color;
  @override
  Widget build(BuildContext context) => SizedBox(
    height: 58,
    child: FilledButton(
      onPressed: onPressed,
      style: FilledButton.styleFrom(
        backgroundColor: color,
        foregroundColor: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(17)),
        textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
      ),
      child: Text(label),
    ),
  );
}

/// One punch row on the correction sheet: a wide box showing the time and a
/// narrow AM/PM box, matching the paired fields in the design.
class _HubScaffold extends StatelessWidget {
  const _HubScaffold({
    super.key,
    required this.title,
    required this.onBack,
    required this.children,
    required this.profileAction,
    required this.onNotifications,
    required this.onQuickCreate,
    this.footer,
    this.trailing,
    this.backgroundColor,
    this.closeIcon = false,
  });

  final String title;
  final VoidCallback onBack;

  /// Show a × instead of the back chevron — used by screens that end a flow
  /// rather than sit inside one.
  final bool closeIcon;
  final List<Widget> children;
  final Widget profileAction;
  final VoidCallback onNotifications;
  final VoidCallback onQuickCreate;
  final Widget? footer;
  final Widget? trailing;
  final Color? backgroundColor;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        AppHomeHeader(
          profileAction: profileAction,
          onNotifications: onNotifications,
          onQuickCreate: onQuickCreate,
        ),
        // AppHomeHeader above already wraps itself in a SafeArea, so
        // applying another top-safe-area here (they're siblings, not
        // nested — Flutter doesn't dedupe that) double-pads under the
        // notch on a real iPhone while looking fine on macOS/simulator
        // where the top inset is 0.
        // The form header of Figma 4194:21787: a round back (or close) button
        // on grey, the title beside it, and the screen's own action on the
        // right.
        SafeArea(
          top: false,
          bottom: false,
          child: Container(
            height: 60,
            padding: const EdgeInsets.symmetric(horizontal: 20),
            decoration: const BoxDecoration(
              color: Colors.white,
              border: Border(bottom: BorderSide(color: Color(0xFFF3F4F6))),
            ),
            child: Row(
              children: [
                Material(
                  color: const Color(0xFFF7F7F9),
                  shape: const CircleBorder(),
                  child: InkWell(
                    onTap: onBack,
                    customBorder: const CircleBorder(),
                    child: SizedBox(
                      width: 36,
                      height: 36,
                      child: Center(
                        child: closeIcon
                            ? SvgPicture.asset(
                                'assets/icons/hub_close_x.svg',
                                width: 15.9987,
                                height: 15.9987,
                              )
                            : SvgPicture.asset(
                                'assets/icons/chevron_left_small.svg',
                                width: 17.9833,
                                height: 17.9833,
                              ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontFamily: 'Sora',
                      color: Color(0xFF222222),
                      fontSize: 16,
                      height: 24 / 16,
                      letterSpacing: -0.2,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                ?trailing,
              ],
            ),
          ),
        ),
        Expanded(
          child: ColoredBox(
            color: backgroundColor ?? _Q.bg,
            child: ListView(
              padding: const EdgeInsets.fromLTRB(16, 17, 16, 20),
              children: children,
            ),
          ),
        ),
        ?footer,
      ],
    );
  }
}

/// Nothing here yet (node 2526:9364): the action's own picture, a line that
/// says so, and the way to change it.
class _HubEmptyState extends StatelessWidget {
  const _HubEmptyState({
    required this.iconAsset,
    required this.text,
    this.buttonLabel,
    this.onTap,
  });

  final String iconAsset;
  final String text;
  final String? buttonLabel;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 40, 16, 24),
      child: Column(
        children: [
          Image.asset(iconAsset, width: 46, height: 46, fit: BoxFit.contain),
          const SizedBox(height: 12),
          Text(
            text,
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: Color(0xFF484848),
              fontSize: 12,
              height: 16.2 / 12,
              letterSpacing: -0.16,
              fontWeight: FontWeight.w600,
            ),
          ),
          if (buttonLabel case final label?) ...[
            const SizedBox(height: 8),
            Material(
              color: const Color(0xFF0571A6),
              borderRadius: BorderRadius.circular(16),
              child: InkWell(
                onTap: onTap,
                borderRadius: BorderRadius.circular(16),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 16,
                    vertical: 8,
                  ),
                  child: Text(
                    label,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 12,
                      height: 16.2 / 12,
                      letterSpacing: -0.16,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// The full-width button under a form (node 691:19752): live once the form
/// is complete, otherwise the muted blue of something not ready yet.
class _FormSubmitBar extends StatelessWidget {
  const _FormSubmitBar({
    required this.label,
    required this.onTap,
    this.enabled = true,
    this.busy = false,
  });

  final String label;
  final VoidCallback onTap;
  final bool enabled;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final live = enabled || busy;
    return ColoredBox(
      color: const Color(0xFFF7F7F9),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 16),
          child: Material(
            color: live ? const Color(0xFF0571A6) : const Color(0xFF96B7C7),
            borderRadius: BorderRadius.circular(16),
            child: InkWell(
              onTap: enabled && !busy ? onTap : null,
              borderRadius: BorderRadius.circular(16),
              child: SizedBox(
                height: 49,
                child: Center(
                  child: busy
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: Colors.white,
                          ),
                        )
                      : Text(
                          label,
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 16,
                            height: 16.2 / 16,
                            letterSpacing: -0.16,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _LeaveHeaderButton extends StatelessWidget {
  const _LeaveHeaderButton({
    super.key,
    required this.onTap,
    this.enabled = true,
    this.label = 'Apply Leave',
    this.busy = false,
  });

  final VoidCallback? onTap;
  final bool enabled;
  final String label;

  /// The request is on its way: the button keeps its colour, stops answering,
  /// and shows a spinner where the label was.
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final live = enabled || busy;
    return Material(
      color: live ? const Color(0xFF0571A6) : const Color(0xFFE5E7EB),
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        onTap: enabled && !busy ? onTap : null,
        borderRadius: BorderRadius.circular(16),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
          child: busy
              ? const SizedBox(
                  width: 14,
                  height: 14,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: Colors.white,
                  ),
                )
              : Text(
                  label,
                  style: TextStyle(
                    fontFamily: 'Sora',
                    color: live ? Colors.white : const Color(0xFF9CA3AF),
                    fontSize: 12,
                    height: 16.2 / 12,
                    letterSpacing: -0.16,
                    fontWeight: FontWeight.w600,
                  ),
                ),
        ),
      ),
    );
  }
}

/// This year's requests, for people with no balance to show (node 3464:64477):
/// what has been approved and what is still waiting, a card each.
class _LeaveYearCards extends StatelessWidget {
  const _LeaveYearCards({required this.leaves});

  final List<LeaveRequest> leaves;

  @override
  Widget build(BuildContext context) {
    final year = DateTime.now().year;
    final thisYear = leaves
        .where((leave) => leave.start.year == year || leave.end.year == year)
        .toList();
    final approved = thisYear
        .where((leave) => leave.decision == LeaveDecision.approved)
        .length;
    final pending = thisYear
        .where((leave) => leave.decision == LeaveDecision.pending)
        .length;
    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _LeaveFigureCard(
            iconAsset: 'assets/icons/leave_year_approved_badge.png',
            iconSize: 28,
            label: 'Approved Leave',
            value: '$approved',
          ),
          const SizedBox(width: 8),
          _LeaveFigureCard(
            iconAsset: 'assets/icons/attendance_review_clock.png',
            iconSize: 30,
            label: 'Pending Leave',
            value: '$pending',
          ),
        ],
      ),
    );
  }
}

/// One type's balance (node 3464:64043): its picture, what is left of the
/// year's days, and a bar of the same.
class _LeaveBalanceCard extends StatelessWidget {
  const _LeaveBalanceCard({required this.label, required this.item});

  final String label;
  final LeaveBalanceItem item;

  @override
  Widget build(BuildContext context) {
    final share = item.total <= 0
        ? 0.0
        : (item.remaining / item.total).clamp(0.0, 1.0);
    return _LeaveFigureCard(
      iconAsset: _leaveTypeIcon(label).asset,
      label: label,
      // Leave without pay has no count to show, and no bar to fill: it says
      // unpaid, and nothing about how much of it there is.
      value: item.unpaid
          ? 'Unpaid'
          : item.noBalanceYet
          ? 'No balance yet'
          : '${formatDays(item.remaining)}/${formatDays(item.total)}',
      footer: [
        if (item.unpaid || item.noBalanceYet)
          const SizedBox(height: 8)
        else
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: Container(
              height: 8,
              color: const Color(0xFFD1D5DB),
              alignment: Alignment.centerLeft,
              child: FractionallySizedBox(
                widthFactor: share,
                heightFactor: 1,
                child: const ColoredBox(color: Color(0xFF0571A6)),
              ),
            ),
          ),
        SizedBox(
          height: 22,
          child: Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text(
                // A monthly type is this month's figure, and lapses with it.
                item.unpaid
                    ? 'unpaid'
                    : item.monthly
                    ? 'days for ${item.periodLabel}'
                    : 'days available',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontFamily: 'Sora',
                  color: Color(0xFF484848),
                  fontSize: 10,
                  height: 16.2 / 10,
                  letterSpacing: -0.16,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// The bordered card the Leave screen counts in: a picture, a name, a figure,
/// and anything that goes under the figure.
class _LeaveFigureCard extends StatelessWidget {
  const _LeaveFigureCard({
    required this.iconAsset,
    required this.label,
    required this.value,
    this.iconSize = 24,
    this.footer = const [],
  });

  final String iconAsset;
  final double iconSize;
  final String label;
  final String value;
  final List<Widget> footer;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 155,
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFEBEBEB)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _IllustrationTile(asset: iconAsset, size: iconSize),
          const SizedBox(height: 8),
          Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              fontFamily: 'Sora',
              color: Color(0xFF222222),
              fontSize: 11,
              height: 16.5 / 11,
              fontWeight: FontWeight.w500,
            ),
          ),
          const SizedBox(height: 8),
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Text(
              value,
              style: const TextStyle(
                fontFamily: 'Sora',
                color: Color(0xFF222222),
                fontSize: 16,
                height: 16.2 / 16,
                letterSpacing: -0.16,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          ...footer,
        ],
      ),
    );
  }
}

/// The white tile an illustrated icon sits on across the Actions screens
/// (node 3464:64045): 40 square, a 12 corner, and a faint shadow under it.
class _IllustrationTile extends StatelessWidget {
  const _IllustrationTile({required this.asset, this.size = 24});

  final String asset;

  /// The picture's own size inside the tile; most are 24, a few are drawn
  /// larger so their artwork reads the same.
  final double size;

  @override
  Widget build(BuildContext context) => Container(
    width: 40,
    height: 40,
    alignment: Alignment.center,
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(12),
      boxShadow: const [
        BoxShadow(
          color: Color(0x14000000),
          blurRadius: 1.5,
          offset: Offset(0, 1),
        ),
      ],
    ),
    child: Image.asset(asset, width: size, height: size, fit: BoxFit.cover),
  );
}

/// The picture a leave type is drawn with (Figma 4194:21787), found from the
/// name HR gave it so a renamed type keeps its picture, and the size it is
/// drawn at beside a request's name. A type the designs have no picture for
/// gets the Leave action's calendar.
({String asset, double size}) _leaveTypeIcon(String label) {
  final name = label.toLowerCase();
  if (name.contains('casual')) {
    return (asset: 'assets/icons/leave_type_casual_suitcase.png', size: 16);
  }
  if (name.contains('sick')) {
    return (asset: 'assets/icons/leave_type_sick_face.png', size: 16);
  }
  if (name.contains('earned') || name.contains('privilege')) {
    return (asset: 'assets/icons/punch/target.png', size: 16);
  }
  if (name.contains('lwp') ||
      name.contains('without pay') ||
      name.contains('loss of pay') ||
      name.contains('unpaid')) {
    return (asset: 'assets/icons/leave_type_lwp.png', size: 20);
  }
  return (asset: 'assets/icons/team/calendar.png', size: 16);
}

class LeaveViewSwitch extends StatelessWidget {
  const LeaveViewSwitch({
    super.key,
    required this.history,
    required this.onChanged,
    this.firstLabel = 'Upcoming',
    this.secondLabel = 'History',
  });

  final bool history;
  final ValueChanged<bool> onChanged;
  final String firstLabel;
  final String secondLabel;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(
        color: const Color(0xFFF3F4F6),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Expanded(
            child: _LeaveViewSwitchItem(
              label: firstLabel,
              selected: !history,
              onTap: () => onChanged(false),
            ),
          ),
          const SizedBox(width: 4),
          Expanded(
            child: _LeaveViewSwitchItem(
              label: secondLabel,
              selected: history,
              onTap: () => onChanged(true),
            ),
          ),
        ],
      ),
    );
  }
}

class _LeaveViewSwitchItem extends StatelessWidget {
  const _LeaveViewSwitchItem({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(8),
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 8),
        decoration: BoxDecoration(
          color: selected ? Colors.white : Colors.transparent,
          borderRadius: BorderRadius.circular(8),
          boxShadow: selected
              ? const [
                  BoxShadow(
                    color: Color(0x1A000000),
                    blurRadius: 1.5,
                    offset: Offset(0, 1),
                  ),
                ]
              : null,
        ),
        child: Text(
          label,
          textAlign: TextAlign.center,
          style: TextStyle(
            fontFamily: 'Sora',
            color: selected ? const Color(0xFF0571A6) : const Color(0xFF9CA3AF),
            fontSize: 12,
            height: 16 / 12,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
    );
  }
}

class _LeaveRequestCard extends StatelessWidget {
  const _LeaveRequestCard({
    required this.request,
    required this.label,
    this.onViewDetails,
  });

  final LeaveRequest request;

  /// The type as the policy names it, "Casual Leave".
  final String label;

  /// Opens the same summary the request was sent on, attachment included.
  final VoidCallback? onViewDetails;

  @override
  Widget build(BuildContext context) {
    final (status, color) = switch (request.decision) {
      // Still approved, while the manager decides on cancelling it.
      LeaveDecision.approved when request.cancellationPending => (
        'Cancellation requested',
        const Color(0xFFB45309),
      ),
      LeaveDecision.approved => ('Approved', const Color(0xFF16A34A)),
      LeaveDecision.pending => ('Pending', const Color(0xFFFF383C)),
      LeaveDecision.declined => ('Declined', const Color(0xFF6B7280)),
      LeaveDecision.cancelled => (
        request.cancelledLabel!,
        const Color(0xFF6B7280),
      ),
    };
    final range = _sameDay(request.start, request.end)
        ? _short(request.start)
        : '${_short(request.start)} – ${_short(request.end)}';
    final icon = _leaveTypeIcon(label);
    return _HubRequestCard(
      iconAsset: icon.asset,
      iconSize: icon.size,
      title: label,
      date: range,
      status: status,
      statusColor: color,
      footerIcon: _HubRequestCard.calendarIcon,
      footerText: request.halfDay
          ? 'Half Day'
          : '${request.daysLabel} Day${request.days == 1 ? '' : 's'}',
      onTap: onViewDetails,
    );
  }
}

/// One request in a hub's list (nodes 4202:22179, 3464:64180, 3464:64264):
/// its picture and name over the date, the decision on the right, and what it
/// came to under a rule. Tapping it opens everything it was sent with.
class _HubRequestCard extends StatelessWidget {
  const _HubRequestCard({
    required this.iconAsset,
    required this.title,
    required this.date,
    required this.status,
    required this.statusColor,
    required this.footerIcon,
    required this.footerText,
    this.iconSize = 16,
    this.statusTint,
    this.onTap,
  });

  /// The footer pictures of the designs, each drawn in a 14 square.
  static const calendarIcon = (
    asset: 'assets/icons/request_card_calendar.svg',
    size: 12.6667,
  );
  static const clockIcon = (
    asset: 'assets/icons/request_card_clock.svg',
    size: 14.0,
  );
  static const walletIcon = (
    asset: 'assets/icons/request_card_wallet.svg',
    size: 14.0,
  );

  final String iconAsset;
  final double iconSize;
  final String title;
  final String date;
  final String status;
  final Color statusColor;
  final ({String asset, double size}) footerIcon;
  final String footerText;

  /// Sets the status on a pill of this colour; the requests leave it bare.
  final Color? statusTint;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        boxShadow: const [
          BoxShadow(
            color: Color(0x0A000000),
            blurRadius: 2,
            offset: Offset(0, 1),
          ),
        ],
      ),
      child: Material(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(16),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Image.asset(
                                iconAsset,
                                width: iconSize,
                                height: iconSize,
                                fit: BoxFit.cover,
                              ),
                              // The larger pictures carry their own margin.
                              SizedBox(width: iconSize > 16 ? 4 : 5),
                              Flexible(
                                child: Text(
                                  title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontFamily: 'Sora',
                                    color: Color(0xFF111827),
                                    fontSize: 14,
                                    height: 20 / 14,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 6),
                          Text(
                            date,
                            style: const TextStyle(
                              fontFamily: 'Sora',
                              color: Color(0xFF6B7280),
                              fontSize: 12,
                              height: 16 / 12,
                            ),
                          ),
                        ],
                      ),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 4,
                      ),
                      decoration: statusTint == null
                          ? null
                          : BoxDecoration(
                              color: statusTint,
                              borderRadius: BorderRadius.circular(99),
                            ),
                      child: Text(
                        status,
                        style: TextStyle(
                          fontFamily: 'Sora',
                          color: statusColor,
                          fontSize: 11,
                          height: 16.5 / 11,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Container(
                  padding: const EdgeInsets.only(top: 8),
                  decoration: const BoxDecoration(
                    border: Border(
                      top: BorderSide(color: Color(0xFFF3F4F6), width: 0.8),
                    ),
                  ),
                  child: Row(
                    children: [
                      SizedBox(
                        width: 14,
                        height: 14,
                        child: Center(
                          child: SvgPicture.asset(
                            footerIcon.asset,
                            width: footerIcon.size,
                            height: footerIcon.size,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Text(
                        footerText,
                        style: const TextStyle(
                          fontFamily: 'Sora',
                          fontFamilyFallback: _soraFallback,
                          color: Color(0xFF6B7280),
                          fontSize: 12,
                          height: 16 / 12,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// A policy in the list: its name, and the company's line about it when it
/// wrote one, in the app's own palette.
class _PolicyRow extends StatelessWidget {
  const _PolicyRow({
    super.key,
    required this.label,
    required this.onTap,
    this.subtitle = '',
  });

  /// 'Leave policy'.
  final String label;
  final String subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final name = Text(
      label,
      style: const TextStyle(
        color: Color(0xFF2A2A2A),
        fontSize: 15,
        fontWeight: FontWeight.w700,
      ),
    );
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
          child: Row(
            children: [
              Expanded(
                child: subtitle.isEmpty
                    ? name
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          name,
                          const SizedBox(height: 3),
                          Text(
                            subtitle,
                            style: const TextStyle(
                              color: Color(0xFF6E655C),
                              fontSize: 12.5,
                              height: 1.35,
                            ),
                          ),
                        ],
                      ),
              ),
              const Icon(
                Icons.chevron_right_rounded,
                size: 20,
                color: Color(0xFF9CA3AF),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The summary over a hub's list (nodes 3464:64148 and 3464:64232): the total
/// claimed beside the action's picture, then a bar of what has been approved
/// against what is still pending, with the two figures under its ends.
class _HubSummaryCard extends StatelessWidget {
  const _HubSummaryCard({
    required this.label,
    required this.total,
    required this.iconAsset,
    required this.approved,
    required this.pending,
    required this.approvedLabel,
    required this.approvedCaption,
    required this.pendingLabel,
  });

  final String label;
  final String total;
  final String iconAsset;

  /// The two parts of the bar, in whatever the hub counts in.
  final double approved;
  final double pending;
  final String approvedLabel;
  final String approvedCaption;
  final String pendingLabel;

  static const _caption = TextStyle(
    fontFamily: 'Sora',
    color: Color(0xFF9CA3AF),
    fontSize: 10,
    height: 15 / 10,
  );

  static const _figure = TextStyle(
    fontFamily: 'Sora',
    fontFamilyFallback: _soraFallback,
    fontSize: 12,
    height: 16.2 / 12,
    letterSpacing: -0.16,
    fontWeight: FontWeight.w600,
  );

  @override
  Widget build(BuildContext context) {
    final whole = approved + pending;
    return _FormCard(
      children: [
        Text(
          label.toUpperCase(),
          style: const TextStyle(
            fontFamily: 'Sora',
            color: Color(0xFF9CA3AF),
            fontSize: 12,
            height: 16 / 12,
            fontWeight: FontWeight.w600,
            letterSpacing: .3,
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Padding(
                      padding: EdgeInsets.only(top: 2),
                      child: Text('Total Claimed', style: _caption),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      total,
                      style: const TextStyle(
                        fontFamily: 'Sora',
                        fontFamilyFallback: _soraFallback,
                        color: Color(0xFF111827),
                        fontSize: 14,
                        height: 20 / 14,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
              ),
              _IllustrationTile(asset: iconAsset),
            ],
          ),
        ),
        ClipRRect(
          borderRadius: BorderRadius.circular(4),
          child: Container(
            height: 8,
            // Nothing claimed yet: an empty track rather than a red one.
            color: whole <= 0
                ? const Color(0xFFEBEBEB)
                : const Color(0xB3FF383C),
            alignment: Alignment.centerLeft,
            child: FractionallySizedBox(
              widthFactor: whole <= 0 ? 0 : (approved / whole).clamp(0, 1),
              heightFactor: 1,
              child: const ColoredBox(color: Color(0xFF34C759)),
            ),
          ),
        ),
        const SizedBox(height: 8),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    approvedLabel,
                    style: _figure.copyWith(color: const Color(0xFF16A34A)),
                  ),
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Text(approvedCaption, style: _caption),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 16),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(
                    pendingLabel,
                    style: _figure.copyWith(color: const Color(0xFFFB2C36)),
                  ),
                  const Padding(
                    padding: EdgeInsets.only(top: 2),
                    child: Text('Pending', style: _caption),
                  ),
                ],
              ),
            ),
          ],
        ),
      ],
    );
  }
}

/// Sora has no rupee sign; amounts take it from the app's own font rather
/// than whatever the phone falls back to.
const _soraFallback = ['Plus Jakarta Sans'];

/// The days an overtime claim is worth: half a day or a whole one.
double _overtimeDays(OvertimeRequest request) => request.halfDayClaim ? 0.5 : 1;

/// "8 days", "1 day", "12.5 Days" — the summary's total is capitalised.
String _daysLabel(double days, {bool capital = false}) {
  final unit = days == 1 ? 'day' : 'days';
  return '${formatDays(days)} ${capital ? unit.replaceFirst('d', 'D') : unit}';
}

/// The picture a claim category is drawn with (node 3464:64217), found from
/// the name HR gave the type. One the designs have no picture for gets the
/// Reimbursement summary's banknotes.
String _claimCategoryIcon(String category) {
  final name = category.toLowerCase();
  bool any(List<String> words) => words.any(name.contains);
  if (any(['hotel', 'stay', 'accommodation', 'lodging'])) {
    return 'assets/icons/claim_hotel.png';
  }
  if (any(['transport', 'travel', 'cab', 'taxi', 'fuel', 'commute'])) {
    return 'assets/icons/claim_transport_car.png';
  }
  if (any(['book', 'course', 'training', 'learning', 'education'])) {
    return 'assets/icons/claim_book_course.png';
  }
  if (any(['meal', 'food', 'lunch', 'dinner'])) {
    return 'assets/icons/claim_meal.png';
  }
  if (any(['tool', 'software', 'subscription', 'licen'])) {
    return 'assets/icons/claim_tools_software.png';
  }
  if (any(['device', 'hardware', 'equipment', 'gadget', 'keyboard'])) {
    return 'assets/icons/claim_devices_keyboard.png';
  }
  if (any(['internet', 'broadband', 'wifi', 'wi-fi', 'data'])) {
    return 'assets/icons/claim_internet_globe.png';
  }
  return 'assets/icons/request_reimbursement_money.png';
}

class _FormCard extends StatelessWidget {
  const _FormCard({required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: .04),
            blurRadius: 2,
            offset: const Offset(0, 1),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: children,
      ),
    );
  }
}

class _FormTextArea extends StatelessWidget {
  const _FormTextArea({
    required this.controller,
    this.height,
    this.hintText = 'Add a reason...',
  });

  final TextEditingController controller;
  final double? height;
  final String hintText;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: height,
      decoration: BoxDecoration(
        border: Border.all(color: const Color(0xFFE5E7EB)),
        borderRadius: BorderRadius.circular(12),
      ),
      child: TextField(
        controller: controller,
        maxLines: height == null ? 3 : null,
        expands: height != null,
        textAlignVertical: TextAlignVertical.top,
        style: const TextStyle(fontSize: 14, color: Color(0xFF111827)),
        decoration: InputDecoration(
          hintText: hintText,
          hintStyle: const TextStyle(color: Color(0x80111827)),
          // The wrapping Container already draws the border. `border` alone
          // doesn't suppress the theme's enabled/focused outlines, which is
          // what produced a second border inside this one.
          filled: false,
          border: InputBorder.none,
          enabledBorder: InputBorder.none,
          focusedBorder: InputBorder.none,
          disabledBorder: InputBorder.none,
          errorBorder: InputBorder.none,
          focusedErrorBorder: InputBorder.none,
          contentPadding: const EdgeInsets.all(12),
        ),
      ),
    );
  }
}

class _FormTextField extends StatelessWidget {
  const _FormTextField({
    super.key,
    required this.controller,
    required this.hintText,
    this.keyboardType,
  });

  final TextEditingController controller;
  final String hintText;
  final TextInputType? keyboardType;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        border: Border.all(color: const Color(0xFFE5E7EB)),
        borderRadius: BorderRadius.circular(12),
      ),
      child: TextField(
        controller: controller,
        keyboardType: keyboardType,
        style: const TextStyle(fontSize: 14, color: Color(0xFF111827)),
        decoration: InputDecoration(
          hintText: hintText,
          hintStyle: const TextStyle(color: Color(0x80111827)),
          filled: false,
          border: InputBorder.none,
          enabledBorder: InputBorder.none,
          focusedBorder: InputBorder.none,
          disabledBorder: InputBorder.none,
          errorBorder: InputBorder.none,
          focusedErrorBorder: InputBorder.none,
          contentPadding: const EdgeInsets.symmetric(
            horizontal: 12,
            vertical: 11,
          ),
        ),
      ),
    );
  }
}

class _ReceiptUploadField extends StatelessWidget {
  const _ReceiptUploadField({
    required this.fileName,
    required this.onPicked,
    this.smallPhotos = false,
  });

  final String? fileName;
  final ValueChanged<PickedAttachment?> onPicked;

  /// Bill-sized photos (features.billAutofill), so they upload quickly.
  final bool smallPhotos;

  /// Take a photo, Choose from gallery or Choose file: a PDF, JPEG or PNG
  /// of at most 5 MB, as the server takes.
  Future<void> _pick(BuildContext context) async {
    final file = await pickAttachment(
      context,
      photoSide: smallPhotos ? billPhotoSide : attachmentPhotoSide,
      photoQuality: smallPhotos ? billPhotoQuality : attachmentPhotoQuality,
    );
    if (file == null || !context.mounted) return;
    onPicked(file);
  }

  @override
  Widget build(BuildContext context) {
    return InkWell(
      key: const ValueKey('reimbursement-receipt-upload'),
      onTap: () => _pick(context),
      borderRadius: BorderRadius.circular(12),
      child: CustomPaint(
        foregroundPainter: const _DashedRoundRectPainter(
          color: Color(0xFFE5E7EB),
          radius: 12,
        ),
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.all(16),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              SvgPicture.asset(
                'assets/icons/upload_receipt.svg',
                width: 16,
                height: 16,
              ),
              const SizedBox(width: 8),
              // A long file name is cut short rather than overflowing.
              Flexible(
                child: Text(
                  fileName ?? 'Upload receipt',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: Color(0xFF9CA3AF),
                    fontSize: 12,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// A form label with a grey word on the right ("Optional", "3 added").
class _OptionalFieldLabel extends StatelessWidget {
  const _OptionalFieldLabel(this.label, {this.trailing = 'Optional'});

  final String label;
  final String trailing;

  @override
  Widget build(BuildContext context) {
    // Capitals, as every other label on these forms (_LeaveFieldLabel).
    const style = TextStyle(
      color: Color(0xFF9CA3AF),
      fontSize: 12,
      fontWeight: FontWeight.w600,
      letterSpacing: .3,
    );
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(
        children: [
          Expanded(child: Text(label.toUpperCase(), style: style)),
          Text(
            trailing.toUpperCase(),
            style: style.copyWith(
              color: const Color(0xFFB0B5BE),
              fontWeight: FontWeight.w500,
            ),
          ),
        ],
      ),
    );
  }
}

/// One bill's row on the claim form (features.billAutofill).
class _BillRow {
  _BillRow(VoidCallback onChanged) : _onChanged = onChanged {
    amount.addListener(_onChanged);
  }

  final VoidCallback _onChanged;
  DateTime? date;
  String? vendor;

  /// The claim type it goes under: read from the bill, or picked by the person.
  String? type;

  /// The person picked the type; a later read never changes it.
  var typeByPerson = false;

  /// The project this bill is under on its week; null for none.
  String? project;
  final amount = TextEditingController();

  /// The amount typed or read, when it is a real one.
  double? get value {
    final parsed = double.tryParse(amount.text.trim().replaceAll(',', ''));
    return parsed != null && parsed > 0 ? parsed : null;
  }

  void dispose() {
    amount.removeListener(_onChanged);
    amount.dispose();
  }
}

/// A bill's shop, date and amount, under the receipts.
class _BillRowTile extends StatelessWidget {
  const _BillRowTile({
    super.key,
    required this.number,
    required this.row,
    required this.reading,
    required this.dateLabel,
    required this.onPickDate,
    this.onTapName,
    this.needsType = false,
    this.leading,
    this.detail,
  });

  /// The bill's picture, which opens it.
  final Widget? leading;

  /// Under the shop's name: its type and project.
  final String? detail;

  final int number;
  final _BillRow row;
  final bool reading;
  final String? dateLabel;
  final VoidCallback onPickDate;

  /// Opens the bill's own sheet: its type, shop name, or remove it.
  final VoidCallback? onTapName;

  /// Read with no type (or as Other): the person picks one.
  final bool needsType;

  @override
  Widget build(BuildContext context) {
    const line = Color(0xFFE5E7EB);
    final missing =
        !reading && (dateLabel == null || row.value == null || needsType);
    return Container(
      margin: EdgeInsets.only(top: leading == null ? 8 : 0),
      padding: leading == null
          ? const EdgeInsets.fromLTRB(12, 6, 6, 6)
          : const EdgeInsets.fromLTRB(4, 8, 0, 8),
      decoration: leading == null
          ? BoxDecoration(
              border: Border.all(
                color: missing ? const Color(0xFFF2B8B5) : line,
              ),
              borderRadius: BorderRadius.circular(12),
            )
          // A row of the week's table: a line above, red-tinted when
          // something is missing.
          : BoxDecoration(
              color: missing ? const Color(0xFFFEF3F2) : null,
              border: const Border(top: BorderSide(color: line)),
            ),
      child: Row(
        children: [
          if (leading != null) ...[leading!, const SizedBox(width: 10)],
          Expanded(
            child: InkWell(
              key: ValueKey('bill-name-$number'),
              onTap: reading ? null : onTapName,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    reading ? 'Reading…' : (row.vendor ?? 'Bill $number'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: reading
                          ? const Color(0xFF9CA3AF)
                          : const Color(0xFF111827),
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  if (!needsType && !reading && detail != null)
                    Text(
                      detail!,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: Color(0xFF6B7280),
                        fontSize: 12,
                      ),
                    ),
                  if (needsType && !reading)
                    const Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Flexible(
                          child: Text(
                            'Pick type',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              color: Color(0xFFB42318),
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                        Icon(
                          Icons.arrow_drop_down,
                          size: 18,
                          color: Color(0xFFB42318),
                        ),
                      ],
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(width: 8),
          InkWell(
            key: ValueKey('bill-date-$number'),
            onTap: reading ? null : onPickDate,
            borderRadius: BorderRadius.circular(8),
            child: Container(
              width: leading == null ? null : _BillTableColumns.date,
              alignment: leading == null ? null : Alignment.center,
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
              decoration: BoxDecoration(
                color: const Color(0xFFF3F4F6),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Text(
                dateLabel ?? 'Date',
                style: TextStyle(
                  color: dateLabel == null
                      ? const Color(0xFF9CA3AF)
                      : const Color(0xFF111827),
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
          const SizedBox(width: 6),
          SizedBox(
            width: leading == null ? 104 : _BillTableColumns.amount,
            child: TextField(
              key: ValueKey('bill-amount-$number'),
              controller: row.amount,
              enabled: !reading,
              textAlign: TextAlign.right,
              keyboardType: const TextInputType.numberWithOptions(
                decimal: true,
              ),
              style: const TextStyle(fontSize: 14, color: Color(0xFF111827)),
              decoration: const InputDecoration(
                isDense: true,
                prefixText: '₹ ',
                hintText: 'Amount',
                hintStyle: TextStyle(color: Color(0xFF9CA3AF), fontSize: 13),
                filled: false,
                contentPadding: EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 9,
                ),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.all(Radius.circular(8)),
                  borderSide: BorderSide(color: line),
                ),
                enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.all(Radius.circular(8)),
                  borderSide: BorderSide(color: line),
                ),
                disabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.all(Radius.circular(8)),
                  borderSide: BorderSide(color: line),
                ),
                focusedBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.all(Radius.circular(8)),
                  borderSide: BorderSide(color: Color(0xFF0A6FA8)),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// One claim type's bills on the bills form: their total, what is claimed
/// (cut to the type's cap), their dates, and whether the oldest is too old.
class _BillSection {
  _BillSection._(
    this.type,
    this.bills,
    this.total,
    this.span,
    this.windowError,
  );

  factory _BillSection.of(
    ReimbursementType? type,
    List<(int, PickedAttachment, _BillRow)> bills,
    DateTime today,
  ) {
    // Oldest first; a bill with no date yet at the end.
    bills = [...bills]
      ..sort((a, b) {
        final x = a.$3.date, y = b.$3.date;
        if (x == null || y == null) {
          return x == y ? a.$1 - b.$1 : (x == null ? 1 : -1);
        }
        final byDate = x.compareTo(y);
        return byDate != 0 ? byDate : a.$1 - b.$1;
      });
    final total = bills.fold(0.0, (sum, bill) => sum + (bill.$3.value ?? 0));
    final dates = [for (final bill in bills) ?bill.$3.date]..sort();
    final span = dates.isEmpty
        ? null
        : dates.first == dates.last
        ? _short(dates.first)
        : '${_short(dates.first)} – ${_short(dates.last)}';
    String? windowError;
    if (type != null &&
        dates.isNotEmpty &&
        dates.first.isBefore(type.earliestClaimableFrom(today))) {
      windowError = type.backdateDays == 0
          ? '${type.name} can only be claimed for today'
          : '${type.name} can be claimed up to ${type.backdateDays} days back';
    }
    return _BillSection._(type, bills, total, span, windowError);
  }

  /// Null: the bills read with no type, for the person to place.
  final ReimbursementType? type;
  final List<(int, PickedAttachment, _BillRow)> bills;
  final double total;
  final String? span;
  final String? windowError;

  bool get over => type != null && type!.maxLimit > 0 && total > type!.maxLimit;

  /// What this type's claim is for: the total, or the cap when over it.
  double get claimed => over ? type!.maxLimit : total;
}

/// The top of the bills form: how many bills, their dates, the total.
class _BillsSummary extends StatelessWidget {
  const _BillsSummary({
    super.key,
    required this.count,
    required this.span,
    required this.total,
    required this.claims,
    required this.needType,
    required this.reading,
    required this.canAdd,
    required this.most,
    required this.onAdd,
  });

  final int count;
  final String? span;
  final double total;
  final int claims;
  final int needType;
  final int reading;
  final bool canAdd;
  final int most;
  final VoidCallback onAdd;

  @override
  Widget build(BuildContext context) {
    const grey = Color(0xFF9CA3AF);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          [
            '$count bill${count == 1 ? '' : 's'}',
            ?span,
          ].join(' · ').toUpperCase(),
          style: const TextStyle(
            color: grey,
            fontSize: 11.5,
            fontWeight: FontWeight.w700,
            letterSpacing: .4,
          ),
        ),
        const SizedBox(height: 4),
        Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Expanded(
              child: Text(
                reading > 0
                    ? 'Reading ${count - reading} of $count bills…'
                    : _money(total),
                key: const ValueKey('bills-total'),
                style: TextStyle(
                  color: const Color(0xFF111827),
                  fontSize: reading > 0 ? 18 : 24,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
            if (reading == 0)
              Text(
                [
                  '$claims claim${claims == 1 ? '' : 's'}',
                  if (needType > 0)
                    '$needType bill${needType == 1 ? '' : 's'} need${needType == 1 ? 's' : ''} a type',
                ].join('\n'),
                textAlign: TextAlign.right,
                style: const TextStyle(
                  color: Color(0xFF6B7280),
                  fontSize: 12.5,
                ),
              ),
          ],
        ),
        if (reading > 0) ...[
          const SizedBox(height: 10),
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: LinearProgressIndicator(
              key: const ValueKey('bills-progress'),
              value: count == 0 ? null : (count - reading) / count,
              minHeight: 7,
              color: const Color(0xFF0571A6),
              backgroundColor: const Color(0xFFE5E7EB),
            ),
          ),
        ],
        const SizedBox(height: 10),
        InkWell(
          key: const ValueKey('bills-add'),
          onTap: canAdd ? onAdd : null,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Text(
              '+ Add more bills · $count of $most',
              style: TextStyle(
                color: canAdd ? const Color(0xFF0571A6) : grey,
                fontSize: 13,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// The shop's name on a bill, to correct what was read.
class _ShopNameDialog extends StatefulWidget {
  const _ShopNameDialog({required this.current});

  final String current;

  @override
  State<_ShopNameDialog> createState() => _ShopNameDialogState();
}

class _ShopNameDialogState extends State<_ShopNameDialog> {
  late final _name = TextEditingController(text: widget.current);

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('Shop name'),
    content: TextField(
      key: const ValueKey('bill-shop-name'),
      controller: _name,
      autofocus: true,
      maxLength: 80,
      textCapitalization: TextCapitalization.words,
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: const Text('Cancel'),
      ),
      TextButton(
        onPressed: () => Navigator.pop(context, _name.text.trim()),
        child: const Text('Save'),
      ),
    ],
  );
}

/// A bill's sheet: the type it goes under, its shop name, or remove it.
class _BillSheet extends StatelessWidget {
  const _BillSheet({
    required this.title,
    required this.types,
    required this.selected,
  });

  static const rename = '\u0000rename';
  static const remove = '\u0000remove';

  final String title;
  final List<ReimbursementType> types;
  final String? selected;

  @override
  Widget build(BuildContext context) {
    Widget option(
      String value,
      String label, {
      String? trailing,
      Color? color,
    }) => InkWell(
      key: ValueKey('bill-sheet-$label'),
      onTap: () => Navigator.pop(context, value),
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 13, horizontal: 4),
        decoration: const BoxDecoration(
          border: Border(top: BorderSide(color: Color(0xFFF3F4F6))),
        ),
        child: Row(
          children: [
            Expanded(
              child: Text(
                label,
                style: TextStyle(
                  color: color ?? const Color(0xFF111827),
                  fontSize: 15,
                  fontWeight: value == selected
                      ? FontWeight.w800
                      : FontWeight.w500,
                ),
              ),
            ),
            if (value == selected)
              const Padding(
                padding: EdgeInsets.only(right: 8),
                child: Icon(Icons.check, size: 18, color: Color(0xFF0571A6)),
              ),
            if (trailing != null)
              Text(
                trailing,
                style: const TextStyle(
                  color: Color(0xFF9CA3AF),
                  fontSize: 12.5,
                ),
              ),
          ],
        ),
      ),
    );
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            const _SheetHandle(),
            const SizedBox(height: 12),
            Text(
              title,
              style: const TextStyle(
                color: Color(0xFF111827),
                fontSize: 16,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: 8),
            for (final type in types)
              option(
                type.name,
                type.name,
                trailing: type.maxLimit > 0
                    ? 'cap ${_money(type.maxLimit)}'
                    : 'no cap',
              ),
            option(rename, 'Edit shop name', color: const Color(0xFF0571A6)),
            option(remove, 'Remove this bill', color: const Color(0xFFB42318)),
          ],
        ),
      ),
    );
  }
}

/// Several receipts for one claim (features.claimProjects): a grid of what was
/// picked, each with a remove button, and "Add photos or files", which picks
/// many at once, until [limit].
class _ReceiptsField extends StatelessWidget {
  const _ReceiptsField({
    required this.files,
    required this.limit,
    required this.onChanged,
    this.smallPhotos = false,
  });

  final List<PickedAttachment> files;
  final int limit;
  final ValueChanged<List<PickedAttachment>> onChanged;

  /// Bill-sized photos (features.billAutofill), so they upload quickly.
  final bool smallPhotos;

  Future<void> _add(BuildContext context) async {
    final picked = await pickAttachments(
      context,
      limit: limit - files.length,
      photoSide: smallPhotos ? billPhotoSide : attachmentPhotoSide,
      photoQuality: smallPhotos ? billPhotoQuality : attachmentPhotoQuality,
    );
    if (picked.isEmpty || !context.mounted) return;
    onChanged([...files, ...picked]);
  }

  static bool _isPdf(PickedAttachment file) =>
      file.bytes.length >= 5 &&
      String.fromCharCodes(file.bytes.sublist(0, 5)) == '%PDF-';

  @override
  Widget build(BuildContext context) {
    final room = files.length < limit;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (files.isNotEmpty)
          GridView.count(
            crossAxisCount: 4,
            mainAxisSpacing: 8,
            crossAxisSpacing: 8,
            // No padding of its own, or it takes the phone's notch and home
            // bar insets and leaves a gap above and below the thumbnails.
            padding: EdgeInsets.zero,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            children: [
              for (final (index, file) in files.indexed)
                Stack(
                  key: ValueKey('receipt-$index-${file.name}'),
                  fit: StackFit.expand,
                  children: [
                    ClipRRect(
                      borderRadius: BorderRadius.circular(10),
                      child: _isPdf(file)
                          ? Container(
                              color: const Color(0xFFFBEDEC),
                              alignment: Alignment.center,
                              child: const Text(
                                'PDF',
                                style: TextStyle(
                                  color: Color(0xFFA83C3E),
                                  fontSize: 12,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            )
                          : Image.memory(
                              file.bytes,
                              fit: BoxFit.cover,
                              gaplessPlayback: true,
                              cacheWidth: 200,
                              errorBuilder: (_, _, _) =>
                                  Container(color: const Color(0xFFF3F4F6)),
                            ),
                    ),
                    Positioned(
                      top: 4,
                      right: 4,
                      child: Semantics(
                        button: true,
                        label: 'Remove ${file.name}',
                        child: GestureDetector(
                          onTap: () => onChanged([
                            for (final (i, f) in files.indexed)
                              if (i != index) f,
                          ]),
                          child: Container(
                            width: 22,
                            height: 22,
                            decoration: const BoxDecoration(
                              color: Color(0xCC111827),
                              shape: BoxShape.circle,
                            ),
                            child: const Icon(
                              Icons.close_rounded,
                              size: 14,
                              color: Colors.white,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
            ],
          ),
        if (room) ...[
          if (files.isNotEmpty) const SizedBox(height: 8),
          InkWell(
            key: const ValueKey('reimbursement-receipts-add'),
            onTap: () => _add(context),
            borderRadius: BorderRadius.circular(12),
            child: CustomPaint(
              foregroundPainter: const _DashedRoundRectPainter(
                color: Color(0xFFE5E7EB),
                radius: 12,
              ),
              child: Container(
                width: double.infinity,
                padding: const EdgeInsets.all(14),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    SvgPicture.asset(
                      'assets/icons/upload_receipt.svg',
                      width: 16,
                      height: 16,
                    ),
                    const SizedBox(width: 8),
                    Flexible(
                      child: Text(
                        files.isEmpty
                            ? 'Add photos or files'
                            : '+ Add more photos or files',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: Color(0xFF0571A6),
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ],
    );
  }
}

class _LeaveFieldLabel extends StatelessWidget {
  const _LeaveFieldLabel(this.label);

  final String label;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Text(
        label.toUpperCase(),
        style: const TextStyle(
          color: Color(0xFF9CA3AF),
          fontSize: 12,
          fontWeight: FontWeight.w600,
          letterSpacing: .3,
        ),
      ),
    );
  }
}

class _LeaveDropdownField extends StatelessWidget {
  const _LeaveDropdownField({
    super.key,
    required this.value,
    required this.filled,
    required this.onTap,
  });

  final String value;
  final bool filled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: Container(
        width: double.infinity,
        height: 41.6,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        alignment: Alignment.centerLeft,
        decoration: BoxDecoration(
          border: Border.all(color: const Color(0xFFE5E7EB)),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Text(
          value,
          style: TextStyle(
            color: filled ? const Color(0xFF111827) : const Color(0xFF9CA3AF),
            fontSize: 14,
          ),
        ),
      ),
    );
  }
}

class _LeavePickerSheet extends StatelessWidget {
  const _LeavePickerSheet({
    required this.options,
    required this.selected,
    this.trailingLabels = const {},
    this.unavailable = const {},
  });

  final List<String> options;
  final String? selected;

  /// Types that cannot cover the dates already chosen, mapped to why. They are
  /// shown greyed rather than hidden, so the reason is visible where the
  /// choice is made.
  final Map<String, String> unavailable;

  /// Optional right-aligned note per option — the leave picker uses it to show
  /// the remaining balance ("10/12") next to each type.
  final Map<String, String> trailingLabels;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(0, 12, 0, 4),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 40,
              height: 4,
              decoration: BoxDecoration(
                color: const Color(0xFFD1D5DB),
                borderRadius: BorderRadius.circular(99),
              ),
            ),
            const SizedBox(height: 12),
            for (final option in options) ...[
              InkWell(
                onTap: unavailable.containsKey(option)
                    ? null
                    : () => Navigator.of(context).pop(option),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 20,
                    vertical: 14,
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              option,
                              style: TextStyle(
                                color: unavailable.containsKey(option)
                                    ? const Color(0xFF9CA3AF)
                                    : const Color(0xFF222222),
                                fontSize: 16,
                                fontWeight: option == selected
                                    ? FontWeight.w700
                                    : FontWeight.w400,
                              ),
                            ),
                            if (unavailable[option] case final reason?) ...[
                              const SizedBox(height: 2),
                              Text(
                                reason,
                                style: const TextStyle(
                                  color: Color(0xFF9CA3AF),
                                  fontSize: 12,
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                      if (trailingLabels[option] case final label?)
                        Text(
                          label,
                          style: TextStyle(
                            color: unavailable.containsKey(option)
                                ? const Color(0xFFB6BCC6)
                                : const Color(0xFF6B7280),
                            fontSize: 14,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                    ],
                  ),
                ),
              ),
              if (option != options.last)
                const Divider(height: 1, color: Color(0xFFEBEBEB)),
            ],
          ],
        ),
      ),
    );
  }
}

class _LeaveAttachmentField extends StatelessWidget {
  const _LeaveAttachmentField({required this.fileName, required this.onPicked});

  final String? fileName;
  final ValueChanged<PlatformFile?> onPicked;

  /// Take a photo, Choose from gallery or Choose file: a PDF, JPEG or PNG
  /// of at most 5 MB, as the server takes.
  Future<void> _pick(BuildContext context) async {
    final file = await pickAttachment(context);
    if (file == null || !context.mounted) return;
    onPicked(file.toPlatformFile());
  }

  @override
  Widget build(BuildContext context) {
    return InkWell(
      key: const ValueKey('leave-attachment-upload'),
      onTap: () => _pick(context),
      borderRadius: BorderRadius.circular(12),
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          border: Border.all(color: const Color(0xFFE5E7EB), width: 1.6),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            SvgPicture.asset(
              'assets/icons/upload_receipt.svg',
              width: 16,
              height: 16,
            ),
            const SizedBox(width: 8),
            // A long file name is cut short rather than overflowing.
            Flexible(
              child: Text(
                fileName ?? 'Upload document',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(color: Color(0xFF9CA3AF), fontSize: 12),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _HomeSectionLabel extends StatelessWidget {
  const _HomeSectionLabel(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Text(
    text.toUpperCase(),
    style: const TextStyle(
      fontFamily: 'Sora',
      color: Color(0xFF9CA3AF),
      fontSize: 12,
      height: 16 / 12,
      fontWeight: FontWeight.w600,
      letterSpacing: .6,
    ),
  );
}

/// Days this month with a punch missing, and a way straight to them.
///
/// Node 2430:87608. Separate from the attendance card rather than inside it: it
/// is about days already gone, while the card above is about today.
class _MissedPunchBanner extends StatelessWidget {
  const _MissedPunchBanner({required this.count, required this.onRegularize});

  final int count;
  final VoidCallback onRegularize;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 16),
      decoration: BoxDecoration(
        color: const Color(0xFFF9D5D5),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'You have $count missed ${count == 1 ? 'punch' : 'punches'} — '
            'regularize your attendance to avoid loss of pay',
            style: const TextStyle(
              color: Color(0xFF222222),
              fontSize: 14,
              height: 20 / 14,
              fontWeight: FontWeight.w500,
            ),
          ),
          const SizedBox(height: 12),
          InkWell(
            borderRadius: BorderRadius.circular(10),
            onTap: onRegularize,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: const Color(0xFFE05A5A)),
              ),
              child: const Text(
                'Regularize',
                style: TextStyle(
                  color: Color(0xFFE05A5A),
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Today's attendance on the Actions home (Figma 4166:19856): the date and
/// whether the day is counted, then, once it has started, how far into the
/// shift it is and the two punches, with the slider that closes it last.
class _HomeAttendanceCard extends StatelessWidget {
  const _HomeAttendanceCard({
    super.key,
    required this.date,
    required this.punchIn,
    required this.punchOut,
    required this.expectedOut,
    required this.shiftLength,
    required this.needsCorrection,
    required this.onTap,
    this.onPunch,
    this.autoPresent = false,
    this.singlePunch = false,
  });

  final DateTime date;
  final DateTime? punchIn;
  final DateTime? punchOut;
  final DateTime? expectedOut;

  /// How long the shift runs, from the org's shift policy, for the bar.
  final Duration shiftLength;
  final bool needsCorrection;
  final VoidCallback onTap;

  /// Starts a punch, for the people whose org punches from the app. Null on a
  /// biometric or auto-punch policy, where the card only reports what the
  /// device recorded — there is nothing here to slide.
  final ValueChanged<String>? onPunch;

  /// This person is marked present without punching, so the card reports that
  /// rather than showing punch times that will never arrive.
  final bool autoPresent;

  /// This person's day is one punch. Once it is in, the day is recorded — there
  /// is no punch-out to slide and no second time to show.
  final bool singlePunch;

  /// "09:42 AM".
  static String _clock(DateTime? value) {
    if (value == null) return '-';
    final hour = value.hour % 12 == 0 ? 12 : value.hour % 12;
    final minute = value.minute.toString().padLeft(2, '0');
    return '${hour.toString().padLeft(2, '0')}:$minute '
        '${value.hour >= 12 ? 'PM' : 'AM'}';
  }

  static const _punchLabel = TextStyle(
    fontFamily: 'Sora',
    color: Color(0xFF717171),
    fontSize: 10,
    height: 15 / 10,
    fontWeight: FontWeight.w500,
    letterSpacing: .25,
  );

  static const _punchTime = TextStyle(
    fontFamily: 'Sora',
    color: Color(0xFF222222),
    fontSize: 14,
    height: 20 / 14,
    fontWeight: FontWeight.w600,
  );

  Widget _punch(String label, String time) => SizedBox(
    width: 93,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: _punchLabel),
        const SizedBox(height: 2),
        Text(time, style: _punchTime),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) {
    final punch = onPunch;
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(24),
        boxShadow: const [
          BoxShadow(
            color: Color(0x0F000000),
            blurRadius: 6,
            offset: Offset(0, 2),
          ),
        ],
      ),
      child: Material(
        color: Colors.white,
        borderRadius: BorderRadius.circular(24),
        child: InkWell(
          borderRadius: BorderRadius.circular(24),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // The Sowaka tour's "Your work calendar" stop.
                AppTourAnchor(
                  target: AppTourTarget.attendanceTitle,
                  child: Row(
                    children: [
                      Container(
                        padding: const EdgeInsets.all(8),
                        decoration: BoxDecoration(
                          color: const Color(0xFFF7F7F9),
                          shape: BoxShape.circle,
                          border: Border.all(color: const Color(0xFFEBEBEB)),
                        ),
                        child: SvgPicture.asset(
                          'assets/icons/attendance_card_calendar.svg',
                          width: 16,
                          height: 16,
                        ),
                      ),
                      const SizedBox(width: 10),
                      const Expanded(
                        child: Text(
                          'Attendance',
                          style: TextStyle(
                            fontFamily: 'Sora',
                            color: Color(0xFF111827),
                            fontSize: 16,
                            height: 16.2 / 16,
                            letterSpacing: -0.16,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      SvgPicture.asset(
                        'assets/icons/chevron_right_expand.svg',
                        width: 19.9854,
                        height: 19.9854,
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 16),
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        '${date.day.toString().padLeft(2, '0')} '
                        '${_shortMonthNames[date.month - 1]}, '
                        '${_fullWeekdayNames[date.weekday - 1]}',
                        style: const TextStyle(
                          fontFamily: 'Sora',
                          color: Color(0xFF484848),
                          fontSize: 14,
                          height: 16.2 / 14,
                          letterSpacing: -0.16,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    // Present once the day has a punch against it, or when
                    // nobody has to punch at all (node 2412:82314).
                    if (punchIn != null || autoPresent)
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 2,
                        ),
                        decoration: BoxDecoration(
                          color: const Color(0xFFF0FDF4),
                          borderRadius: BorderRadius.circular(99),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Container(
                              width: 6,
                              height: 6,
                              decoration: const BoxDecoration(
                                color: Color(0xFF00C950),
                                shape: BoxShape.circle,
                              ),
                            ),
                            const SizedBox(width: 4),
                            const Text(
                              'Present',
                              style: TextStyle(
                                fontFamily: 'Sora',
                                color: Color(0xFF008236),
                                fontSize: 12,
                                height: 16 / 12,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ],
                        ),
                      ),
                  ],
                ),
                // Punch in while the day has not started: before that the
                // slider is the whole card, and a pair of empty times under it
                // said nothing.
                if (punch != null && punchIn == null) ...[
                  const SizedBox(height: 16),
                  SlideToPunch(
                    label: 'Slide to Punch In',
                    onComplete: () => punch('in'),
                  ),
                ],
                if (autoPresent) ...[
                  const SizedBox(height: 10),
                  const Text(
                    'Marked present automatically — no punching needed.',
                    style: TextStyle(color: Color(0xFF717171), fontSize: 13),
                  ),
                ] else if (punchIn case final start?) ...[
                  const SizedBox(height: 24),
                  _ShiftProgress(
                    punchIn: start,
                    punchOut: punchOut,
                    shiftLength: shiftLength,
                    // A single-punch day has no span to count.
                    showClock: !singlePunch,
                  ),
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        _punch('PUNCH-IN', _clock(punchIn)),
                        Container(
                          width: 1,
                          height: 32,
                          color: const Color(0xFFEBEBEB),
                        ),
                        // Not required on a single-punch shift, rather than
                        // missing: nobody is expected to punch out.
                        _punch(
                          'PUNCH-OUT',
                          singlePunch ? 'NR' : _clock(punchOut),
                        ),
                      ],
                    ),
                  ),
                  // A day with both punches recorded has nothing left to
                  // slide; the first half hour after punching in has nothing
                  // to slide yet.
                  if (punch != null && !singlePunch && punchOut == null)
                    PunchOutGate(
                      punchIn: start,
                      child: Padding(
                        padding: const EdgeInsets.only(top: 16),
                        child: SlideToPunch.filled(
                          label: 'Slide to Punch Out',
                          color: const Color(0xFF00C0E8),
                          height: 48,
                          knobInset: 7,
                          knobIcon: false,
                          labelStyle: const TextStyle(
                            fontFamily: 'Sora',
                            color: Color(0x66FFFFFF),
                            fontSize: 13,
                            height: 19.5 / 13,
                            letterSpacing: .2,
                            fontWeight: FontWeight.w600,
                          ),
                          onComplete: () => punch('out'),
                        ),
                      ),
                    ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// How far into the shift the day is: a bar of the shift's length, the time
/// it has reached on the left and the time worked so far on the right,
/// counting each second until the punch-out.
class _ShiftProgress extends StatefulWidget {
  const _ShiftProgress({
    required this.punchIn,
    required this.punchOut,
    required this.shiftLength,
    this.showClock = true,
  });

  final DateTime punchIn;
  final DateTime? punchOut;
  final Duration shiftLength;
  final bool showClock;

  @override
  State<_ShiftProgress> createState() => _ShiftProgressState();
}

class _ShiftProgressState extends State<_ShiftProgress> {
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    _schedule();
  }

  @override
  void didUpdateWidget(_ShiftProgress oldWidget) {
    super.didUpdateWidget(oldWidget);
    _schedule();
  }

  /// Ticks only while the day is open and its clock is on show.
  void _schedule() {
    final running = widget.punchOut == null && widget.showClock;
    if (running && _tick == null) {
      _tick = Timer.periodic(
        const Duration(seconds: 1),
        (_) => setState(() {}),
      );
    } else if (!running) {
      _tick?.cancel();
      _tick = null;
    }
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  static String _two(int value) => value.toString().padLeft(2, '0');

  @override
  Widget build(BuildContext context) {
    final upTo = widget.punchOut ?? DateTime.now();
    final worked = upTo.difference(widget.punchIn);
    final share = widget.shiftLength.inSeconds <= 0
        ? 0.0
        : (worked.inSeconds / widget.shiftLength.inSeconds).clamp(0.0, 1.0);
    final hour = upTo.hour % 12 == 0 ? 12 : upTo.hour % 12;
    const label = TextStyle(
      fontFamily: 'Sora',
      fontSize: 10,
      height: 16.2 / 10,
      letterSpacing: -0.16,
      fontWeight: FontWeight.w600,
    );
    return Column(
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(99),
          child: Container(
            height: 6,
            color: const Color(0xFFEBEBEB),
            alignment: Alignment.centerLeft,
            child: FractionallySizedBox(
              widthFactor: share,
              heightFactor: 1,
              child: const DecoratedBox(
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.all(Radius.circular(99)),
                  gradient: LinearGradient(
                    colors: [Color(0xFF0571A6), Color(0xFF0EA5E9)],
                  ),
                ),
              ),
            ),
          ),
        ),
        if (widget.showClock) ...[
          const SizedBox(height: 6),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                '${_two(hour)}:${_two(upTo.minute)}'
                '${upTo.hour >= 12 ? 'PM' : 'AM'}',
                style: label.copyWith(color: const Color(0xFF717171)),
              ),
              Text(
                '${_two(worked.inHours)}:${_two(worked.inMinutes % 60)}:'
                '${_two(worked.inSeconds % 60)}',
                style: label.copyWith(color: const Color(0xFF0571A6)),
              ),
            ],
          ),
        ],
        const SizedBox(height: 6),
      ],
    );
  }
}

class _HomeActionCard extends StatelessWidget {
  const _HomeActionCard({
    super.key,
    required this.icon,
    required this.color,
    required this.tint,
    required this.title,
    required this.subtitle,
    required this.onTap,
    this.imageAsset,
    this.imageSize = 24,
    this.highlight = false,
    this.badge,
    this.semanticLabel,
  });

  /// Read out in place of the title and subtitle ("Confirmation review for
  /// Priya"), where the two short lines say less than the whole.
  final String? semanticLabel;

  final IconData icon;
  final Color color;
  final Color tint;
  final String title;
  final String subtitle;
  final VoidCallback onTap;
  final String? imageAsset;

  /// The picture's size in its tile (node 4166:19897): 24, or 28 for the
  /// rupee whose artwork has more air round it.
  final double imageSize;

  /// The New joiner artifact's Day-1 tile: a 1.5 brand ring, the subtitle in
  /// brand blue and the icon pulsing.
  final bool highlight;

  /// A brand pill in the top-right corner ("Day 1").
  final String? badge;

  @override
  Widget build(BuildContext context) {
    final image = imageAsset;
    final badge = this.badge;
    final Widget iconTile = image != null
        ? _IllustrationTile(asset: image, size: imageSize)
        : _IconTile(icon: icon, color: color, tint: tint, size: 40);
    final label = semanticLabel;
    final card = DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        boxShadow: const [
          BoxShadow(
            color: Color(0x0F000000),
            blurRadius: 6,
            offset: Offset(0, 2),
          ),
        ],
      ),
      child: Material(
        color: Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: highlight
              ? const BorderSide(color: Color(0xFF0571A6), width: 1.5)
              : BorderSide.none,
        ),
        child: InkWell(
          borderRadius: BorderRadius.circular(16),
          onTap: onTap,
          child: Stack(
            children: [
              Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (highlight)
                      OnbPulse(
                        radius: BorderRadius.circular(13),
                        child: iconTile,
                      )
                    else
                      iconTile,
                    const SizedBox(height: 10),
                    Text(
                      title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontFamily: 'Sora',
                        color: Color(0xFF222222),
                        fontSize: 14,
                        height: 21 / 14,
                        letterSpacing: -0.1,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontFamily: 'Sora',
                        color: highlight
                            ? const Color(0xFF0571A6)
                            : const Color(0xFF484848),
                        fontSize: 12,
                        height: 16 / 12,
                      ),
                    ),
                  ],
                ),
              ),
              if (badge != null)
                Positioned(
                  top: 14,
                  right: 14,
                  child: Container(
                    key: const ValueKey('action-card-badge'),
                    height: 24,
                    padding: const EdgeInsets.symmetric(horizontal: 9),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: const Color(0xFF0571A6),
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(
                      badge,
                      style: TextStyle(
                        fontFamily: 'Sora',
                        color: Colors.white,
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
    if (label == null) return card;
    return Semantics(
      label: label,
      button: true,
      excludeSemantics: true,
      child: card,
    );
  }
}

class _SingleActionFooter extends StatelessWidget {
  const _SingleActionFooter({
    required this.color,
    required this.label,
    required this.onTap,
    this.outlined = false,
  });
  final Color color;
  final String label;
  final VoidCallback onTap;
  final bool outlined;

  @override
  Widget build(BuildContext context) => SafeArea(
    top: false,
    child: Container(
      padding: const EdgeInsets.fromLTRB(18, 12, 18, 18),
      decoration: const BoxDecoration(
        color: Colors.white,
        border: Border(top: BorderSide(color: _Q.line)),
      ),
      child: SizedBox(
        width: double.infinity,
        child: outlined
            ? OutlinedButton(
                style: OutlinedButton.styleFrom(
                  foregroundColor: color,
                  side: BorderSide(color: color, width: 1.5),
                  padding: const EdgeInsets.symmetric(vertical: 15),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(15),
                  ),
                ),
                onPressed: onTap,
                child: Text(
                  label,
                  style: const TextStyle(fontWeight: FontWeight.w800),
                ),
              )
            : FilledButton(
                style: FilledButton.styleFrom(
                  backgroundColor: color,
                  padding: const EdgeInsets.symmetric(vertical: 15),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(15),
                  ),
                ),
                onPressed: onTap,
                child: Text(
                  label,
                  style: const TextStyle(fontWeight: FontWeight.w800),
                ),
              ),
      ),
    ),
  );
}

class _ActionCard extends StatelessWidget {
  const _ActionCard({
    required this.icon,
    required this.color,
    required this.tint,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  final IconData icon;
  final Color color;
  final Color tint;
  final String title;
  final String? subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Material(
        color: Colors.white,
        borderRadius: BorderRadius.circular(18),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(18),
          child: Container(
            padding: const EdgeInsets.all(15),
            decoration: BoxDecoration(
              border: Border.all(color: _Q.line),
              borderRadius: BorderRadius.circular(18),
            ),
            child: Row(
              children: [
                _IconTile(icon: icon, color: color, tint: tint),
                const SizedBox(width: 13),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(title, style: _QText.cardTitle),
                      if (subtitle != null) ...[
                        const SizedBox(height: 3),
                        Text(subtitle!, style: _QText.cardSubtitle),
                      ],
                    ],
                  ),
                ),
                SvgPicture.asset(
                  'assets/icons/chevron_right_expand.svg',
                  width: 20,
                  height: 20,
                  colorFilter: const ColorFilter.mode(
                    _Q.inkFaint,
                    BlendMode.srcIn,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _ChoiceCard extends StatelessWidget {
  const _ChoiceCard({
    required this.option,
    required this.selected,
    required this.color,
    required this.onTap,
  });

  final _FlowOption option;
  final bool selected;
  final Color color;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: selected ? color.withValues(alpha: .1) : Colors.white,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: Container(
          padding: const EdgeInsets.all(15),
          decoration: BoxDecoration(
            border: Border.all(color: selected ? color : _Q.line, width: 1.5),
            borderRadius: BorderRadius.circular(16),
          ),
          child: Row(
            children: [
              Icon(option.icon, color: selected ? color : _Q.inkSoft),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(option.label, style: _QText.cardTitle),
                    if (option.hint != null) ...[
                      const SizedBox(height: 2),
                      Text(option.hint!, style: _QText.cardSubtitle),
                    ],
                  ],
                ),
              ),
              Icon(
                selected ? Icons.check_circle_rounded : Icons.circle_outlined,
                color: selected ? color : _Q.inkFaint,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _MonthCalendar extends StatefulWidget {
  const _MonthCalendar({
    required this.onPick,
    this.from,
    this.to,
    this.selectionLabel,
    this.selectableDayPredicate,
    this.firstDate,
    this.lastDate,
  });

  final DateTime? from;
  final DateTime? to;
  final ValueChanged<DateTime> onPick;
  final String? selectionLabel;
  final bool Function(DateTime day)? selectableDayPredicate;

  /// The window HR allows for this request. Days outside it are left blank
  /// rather than drawn greyed out, and the month arrows stop at its edges —
  /// so the calendar only ever offers days that can actually be applied for.
  final DateTime? firstDate;
  final DateTime? lastDate;

  @override
  State<_MonthCalendar> createState() => _MonthCalendarState();
}

class _MonthCalendarState extends State<_MonthCalendar> {
  late DateTime _month = _openingMonth();

  DateTime _openingMonth() {
    final start = widget.from ?? widget.firstDate ?? DateTime.now();
    return DateTime(start.year, start.month);
  }

  bool get _canGoBack {
    final first = widget.firstDate;
    if (first == null) return true;
    return DateTime(
      _month.year,
      _month.month - 1,
      1,
    ).isAfter(DateTime(first.year, first.month, 0));
  }

  /// How far ahead the arrows go when the policy sets no end of its own.
  /// Nobody books leave two years out, and an endless calendar is a long way
  /// to scroll back from.
  static const _monthsAhead = 6;

  bool get _canGoForward {
    final policyEnd = widget.lastDate;
    final now = DateTime.now();
    final defaultEnd = DateTime(now.year, now.month + _monthsAhead, 1);
    // Whichever comes first: the policy's own end, or six months out.
    final last = policyEnd == null || defaultEnd.isBefore(policyEnd)
        ? defaultEnd
        : policyEnd;
    return DateTime(
      _month.year,
      _month.month + 1,
      1,
    ).isBefore(DateTime(last.year, last.month + 1, 1));
  }

  void _shift(int delta) {
    setState(() => _month = DateTime(_month.year, _month.month + delta));
  }

  @override
  Widget build(BuildContext context) {
    final leading = DateTime(_month.year, _month.month).weekday % 7;
    final count = DateTime(_month.year, _month.month + 1, 0).day;
    final cells = leading + count;
    return Column(
      children: [
        Row(
          children: [
            Opacity(
              opacity: _canGoBack ? 1 : .25,
              child: _CalendarArrow(
                icon: Icons.chevron_left_rounded,
                onTap: _canGoBack ? () => _shift(-1) : null,
              ),
            ),
            Expanded(
              child: Text(
                '${_monthName(_month.month)} ${_month.year}',
                textAlign: TextAlign.center,
                style: _QText.cardTitle,
              ),
            ),
            Opacity(
              opacity: _canGoForward ? 1 : .25,
              child: _CalendarArrow(
                icon: Icons.chevron_right_rounded,
                onTap: _canGoForward ? () => _shift(1) : null,
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Row(
          children: const ['S', 'M', 'T', 'W', 'T', 'F', 'S']
              .map(
                (day) => Expanded(
                  child: Text(
                    day,
                    textAlign: TextAlign.center,
                    style: _QText.mini,
                  ),
                ),
              )
              .toList(),
        ),
        const SizedBox(height: 5),
        GridView.builder(
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          itemCount: ((cells + 6) ~/ 7) * 7,
          gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: 7,
            mainAxisExtent: 40,
            mainAxisSpacing: 3,
            crossAxisSpacing: 3,
          ),
          itemBuilder: (context, index) {
            final number = index - leading + 1;
            if (number < 1 || number > count) return const SizedBox();
            final day = DateTime(_month.year, _month.month, number);
            // Outside the window: not drawn at all, so the only dates on show
            // are ones this request can actually be made for.
            if (widget.firstDate != null && day.isBefore(widget.firstDate!)) {
              return const SizedBox();
            }
            if (widget.lastDate != null && day.isAfter(widget.lastDate!)) {
              return const SizedBox();
            }
            final enabled = widget.selectableDayPredicate?.call(day) ?? true;
            final selected =
                _sameDay(day, widget.from) || _sameDay(day, widget.to);
            final between =
                widget.from != null &&
                widget.to != null &&
                day.isAfter(widget.from!) &&
                day.isBefore(widget.to!);
            return InkWell(
              onTap: enabled ? () => widget.onPick(day) : null,
              borderRadius: BorderRadius.circular(11),
              child: Container(
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: selected
                      ? _Q.terra
                      : between
                      ? _Q.terraTint
                      : Colors.transparent,
                  borderRadius: BorderRadius.circular(between ? 0 : 11),
                ),
                child: Text(
                  '$number',
                  style: TextStyle(
                    color: !enabled
                        ? _Q.inkFaint.withValues(alpha: .45)
                        : selected
                        ? Colors.white
                        : _Q.ink,
                    fontSize: 14,
                    fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
                  ),
                ),
              ),
            );
          },
        ),
        if (widget.selectionLabel != null) ...[
          const SizedBox(height: 14),
          Text(
            widget.selectionLabel!,
            style: const TextStyle(
              color: _Q.terra,
              fontSize: 15,
              fontWeight: FontWeight.w800,
            ),
          ),
        ],
      ],
    );
  }
}

class _CalendarArrow extends StatelessWidget {
  const _CalendarArrow({required this.icon, required this.onTap});
  final IconData icon;

  /// Null at the edge of the allowed window, which greys the arrow out.
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Material(
    color: _Q.terraTint,
    borderRadius: BorderRadius.circular(10),
    child: InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: SizedBox(
        width: 32,
        height: 32,
        child: Icon(icon, color: _Q.terra, size: 19),
      ),
    ),
  );
}

class _UploadCard extends StatelessWidget {
  const _UploadCard({
    required this.color,
    required this.tint,
    required this.value,
    required this.bytes,
    required this.onChanged,
  });
  final Color color;
  final Color tint;
  final String? value;
  final Uint8List? bytes;
  final ValueChanged<PlatformFile?> onChanged;

  bool get _canPreviewImage {
    return bytes != null &&
        (_extension == 'jpg' || _extension == 'jpeg' || _extension == 'png');
  }

  String? get _extension => value?.split('.').last.toLowerCase();

  /// Take a photo, Choose from gallery or Choose file: a PDF, JPEG or PNG
  /// of at most 5 MB (a bigger photo is shrunk to fit), as the server takes.
  Future<void> _pickFile(BuildContext context) async {
    final file = await pickAttachment(context);
    if (file == null || !context.mounted) return;
    onChanged(file.toPlatformFile());
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        InkWell(
          key: const ValueKey('flow-upload-card'),
          borderRadius: BorderRadius.circular(16),
          onTap: () => _pickFile(context),
          child: Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(vertical: 30, horizontal: 16),
            decoration: BoxDecoration(
              color: value == null ? Colors.white : tint,
              border: Border.all(
                color: value == null ? _Q.line : color,
                width: 1.5,
              ),
              borderRadius: BorderRadius.circular(16),
            ),
            child: Column(
              children: [
                if (_canPreviewImage) ...[
                  ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxHeight: 220),
                      child: Image.memory(
                        bytes!,
                        width: double.infinity,
                        fit: BoxFit.contain,
                        errorBuilder: (_, _, _) => const SizedBox.shrink(),
                      ),
                    ),
                  ),
                  const SizedBox(height: 14),
                ],
                Container(
                  width: 52,
                  height: 52,
                  decoration: BoxDecoration(
                    color: tint,
                    borderRadius: BorderRadius.circular(15),
                  ),
                  child: Icon(
                    value == null
                        ? Icons.add_a_photo_rounded
                        : _extension == 'pdf'
                        ? Icons.picture_as_pdf_rounded
                        : Icons.image_rounded,
                    color: color,
                    size: 26,
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  value ?? 'Tap to upload bill',
                  style: _QText.cardTitle.copyWith(
                    color: value == null ? _Q.ink : color,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  value == null
                      ? 'Photo or PDF, up to 5 MB'
                      : _extension == 'pdf'
                      ? 'PDF selected · Tap to replace'
                      : 'Image selected · Tap to replace',
                  style: _QText.cardSubtitleFaint,
                ),
              ],
            ),
          ),
        ),
        if (value != null)
          TextButton(
            onPressed: () => onChanged(null),
            child: const Text('Remove'),
          ),
      ],
    );
  }
}

class _WizardFooter extends StatelessWidget {
  const _WizardFooter({
    required this.color,
    required this.label,
    required this.onTap,
    this.secondary,
    this.onSecondary,
    this.secondaryAfter = false,
  });

  final Color color;
  final String label;
  final VoidCallback? onTap;
  final String? secondary;
  final VoidCallback? onSecondary;
  final bool secondaryAfter;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      top: false,
      child: Container(
        color: Colors.white,
        padding: const EdgeInsets.fromLTRB(18, 10, 18, 12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (secondary != null && !secondaryAfter)
              TextButton(onPressed: onSecondary, child: Text(secondary!)),
            SizedBox(
              width: double.infinity,
              child: FilledButton(
                style: FilledButton.styleFrom(
                  backgroundColor: color,
                  disabledBackgroundColor: _Q.line,
                  padding: const EdgeInsets.symmetric(vertical: 15),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(14),
                  ),
                ),
                onPressed: onTap,
                child: Text(
                  label,
                  style: const TextStyle(fontWeight: FontWeight.w800),
                ),
              ),
            ),
            if (secondary != null && secondaryAfter)
              TextButton(onPressed: onSecondary, child: Text(secondary!)),
          ],
        ),
      ),
    );
  }
}

class _PaperCard extends StatelessWidget {
  const _PaperCard({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border.all(color: _Q.line),
        borderRadius: BorderRadius.circular(18),
      ),
      child: child,
    );
  }
}

class _InfoCard extends StatelessWidget {
  const _InfoCard(this.text);
  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: _Q.terraTint,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(Icons.info_outline_rounded, color: _Q.terra, size: 20),
          const SizedBox(width: 9),
          Expanded(
            child: Text(
              text,
              style: const TextStyle(color: _Q.ink, fontSize: 13, height: 1.45),
            ),
          ),
        ],
      ),
    );
  }
}

class _IconTile extends StatelessWidget {
  const _IconTile({
    required this.icon,
    required this.color,
    required this.tint,
    this.size = 44,
  });
  final IconData icon;
  final Color color;
  final Color tint;
  final double size;

  // The illustrated icons sit on white in an [_IllustrationTile]; this is the
  // tinted plate the flat glyph icons need.
  @override
  Widget build(BuildContext context) => Container(
    width: size,
    height: size,
    decoration: BoxDecoration(
      color: tint,
      borderRadius: BorderRadius.circular(13),
    ),
    child: Icon(icon, color: color, size: 22),
  );
}

enum _StepKind { choice, dropdown, dates, date, text, upload }

class _FlowStep {
  const _FlowStep({
    required this.label,
    required this.kind,
    required this.question,
    required this.subtitle,
    this.options,
    this.placeholder,
    this.optional = false,
    this.money = false,
  });

  final String label;
  final _StepKind kind;
  final String question;
  final String subtitle;
  final List<_FlowOption>? options;
  final String? placeholder;
  final bool optional;
  final bool money;
}

class _FlowOption {
  const _FlowOption(this.label, this.icon, [this.hint]);
  final String label;
  final IconData icon;
  final String? hint;
}

class _Policy {
  const _Policy(this.title, this.icon, this.color, this.tint, this.body);
  final String title;
  final IconData icon;
  final Color color;
  final Color tint;
  final String body;
}

const _flowSteps = <_QuickFlow, List<_FlowStep>>{
  _QuickFlow.leave: [
    _FlowStep(
      label: 'Type',
      kind: _StepKind.choice,
      question: 'What type of leave?',
      subtitle: 'Pick the category that fits.',
      options: [
        _FlowOption('Sick', Icons.thermostat_rounded),
        _FlowOption('Casual', Icons.coffee_rounded),
        _FlowOption('Earned', Icons.flight_takeoff_rounded),
      ],
    ),
    _FlowStep(
      label: 'Dates',
      kind: _StepKind.dates,
      question: 'Which dates?',
      subtitle: 'Pick a start and end date.',
    ),
    _FlowStep(
      label: 'Note',
      kind: _StepKind.text,
      question: 'Add a note',
      subtitle: 'Optional — helps your manager.',
      placeholder: 'e.g. Family function out of town…',
      optional: true,
    ),
  ],
  _QuickFlow.overtime: [
    _FlowStep(
      label: 'Duration',
      kind: _StepKind.dropdown,
      question: 'How long?',
      subtitle: 'Overtime is claimed as a full day or a half day.',
      options: [
        _FlowOption('Full day', Icons.schedule_rounded, 'Comp-off +1 day'),
        _FlowOption('Half day', Icons.timelapse_rounded, 'Comp-off +0.5 day'),
      ],
    ),
    _FlowStep(
      label: 'Day',
      kind: _StepKind.date,
      question: 'Which day did you work overtime?',
      subtitle: 'The day you worked the extra hours.',
    ),
    _FlowStep(
      label: 'Project',
      kind: _StepKind.text,
      question: 'Which project?',
      subtitle: 'The project this overtime was for.',
      placeholder: 'e.g. Apollo',
    ),
    _FlowStep(
      label: 'Note',
      kind: _StepKind.text,
      question: 'Add a note',
      subtitle: 'Optional — what did you work on?',
      placeholder: 'e.g. Release hotfix for Apollo…',
      optional: true,
    ),
  ],
  // Type comes first because everything after it depends on which one was
  // picked: how far back the date may go, and what the amount is capped at.
  _QuickFlow.reimbursement: [
    _FlowStep(
      label: 'Type',
      kind: _StepKind.choice,
      question: 'What type of expense?',
      subtitle: 'Pick a category.',
      // Replaced at render time with the org's own types, their caps and
      // their backdating windows — see _stepsForCurrentFlow.
      options: [],
    ),
    _FlowStep(
      label: 'Date',
      kind: _StepKind.date,
      question: 'When was the expense?',
      subtitle: 'Pick the date on the bill.',
    ),
    _FlowStep(
      label: 'Amount',
      kind: _StepKind.text,
      question: 'How much?',
      subtitle: 'Amount you paid.',
      money: true,
    ),
    _FlowStep(
      label: 'Bill',
      kind: _StepKind.upload,
      question: 'Upload your receipt',
      subtitle: 'Optional — choose a photo or PDF up to 5 MB.',
      optional: true,
    ),
    _FlowStep(
      label: 'Note',
      kind: _StepKind.text,
      question: 'Add a note',
      subtitle: 'Optional.',
      placeholder: 'e.g. Cab to client office…',
      optional: true,
    ),
  ],
};

const _policiesData = <_Policy>[
  _Policy(
    'Leave',
    Icons.calendar_month_rounded,
    _Q.terra,
    _Q.terraTint,
    '12 sick + 12 casual + 18 earned days a year. Apply at least 2 days ahead for planned leave; your manager approves within 48 hours. Unused earned leave carries over up to 30 days.',
  ),
  _Policy(
    'Attendance',
    Icons.access_time_filled_rounded,
    _Q.gold,
    _Q.goldTint,
    'Core hours are 11am–4pm, 9 hours a day. Mark in/out on the tracker. Three late marks in a month need a manager note. Work-from-home up to 8 days a month.',
  ),
  _Policy(
    'Payroll',
    Icons.payments_rounded,
    _Q.teal,
    _Q.tealTint,
    'Salary is credited on the last working day of the month. Payslips live on the Payroll tab. Raise any discrepancy within 7 days of credit and finance will resolve it.',
  ),
  _Policy(
    'POSH',
    Icons.shield_rounded,
    _Q.plum,
    _Q.plumTint,
    // The employer's policy, not the product's — this is read by people at
    // every company on the platform, and it is their own company that runs the
    // Internal Committee.
    'Your company has zero tolerance for harassment. Complaints go to the Internal Committee and are handled confidentially, with resolution within 90 days. You can raise one anonymously.',
  ),
  _Policy(
    'Overtime',
    Icons.schedule_rounded,
    _Q.sage,
    _Q.sageTint,
    'Overtime needs prior manager approval and is claimed as a full day or a half day. You choose how approved overtime is compensated: overtime pay with your salary, or comp-off — a full day adds 1 day to your comp-off balance, a half day adds 0.5.',
  ),
];

class _Q {
  static const bg = Color(0xFFF8F4EE);
  static const ink = Color(0xFF2A2420);
  static const inkSoft = Color(0xFF6E655C);
  static const inkFaint = Color(0xFFA79D92);
  static const line = Color(0xFFF0E8DD);
  static const terra = Color(0xFFBE5A36);
  static const terraDeep = Color(0xFF7C3318);
  static const terraTint = Color(0xFFF6E5DB);
  static const gold = Color(0xFFC98A2E);
  static const goldTint = Color(0xFFF4ECDD);
  static const teal = Color(0xFF4F8C89);
  static const tealTint = Color(0xFFDEEBE9);
  static const plum = Color(0xFF8A6AA0);
  static const plumTint = Color(0xFFEEE6F0);
  static const sage = Color(0xFF4C5840);
  static const sageTint = Color(0xFFE7EFE4);
}

class _QText {
  static const eyebrow = TextStyle(
    color: _Q.terra,
    fontSize: 11,
    fontWeight: FontWeight.w800,
    letterSpacing: 1.45,
  );
  static const heroSmall = TextStyle(
    color: _Q.ink,
    fontSize: 23,
    fontWeight: FontWeight.w800,
    letterSpacing: -0.4,
  );
  static const section = TextStyle(
    color: _Q.inkFaint,
    fontSize: 12,
    fontWeight: FontWeight.w800,
    letterSpacing: .9,
  );
  static const subtitle = TextStyle(
    color: _Q.inkSoft,
    fontSize: 13.5,
    height: 1.45,
  );
  static const cardTitle = TextStyle(
    color: _Q.ink,
    fontSize: 15,
    fontWeight: FontWeight.w800,
  );
  static const cardSubtitle = TextStyle(
    color: _Q.inkSoft,
    fontSize: 12.5,
    height: 1.35,
  );
  static const cardSubtitleFaint = TextStyle(
    color: _Q.inkFaint,
    fontSize: 12.5,
    height: 1.35,
  );
  static const mini = TextStyle(
    color: _Q.inkFaint,
    fontSize: 11.5,
    fontWeight: FontWeight.w700,
  );
}

String _short(DateTime date) {
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  return '${date.day} ${months[date.month - 1]}';
}

String _monthName(int month) {
  const months = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  return months[month - 1];
}

bool matchesAttendanceFilter(AttendanceDayView day, AttendanceFilter? filter) {
  if (filter == null) return true;
  final kind = day.kind;
  return switch (filter) {
    // A day with a punch missing belongs here whether the policy marked it a
    // half day or left it flagged — it is the same missed punch either way,
    // and someone looking for one should find it under one heading.
    // Only days that are over: today is still being worked (or not begun),
    // as the server counts missed punches only up to yesterday.
    AttendanceFilter.missedPunch =>
      day.correctionPending ||
          (_dayIsOver(day.date) &&
              (kind == AttendanceKind.attention || day.needsCorrection)),
    AttendanceFilter.present => kind == AttendanceKind.present,
    AttendanceFilter.late => day.late,
    AttendanceFilter.halfDay => kind == AttendanceKind.halfDay,
    AttendanceFilter.leave =>
      kind == AttendanceKind.leaveApproved ||
          kind == AttendanceKind.leavePending,
    AttendanceFilter.leaveWithoutPay => kind == AttendanceKind.leaveWithoutPay,
    AttendanceFilter.holiday => kind == AttendanceKind.holiday,
  };
}

bool _dayIsOver(DateTime date) {
  final now = DateTime.now();
  return DateTime(
    date.year,
    date.month,
    date.day,
  ).isBefore(DateTime(now.year, now.month, now.day));
}

bool _sameDay(DateTime? a, DateTime? b) =>
    a != null &&
    b != null &&
    a.year == b.year &&
    a.month == b.month &&
    a.day == b.day;

DateTime _dateOnly(DateTime value) =>
    DateTime(value.year, value.month, value.day);

String _rangeLabel(DateTime from, DateTime to) {
  final days = to.difference(from).inDays + 1;
  return _sameDay(from, to)
      ? '${_short(from)} · 1 day'
      : '${_short(from)} – ${_short(to)} · $days days';
}

String _weekday(int weekday) =>
    const ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][weekday - 1];

/// A leave's status in words: a cancelled one says what it had been.
String _leaveStatusText(LeaveRequest leave) =>
    leave.cancelledLabel ?? _decision(leave.decision);

/// Where an approved leave's cancellation request stands, on its detail page:
/// with the manager (amber), or declined with their note (red).
class _LeaveCancellationStatus extends StatelessWidget {
  const _LeaveCancellationStatus({required this.leave});

  final LeaveRequest leave;

  @override
  Widget build(BuildContext context) {
    final request = leave.cancelRequest!;
    final waiting = request.status == LeaveDecision.pending;
    final ink = waiting ? const Color(0xFF8A6218) : const Color(0xFFB3261E);
    return Container(
      key: const ValueKey('leave-cancellation-status'),
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: waiting ? const Color(0xFFFBEFD2) : const Color(0xFFFDECEA),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            waiting ? 'Cancellation requested' : 'Cancellation declined',
            style: TextStyle(
              color: ink,
              fontSize: 13,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            waiting
                ? 'Your manager will decide. The leave stays approved until '
                      'then.'
                : request.decisionNote.isNotEmpty
                ? request.decisionNote
                : 'Your manager kept this leave approved.',
            style: TextStyle(
              color: ink.withValues(alpha: .9),
              fontSize: 12.5,
              height: 1.4,
            ),
          ),
        ],
      ),
    );
  }
}

String _decision(LeaveDecision decision) => switch (decision) {
  LeaveDecision.approved => 'Approved',
  LeaveDecision.declined => 'Declined',
  LeaveDecision.cancelled => 'Cancelled',
  LeaveDecision.pending => 'Pending',
};

String _money(double value) {
  final digits = value.round().toString();
  final buffer = StringBuffer();
  for (var index = 0; index < digits.length; index++) {
    if (index > 0 && (digits.length - index) % 3 == 0) buffer.write(',');
    buffer.write(digits[index]);
  }
  return '₹$buffer';
}

Color _flowColor(_QuickFlow flow) => switch (flow) {
  _QuickFlow.leave => _Q.terra,
  _QuickFlow.overtime => _Q.gold,
  _QuickFlow.reimbursement => _Q.teal,
};

String _flowTitle(_QuickFlow flow) => switch (flow) {
  _QuickFlow.leave => 'Apply for leave',
  _QuickFlow.overtime => 'Apply for overtime',
  _QuickFlow.reimbursement => 'Claim reimbursement',
};

String _flowCta(_QuickFlow flow) => switch (flow) {
  _QuickFlow.leave || _QuickFlow.overtime => 'Send to manager',
  _QuickFlow.reimbursement => 'Send to finance',
};

String _trackLabel(_QuickFlow flow) => switch (flow) {
  _QuickFlow.leave => 'Manage leave → My requests',
  _QuickFlow.overtime => 'Overtime → My requests',
  _QuickFlow.reimbursement => 'Reimbursements → My claims',
};
