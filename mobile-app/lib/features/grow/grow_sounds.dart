import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/services.dart';

/// The soft tick (and haptic) as the feedback wheel moves one step, as the
/// design has it: a 70 ms sine sweeping 1800 → 900 Hz. Best effort: a silenced
/// phone or one with no audio plugin just gets the haptic.
class GrowSounds {
  GrowSounds._();

  static bool enabled = true;

  /// How the tick is played; a test swaps this to count ticks.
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
      await player.play(AssetSource('sounds/grow_tick.wav'), volume: .6);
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
