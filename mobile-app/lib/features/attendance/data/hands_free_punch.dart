import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:native_geofence/native_geofence.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../services/api_config.dart';
import '../../auth/data/auth_models.dart';
import '../../auth/data/auth_session_store.dart';

/// Hands-free punch (server: hands-free-punch.service.ts).
///
/// Each office becomes a geofence the phone itself watches. When the phone
/// crosses an office's edge the system wakes the app for a few seconds (even
/// when it is closed) and [handsFreeGeofenceTriggered] tells the server
/// "entered" or "left", with a fresh reading. The server decides everything:
/// whether it is a working day, inside the shift's hours, inside the office.
///
/// The phone tells Sowaka only those crossings, never where it is otherwise.
/// Someone whose phone gives location only while the app is in use still gets
/// [appOpened]: opening the app at the office punches them in.
///
/// Not the shift setting "Present by default (Auto Punch)".
class HandsFreePunch {
  const HandsFreePunch._();

  /// A geofence smaller than this fires late or not at all (the platforms'
  /// own guidance is 100–150 m), so a small office radius is widened for the
  /// crossing; the server still checks the reading against the real radius.
  static const double minRadiusMeters = 150;

  /// iOS watches at most 20 regions per app.
  static const int maxOffices = 20;

  static const String _idPrefix = 'sowaka-office:';
  static const String _lastOpenKey = 'hands_free_last_open';
  static const String _lastEventKey = 'hands_free_last_event';
  static const String _offeredKey = 'hands_free_offered';

  /// The session after the person changed their choice, for the screens that
  /// hold one (the shell listens).
  static final ValueNotifier<AuthSession?> changed = ValueNotifier(null);

  /// Whether this person's company offers it at all.
  static bool offeredTo(AuthUser user) => user.handsFreePunchAvailable;

  /// What the phone allows now: 'always', 'while_using', or null (nothing).
  static Future<String?> permissionLevel() async {
    try {
      final permission = await Geolocator.checkPermission().timeout(const Duration(seconds: 3));
      return switch (permission) {
        LocationPermission.always => 'always',
        LocationPermission.whileInUse => 'while_using',
        _ => null,
      };
    } catch (_) {
      return null;
    }
  }

