import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../../services/api_client.dart';
import '../../services/api_config.dart';
import '../auth/data/auth_models.dart';
import '../shared/network_status.dart';

/// Documents and details on one's own profile (server: /employee-details,
/// features.employeeDetails). Each section and document goes to HR, who
/// approves it (then it is locked here) or asks for it again with a note.

/// todo: not sent; in_review: with HR; approved: locked; sent_back: HR asked again.
enum DetailsStatus {
  todo,
  inReview,
  approved,
  sentBack;

  static DetailsStatus parse(Object? raw) => switch (raw) {
    'in_review' => inReview,
    'approved' => approved,
    'sent_back' => sentBack,
    _ => todo,
  };
}

class DetailsSection {
  const DetailsSection({
    required this.key,
    required this.title,
    required this.status,
    this.summary,
    this.hrNote,
  });

  factory DetailsSection.fromJson(Map<String, dynamic> j) => DetailsSection(
    key: '${j['key'] ?? ''}',
    title: '${j['title'] ?? ''}',
    status: DetailsStatus.parse(j['status']),
    summary: j['summary'] is String ? j['summary'] as String : null,
    hrNote: j['hrNote'] is String ? j['hrNote'] as String : null,
  );

  final String key;
  final String title;
  final DetailsStatus status;
  final String? summary;
  final String? hrNote;

  /// Waiting on the employee: not sent, or asked again.
  bool get pending =>
      status == DetailsStatus.todo || status == DetailsStatus.sentBack;
}

class DetailsFile {
  const DetailsFile({
    required this.id,
    required this.name,
    this.contentType = '',
    this.size = 0,
  });
  final String id;
  final String name;
  final String contentType;
  final int size;
}

class DetailsDocument {
  const DetailsDocument({
    required this.key,
    required this.label,
    required this.required,
    required this.status,
    required this.files,
    this.hrNote,
    this.uploadedAt,
    this.reviewedAt,
    this.firstJobChoice = false,
  });

  factory DetailsDocument.fromJson(Map<String, dynamic> j) => DetailsDocument(
    key: '${j['key'] ?? ''}',
    label: '${j['label'] ?? ''}',
    required: j['required'] == true,
    status: DetailsStatus.parse(j['status']),
    files: [
      for (final f in (j['files'] is List ? j['files'] as List : const []))
        if (f is Map)
          DetailsFile(
            id: '${f['id'] ?? ''}',
            name: '${f['name'] ?? ''}',
            contentType: '${f['contentType'] ?? ''}',
            size: f['size'] is num ? (f['size'] as num).toInt() : 0,
          ),
    ],
    uploadedAt: DateTime.tryParse('${j['uploadedAt'] ?? ''}')?.toLocal(),
    reviewedAt: DateTime.tryParse('${j['reviewedAt'] ?? ''}')?.toLocal(),
    hrNote: j['hrNote'] is String ? j['hrNote'] as String : null,
    firstJobChoice: j['firstJobChoice'] == true,
  );

  /// The last company's payslip: "This is my first company" takes it off the
  /// list, for the person and for HR.
  final bool firstJobChoice;

  final String key;
  final String label;
  final bool required;
  final DetailsStatus status;
  final List<DetailsFile> files;
  final String? hrNote;
  final DateTime? uploadedAt;
  final DateTime? reviewedAt;

  bool get pending =>
      status == DetailsStatus.sentBack ||
      (required && status == DetailsStatus.todo);
}

class ProfileDetails {
  const ProfileDetails({
    required this.enabled,
    this.pending = 0,
    this.sections = const [],
    this.documents = const [],
    this.values = const {},
    this.prefill = const {},
    this.options = const {},
  });

  static const off = ProfileDetails(enabled: false);

  factory ProfileDetails.fromJson(Map<String, dynamic> j) {
    Map<String, dynamic> obj(Object? v) =>
        v is Map ? v.cast<String, dynamic>() : const <String, dynamic>{};
    if (j['enabled'] != true) return off;
    return ProfileDetails(
      enabled: true,
      pending: j['pending'] is num ? (j['pending'] as num).toInt() : 0,
      sections: [
        for (final s
            in (j['sections'] is List ? j['sections'] as List : const []))
          if (s is Map) DetailsSection.fromJson(s.cast<String, dynamic>()),
      ],
      documents: [
        for (final d
            in (j['documents'] is List ? j['documents'] as List : const []))
          if (d is Map) DetailsDocument.fromJson(d.cast<String, dynamic>()),
      ],
      values: obj(j['values']),
      prefill: obj(j['prefill']),
      options: obj(j['options']),
    );
  }

  final bool enabled;
  final int pending;
  final List<DetailsSection> sections;
  final List<DetailsDocument> documents;

  /// The answers sent so far (secrets as their last four).
  final Map<String, dynamic> values;

