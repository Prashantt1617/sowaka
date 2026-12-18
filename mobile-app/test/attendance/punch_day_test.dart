import 'package:flutter_test/flutter_test.dart';
import 'package:mobile_app/features/attendance/data/punch_day.dart';
import 'package:mobile_app/features/manager/data/manager_models.dart';

void main() {
  // The tests run in whatever zone the machine is in; build "now" from UTC so
  // the server's day is fixed, and compare against the phone's own date.
  final openYesterday = AttendanceRecord(
    workDate: DateTime(2026, 12, 17),
    punchIn: DateTime.utc(2026, 12, 17, 13, 50).toLocal(),
  );

  test('a normal day shows the phone date and its record', () {
    final now = DateTime.utc(2026, 12, 17, 15, 0).toLocal();
    final card = punchCardDay([openYesterday], now);
    expect(card.date, DateTime(now.year, now.month, now.day));
  });

  test('past midnight in India an open day stays on the card', () {
    // 00:49 IST on 18 Dec = 19:19 UTC on 17 Dec.
    final now = DateTime.utc(2026, 12, 17, 19, 19).toLocal();
    final card = punchCardDay([openYesterday], now);
    if (DateTime(now.year, now.month, now.day) != DateTime(2026, 12, 17)) {
      // Only meaningful where the phone's date is already the 18th.
      expect(card.date, DateTime(2026, 12, 17));
      expect(card.record, same(openYesterday));
    } else {
      expect(card.record, same(openYesterday));
    }
  });

  test('a closed day past midnight gives way to the new date', () {
    final closed = AttendanceRecord(
      workDate: DateTime(2026, 12, 17),
      punchIn: DateTime.utc(2026, 12, 17, 13, 50).toLocal(),
      punchOut: DateTime.utc(2026, 12, 17, 18, 0).toLocal(),
    );
    final now = DateTime.utc(2026, 12, 17, 19, 19).toLocal();
    final card = punchCardDay([closed], now);
    expect(card.date, DateTime(now.year, now.month, now.day));
    if (card.date != DateTime(2026, 12, 17)) expect(card.record, isNull);
  });

  test('the server files a punch under the UTC date', () {
    expect(punchDayAt(DateTime.utc(2026, 12, 17, 23, 59)), DateTime(2026, 12, 17));
    expect(punchDayAt(DateTime.utc(2026, 12, 18, 0, 1)), DateTime(2026, 12, 18));
  });
}
