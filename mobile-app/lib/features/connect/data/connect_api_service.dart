import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart' show visibleForTesting;
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';

import '../../../services/api_client.dart';
import '../../../services/api_config.dart';
import '../../auth/data/auth_models.dart';
import '../../manager/data/dashboard_cache.dart';
import '../../shared/network_status.dart';
import '../presentation/audience_lists_ui.dart';
import 'connect_models.dart';

class ConnectApiService {
  ConnectApiService({
    required this.session,
    String? baseUrl,
    http.Client? client,
  }) : _baseUrl = baseUrl ?? ApiConfig.baseUrl,
       _client = client ?? testClient ?? ApiClient.shared;

  /// Answers the requests of a service built without a client, in tests: a
  /// profile's Post tab makes its own, as the feed does.
  @visibleForTesting
  static http.Client? testClient;

  final AuthSession session;
  final String _baseUrl;
  final http.Client _client;

  /// One page of the feed, newest first. [cursor] is what the previous page
  /// handed back; without it this is the top of the feed. The cursor that
  /// comes back is null once there is nothing older.
  Future<({List<ConnectPost> posts, String? nextCursor})> fetchFeed({
    int limit = 5,
    String? cursor,
  }) async {
    final query = [
      'limit=$limit',
      if (cursor != null) 'cursor=${Uri.encodeQueryComponent(cursor)}',
    ].join('&');
    final startedAt = DateTime.now();
    final json = await _request('GET', '/connect/feed?$query');
    // The top of the feed is kept on the device, so the next launch opens on
    // it while the live page is fetched.
    if (cursor == null) {
      unawaited(
        DashboardCache.write(_feedCacheKey, {
          'feed': json,
        }, startedAt: startedAt),
      );
    }
    return _feedPage(json);
  }

  String get _feedCacheKey => 'feed-${session.user.id}';

  /// The top of the feed as this person last saw it, from the device. Null
  /// when there is none. Never touches the network.
  Future<({List<ConnectPost> posts, String? nextCursor})?>
  fetchFeedFromCache() async {
    final kept = await DashboardCache.read(_feedCacheKey);
    final json = kept?['feed'];
    if (json == null) return null;
    try {
      return _feedPage(json);
    } catch (_) {
      return null;
    }
  }

  static ({List<ConnectPost> posts, String? nextCursor}) _feedPage(
    Map<String, dynamic> json,
  ) {
    final values = json['posts'] as List<dynamic>? ?? const [];
    return (
      posts: values
          .map((value) => ConnectPost.fromJson(value as Map<String, dynamic>))
          .toList(),
      nextCursor: json['nextCursor'] as String?,
    );
  }

  /// How long a profile waits for a page of someone's posts before saying so.
  static const personPostsLimit = Duration(seconds: 15);

  /// One page of [userId]'s own posts for the Posts tab on their profile,
  /// newest first, as the viewer's feed would show them. [cursor] is the
  /// feed's kind, from the page before. [total] — how many there are in all,
  /// for the tab's badge — comes with the first page only.
  Future<({List<ConnectPost> posts, String? nextCursor, int? total})>
  fetchPersonPosts(String userId, {int limit = 5, String? cursor}) async {
    final query = [
      'limit=$limit',
      if (cursor != null) 'cursor=${Uri.encodeQueryComponent(cursor)}',
    ].join('&');
    final json = await _request(
      'GET',
      '/connect/users/${Uri.encodeComponent(userId)}/posts?$query',
      limit: personPostsLimit,
    );
    final page = _feedPage(json);
    return (
      posts: page.posts,
      nextCursor: page.nextCursor,
      total: (json['total'] as num?)?.toInt(),
    );
  }

  /// One post as this viewer sees it — used to patch in a single post after a
  /// realtime change rather than refetching the whole feed.
  Future<ConnectPost> fetchPost(String postId) async {
    final json = await _request('GET', '/connect/posts/$postId');
    return ConnectPost.fromJson(json['post'] as Map<String, dynamic>);
  }

  bool _hasUpload(ConnectPostDraft draft) =>
      draft.media != null ||
      draft.mediaList.isNotEmpty ||
      draft.pollOptionImages.any((item) => item != null);

  Future<ConnectPost> createPost(ConnectPostDraft draft) async {
    if (_hasUpload(draft)) {
      final json = await _multipartRequest('POST', '/connect/posts', draft);
      return ConnectPost.fromJson(json['post'] as Map<String, dynamic>);
    }
    final json = await _request('POST', '/connect/posts', body: draft.toJson());
    return ConnectPost.fromJson(json['post'] as Map<String, dynamic>);
  }

