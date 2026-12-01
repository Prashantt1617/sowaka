import 'package:flutter_test/flutter_test.dart';
import 'package:mobile_app/features/manager/data/manager_models.dart';

void main() {
  DateTime at(int h, int m) => DateTime(2026, 12, 1, h, m);

  test('a day shift: two hours before the start until the end', () {
    const shift = ShiftPolicy(startTime: '09:30', endTime: '18:30');
    expect(shift.inPunchWindow(at(0, 15)), isFalse, reason: 'midnight');
    expect(shift.inPunchWindow(at(7, 29)), isFalse);
    expect(shift.inPunchWindow(at(7, 30)), isTrue);
    expect(shift.inPunchWindow(at(9, 45)), isTrue);
    expect(shift.inPunchWindow(at(18, 29)), isTrue);
    expect(shift.inPunchWindow(at(18, 30)), isFalse);
    expect(shift.inPunchWindow(at(23, 0)), isFalse);
  });

  test('a night shift past midnight wraps', () {
    const shift = ShiftPolicy(startTime: '22:00', endTime: '06:00');
    expect(shift.inPunchWindow(at(19, 59)), isFalse);
    expect(shift.inPunchWindow(at(20, 0)), isTrue);
    expect(shift.inPunchWindow(at(0, 30)), isTrue);
    expect(shift.inPunchWindow(at(5, 59)), isTrue);
    expect(shift.inPunchWindow(at(6, 0)), isFalse);
    expect(shift.inPunchWindow(at(12, 0)), isFalse);
  });

  test('an early shift whose window starts the evening before', () {
    const shift = ShiftPolicy(startTime: '01:00', endTime: '09:00');
    expect(shift.inPunchWindow(at(23, 30)), isTrue);
    expect(shift.inPunchWindow(at(8, 59)), isTrue);
    expect(shift.inPunchWindow(at(9, 0)), isFalse);
  });

  test('malformed times keep the old behaviour', () {
    const shift = ShiftPolicy(startTime: 'x', endTime: '18:00');
    expect(shift.inPunchWindow(at(0, 0)), isTrue);
  });
}
