import 'package:flutter/widgets.dart';

/// Suwi's colours and type, as the dashboard's panel has them
/// (hr-admin-web suwi.css and the light theme in styles.css): the copper
/// scale is Suwi's own, the rest is the dashboard's neutral surface and ink.
abstract final class SuwiLook {
  static const suwi1 = Color(0xFFFFD8C4);
  static const suwi2 = Color(0xFFE8743F);
  static const suwi = Color(0xFFB23500);
  static const suwi4 = Color(0xFF6B1F00);
  static const suwiInk = Color(0xFF8F2A00);
  static const suwiSoft = Color(0xFFFBEDE6);

  /// Suwi's copper, a quarter of it, in the dashboard's hairline.
  static const suwiLine = Color(0xFFDBBCB1);

  static const surface = Color(0xFFFFFFFF);
  static const surface2 = Color(0xFFF5F5F6);
  static const line = Color(0xFFE9E9EC);
  static const line2 = Color(0xFFDADADF);
  static const ink = Color(0xFF141416);
  static const ink2 = Color(0xFF4E4E56);
  static const ink3 = Color(0xFF8A8A93);

  /// The person's own bubble: the brand blue, lightly.
  static const hiSoft = Color(0xFFE1F0F7);
  static const hiLine = Color(0x380571A6);
  static const link = Color(0xFF0A6AD1);

  static const ok = Color(0xFF23806A);
  static const okBg = Color(0xFFE4F4EF);
  static const warn = Color(0xFF8A6A12);
  static const bad = Color(0xFFA83C3E);
  static const badLine = Color(0xFFEDC9CA);

  /// Sora, the dashboard's face, at a weight the variable font draws.
  static TextStyle text(
    double size, {
    FontWeight weight = FontWeight.w400,
    Color color = ink,
    double? height,
    double letterSpacing = 0,
  }) => TextStyle(
    fontFamily: 'Sora',
    fontSize: size,
    fontWeight: weight,
    fontVariations: [FontVariation.weight(weight.value.toDouble())],
    color: color,
    height: height,
    letterSpacing: letterSpacing,
    decoration: TextDecoration.none,
  );
}