  Future<ConnectPost> updatePost(String postId, ConnectPostDraft draft) async {
    if (_hasUpload(draft)) {
      final json = await _multipartRequest(
        'PATCH',
        '/connect/posts/$postId',
        draft,
      );
      return ConnectPost.fromJson(json['post'] as Map<String, dynamic>);
    }
    final json = await _request(
      'PATCH',
      '/connect/posts/$postId',
      body: draft.toJson(),
    );
    return ConnectPost.fromJson(json['post'] as Map<String, dynamic>);
  }

  Future<void> deletePost(String postId) async {
    await _request('DELETE', '/connect/posts/$postId');
  }

  /// Who liked a post, latest first, for the likes list. People the viewer
  /// has blocked are left out by the server, as their comments are.
  Future<List<ConnectAuthor>> fetchPostLikes(String postId) async {
    final json = await _request('GET', '/connect/posts/$postId/likes');
    return (json['likes'] as List<dynamic>? ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(ConnectAuthor.fromJson)
        .toList();
  }

  /// Who voted for one contest entry, A to Z, for the "Voted by" list.
  /// People the viewer has blocked are left out by the server.
  Future<List<ConnectAuthor>> fetchEntryVoters(
    String postId,
    String entryId,
  ) async {
    final json = await _request(
      'GET',
      '/connect/posts/$postId/captions/${Uri.encodeComponent(entryId)}/voters',
    );
    return (json['voters'] as List<dynamic>? ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(ConnectAuthor.fromJson)
        .toList();
  }

  /// The viewer's own custom audience lists, A to Z.
  Future<List<AudienceListSummary>> fetchAudienceLists() async {
    final json = await _request('GET', '/connect/audience-lists');
    return (json['lists'] as List<dynamic>? ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(audienceListFromJson)
        .toList();
  }

  /// The whole company for the list picker: name, photo, designation,
  /// department and city.
  Future<List<AudiencePerson>> fetchAudiencePeople() async {
    final json = await _request('GET', '/connect/audience-lists/people');
    return (json['people'] as List<dynamic>? ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(audiencePersonFromJson)
        .toList();
  }

  Future<AudienceListSummary> createAudienceList({
    required String name,
    required List<String> memberUserIds,
  }) async {
    final json = await _request(
      'POST',
      '/connect/audience-lists',
      body: {'name': name, 'memberUserIds': memberUserIds},
    );
    return audienceListFromJson(json['list'] as Map<String, dynamic>);
  }

  /// Renames a list, replaces its people, or both. Posts already sent to it
  /// keep the people they went to.
  Future<AudienceListSummary> updateAudienceList(
    String listId, {
    String? name,
    List<String>? memberUserIds,
  }) async {
    final json = await _request(
      'PATCH',
      '/connect/audience-lists/$listId',
      body: {'name': ?name, 'memberUserIds': ?memberUserIds},
    );
    return audienceListFromJson(json['list'] as Map<String, dynamic>);
  }

  Future<void> deleteAudienceList(String listId) async {
    await _request('DELETE', '/connect/audience-lists/$listId');
  }

  Future<ConnectPost> toggleReaction(String postId) async {
    final json = await _request('POST', '/connect/posts/$postId/reaction');
    return ConnectPost.fromJson(json['post'] as Map<String, dynamic>);
  }

  Future<ConnectPost> addComment(
    String postId,
    String text, {
    String? parentId,
    List<String> mentionedUserIds = const [],
  }) async {
    final json = await _request(
      'POST',
      '/connect/posts/$postId/comments',
      body: {
        'text': text,
        'parentId': ?parentId,
        if (mentionedUserIds.isNotEmpty) 'mentionedUserIds': mentionedUserIds,
      },
    );
    return ConnectPost.fromJson(json['post'] as Map<String, dynamic>);
  }

  Future<ConnectPost> reactToComment(String postId, String commentId) async {
    final json = await _request(
      'POST',
      '/connect/posts/$postId/comments/$commentId/reaction',
    );
    return ConnectPost.fromJson(json['post'] as Map<String, dynamic>);
  }

  /// Deletes one of your comments, and the replies under it.
  Future<ConnectPost> deleteComment(String postId, String commentId) async {
    final json = await _request(
      'DELETE',
      '/connect/posts/$postId/comments/$commentId',
    );
    return ConnectPost.fromJson(json['post'] as Map<String, dynamic>);
  }

  Future<ConnectPost> performAction(String postId, {String? optionId}) async {
    final json = await _request(
      'POST',
      '/connect/posts/$postId/actions',
      body: optionId == null ? null : {'optionId': optionId},
    );
    return ConnectPost.fromJson(json['post'] as Map<String, dynamic>);
  }

  /// The person a birthday or anniversary card celebrates has opened their
  /// wishes: the card's "N new" counts from now.
  Future<ConnectPost> markWishesSeen(String postId) async {
    final json = await _request('POST', '/connect/posts/$postId/wishes/seen');
    return ConnectPost.fromJson(json['post'] as Map<String, dynamic>);
  }

  /// The Sowaka tour: a run `started`, `finished` or was `skipped`, opened
  /// from [source] (`post`, `help` or `onboarding`). The count is HR's, on
  /// the dashboard's tour post.
  Future<void> reportAppTour(
    String event, {
    required String source,
    String? postId,
    int stop = 0,
  }) async {
    await _request(
      'POST',
      '/connect/app-tour/events',
      body: {
        'event': event,
        'source': source,
        'postId': ?postId,
        if (stop > 0) 'stop': stop,
      },
      limit: const Duration(seconds: 15),
    );
  }

  /// Reports a post, or one comment on it when `commentId` is given. Returns
  /// true when this is a new report, false when the same thing was already
  /// reported by this person and is still open.
  Future<bool> reportContent(
    String postId, {
    required ConnectReportReason reason,
    String? commentId,
    String? note,
  }) async {
    final json = await _request(
      'POST',
      '/connect/posts/$postId/report',
      body: {
        'reason': connectReportReasonToWire(reason),
        'commentId': ?commentId,
        if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
      },
    );
    return json['alreadyReported'] != true;
  }

  /// Adds this viewer's entry. One each — the server refuses a second.
  ///
  /// A caption challenge sends plain JSON; a photo-story challenge sends
  /// multipart, because the entry carries a picture as well as the words.
  /// Most Likely sends no words at all — the entry is the colleague tagged.
  /// [mentionedUserIds] are the colleagues tagged with "@" in [text].
  Future<ConnectPost> submitCaption(
    String postId,
    String text, {
    String? photoPath,
    String? taggedUserId,
    List<String> mentionedUserIds = const [],
  }) async {
    if (photoPath == null) {
      final json = await _request(
        'POST',
        '/connect/posts/$postId/captions',
        body: {
          'text': text,
          if (taggedUserId != null) 'taggedUserId': taggedUserId,
          if (mentionedUserIds.isNotEmpty) 'mentionedUserIds': mentionedUserIds,
        },
      );
      return ConnectPost.fromJson(json['post'] as Map<String, dynamic>);
    }
    final request = http.MultipartRequest(
      'POST',
      Uri.parse('$_baseUrl/connect/posts/$postId/captions'),
    );
    request.headers['Authorization'] = 'Bearer ${session.token}';
    request.fields['text'] = text;
    if (taggedUserId != null) request.fields['taggedUserId'] = taggedUserId;
    // A form field holds one string: the ids go as a JSON array.
    if (mentionedUserIds.isNotEmpty) {
      request.fields['mentionedUserIds'] = jsonEncode(mentionedUserIds);
    }
    request.files.add(
      await http.MultipartFile.fromPath('entryPhoto', photoPath),
    );
    final http.Response response;
    try {
      final streamed = await _client.send(request);
      response = await http.Response.fromStream(streamed);
    } catch (error) {
      // An upload is not sent twice; it is reported in plain words.
      if (NetworkStatus.isNetworkError(error))
        throw const ConnectOfflineException();
      rethrow;
    }
    final decoded = _decodeResponse(response);
    if (response.statusCode >= 200 && response.statusCode < 300) {
      return ConnectPost.fromJson(decoded['post'] as Map<String, dynamic>);
    }
    throw ConnectApiException(
      decoded['message'] as String? ?? 'Connect request failed',
      response.statusCode,
    );
  }

  /// Removes one of this viewer's own entries, and the votes it held with
  /// it: [entryId], or without one (Most Likely's single tag) the latest.
  Future<ConnectPost> deleteCaption(String postId, {String? entryId}) async {
    final query = entryId == null
        ? ''
        : '?entryId=${Uri.encodeQueryComponent(entryId)}';
    final json = await _request(
      'DELETE',
      '/connect/posts/$postId/captions$query',
    );
    return ConnectPost.fromJson(json['post'] as Map<String, dynamic>);
  }

  /// Votes for a caption, or takes the vote back when the same one is sent
  /// again — the server treats a repeat as a toggle.
  Future<ConnectPost> voteCaption(String postId, String entryId) async {
    final json = await _request(
      'POST',
      '/connect/posts/$postId/captions/vote',
      body: {'entryId': entryId},
    );
    return ConnectPost.fromJson(json['post'] as Map<String, dynamic>);
  }

  Future<List<BlockedPerson>> fetchBlocked() async {
    final json = await _request('GET', '/connect/blocks');
    return _blockedFrom(json);
  }

  Future<List<BlockedPerson>> blockPerson(String userId) async {
    final json = await _request(
      'POST',
      '/connect/blocks',
      body: {'userId': userId},
    );
    return _blockedFrom(json);
  }

  Future<List<BlockedPerson>> unblockPerson(String userId) async {
    final json = await _request('DELETE', '/connect/blocks/$userId');
    return _blockedFrom(json);
  }

  List<BlockedPerson> _blockedFrom(Map<String, dynamic> json) {
    final values = json['blocked'] as List<dynamic>? ?? const [];
    return values
        .map((value) => BlockedPerson.fromJson(value as Map<String, dynamic>))
        .toList();
  }

  /// [limit], when given, is how long to wait for an answer before giving up
  /// with [ConnectTimeoutException].
  Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    Duration? limit,
  }) async {
    final uri = Uri.parse('$_baseUrl$path');
    final headers = {
      'Authorization': 'Bearer ${session.token}',
      'Content-Type': 'application/json',
    };
    Future<http.Response> send() async {
      final sent = switch (method) {
        'GET' => _client.get(uri, headers: headers),
        'POST' => _client.post(
          uri,
          headers: headers,
          body: body == null ? null : jsonEncode(body),
        ),
        'PATCH' => _client.patch(
          uri,
          headers: headers,
          body: body == null ? null : jsonEncode(body),
        ),
        'DELETE' => _client.delete(uri, headers: headers),
        _ => throw UnsupportedError('Unsupported method $method'),
      };
      if (limit == null) return sent;
      try {
        return await sent.timeout(limit);
      } on TimeoutException {
        throw const ConnectTimeoutException();
      }
    }

    http.Response response;
    try {
      response = await send();
    } catch (error) {
      if (!NetworkStatus.isNetworkError(error)) rethrow;
      // Back from the background, the phone has closed the connection the
      // client kept open, and the first request on it fails ("Bad file
      // descriptor"). A read is safe to send again once on a fresh one; a
      // write is not, in case it reached the server.
      if (method != 'GET') throw const ConnectOfflineException();
      await Future<void>.delayed(const Duration(milliseconds: 400));
      try {
        response = await send();
      } catch (again) {
        if (NetworkStatus.isNetworkError(again)) {
          NetworkStatus.reportFailure(
            again,
            probe: Uri.parse('$_baseUrl/health'),
          );
          throw const ConnectOfflineException();
        }
        rethrow;
      }
    }

    final decoded = _decodeResponse(response);
    if (response.statusCode >= 200 && response.statusCode < 300) {
      return decoded;
    }
    final message = decoded['message'] as String? ?? 'Connect request failed';
    throw ConnectApiException(message, response.statusCode);
  }

  Future<Map<String, dynamic>> _multipartRequest(
    String method,
    String path,
    ConnectPostDraft draft,
  ) async {
    final request = http.MultipartRequest(method, Uri.parse('$_baseUrl$path'));
    request.headers['Authorization'] = 'Bearer ${session.token}';
    request.fields['type'] = connectPostTypeToWire(draft.type);
    request.fields['removeMedia'] = draft.removeMedia ? 'true' : 'false';
    request.fields['body'] = jsonEncode(draft.body);
    final mediaFiles = draft.mediaList.isNotEmpty
        ? draft.mediaList
        : (draft.media != null
              ? [draft.media!]
              : const <ConnectMediaAttachment>[]);
    for (final attachment in mediaFiles) {
      request.files.add(
        await http.MultipartFile.fromPath(
          'media',
          attachment.path,
          filename: attachment.name,
          contentType: _mediaType(attachment.mimeType),
        ),
      );
    }
    // Options without an image are skipped when uploading, so the backend
    // needs to know which option index each uploaded file actually belongs
    // to rather than assuming a gap-free 1:1 order.
    final pollOptionImageIndexes = <int>[];
    for (final (index, attachment) in draft.pollOptionImages.indexed) {
      if (attachment == null) continue;
      pollOptionImageIndexes.add(index);
      request.files.add(
        await http.MultipartFile.fromPath(
          'pollOptionImages',
          attachment.path,
          filename: attachment.name,
          contentType: _mediaType(attachment.mimeType),
        ),
      );
    }
    if (pollOptionImageIndexes.isNotEmpty) {
      request.fields['pollOptionImageIndexes'] = jsonEncode(
        pollOptionImageIndexes,
      );
    }
    final http.Response response;
    try {
      final streamed = await _client.send(request);
      response = await http.Response.fromStream(streamed);
    } catch (error) {
      // An upload is not sent twice; it is reported in plain words.
      if (NetworkStatus.isNetworkError(error))
        throw const ConnectOfflineException();
      rethrow;
    }
    final decoded = _decodeResponse(response);
    if (response.statusCode >= 200 && response.statusCode < 300) {
      return decoded;
    }
    final message = decoded['message'] as String? ?? 'Connect request failed';
    throw ConnectApiException(message, response.statusCode);
  }

  Map<String, dynamic> _decodeResponse(http.Response response) {
    if (response.body.trim().isEmpty) return <String, dynamic>{};
    try {
      final decoded = jsonDecode(response.body);
      if (decoded is Map<String, dynamic>) return decoded;
    } on FormatException {
      // Proxies and hosting platforms may return plain text or HTML errors,
      // especially when an upload exceeds their configured request limit.
    }

    final plainText = response.body
        .replaceAll(RegExp(r'<[^>]*>'), ' ')
        .replaceAll(RegExp(r'\s+'), ' ')
        .trim();
    throw ConnectApiException(
      plainText.isEmpty
          ? 'The server returned an invalid response'
          : plainText.substring(0, plainText.length.clamp(0, 240)),
      response.statusCode,
    );
  }

  MediaType _mediaType(String value) {
    final parts = value.split('/');
    if (parts.length != 2 || parts.any((part) => part.trim().isEmpty)) {
      return MediaType('application', 'octet-stream');
    }
    return MediaType(parts[0], parts[1]);
  }
}

class ConnectApiException implements Exception {
  const ConnectApiException(this.message, this.statusCode);

  final String message;
  final int statusCode;

  @override
  String toString() => message;
}

/// No connection to the server. Said in words a person can act on, never as
/// the socket error underneath it.
class ConnectOfflineException implements Exception {
  const ConnectOfflineException();

  @override
  String toString() =>
      "Couldn't reach Sowaka. Check your connection and try again.";
}

/// A request given a time limit ran past it.
class ConnectTimeoutException implements Exception {
  const ConnectTimeoutException();

  @override
  String toString() => 'Sowaka is taking too long to answer. Try again.';
}

/// One of the viewer's lists as the server sends it.
AudienceListSummary audienceListFromJson(Map<String, dynamic> json) =>
    AudienceListSummary(
      id: json['id'] as String? ?? '',
      name: json['name'] as String? ?? '',
      memberIds: (json['memberUserIds'] as List<dynamic>? ?? const [])
          .map((id) => id.toString())
          .where((id) => id.isNotEmpty)
          .toList(),
    );

/// A colleague from the picker's directory, with the face the feed gives
/// them when they have no photo.
AudiencePerson audiencePersonFromJson(Map<String, dynamic> json) {
  final id = json['userId'] as String? ?? '';
  final name = (json['name'] as String? ?? '').trim();
  return AudiencePerson(
    id: id,
    name: name,
    initials: name
        .split(RegExp(r'\s+'))
        .where((part) => part.isNotEmpty)
        .take(2)
        .map((part) => part[0].toUpperCase())
        .join(),
    designation: (json['designation'] as String? ?? '').trim(),
    department: (json['department'] as String? ?? '').trim(),
    city: (json['city'] as String? ?? '').trim(),
    photoUrl: json['photoUrl'] as String?,
    avatarColor: audienceAvatarColor(id),
  );
}

/// The colour an initials avatar wears, as the server picks it for authors
/// (`avatarColorFor` in connect.service.ts), so a face matches the feed's.
String audienceAvatarColor(String seed) {
  const palette = [
    '#BE5A36',
    '#C98A2E',
    '#4C5840',
    '#4F8C89',
    '#8A6AA0',
    '#C26B8A',
  ];
  final sum = seed.codeUnits.fold<int>(0, (total, unit) => total + unit);
  return palette[sum % palette.length];
}
