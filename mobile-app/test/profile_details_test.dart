import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mobile_app/features/auth/data/auth_models.dart';
import 'package:mobile_app/features/profile_details/profile_details_api.dart';
import 'package:mobile_app/features/profile_details/profile_details_view.dart';

const _session = AuthSession(
  token: 't',
  user: AuthUser(
    id: 'u1',
    email: 'a@sowaka.test',
    name: 'Employee A',
    role: 'employee',
    company: 'Sowaka',
  ),
);

Map<String, dynamic> _view({
  String personal = 'todo',
  String pan = 'todo',
  String? panNote,
}) => {
  'enabled': true,
  'pending': [
    personal == 'todo' || personal == 'sent_back',
    pan == 'todo' || pan == 'sent_back',
  ].where((x) => x).length,
  'sections': [
    {
      'key': 'personal',
      'title': 'Personal details',
      'status': personal,
      'summary': personal == 'todo' ? null : 'Employee A',
    },
    {
      'key': 'bank',
      'title': 'Bank and PF',
      'status': 'approved',
      'summary': 'HDFC •••• 1234',
    },
  ],
  'documents': [
    {
      'key': 'pan',
      'label': 'PAN card',
      'required': true,
      'status': pan,
      'hrNote': panNote,
      'files': [],
    },
    {
      'key': 'passport',
      'label': 'Passport',
      'required': false,
      'status': 'todo',
      'files': [],
    },
  ],
  'values': {
    'personal': {'fullName': 'Employee A'},
    'bank': {'holderName': 'Employee A', 'accountLast4': '1234'},
  },
  'prefill': {'fullName': 'Employee A', 'gender': 'Female'},
  'options': {
    'genders': ['Female', 'Male'],
    'marital': ['Single', 'Married'],
  },
};

Widget _host(Widget child) => MaterialApp(
  home: Scaffold(body: SingleChildScrollView(child: child)),
);

void main() {
  test('reads off when the company has no switch', () {
    expect(ProfileDetails.fromJson({'enabled': false}).enabled, isFalse);
    final d = ProfileDetails.fromJson(_view());
    expect(d.enabled, isTrue);
    expect(d.pending, 2);
    expect(d.documents.first.pending, isTrue);
    expect(
      d.documents.last.pending,
      isFalse,
      reason: 'optional documents never count',
    );
  });

  testWidgets('pending first, then sent, then if you have them', (
    tester,
  ) async {
    final api = ProfileDetailsApi(
      session: _session,
      baseUrl: 'http://x',
      client: MockClient((_) async => http.Response('{}', 500)),
    );
    await tester.pumpWidget(
      _host(
        ProfileDetailsSection(
          api: api,
          details: ProfileDetails.fromJson(_view()),
          onChanged: (_) {},
        ),
      ),
    );
    expect(find.text('2 pending'), findsOneWidget);
    expect(find.text('To upload'), findsOneWidget);
    expect(find.text('To fill'), findsOneWidget);
    expect(find.text('SENT'), findsOneWidget);
    expect(find.text('Approved'), findsOneWidget);
    expect(find.text('IF YOU HAVE THEM'), findsOneWidget);
    expect(find.text('Passport'), findsOneWidget);
    // Order on screen: PAN (pending) above Bank (sent) above Passport (optional).
    final y = (String t) => tester.getTopLeft(find.text(t)).dy;
    expect(y('PAN card'), lessThan(y('Bank and PF')));
    expect(y('Bank and PF'), lessThan(y('Passport')));
  });

  testWidgets('HR asking again shows their note and the upload button', (
    tester,
  ) async {
    final api = ProfileDetailsApi(
      session: _session,
      baseUrl: 'http://x',
      client: MockClient((_) async => http.Response('{}', 500)),
    );
    await tester.pumpWidget(
      _host(
        ProfileDetailsSection(
          api: api,
          details: ProfileDetails.fromJson(
            _view(
              personal: 'in_review',
              pan: 'sent_back',
              panNote: 'Photo is blurred',
            ),
          ),
          onChanged: (_) {},
        ),
      ),
    );
    expect(find.text('1 pending'), findsOneWidget);
    expect(find.text('Upload again'), findsOneWidget);
    expect(find.text('“Photo is blurred”'), findsOneWidget);
    expect(find.text('In review'), findsOneWidget);
  });

  testWidgets('a section form sends to HR and comes back with the new state', (
    tester,
  ) async {
    Map<String, dynamic>? sent;
    final api = ProfileDetailsApi(
      session: _session,
      baseUrl: 'http://x',
      client: MockClient((req) async {
        expect(req.method, 'PUT');
        expect(req.url.path, '/employee-details/sections/personal');
        sent = jsonDecode(req.body) as Map<String, dynamic>;
        return http.Response.bytes(
          utf8.encode(jsonEncode(_view(personal: 'in_review'))),
          200,
          headers: {'content-type': 'application/json; charset=utf-8'},
        );
      }),
    );
    ProfileDetails? back;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async {
                back = await Navigator.of(context).push<ProfileDetails>(
                  MaterialPageRoute(
                    builder: (_) => ProfileDetailsSectionScreen(
                      api: api,
                      details: ProfileDetails.fromJson(_view()),
                      sectionKey: 'personal',
                    ),
                  ),
                );
              },
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(find.text('Personal details'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('marital-Single')));
    await tester.pump();
    await tester.ensureVisible(find.byKey(const ValueKey('details-send')));
    await tester.tap(find.byKey(const ValueKey('details-send')));
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 50)),
    );
    await tester.pumpAndSettle();
    expect(sent?['fullName'], 'Employee A');
    expect(sent?['gender'], 'Female');
    expect(sent?['maritalStatus'], 'Single');
    expect(back?.sections.first.status, DetailsStatus.inReview);
  });

  testWidgets('an approved section is read-only', (tester) async {
    final api = ProfileDetailsApi(
      session: _session,
      baseUrl: 'http://x',
      client: MockClient((_) async => http.Response('{}', 500)),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: ProfileDetailsSectionScreen(
          api: api,
          details: ProfileDetails.fromJson(_view()),
          sectionKey: 'bank',
        ),
      ),
    );
    expect(find.byKey(const ValueKey('details-locked')), findsOneWidget);
    expect(find.byKey(const ValueKey('details-send')), findsNothing);
    expect(find.text('•••• 1234'), findsOneWidget);
  });
}
