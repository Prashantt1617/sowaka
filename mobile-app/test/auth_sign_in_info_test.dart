import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mobile_app/features/auth/bloc/auth_bloc.dart';
import 'package:mobile_app/features/auth/data/auth_api_service.dart';

/// The sign-in field takes an email or a mobile number, and the code screen
/// is told where the server sent the code.
void main() {
  AuthState typed(String text) => AuthState.initial().copyWith(email: text);

  test('an email or an Indian mobile number may ask for a code', () {
    for (final ok in [
      'asha@company.com',
      '9812345678',
      '98123 45678',
      '+91-98123-45678',
      '09812345678',
      '919812345678',
    ]) {
      expect(typed(ok).isSignInInfoValid, isTrue, reason: ok);
    }
    for (final bad in [
      '',
      'asha',
      'asha@company',
      '98123',
      '1234567890', // not a mobile: starts below 6
      '98123456789', // eleven digits, no leading 0
      '98123x5678',
    ]) {
      expect(typed(bad).isSignInInfoValid, isFalse, reason: bad);
    }
  });

  test('the number goes to the server as typed, and where the code went comes back', () async {
    final bodies = <Map<String, dynamic>>[];
    final bloc = AuthBloc(
      service: AuthApiService(
        baseUrl: 'https://example.test',
        client: MockClient((request) async {
          if (request.url.path != '/auth/request-otp') {
            return http.Response('{}', 200);
          }
          bodies.add(jsonDecode(request.body) as Map<String, dynamic>);
          return http.Response(
            jsonEncode({'success': true, 'channel': 'whatsapp', 'mobileEnding': '78'}),
            200,
          );
        }),
      ),
    );
    final states = <AuthState>[];
    final sub = bloc.stream.listen(states.add);
    bloc.add(const AuthEmailChanged('98123 45678'));
    bloc.add(const RequestAuthOtp());
    await Future<void>.delayed(const Duration(milliseconds: 50));
    await sub.cancel();

    expect(bodies.single['email'], '98123 45678');
    expect(states.last.step, AuthStep.code);
    expect(states.last.codeSent.onWhatsapp, isTrue);
    expect(states.last.codeSent.mobileEnding, '78');
    bloc.dispose();
  });

  test('a server that says nothing about the channel means the mail', () async {
    final api = AuthApiService(
      baseUrl: 'https://example.test',
      client: MockClient((_) async => http.Response('{"success":true}', 200)),
    );
    final sent = await api.requestOtp('asha@company.com');
    expect(sent.onWhatsapp, isFalse);
    expect(sent.mobileEnding, isNull);
  });
}
