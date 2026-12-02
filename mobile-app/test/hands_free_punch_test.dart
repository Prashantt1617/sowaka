import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile_app/features/attendance/presentation/hands_free_punch_screen.dart';
import 'package:mobile_app/features/auth/data/auth_models.dart';
import 'package:mobile_app/features/manager/presentation/manager_screen.dart';

AuthSession _session({bool available = true, bool on = false, String? permission, bool faces = false}) =>
    AuthSession.fromJson({
      'token': 'token',
      'user': {
        'id': 'u-1',
        'email': 'asha@sowaka.test',
        'name': 'Asha',
        'role': 'employee',
        'company': 'Sowaka',
        'faceId': {'enrolled': false, 'atPunch': faces},
        'features': {'handsFreePunch': available},
        'handsFreePunch': {'on': on, 'permission': permission},
      },
    });

void phone(WidgetTester tester) {
  tester.view.physicalSize = const Size(1179, 2556);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
}

/// The screen on a phone, with the permission check's time limit run out.
Future<void> pumpScreen(WidgetTester tester, AuthSession session) async {
  phone(tester);
  await tester.pumpWidget(MaterialApp(home: HandsFreePunchScreen(session: session)));
  await tester.pump(const Duration(seconds: 4));
}

void main() {
  test('the session reads hands-free punch, and keeps it across a save', () {
    final session = _session(on: true, permission: 'always');
    expect(session.user.handsFreePunchAvailable, isTrue);
    expect(session.user.handsFreePunchOn, isTrue);
    expect(session.user.handsFreePermission, 'always');
    final again = AuthSession.fromJson(session.toJson());
    expect(again.user.handsFreePunchAvailable, isTrue);
    expect(again.user.handsFreePunchOn, isTrue);
    expect(again.user.handsFreePermission, 'always');
  });

  test('a server that predates it: all off', () {
    final user = AuthUser.fromJson({'id': 'u', 'email': 'e', 'name': 'n', 'role': 'employee', 'company': 'c'});
    expect(user.handsFreePunchAvailable, isFalse);
    expect(user.handsFreePunchOn, isFalse);
    expect(user.handsFreePermission, isNull);
  });

  test('the choice changes only the choice', () {
    final session = _session();
    final turned = session.withHandsFree(on: true, permission: 'while_using');
    expect(turned.user.handsFreePunchOn, isTrue);
    expect(turned.user.handsFreePermission, 'while_using');
    expect(turned.user.name, 'Asha');
    expect(turned.token, 'token');
  });

  Future<void> pumpSettings(WidgetTester tester, AuthSession session) => tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: ProfileSettingsTab(session: session, onLogOut: () async {}, openLink: (_) async => true),
      ),
    ),
  );

  testWidgets('Settings offers hands-free punch only where the company does', (tester) async {
    await pumpSettings(tester, _session(available: false));
    expect(find.text('Hands-free punch'), findsNothing);
    await pumpSettings(tester, _session());
    expect(find.text('Hands-free punch'), findsOneWidget);
  });

  testWidgets('the screen explains what is shared before anything is on', (tester) async {
    await pumpScreen(tester, _session());
    await tester.scrollUntilVisible(find.text('Turn on hands-free punch'), 200);
    expect(find.text('Turn on hands-free punch'), findsOneWidget);
    expect(find.textContaining('never sees where you are anywhere else'), findsOneWidget);
    expect(find.textContaining('you are punched in, and a notification'), findsOneWidget);
  });

  testWidgets('where faces are checked, arriving asks for a tap', (tester) async {
    await pumpScreen(tester, _session(faces: true));
    expect(find.textContaining('“tap to punch in” notification'), findsOneWidget);
  });

  testWidgets('once on, it offers to turn off', (tester) async {
    await pumpScreen(tester, _session(on: true, permission: 'always'));
    await tester.scrollUntilVisible(find.text('Turn off hands-free punch'), 200);
    expect(find.text('Turn off hands-free punch'), findsOneWidget);
  });
}
