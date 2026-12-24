import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';

/// Suwi's living globe: the mascot on getsowaka.com, drawn by the same shader
/// (shaders/suwi_globe.frag) on the same clock, so it flows, breathes and
/// takes shapes here exactly as it does on the site.
///
/// [diameter] is the globe at rest (a ball). The canvas is larger than that
/// (the ball is .6 of its half-side, as on the site) so the wider shapes and
/// the soft glow have room; the widget itself lays out as [diameter] square
/// and paints past its edges.

/// A shape in the canvas's -1..1 space: half width, half height, corner.
typedef GlobeShape = (double, double, double);

/// The ball.
const GlobeShape globeRound = (.6, .6, .6);

/// The shapes the site's globe keeps taking on its opening screen, in order
/// (site.js `shapes`): ball, soft square, wide pill, ball, tall card, wide card.
const List<GlobeShape> globeShapes = [
  (.6, .6, .6),
  (.55, .55, .2),
  (.8, .42, .42),
  (.6, .6, .6),
  (.44, .7, .2),
  (.72, .5, .14),
];

double _ease(double t) => t * t * (3 - 2 * t);
double _mix(double a, double b, double t) => a + (b - a) * t;

/// The shape at [ms] since the globe appeared, as the site's `idle`: a ball
/// for the first 2.2 s, then a new shape every 2.3 s, each held for the first
/// 45% of its turn and eased into the next over the rest.
GlobeShape globeShapeAt(double ms) {
  final t = (ms - 2200).clamp(0, double.infinity) / 2300;
  final i = t.floor() % globeShapes.length;
  final k = _ease((((t % 1) - .45) / .55).clamp(0.0, 1.0));
  final a = globeShapes[i], b = globeShapes[(i + 1) % globeShapes.length];
  return (_mix(a.$1, b.$1, k), _mix(a.$2, b.$2, k), _mix(a.$3, b.$3, k));
}

class SuwiGlobe extends StatefulWidget {
  const SuwiGlobe({
    super.key,
    required this.diameter,
    this.shapes = false,
    this.energy = 1,
    this.pace = 1.35,
  });

  /// The ball's width at rest.
  final double diameter;

  /// Whether it keeps taking the site's shapes; a ball otherwise.
  final bool shapes;

  /// How much the edge breathes and how fast the surface flows: 1 when lively
  /// (the site's opening, and while Suwi is working), .2 when resting.
  final double energy;

  /// How fast its clock runs against the site's: the flow and the turn of
  /// shapes alike. A little quicker than the site, which reads slow on a
  /// mascot this small.
  final double pace;

  /// The shader, loaded once for the app. Null where it cannot be (a test
  /// without the asset, a phone that refuses it): the still ball is drawn.
  static Future<ui.FragmentProgram?> program = _load();
  static ui.FragmentProgram? _loaded;
  static Future<ui.FragmentProgram?> _load() async {
    try {
      return _loaded = await ui.FragmentProgram.fromAsset(
        'shaders/suwi_globe.frag',
      );
    } catch (_) {
      return null;
    }
  }

  @override
  State<SuwiGlobe> createState() => _SuwiGlobeState();
}

class _SuwiGlobeState extends State<SuwiGlobe>
    with SingleTickerProviderStateMixin {
  late final Ticker _ticker = createTicker(_tick);
  final _frame = ValueNotifier<int>(0);
  ui.FragmentShader? _shader;

  // The site's clock: T starts at 8 and runs faster with energy; E eases
  // toward the energy asked for.
  double _t = 8, _e = 1, _ms = 0;
  Duration _last = Duration.zero;
  bool _still = false;

  @override
  void initState() {
    super.initState();
    _e = widget.energy;
    // Already in (every globe after the app's first): no frame as the still ball.
    _shader = SuwiGlobe._loaded?.fragmentShader();
    if (_shader != null) return;
    SuwiGlobe.program.then((program) {
      if (!mounted || program == null || _shader != null) return;
      setState(() => _shader = program.fragmentShader());
      _sync();
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _still = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    _sync();
  }

  /// Runs only while there is a shader to move and motion is wanted.
  void _sync() {
    final run = _shader != null && !_still;
    if (run && !_ticker.isActive) {
      _last = Duration.zero;
      _ticker.start();
    } else if (!run && _ticker.isActive) {
      _ticker.stop();
    }
  }

  void _tick(Duration now) {
    final dt = _last == Duration.zero
        ? 0.0
        : ((now - _last).inMicroseconds / 1e6).clamp(0.0, .05);
    _last = now;
    // The site eases E by 6% a frame at 60 frames a second.
    _e += (widget.energy - _e) * (1 - math.pow(.94, dt * 60));
    _t += dt * widget.pace * (.45 + _e * .8);
    _ms += dt * widget.pace * 1000;
    _frame.value++;
  }

  @override
  void dispose() {
    _ticker.dispose();
    _frame.dispose();
    _shader?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final side = widget.diameter / globeRound.$1;
    final shader = _shader;
    return SizedBox.square(
      dimension: widget.diameter,
      child: OverflowBox(
        maxWidth: side,
        maxHeight: side,
        child: shader == null
            ? SizedBox.square(
                dimension: side,
                child: Center(child: SuwiBall(size: widget.diameter)),
              )
            : RepaintBoundary(
                child: CustomPaint(
                  size: Size.square(side),
                  painter: _GlobePainter(
                    shader: shader,
                    repaint: _frame,
                    read: () => (
                      _t,
                      _e,
                      widget.shapes && !_still ? globeShapeAt(_ms) : globeRound,
                    ),
                  ),
                ),
              ),
      ),
    );
  }
}

class _GlobePainter extends CustomPainter {
  _GlobePainter({
    required this.shader,
    required this.read,
    required Listenable repaint,
  }) : super(repaint: repaint);

  final ui.FragmentShader shader;
  final (double, double, GlobeShape) Function() read;

  @override
  void paint(Canvas canvas, Size size) {
    final (t, e, b) = read();
    shader
      ..setFloat(0, size.width)
      ..setFloat(1, size.height)
      ..setFloat(2, t)
      ..setFloat(3, e)
      ..setFloat(4, b.$1)
      ..setFloat(5, b.$2)
      ..setFloat(6, b.$3);
    canvas.drawRect(Offset.zero & size, Paint()..shader = shader);
  }

  @override
  bool shouldRepaint(_GlobePainter old) => old.shader != shader;
}

/// Suwi as a still copper ball: beside each answer and on Suwi's cards, where
/// a moving globe per message would cost more than it gives. The site's own
/// still globe (`.orb.css`), and what [SuwiGlobe] shows until its shader is in.
class SuwiBall extends StatelessWidget {
  const SuwiBall({super.key, this.size = 20});

  final double size;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: const BoxDecoration(
        shape: BoxShape.circle,
        gradient: RadialGradient(
          center: Alignment(-.32, -.44),
          radius: .86,
          colors: [
            Color(0xFFFFE9CF),
            Color(0xFFF2A873),
            Color(0xFFCE5A22),
            Color(0xFF8F2A00),
          ],
          stops: [0, .24, .6, 1],
        ),
        boxShadow: [
          BoxShadow(
            color: Color(0x596B1F00),
            blurRadius: 8,
            spreadRadius: -3,
            offset: Offset(0, 3),
          ),
        ],
      ),
    );
  }
}
