import '../../manager/data/manager_models.dart';

/// The day a punch made at [now] is filed under. The server files punches
/// under the UTC date (05:30 to 05:30 in India), so a shift that runs past
/// midnight stays open on the day it began until then.
DateTime punchDayAt(DateTime now) {
  final utc = now.toUtc();
  return DateTime(utc.year, utc.month, utc.day);
}

bool _sameDay(DateTime a, DateTime b) =>
    a.year == b.year && a.month == b.month && a.day == b.day;

/// The day the punch card shows at [now], and its record.
///
/// Normally the phone's own date. Between midnight and the server's change of
/// day, a day punched in and not yet out is still the one a punch lands on, so
/// the card stays on it and offers the punch out: on the new calendar date it
/// offered only Punch In, which the server refused (18 Dec 2026, Maxima).
({DateTime date, AttendanceRecord? record}) punchCardDay(
  List<AttendanceRecord> records,
  DateTime now,
) {
  final local = DateTime(now.year, now.month, now.day);
  final filed = punchDayAt(now);
  if (!_sameDay(filed, local)) {
    for (final record in records) {
      if (_sameDay(record.workDate, filed) &&
          record.punchIn != null &&
          record.punchOut == null) {
        return (date: filed, record: record);
      }
    }
  }
  for (final record in records) {
    if (_sameDay(record.workDate, local)) return (date: local, record: record);
  }
  return (date: local, record: null);
}