  /// What the record already knows, for an empty form.
  final Map<String, dynamic> prefill;
  final Map<String, dynamic> options;

  Map<String, dynamic> value(String key) => values[key] is Map
      ? (values[key] as Map).cast<String, dynamic>()
      : const <String, dynamic>{};

  List<String> option(String key) => options[key] is List
      ? [for (final o in options[key] as List) '$o']
      : const <String>[];
}

class ProfileDetailsException implements Exception {
  const ProfileDetailsException(this.message, [this.statusCode]);
  final String message;
  final int? statusCode;
  @override
  String toString() => message;
}

class ProfileDetailsApi {
  ProfileDetailsApi({
    required this.session,
    String? baseUrl,
    http.Client? client,
  }) : _baseUrl = baseUrl ?? ApiConfig.baseUrl,
       _client = client ?? ApiClient.shared;

  /// Answers every call, in tests.
  @visibleForTesting
  static ProfileDetailsApi Function(AuthSession session)? testOverride;

  static ProfileDetailsApi forSession(AuthSession session) =>
      testOverride?.call(session) ?? ProfileDetailsApi(session: session);

  final AuthSession session;
  final String _baseUrl;
  final http.Client _client;

  Map<String, String> get _auth => {'Authorization': 'Bearer ${session.token}'};

  Future<ProfileDetails> fetch() async => ProfileDetails.fromJson(
    await _read(
      () =>
          _client.get(Uri.parse('$_baseUrl/employee-details'), headers: _auth),
    ),
  );

  Future<ProfileDetails> saveSection(
    String key,
    Map<String, Object?> body,
  ) async => ProfileDetails.fromJson(
    await _read(
      () => _client.put(
        Uri.parse(
          '$_baseUrl/employee-details/sections/${Uri.encodeComponent(key)}',
        ),
        headers: {..._auth, 'Content-Type': 'application/json'},
        body: jsonEncode(body),
      ),
    ),
  );

  Future<ProfileDetails> upload(
    String key, {
    required String fileName,
    required Uint8List bytes,
  }) async {
    final request =
        http.MultipartRequest(
            'POST',
            Uri.parse(
              '$_baseUrl/employee-details/documents/${Uri.encodeComponent(key)}/files',
            ),
          )
          ..headers.addAll(_auth)
          ..files.add(
            http.MultipartFile.fromBytes('file', bytes, filename: fileName),
          );
    return ProfileDetails.fromJson(
      await _read(
        () async => http.Response.fromStream(await _client.send(request)),
      ),
    );
  }

  /// "This is my first company": the document does not apply.
  Future<ProfileDetails> markFirstJob(
    String key,
  ) async => ProfileDetails.fromJson(
    await _read(
      () => _client.post(
        Uri.parse(
          '$_baseUrl/employee-details/documents/${Uri.encodeComponent(key)}/first-job',
        ),
        headers: _auth,
      ),
    ),
  );

  Future<ProfileDetails> removeFile(
    String key,
    String fileId,
  ) async => ProfileDetails.fromJson(
    await _read(
      () => _client.delete(
        Uri.parse(
          '$_baseUrl/employee-details/documents/${Uri.encodeComponent(key)}/files/${Uri.encodeComponent(fileId)}',
        ),
        headers: _auth,
      ),
    ),
  );

  /// A file of one's own documents, to open.
  Future<({Uint8List bytes, String contentType})> file(String fileId) async {
    final http.Response response;
    try {
      response = await _client.get(
        Uri.parse(
          '$_baseUrl/employee-details/files/${Uri.encodeComponent(fileId)}',
        ),
        headers: _auth,
      );
    } catch (error) {
      if (NetworkStatus.isNetworkError(error)) {
        throw const ProfileDetailsException('No internet connection');
      }
      rethrow;
    }
    if (response.statusCode >= 400) {
      throw ProfileDetailsException(
        'Could not open this document.',
        response.statusCode,
      );
    }
    return (
      bytes: response.bodyBytes,
      contentType:
          response.headers['content-type']?.split(';').first.trim() ?? '',
    );
  }

  Future<Map<String, dynamic>> _read(
    Future<http.Response> Function() call,
  ) async {
    final http.Response response;
    try {
      response = await call();
    } catch (error) {
      NetworkStatus.reportFailure(error, probe: Uri.parse('$_baseUrl/health'));
      if (NetworkStatus.isNetworkError(error)) {
        throw const ProfileDetailsException('No internet connection');
      }
      rethrow;
    }
    Object? json;
    try {
      json = jsonDecode(response.body);
    } catch (_) {
      json = null;
    }
    final map = json is Map
        ? json.cast<String, dynamic>()
        : <String, dynamic>{};
    if (response.statusCode >= 400) {
      throw ProfileDetailsException(
        map['error'] is String
            ? map['error'] as String
            : 'Something went wrong. Try again.',
        response.statusCode,
      );
    }
    return map;
  }
}
