import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Which company's face the app wears.
///
/// Sowaka is the product; a company that has its own brand sees that instead,
/// down to the icon on the home screen (Figma 1887:27433). The
/// choice follows the signed-in person's org, and is remembered on the device
/// so the splash — which runs before anyone has signed in — already looks
/// right on the second launch.
class OrgBranding {
  const OrgBranding({
    required this.org,
    required this.wordmark,
    required this.tagline,
    this.logoAsset,
    this.iosIconName,
    this.light = false,
    this.homeLogoAsset,
    this.homeLogoWidth,
    this.poweredByLogoAsset,
  });

  /// The company id this branding belongs to; empty for Sowaka's own.
  final String org;

  /// Set in Anton on the splash, lowercase as the design draws it — unless
  /// there is a [logoAsset], which is drawn in its place.
  final String wordmark;
  final String tagline;

  /// The company's own logo for the splash, in place of the wordmark.
  final String? logoAsset;

  /// The alternate app icon to ask iOS for; null leaves the Sowaka icon.
  final String? iosIconName;

  /// A white splash with dark type, for a logo that needs a light ground.
  final bool light;

  /// The logo the home header wears; Sowaka's own when null.
  final String? homeLogoAsset;

  /// How wide the home header draws [homeLogoAsset], for a long logo that the
  /// usual 99 would shrink past reading; the usual width when null.
  final double? homeLogoWidth;

  /// Sowaka's logo drawn under "powered by" instead of the Anton wordmark.
  final String? poweredByLogoAsset;

  /// Sowaka's own face: the product's default, the sowaka company itself, and
  /// the Sowaka Demo company — which differ only in the logo the header wears.
  bool get isSowaka => org.isEmpty || org == 'sowaka' || org == 'halcyon';

  /// Whose brand the app currently wears: the signed-in org's, or the one
  /// this device last saw. Widgets that show the brand listen to this, so a
  /// header built before sign-in changes face the moment the org is known.
  static final ValueNotifier<OrgBranding> current = ValueNotifier(sowaka);

  /// Sowaka's own face, and every company without a brand of its own here:
  /// a new company gets Sowaka's splash, icon and header logo until a build
  /// adds theirs to [_known].
  static const sowaka = OrgBranding(
    org: '',
    wordmark: 'sowaka',
    tagline: 'Your workplace, connected.',
  );

  /// [sowaka] with Sowaka's header logo: a company without its own brand here,
  /// where the server's `features.sowakaLogo` is on.
  static const sowakaWithLogo = OrgBranding(
    org: '',
    wordmark: 'sowaka',
    tagline: 'Your workplace, connected.',
    homeLogoAsset: 'assets/images/sowaka_header_logo.png',
  );

