import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/services.dart';

/// The old rotary-phone dial (and a haptic) as the feedback wheel moves one
/// step: ratchet clicks that slow as the dial settles, then its soft stop. It
/// lasts as long as the wheel's own turn (about 450 ms). Best effort: a
/// silenced phone or one with no audio plugin just gets the haptic.
class GrowSounds {
  GrowSounds._();

  static bool enabled = true;

  /// How the dial sound is played; a test swaps this to count turns.
  static Future<void> Function() play = _play;

  /// The real player, to put back after a test.
  static const Future<void> Function() defaultPlay = _play;

  static AudioPlayer? _player;

  static Future<void> _play() async {
    try {
      var player = _player;
      if (player == null) {
        player = _player = AudioPlayer();
        await player.setReleaseMode(ReleaseMode.stop);
        await player.setPlayerMode(PlayerMode.lowLatency);
      }
      await player.stop();
      await player.play(AssetSource('sounds/grow_dial.wav'), volume: .6);
    } catch (_) {
      // No player: the haptic stands.
    }
  }

  /// One step of the wheel.
  static Future<void> tick() async {
    if (!enabled) return;
    // The haptic and the sound start together.
    HapticFeedback.selectionClick().catchError((_) {});
    await play();
  }
}
