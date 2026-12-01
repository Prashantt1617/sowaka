// A PNG of the Sowaka tour post as it sits in the Connect feed (1 Dec 2026):
// only the card, with the company's author row above it and likes under it.
// Run on its own: flutter test test/screenshots/app_tour_post_screen_test.dart
// The picture is the card's first frame (PATH below); the PNG lands in OUT.
@Tags(['screenshots'])
library;

import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mobile_app/features/auth/data/auth_models.dart';
import 'package:mobile_app/features/connect/bloc/connect_bloc.dart';
import 'package:mobile_app/features/connect/data/connect_api_service.dart';
import 'package:mobile_app/features/connect/presentation/app_tour_post_card.dart';
import 'package:mobile_app/features/connect/presentation/connect_feed_screen.dart';

const _picture = String.fromEnvironment('PICTURE');
const _out = String.fromEnvironment('OUT', defaultValue: 'build/app_tour_post.png');

Future<void> _fonts() async {
  for (final (family, path) in [
    ('Plus Jakarta Sans', 'assets/fonts/plus_jakarta_sans/PlusJakartaSans-Variable.ttf'),
    ('Sora', 'assets/fonts/sora/Sora-Variable.ttf'),
    ('Manrope', 'assets/fonts/manrope/Manrope-Variable.ttf'),
    ('Figtree', 'assets/fonts/figtree/Figtree-Variable.ttf'),
  ]) {
    await (FontLoader(family)..addFont(rootBundle.load(path))).load();
  }
  final flutterRoot = Platform.environment['FLUTTER_ROOT'] ?? '/opt/homebrew/share/flutter';
  final material = '$flutterRoot/bin/cache/artifacts/material_fonts';
  Future<ByteData> file(String path) async => ByteData.sublistView(File(path).readAsBytesSync());
  await (FontLoader('MaterialIcons')..addFont(file('$material/MaterialIcons-Regular.otf'))).load();
  final roboto = FontLoader('Roboto');
  for (final weight in ['Regular', 'Medium', 'Bold']) {
    roboto.addFont(file('$material/Roboto-$weight.ttf'));
  }
  await roboto.load();
}

void main() {
  testWidgets('the tour post in the feed, as a PNG', (tester) async {
    await tester.runAsync(_fonts);
    tester.view.physicalSize = const Size(1179, 2556);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final dataUrl = 'data:image/png;base64,${base64Encode(File(_picture).readAsBytesSync())}';
    final session = AuthSession(
      token: 'token',
      user: const AuthUser(id: 'viewer', email: 'viewer@example.test', name: 'Viewer', role: 'employee', company: 'Sowaka', org: 'sowaka', interests: []),
    );
    final post = {
      'id': 'tour-1',
      'type': 'app_tour',
      'tag': 'App tour',
      'tagIcon': '🧭',
      'tagColor': '#0B6FAA',
      'tagTint': '#EEF5FB',
      'author': {'userId': '', 'name': 'Sowaka Test', 'initials': 'S', 'designation': 'HR', 'avatarColor': '#0B6FAA'},
      'audience': {'label': 'Public'},
      'body': {
        'title': 'Take the Sowaka tour',
        'caption': 'See where everything lives in Connect in about a minute.',
        'actionLabel': 'Get tour',
        'text': 'Take the Sowaka tour',
        'mediaKind': 'image',
        'mediaUrl': dataUrl,
      },
      'liked': false,
      'likeCount': 4,
      'commentCount': 1,
      'comments': <dynamic>[],
      'createdAt': DateTime.now().subtract(const Duration(minutes: 5)).toIso8601String(),
    };
    final client = MockClient((request) async {
      final body = request.url.path.endsWith('/connect/feed') ? {'posts': [post]} : <String, dynamic>{};
      return http.Response(jsonEncode(body), 200, headers: {'content-type': 'application/json'});
    });
    final bloc = ConnectBloc(session: session, api: ConnectApiService(session: session, baseUrl: 'https://example.test', client: client));
    await tester.runAsync(bloc.load);
    final key = GlobalKey();
    await tester.pumpWidget(
      RepaintBoundary(
        key: key,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          home: Scaffold(body: ConnectFeedScreen(session: session, profileAction: const SizedBox.shrink(), bloc: bloc)),
        ),
      ),
    );
    await tester.runAsync(() async {
      final element = tester.element(find.byType(AppTourPostCard));
      await precacheImage(MemoryImage(base64Decode(dataUrl.split(',').last)), element);
      await Future<void>.delayed(const Duration(milliseconds: 300));
    });
    await tester.pump(const Duration(milliseconds: 500));
    await tester.pump();
    expect(find.byType(AppTourPostCard), findsOneWidget);
    await tester.runAsync(() async {
      final boundary = key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      final image = await boundary.toImage(pixelRatio: 3);
      final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
      File(_out).writeAsBytesSync(bytes!.buffer.asUint8List());
    });
  });
}