  static const _known = <String, OrgBranding>{
    // Sowaka's own company (Sowaka Test): Sowaka's splash, icon and header logo.
    'sowaka': OrgBranding(
      org: 'sowaka',
      wordmark: 'sowaka',
      tagline: 'Your workplace, connected.',
      homeLogoAsset: 'assets/images/sowaka_header_logo.png',
    ),
    // Sowaka Demo (org id `halcyon`), the sales demo company: Sowaka's own
    // face throughout, like the sowaka company, never another client's logo.
    'halcyon': OrgBranding(
      org: 'halcyon',
      wordmark: 'sowaka',
      tagline: 'Your workplace, connected.',
      homeLogoAsset: 'assets/images/sowaka_header_logo.png',
    ),
    'convrse': OrgBranding(
      org: 'convrse',
      wordmark: 'convrse.ai',
      // One line, with "sowaka" set under it in the brand's own type.
      tagline: 'Your app is powered by',
      logoAsset: 'assets/images/convrse_splash_logo.png',
      iosIconName: 'AppIconConvrse',
      homeLogoAsset: 'assets/images/convrse_logo.png',
    ),
    'acmt': OrgBranding(
      org: 'acmt',
      wordmark: 'ACMT',
      tagline: 'Your app is powered by',
      // The crest is drawn for a white ground, so the splash goes light and
      // "sowaka" is set in dark type under "powered by".
      logoAsset: 'assets/images/acmt_logo.png',
      light: true,
      homeLogoAsset: 'assets/images/acmt_logo.png',
      iosIconName: 'AppIconAcmt',
    ),
    'toyota': OrgBranding(
      org: 'toyota',
      wordmark: 'Toyota',
      tagline: 'Your app is powered by',
      // The wordmark with the emblem beside it, drawn for a white ground.
      logoAsset: 'assets/images/toyota_logo.png',
      light: true,
      homeLogoAsset: 'assets/images/toyota_logo.png',
      // The icon on the phone stays Sowaka's: no alternate icon is asked for.
      iosIconName: null,
    ),
    'cde': OrgBranding(
      org: 'cde',
      wordmark: 'CDE Enterprises',
      tagline: 'Your app is powered by',
      // CDE in cyan, indigo and magenta, drawn for a white ground.
      logoAsset: 'assets/images/cde_logo.png',
      light: true,
      homeLogoAsset: 'assets/images/cde_logo.png',
      iosIconName: 'AppIconCde',
    ),
    // Maxima (Prime Garments Pvt Ltd): the MAXIMA wordmark in its box, black
    // on white (14 Dec 2026, replaced the Prime Garments logo). The icon on
    // the phone is the same mark in white on black.
    'maxima': OrgBranding(
      org: 'maxima',
      wordmark: 'Maxima',
      tagline: 'Your app is powered by',
      logoAsset: 'assets/images/maxima_logo.png',
      light: true,
      homeLogoAsset: 'assets/images/maxima_logo.png',
      iosIconName: 'AppIconMaxima',
    ),
    // Purshotam Profiles Pvt. Ltd.: their primary logo, the banded sphere
    // beside PURSHOTAM PROFILES, from their own logo files (24 Dec 2026) and
    // drawn for a white ground. It is long, so the header gives it the 150
    // their guide sets as its smallest. The icon on the phone stays Sowaka's.
    'purshotam': OrgBranding(
      org: 'purshotam',
      wordmark: 'Purshotam',
      tagline: 'Your app is powered by',
      logoAsset: 'assets/images/purshotam_logo.png',
      light: true,
      homeLogoAsset: 'assets/images/purshotam_logo.png',
      homeLogoWidth: 150,
      iosIconName: null,
    ),
    'hrorgsol': OrgBranding(
      org: 'hrorgsol',
      wordmark: 'HR Organization\'s Solutions',
      tagline: 'Your app is powered by',
      // The hand and person mark over the name, in black: drawn for a light
      // ground, so the splash goes light. The icon is the mark alone on the
      // logo's cream.
      logoAsset: 'assets/images/hrorgsol_logo.png',
      light: true,
      homeLogoAsset: 'assets/images/hrorgsol_logo.png',
      iosIconName: 'AppIconHrorgsol',
    ),
  };

  /// The branding for an org id, or Sowaka's when there is none for it.
  static OrgBranding of(String? org, {bool sowakaLogo = false}) =>
      _known[(org ?? '').trim().toLowerCase()] ??
      (sowakaLogo ? sowakaWithLogo : sowaka);

  static const _key = 'branding.org';

  /// What the last person to sign in on this device saw. Read before the first
  /// frame, so the splash does not flash the wrong brand.
  static Future<OrgBranding> remembered() async {
    try {
      final preferences = await SharedPreferences.getInstance();
      current.value = of(preferences.getString(_key));
      return current.value;
    } catch (_) {
      return sowaka;
    }
  }

  /// Remembers this org for the next launch.
  static Future<void> remember(String? org) async {
    try {
      final preferences = await SharedPreferences.getInstance();
      final branding = of(org);
      current.value = branding;
      if (branding.org.isEmpty) {
        await preferences.remove(_key);
      } else {
        await preferences.setString(_key, branding.org);
      }
    } catch (_) {
      // A device that cannot store this simply shows Sowaka's splash next time.
    }
  }
}
