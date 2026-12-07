/// HR's "Start a tour" post (`app_tour`), posted from the dashboard's
/// Engagement › Feed: a picture, a title, a caption and one full-width button
/// that opens the Sowaka tour from its start card. It sits inside the
/// standard post card, so the company's author row above it and the likes and
/// comments under it are every other post's.
///
/// One widget with one picture slot and three text slots, so the Figma design
/// HR is sending replaces this file alone.
library;

import 'dart:async';

import 'package:flutter/material.dart';

import '../../../services/api_config.dart';
import '../../app_tour/app_tour.dart';
import '../../app_tour/app_tour_animations.dart';
import '../data/connect_models.dart';

/// What the card says when the post leaves a slot empty.
abstract final class AppTourPostDefaults {
  static const title = 'Take the Sowaka tour';
  static const actionLabel = 'Get tour';
}

class AppTourPostCard extends StatelessWidget {
  const AppTourPostCard({
    super.key,
    required this.post,
    this.onGetTour,
    this.bare = false,
  });

  /// On the feed: the card alone, edge to edge with a post card's rounding
  /// (no account row or frame around it).
  final bool bare;

  final ConnectPost post;

  /// Instead of starting the tour (tests).
  final VoidCallback? onGetTour;

  String _text(String key) {
    final value = post.body[key];
    return value is String ? value.trim() : '';
  }

  String get title =>
      _text('title').isEmpty ? AppTourPostDefaults.title : _text('title');

  String get caption => _text('caption');

  String get actionLabel => _text('actionLabel').isEmpty
      ? AppTourPostDefaults.actionLabel
      : _text('actionLabel');

  /// HR's picture, when the post carries one.
  String? get imageUrl {
    final url = _text('mediaUrl');
    return _text('mediaKind') == 'image' && url.isNotEmpty ? url : null;
  }

  @override
  Widget build(BuildContext context) {
    final url = imageUrl;
    void start() => onGetTour != null
        ? onGetTour!()
        : unawaited(
            AppTour.start(context, source: AppTourSource.post, postId: post.id),
          );
    // The whole card opens the tour (1 Dec 2026, HR: "click anywhere on the
    // whole card opens the Sowaka tour"): HR's picture is itself a "Take the
    // tour" card. The author row above and the likes and comments below are
    // the post card's, outside this, and keep their own taps.
    return Semantics(
      button: true,
      label: actionLabel,
      child: GestureDetector(
        key: const ValueKey('app-tour-post-card'),
        behavior: HitTestBehavior.opaque,
        onTap: start,
        child: _body(context, url, start),
      ),
    );
  }

  /// Only the card (1 Dec 2026, owner: "no Get tour button, no text, just
  /// the card"): the picture is itself the invitation ("Take the tour"), and a
  /// tap anywhere on it opens the tour.
  Widget _body(BuildContext context, String? url, VoidCallback start) {
    return Padding(
      key: const ValueKey('app-tour-post'),
      padding: bare
          ? EdgeInsets.zero
          : const EdgeInsets.fromLTRB(16, 0, 16, 12),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(bare ? 20 : 16),
        child: AspectRatio(
          aspectRatio: 16 / 9,
          child: url == null ? const AppTourPostArt() : _Picture(url: url),
        ),
      ),
    );
  }
}

/// HR's picture, the tour's own art while it loads or if it cannot.
class _Picture extends StatelessWidget {
  const _Picture({required this.url});

  final String url;

  @override
  Widget build(BuildContext context) => Image(
    image: mediaImageProvider(url, width: feedImageWidth),
    fit: BoxFit.cover,
    frameBuilder: (context, child, frame, sync) =>
        frame == null && !sync ? const AppTourPostArt() : child,
    errorBuilder: (context, error, stack) => const AppTourPostArt(),
  );
}

/// Until HR uploads a picture (or the Figma design arrives): the tour start
/// card's globe and paper plane, still, on the tour's pale blue.
class AppTourPostArt extends StatelessWidget {
  const AppTourPostArt({super.key});

  @override
  Widget build(BuildContext context) => const ColoredBox(
    key: ValueKey('app-tour-post-art'),
    color: TourInk.panel,
    child: Center(
      child: ExcludeSemantics(
        child: SizedBox(
          width: 104,
          height: 104,
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              Positioned.fill(
                child: Image(image: AssetImage(AppTourGlobe.globeAsset)),
              ),
              // Where the start card's plane sits, at this size.
              Positioned(
                left: 44,
                top: 8,
                width: 59,
                height: 64,
                child: Image(image: AssetImage(AppTourGlobe.planeAsset)),
              ),
            ],
          ),
        ),
      ),
    ),
  );
}
