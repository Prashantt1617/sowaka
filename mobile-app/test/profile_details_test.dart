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
    // Closed until the chevron is tapped.
    expect(find.text('PAN card'), findsNothing);
    await tester.tap(find.byKey(const ValueKey('details-toggle')));
    await tester.pumpAndSettle();
    expect(find.text('PAN card'), findsOneWidget);
    expect(find.text('Personal details'), findsOneWidget);
    // No status words on the rows.
    for (final word in [
      'To upload',
      'To fill',
      'Upload again',
      'Fill in again',
    ]) {
      expect(find.text(word), findsNothing);
    }
    // Approved ones are not in this list: they read as Work detail rows.
    expect(find.text('WITH HR'), findsNothing);
    expect(find.text('Bank and PF'), findsNothing);
    expect(find.text('IF YOU HAVE THEM'), findsOneWidget);
    expect(find.text('Passport'), findsOneWidget);
    final y = (String t) => tester.getTopLeft(find.text(t)).dy;
    expect(y('PAN card'), lessThan(y('Passport')));
  });

  test(
    'approved answers become Work detail rows; approved files the Documentation tab',
    () {
      final d = ProfileDetails.fromJson({
        ..._view(personal: 'approved', pan: 'approved'),
        'documents': [
          {
            'key': 'pan',
            'label': 'PAN card',
            'required': true,
            'status': 'approved',
            'reviewedAt': '2026-12-10T05:00:00.000Z',
            'files': [
              {
                'id': 'f1',
                'name': 'pan.jpg',
                'contentType': 'image/jpeg',
                'size': 202752,
              },
            ],
          },
          {
            'key': 'passport',
            'label': 'Passport',
            'required': false,
            'status': 'in_review',
            'files': [],
          },
        ],
      });
      final rows = approvedDetailRows(d);
      expect(rows.map((r) => r.label), containsAll(['Bank account']));
      expect(
        rows.firstWhere((r) => r.label == 'Bank account').value,
        contains('•••• 1234'),
      );
      final files = approvedDocumentFiles(d);
      expect(files.single.title, 'PAN card');
      expect(documentSize(files.single.file.size), '198 KB');
      expect(
        profileDetailsHasOpenItems(d),
        isTrue,
        reason: 'the passport is still with HR',
      );
    },
  );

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
    await tester.tap(find.byKey(const ValueKey('details-toggle')));
    await tester.pumpAndSettle();
    // A plain row; HR's note is on top once it is opened.
    expect(find.text('Upload again'), findsNothing);
    expect(find.text('Photo is blurred'), findsNothing);
    expect(find.text('In review'), findsOneWidget);
    await tester.tap(find.text('PAN card'));
    await tester.pumpAndSettle();
    expect(find.text('Note from HR'), findsOneWidget);
    expect(find.text('Photo is blurred'), findsOneWidget);
    expect(find.byKey(const ValueKey('details-sheet-upload')), findsOneWidget);
    expect(find.byKey(const ValueKey('details-first-job')), findsNothing);
  });

  testWidgets("last company's payslip: first company takes it off the list", (
    tester,
  ) async {
    final view = _view(pan: 'approved');
    (view['documents'] as List).add({
      'key': 'last_payslip',
      'label': "Last company's payslip",
      'required': true,
      'status': 'todo',
      'firstJobChoice': true,
      'files': [],
    });
    view['pending'] = 2;
    final after = _view(pan: 'approved')..['pending'] = 1;
    String? posted;
    final api = ProfileDetailsApi(
      session: _session,
      baseUrl: 'http://x',
      client: MockClient((req) async {
        posted = '${req.method} ${req.url.path}';
        return http.Response.bytes(utf8.encode(jsonEncode(after)), 200);
      }),
    );
    ProfileDetails? changed;
    await tester.pumpWidget(
      _host(
        StatefulBuilder(
          builder: (context, setState) => ProfileDetailsSection(
            api: api,
            details: changed ?? ProfileDetails.fromJson(view),
            onChanged: (d) => setState(() => changed = d),
          ),
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('details-toggle')));
    await tester.pumpAndSettle();
    await tester.tap(find.text("Last company's payslip"));
    await tester.pumpAndSettle();
    expect(find.text('This is my first company'), findsOneWidget);
    expect(find.text('Upload payslip'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('details-first-job')));
    await tester.pumpAndSettle();
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 50)),
    );
    await tester.pumpAndSettle();
    expect(posted, 'POST /employee-details/documents/last_payslip/first-job');
    expect(find.text("Last company's payslip"), findsNothing);
    expect(find.text('1 pending'), findsOneWidget);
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