  /// Asks for location "all the time", step by step: the ordinary prompt
  /// first if nothing was given yet, then the upgrade. Returns what the phone
  /// allows afterwards. On Android 11 and later the system shows no prompt for
  /// "all the time": the caller sends them to Settings when this comes back
  /// 'while_using'.
  static Future<String?> requestAlways() async {
    try {
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
      }
      if (permission == LocationPermission.whileInUse) {
        // iOS shows "Change to Always Allow"; Android 10 shows "Allow all the time".
        permission = await Geolocator.requestPermission();
      }
    } catch (_) {}
    return permissionLevel();
  }

  static Future<void> openSettings() => Geolocator.openAppSettings();

  /// Saves the person's choice on the server and returns it.
  static Future<bool> saveConsent(AuthSession session, {required bool on, String? permission}) async {
    final response = await http
        .put(
          Uri.parse('${ApiConfig.baseUrl}/attendance/hands-free/consent'),
          headers: _headers(session.token),
          body: jsonEncode({'on': on, 'permission': ?permission}),
        )
        .timeout(const Duration(seconds: 15));
    if (response.statusCode >= 400) throw Exception('Could not save hands-free punch (${response.statusCode})');
    if (on) {
      await sync(session.withHandsFree(on: true, permission: permission));
    } else {
      await stop();
    }
    return on;
  }

  /// Watches this company's offices when hands-free punch is on for this
  /// person and the phone allows location all the time; otherwise watches
  /// nothing. Run at every launch and return to the app: offices change, and
  /// some Android phones forget geofences.
  static Future<void> sync(AuthSession session) async {
    final user = session.user;
    try {
      if (!user.handsFreePunchAvailable || !user.handsFreePunchOn || await permissionLevel() != 'always') {
        await stop();
        return;
      }
      await NativeGeofenceManager.instance.initialize();
      final offices = await _offices(session.token);
      final wanted = {for (final office in offices.take(maxOffices)) '$_idPrefix${office.id}': office};
      final registered = (await NativeGeofenceManager.instance.getRegisteredGeofenceIds()).toSet();
      for (final id in registered.difference(wanted.keys.toSet())) {
        await NativeGeofenceManager.instance.removeGeofenceById(id);
      }
      for (final entry in wanted.entries) {
        if (registered.contains(entry.key)) continue;
        final office = entry.value;
        await NativeGeofenceManager.instance.createGeofence(
          Geofence(
            id: entry.key,
            location: Location(latitude: office.latitude, longitude: office.longitude),
            radiusMeters: office.radiusMeters < minRadiusMeters ? minRadiusMeters : office.radiusMeters,
            triggers: {GeofenceEvent.enter, GeofenceEvent.exit},
            // Already inside when it is set up (turned on at the desk): counts as arriving.
            iosSettings: const IosGeofenceSettings(initialTrigger: true),
            androidSettings: const AndroidGeofenceSettings(
              initialTriggers: {GeofenceEvent.enter},
              notificationResponsiveness: Duration(minutes: 2),
            ),
          ),
          handsFreeGeofenceTriggered,
        );
      }
    } catch (error) {
      debugPrint('Hands-free punch: could not watch the offices: $error');
    }
  }

  /// Stops watching every office (turned off, signed out, or the company
  /// switched it off).
  static Future<void> stop() async {
    try {
      await NativeGeofenceManager.instance.initialize();
      final ids = await NativeGeofenceManager.instance.getRegisteredGeofenceIds();
      for (final id in ids.where((id) => id.startsWith(_idPrefix))) {
        await NativeGeofenceManager.instance.removeGeofenceById(id);
      }
    } catch (_) {}
  }

  /// The app came to the front: the same as arriving, if they are at an
  /// office. Catches up a crossing the phone missed, and is all there is for
  /// someone whose phone allows location only while the app is in use. At
  /// most every ten minutes, and never prompts for permission.
  static Future<void> appOpened(AuthSession session) async {
    final user = session.user;
    if (!user.handsFreePunchAvailable || !user.handsFreePunchOn) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      final last = prefs.getInt(_lastOpenKey) ?? 0;
      final now = DateTime.now().millisecondsSinceEpoch;
      if (now - last < const Duration(minutes: 10).inMilliseconds) return;
      if (await permissionLevel() == null) return;
      await prefs.setInt(_lastOpenKey, now);
      final reading = await _reading(timeLimit: const Duration(seconds: 15));
      if (reading == null) return;
      await _report(session.token, 'open', reading);
    } catch (error) {
      debugPrint('Hands-free punch: app-open check failed: $error');
    }
  }

  /// Whether the one-time "punch hands-free" sheet should show: offered by
  /// the company, not on yet, and never shown on this phone.
  static Future<bool> shouldOffer(AuthUser user) async {
    if (!user.handsFreePunchAvailable || user.handsFreePunchOn) return false;
    try {
      final prefs = await SharedPreferences.getInstance();
      return !(prefs.getBool(_offeredKey) ?? false);
    } catch (_) {
      return false;
    }
  }

  static Future<void> markOffered() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_offeredKey, true);
    } catch (_) {}
  }

  // ------------------------------------------------------------ internals

  static Map<String, String> _headers(String token) => {
    'Authorization': 'Bearer $token',
    'Content-Type': 'application/json',
  };

  static Future<List<_Office>> _offices(String token) async {
    final response = await http
        .get(Uri.parse('${ApiConfig.baseUrl}/attendance/punch-locations'), headers: _headers(token))
        .timeout(const Duration(seconds: 15));
    if (response.statusCode >= 400) return const [];
    final json = jsonDecode(response.body);
    final list = json is Map ? json['offices'] : null;
    if (list is! List) return const [];
    return [
      for (final item in list)
        if (item is Map && item['latitude'] is num && item['longitude'] is num)
          _Office(
            id: '${item['id']}',
            latitude: (item['latitude'] as num).toDouble(),
            longitude: (item['longitude'] as num).toDouble(),
            radiusMeters: (item['radiusMeters'] as num?)?.toDouble() ?? 200,
          ),
    ];
  }

  /// A fresh reading, or null when the phone cannot give one in time.
  static Future<Map<String, dynamic>?> _reading({required Duration timeLimit}) async {
    try {
      final position = await Geolocator.getCurrentPosition(
        locationSettings: LocationSettings(accuracy: LocationAccuracy.high, timeLimit: timeLimit),
      );
      return {
        'latitude': position.latitude,
        'longitude': position.longitude,
        'accuracy': position.accuracy,
        if (position.isMocked) 'mocked': true,
      };
    } catch (_) {
      return null;
    }
  }

  static Future<Map<String, dynamic>?> _report(String token, String event, Map<String, dynamic> reading) async {
    final response = await http
        .post(
          Uri.parse('${ApiConfig.baseUrl}/attendance/hands-free'),
          headers: _headers(token),
          body: jsonEncode({'event': event, ...reading}),
        )
        .timeout(const Duration(seconds: 20));
    if (response.statusCode == 401) {
      // Signed out elsewhere, or the session ended: nothing left to punch for.
      await stop();
      return null;
    }
    if (response.statusCode >= 400) return null;
    final json = jsonDecode(response.body);
    return json is Map<String, dynamic> ? json : null;
  }
}

class _Office {
  const _Office({required this.id, required this.latitude, required this.longitude, required this.radiusMeters});
  final String id;
  final double latitude;
  final double longitude;
  final double radiusMeters;
}

/// The phone crossed an office's edge. Runs in the background, with the app
/// closed or not, and must finish within the time the system gives (iOS waits
/// about a minute at most), so every step has its own limit.
@pragma('vm:entry-point')
Future<void> handsFreeGeofenceTriggered(GeofenceCallbackParams params) async {
  final event = switch (params.event) {
    GeofenceEvent.enter => 'enter',
    GeofenceEvent.exit => 'exit',
    _ => null,
  };
  if (event == null) return;
  try {
    final session = await AuthSessionStore().read().timeout(const Duration(seconds: 5));
    if (session == null) {
      await HandsFreePunch.stop();
      return;
    }
    // iOS sends the first event after a restart twice: one report a minute per kind is plenty.
    final prefs = await SharedPreferences.getInstance();
    final now = DateTime.now().millisecondsSinceEpoch;
    final last = prefs.getString(HandsFreePunch._lastEventKey)?.split('|');
    if (last != null && last.length == 2 && last[0] == event && now - (int.tryParse(last[1]) ?? 0) < 60000) return;
    await prefs.setString(HandsFreePunch._lastEventKey, '$event|$now');

    // A fresh reading (with its accuracy, and whether it is mocked); failing
    // that, where Android says the crossing happened.
    var reading = await HandsFreePunch._reading(timeLimit: const Duration(seconds: 15));
    final at = params.location;
    if (reading == null && at != null) {
      reading = {'latitude': at.latitude, 'longitude': at.longitude};
    }
    if (reading == null) return;
    await HandsFreePunch._report(session.token, event, reading);
  } catch (error) {
    debugPrint('Hands-free punch: $event not reported: $error');
  }
}
