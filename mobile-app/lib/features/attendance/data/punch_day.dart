import '../../manager/data/manager_models.dart';

/// The day a punch made at [now] is filed under, as the server files it: the
/// UTC date, which in India runs 05:30 to 05:30. The server is the one source
/// of truth for this; the app only follows it.
DateTime punchDayAt(DateTime now) {
  final utc = now.toUtc();
  return DateTime(utc.year, utc.month, utc.day);
}

/// The day the punch card shows at [now], and its record: the server's day.
///
/// The card used the phone's date, so after midnight it showed the new date
/// with only Punch In while the server still filed punches under the day
/// before, and a shift running past midnight could not be punched out
/// (18 Dec 2026, Maxima).
({DateTime date, AttendanceRecord? record}) punchCardDay(
  List<AttendanceRecord> records,
  DateTime now,
) {
  final day = punchDayAt(now);
  for (final record in records) {
    final d = record.workDate;
    if (d.year == day.year && d.month == day.month && d.day == day.day) {
      return (date: day, record: record);
    }
  }
  return (date: day, record: null);
}
