import 'package:flutter_test/flutter_test.dart';
import 'package:mobile_app/features/attendance/data/punch_day.dart';
import 'package:mobile_app/features/manager/data/manager_models.dart';

void main() {
  final day17 = AttendanceRecord(
    workDate: DateTime(2026, 12, 17),
    punchIn: DateTime.utc(2026, 12, 17, 13, 50).toLocal(),
  );

  test('the server files a punch under the UTC date', () {
    expect(punchDayAt(DateTime.utc(2026, 12, 17, 23, 59)), DateTime(2026, 12, 17));
    expect(punchDayAt(DateTime.utc(2026, 12, 18, 0, 1)), DateTime(2026, 12, 18));
  });

  test('00:49 IST on the 18th is still the 17th, with its punch-in', () {
    // 19:19 UTC on the 17th, whatever zone the test runs in.
    final card = punchCardDay([day17], DateTime.utc(2026, 12, 17, 19, 19).toLocal());
    expect(card.date, DateTime(2026, 12, 17));
    expect(card.record, same(day17));
  });

  test('from 05:30 IST the card moves to the new day', () {
    final card = punchCardDay([day17], DateTime.utc(2026, 12, 18, 0, 0).toLocal());
    expect(card.date, DateTime(2026, 12, 18));
    expect(card.record, isNull);
  });
}
