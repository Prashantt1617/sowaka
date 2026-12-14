import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../../shared/network_status.dart';

import '../../../services/api_config.dart';
import 'auth_models.dart';

class AuthApiException implements Exception {
  const AuthApiException(this.message, {this.statusCode, this.body});

  final String message;
  final int? statusCode;

  /// The refusal as the server sent it, for what it carries beyond the
  /// message (an ended account's `accountClosed`).
  final Map<String, dynamic>? body;

  @override
  String toString() => message;
}

/// How long a sign-in call may take before the person is told to try again.
/// Sending the code can take a mail retry (up to ~21 s on the server), and
/// CloudFront gives up at 30 s.
const _signInLimit = Duration(seconds: 30);

/// The welcome screen's team and the profile check are extras: they give up
/// sooner, and whatever needs them carries on without.
const _extraLimit = Duration(seconds: 10);

/// Where a sign-in code went: the mail, or WhatsApp on the mobile whose last
/// digits are [mobileEnding].
class OtpSent {
  const OtpSent({this.onWhatsapp = false, this.mobileEnding});

  final bool onWhatsapp;
  final String? mobileEnding;
}

class AuthApiService {
  AuthApiService({String? baseUrl, http.Client? client})
    : _baseUrl = baseUrl ?? ApiConfig.baseUrl,
      // Every sign-in request reports how it fared, so the banner shows on
      // this screen too when the phone cannot reach the server.
      _client = ReportingClient(
        client ?? http.Client(),
        probe: Uri.parse('${baseUrl ?? ApiConfig.baseUrl}/health'),
      );

  final String _baseUrl;
  final http.Client _client;

  /// Asks for a sign-in code. [identifier] is the work email or a mobile
  /// number; the server takes either in `email`. Resolves to where the code
  /// went, which is not always where they typed (a company may send every
  /// code on WhatsApp).
  Future<OtpSent> requestOtp(String identifier) async {
    final json = await _post('/auth/request-otp', {'email': identifier});
    return OtpSent(
      onWhatsapp: json['channel'] == 'whatsapp',
      mobileEnding: json['mobileEnding'] as String?,
    );
  }

  Future<AuthSession> verifyOtp(String email, String otp) async {
    final json = await _post('/auth/verify-otp', {'email': email, 'otp': otp});
    return AuthSession.fromJson(json);
  }

  Future<AuthTeammates> fetchTeammates(String token, {int? limit}) async {
    final uri = Uri.parse(
      '$_baseUrl/auth/teammates${limit == null ? '' : '?limit=$limit'}',
    );
    final response = await _client
        .get(uri, headers: {'Authorization': 'Bearer $token'})
        .timeout(_extraLimit);
    final raw = utf8.decode(response.bodyBytes);
    final data = raw.isEmpty
        ? <String, dynamic>{}
        : jsonDecode(raw) as Map<String, dynamic>;
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw AuthApiException(
        data['message'] as String? ?? 'Could not load teammates',
        statusCode: response.statusCode,
      );
    }
    final list = (data['teammates'] as List<dynamic>? ?? const [])
        .map((item) => AuthTeammate.fromJson(item as Map<String, dynamic>))
        .toList();
    return AuthTeammates(
      teammates: list,
      total: (data['total'] as num?)?.toInt() ?? list.length,
    );
  }

  /// Ends the session on the server too, so the token stops working now
  /// rather than at expiry.
  Future<void> logout(String token) async {
    final response = await _client.post(
      Uri.parse('$_baseUrl/auth/logout'),
      headers: {'Authorization': 'Bearer $token'},
    );
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw AuthApiException(
        'Could not end the session',
        statusCode: response.statusCode,
      );
    }
  }

  Future<AuthUser> fetchCurrentUser(String token) async {
    final uri = Uri.parse('$_baseUrl/auth/me');
    final response = await _client
        .get(uri, headers: {'Authorization': 'Bearer $token'})
        .timeout(_extraLimit);
    final raw = utf8.decode(response.bodyBytes);
    final data = raw.isEmpty
        ? <String, dynamic>{}
        : jsonDecode(raw) as Map<String, dynamic>;

    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw AuthApiException(
        data['message'] as String? ?? 'Could not refresh profile',
        statusCode: response.statusCode,
        body: data,
      );
    }

    return AuthUser.fromJson(
      data['user'] as Map<String, dynamic>? ?? <String, dynamic>{},
    );
  }

  Future<Map<String, dynamic>> _post(
    String path,
    Map<String, dynamic> body,
  ) async {
    final uri = Uri.parse('$_baseUrl$path');
    final http.Response response;
    try {
      response = await _client
          .post(
            uri,
            headers: const {'Content-Type': 'application/json'},
            body: jsonEncode(body),
          )
          .timeout(_signInLimit);
    } on TimeoutException {
      throw const AuthApiException(
        'This is taking too long. Check your connection and try again.',
      );
    }
    final raw = utf8.decode(response.bodyBytes);
    final data = raw.isEmpty
        ? <String, dynamic>{}
        : jsonDecode(raw) as Map<String, dynamic>;

    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw AuthApiException(
        data['message'] as String? ?? 'Authentication failed',
        statusCode: response.statusCode,
        body: data,
      );
    }

    return data;
  }
}

/// One colleague shown on the welcome screen (node 1849:17741).
class AuthTeammate {
  const AuthTeammate({
    required this.userId,
    required this.name,
    required this.designation,
    required this.department,
    this.photoUrl,
  });

  final String userId;
  final String name;
  final String designation;
  final String department;
  final String? photoUrl;

  /// "UX Researcher · Product", collapsing to whichever half exists.
  String get roleLine =>
      [designation, department].where((part) => part.isNotEmpty).join(' · ');

  String get initials {
    final parts = name.trim().split(RegExp(r'\s+'));
    if (parts.isEmpty || parts.first.isEmpty) return '?';
    if (parts.length == 1) return parts.first[0].toUpperCase();
    return (parts.first[0] + parts.last[0]).toUpperCase();
  }

  factory AuthTeammate.fromJson(Map<String, dynamic> json) => AuthTeammate(
    userId: json['userId'] as String? ?? '',
    name: json['name'] as String? ?? 'Teammate',
    designation: json['designation'] as String? ?? '',
    department: json['department'] as String? ?? '',
    photoUrl: json['photoUrl'] as String?,
  );
}

class AuthTeammates {
  const AuthTeammates({required this.teammates, required this.total});
  final List<AuthTeammate> teammates;
  final int total;
}
